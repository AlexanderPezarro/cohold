import prisma from '../../db/client.js';
import {
  DraftSchema,
  TriageResultSchema,
  type CaseCategory,
  type TriageResult,
  type Urgency,
} from '../../../../shared/validation/agent/index.js';
import type { InboundEmailPayload, TriageJobPayload } from '../inbound.js';
import { enqueueJob } from '../queue.js';
import { getSettings } from '../settings.js';
import {
  NonRetryableError,
  type Workflow,
  type WorkflowContext,
} from '../types.js';
import { detectEmergencyKeywords, type EmergencyMatch } from './emergencyKeywords.js';
import { buildFallbackTools, type FallbackToolState } from './fallbackTools.js';
import { DRAFT_SYSTEM, FALLBACK_SYSTEM, TRIAGE_SYSTEM } from './prompts.js';

/** Below this the category (or the property, with several leases) is treated as unclear. */
export const CONFIDENCE_THRESHOLD = 0.6;
const MAX_FALLBACK_TURNS = 8;

type Ctx = Pick<WorkflowContext, 'userId' | 'job' | 'gate' | 'services'> & Partial<Pick<WorkflowContext, 'log'>>;

interface TenantRow {
  id: string;
  firstName: string;
  lastName: string;
}

interface Candidate {
  propertyId: string;
  leaseId: string;
  name: string;
  address: string;
}

function parsePayload(job: Ctx['job']): TriageJobPayload {
  return JSON.parse(job.payload) as TriageJobPayload;
}

function key(job: Ctx['job']): string {
  return job.idempotencyKey;
}

function describeEmail(email: InboundEmailPayload): string {
  const files = email.attachments.length
    ? `\nAttachments: ${email.attachments.map((a) => `${a.filename} (${a.contentType})`).join(', ')}`
    : '';
  return `Subject: ${email.subject}${files}\n\n${email.body}`;
}

/** Plain-text acknowledgement. Deterministic: no model output reaches the tenant unreviewed. */
export function ackBody(
  tenant: Pick<TenantRow, 'firstName'>,
  title: string,
  urgency: Urgency,
  match: EmergencyMatch | null
): string {
  const lines = [
    `Hi ${tenant.firstName},`,
    '',
    `Thanks for getting in touch. I've received your message about "${title}" and logged it.`,
  ];
  if (urgency === 'emergency') {
    lines.push(
      "I'm treating this as urgent and will be in contact as soon as I can.",
      '',
      'If anyone is in danger, please call 999.'
    );
    if (match?.topics.includes('gas') || match?.topics.includes('carbon monoxide')) {
      lines.push(
        'If you smell gas: open windows, do not use switches or flames, leave the property and call the National Gas Emergency Service on 0800 111 999.'
      );
    }
  } else {
    lines.push("I'll be in touch shortly about next steps.");
  }
  return lines.join('\n');
}

async function loadCandidates(userId: string, tenantId: string, now: Date): Promise<Candidate[]> {
  const leases = await prisma.lease.findMany({
    where: { tenantId, property: { ownerships: { some: { userId } } } },
    include: { property: true },
    orderBy: { startDate: 'desc' },
  });
  const active = leases.filter((l) => l.startDate <= now && (!l.endDate || l.endDate >= now));
  const chosen = active.length ? active : leases.slice(0, 1);
  return chosen.map((l) => ({
    propertyId: l.propertyId,
    leaseId: l.id,
    name: l.property.name,
    address: `${l.property.street}, ${l.property.city} ${l.property.postcode}`,
  }));
}

async function notify(
  ctx: Ctx,
  opts: {
    subject: string;
    body: string;
    urgency: Urgency;
    email: boolean;
    caseId?: string | null;
    suffix: string;
  }
): Promise<void> {
  await ctx.gate.propose({
    type: 'notify_landlord',
    caseId: opts.caseId ?? null,
    payload: { subject: opts.subject, body: opts.body, urgency: opts.urgency, email: opts.email },
    rationale: opts.urgency === 'emergency' ? 'Emergency keywords or classification' : undefined,
    dedupeKey: `notify:${key(ctx.job)}:${opts.suffix}`,
    bypassPause: opts.urgency === 'emergency',
  });
}

async function draftBody(
  ctx: WorkflowContext,
  instruction: string,
  facts: string,
  email: InboundEmailPayload
): Promise<string> {
  const { data, usage } = await ctx.services.llm.structured({
    step: 'draft',
    system: DRAFT_SYSTEM,
    context: facts || undefined,
    instruction,
    untrusted: [{ label: 'tenant_email', text: describeEmail(email) }],
    schema: DraftSchema,
  });
  await ctx.log.addUsage('draft', usage);
  return data.body;
}

/** A draft in the tenant's thread (auto, saved to Drafts) plus the approvable send. */
async function proposeReply(
  ctx: WorkflowContext,
  caseId: string,
  body: string,
  rationale: string,
  suffix: string
): Promise<void> {
  await ctx.gate.propose({
    type: 'draft_reply',
    caseId,
    payload: { caseId, body },
    rationale,
    dedupeKey: `draft:${key(ctx.job)}:${suffix}`,
  });
  await ctx.gate.propose({
    type: 'send_reply',
    caseId,
    payload: { caseId, body },
    rationale,
    dedupeKey: `reply:${key(ctx.job)}:${suffix}`,
  });
}

async function rentFacts(userId: string, leaseId: string): Promise<string> {
  const lease = await prisma.lease.findFirst({
    where: { id: leaseId, property: { ownerships: { some: { userId } } } },
  });
  if (!lease) return '';
  const rows = await prisma.transaction.findMany({
    where: { leaseId, type: 'INCOME' },
    orderBy: { transactionDate: 'desc' },
    take: 3,
  });
  const lines = rows.map(
    (r) => `- ${r.transactionDate.toISOString().slice(0, 10)}: £${r.amount.toFixed(2)} (${r.description})`
  );
  return [
    `Monthly rent: £${lease.monthlyRent.toFixed(2)}.`,
    lines.length ? `Most recent payments recorded:\n${lines.join('\n')}` : 'No payments are recorded yet.',
    'Only state facts from this list. If something is unclear, say you will check and come back.',
  ].join('\n');
}

async function runFallback(
  ctx: WorkflowContext,
  scope: { caseId: string; tenant: TenantRow; propertyId: string },
  email: InboundEmailPayload
): Promise<void> {
  const state: FallbackToolState = { draft: null };
  const tools = buildFallbackTools(
    { userId: ctx.userId, caseId: scope.caseId, tenantId: scope.tenant.id, propertyId: scope.propertyId },
    state
  );
  const result = await ctx.services.llm.runTools({
    step: 'fallback_loop',
    system: FALLBACK_SYSTEM,
    instruction: 'Work out what this email is about and, if a reply is sensible, save a draft.',
    untrusted: [{ label: 'tenant_email', text: describeEmail(email) }],
    tools,
    maxTurns: MAX_FALLBACK_TURNS,
  });
  await ctx.log.addUsage('fallback_loop', result.usage);
  await ctx.log.step('fallback_result', { turns: result.turns, drafted: state.draft !== null });
  const finalText = result.finalText.slice(0, 1000);
  if (finalText.trim()) {
    await ctx.gate.propose({
      type: 'add_case_note',
      caseId: scope.caseId,
      payload: { caseId: scope.caseId, kind: 'event', body: `Agent notes: ${finalText}` },
      dedupeKey: `note:${key(ctx.job)}:fallback`,
    });
  }
  if (state.draft) {
    await proposeReply(ctx, scope.caseId, state.draft, 'Drafted while triaging an unclear email', 'fallback');
  }
}

function applySafetyRaise(
  triage: TriageResult,
  category: CaseCategory,
  match: EmergencyMatch | null
): { category: CaseCategory; urgency: Urgency; trade: TriageResult['trade'] } {
  let urgency: Urgency = category === 'repair' ? triage.urgency : 'routine';
  let nextCategory = category;
  let trade = category === 'repair' ? triage.trade : null;
  if (match) {
    // The keyword net only ever raises severity; it never lowers the model's call.
    urgency = 'emergency';
    if (category === 'unclear' || category === 'general') nextCategory = 'repair';
    if (nextCategory === 'repair' && !trade && match.topics.includes('gas')) trade = 'gas_engineer';
  }
  return { category: nextCategory, urgency, trade };
}

async function handleThreaded(
  ctx: WorkflowContext,
  email: InboundEmailPayload,
  tenant: TenantRow,
  match: EmergencyMatch | null
): Promise<boolean> {
  const ids = [email.inReplyTo, ...email.references].filter((v): v is string => !!v);
  if (!ids.length) return false;
  // Scoped to this tenant's own cases so forged References cannot attach mail elsewhere.
  const existing = await prisma.caseMessage.findFirst({
    where: { messageId: { in: ids }, case: { userId: ctx.userId, tenantId: tenant.id } },
    include: { case: true },
  });
  if (!existing) return false;
  const theCase = existing.case;
  await ctx.log.step('threaded', { caseId: theCase.id });
  await ctx.gate.propose({
    type: 'add_case_note',
    caseId: theCase.id,
    payload: { caseId: theCase.id, email },
    dedupeKey: `note:${key(ctx.job)}`,
  });
  const emergency = match !== null;
  await notify(ctx, {
    subject: `${emergency ? 'URGENT: ' : ''}New message on "${theCase.title}"`,
    body: `${tenant.firstName} ${tenant.lastName} replied:\n\n${email.body.slice(0, 1500)}`,
    urgency: emergency ? 'emergency' : 'routine',
    email: emergency,
    caseId: theCase.id,
    suffix: 'threaded',
  });
  return true;
}

export const tenantTriageWorkflow: Workflow = {
  name: 'tenant_triage',
  triggers: ['email.received'],

  async run(ctx) {
    const { email, tenantId } = parsePayload(ctx.job);
    if (!tenantId) throw new NonRetryableError('Job has no tenant');
    const tenant = await prisma.tenant.findFirst({
      where: { id: tenantId, leases: { some: { property: { ownerships: { some: { userId: ctx.userId } } } } } },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!tenant) throw new NonRetryableError('Tenant does not belong to this landlord');

    const match = detectEmergencyKeywords(email.subject, email.body);
    await ctx.log.step('intake', { subject: email.subject, emergencyKeywords: match?.topics ?? [] });

    if (await handleThreaded(ctx, email, tenant, match)) return;

    const candidates = await loadCandidates(ctx.userId, tenant.id, ctx.services.now());
    if (!candidates.length) throw new NonRetryableError('Tenant has no lease on any of your properties');

    const { data: triage, usage } = await ctx.services.llm.structured({
      step: 'triage',
      system: TRIAGE_SYSTEM,
      context: `Candidate properties for this tenant:\n${candidates
        .map((c, i) => `${i}: ${c.name} (${c.address})`)
        .join('\n')}`,
      instruction: 'Classify the tenant email below.',
      untrusted: [{ label: 'tenant_email', text: describeEmail(email) }],
      schema: TriageResultSchema,
    });
    await ctx.log.addUsage('triage', usage);

    const several = candidates.length > 1;
    const propertyKnown =
      !several ||
      (triage.propertyIndex !== null &&
        triage.propertyIndex < candidates.length &&
        triage.propertyConfidence >= CONFIDENCE_THRESHOLD);
    const lowConfidence = triage.categoryConfidence < CONFIDENCE_THRESHOLD || !propertyKnown;
    const baseCategory: CaseCategory = lowConfidence ? 'unclear' : triage.category;
    const picked =
      several && triage.propertyIndex !== null && triage.propertyIndex < candidates.length
        ? candidates[triage.propertyIndex]
        : candidates[0];
    const { category, urgency, trade } = applySafetyRaise(triage, baseCategory, match);
    await ctx.log.step('classified', {
      category,
      urgency,
      trade,
      lowConfidence,
      categoryConfidence: triage.categoryConfidence,
      propertyConfidence: triage.propertyConfidence,
    });

    const needsAttention =
      category === 'unclear' || category === 'notice_to_quit' || category === 'complaint' || !propertyKnown;
    const created = await ctx.gate.propose({
      type: 'create_case',
      payload: {
        propertyId: picked.propertyId,
        tenantId: tenant.id,
        title: triage.title,
        summary: triage.accessWindows
          ? `${triage.summary}\nTenant availability: ${triage.accessWindows}`
          : triage.summary,
        category,
        urgency,
        trade,
        confidence: triage.categoryConfidence,
        needsAttention,
        email,
      },
      dedupeKey: `case:${key(ctx.job)}`,
    });
    const caseId = typeof created.result?.caseId === 'string' ? created.result.caseId : null;
    if (!caseId) {
      // Case creation is switched off: the landlord still gets told.
      await notify(ctx, {
        subject: `${urgency === 'emergency' ? 'URGENT: ' : ''}Tenant email: ${triage.title}`,
        body: `${tenant.firstName} ${tenant.lastName} wrote:\n\n${email.body.slice(0, 2000)}`,
        urgency,
        email: urgency !== 'routine',
        suffix: 'nocase',
      });
      return;
    }

    const who = `${tenant.firstName} ${tenant.lastName} (${picked.name})`;
    const emergency = urgency === 'emergency';
    const wctx = ctx;
    switch (category) {
      case 'repair': {
        await notify(ctx, {
          subject: `${emergency ? 'EMERGENCY repair' : 'Repair'}: ${triage.title}`,
          body: `${who}: ${triage.summary}${triage.accessWindows ? `\nAccess: ${triage.accessWindows}` : ''}`,
          urgency,
          email: urgency !== 'routine',
          caseId,
          suffix: 'repair',
        });
        await ctx.gate.propose({
          type: 'send_ack',
          caseId,
          payload: { caseId, body: ackBody(tenant, triage.title, urgency, match) },
          rationale: 'Acknowledge receipt to the tenant',
          dedupeKey: `ack:${key(ctx.job)}`,
        });
        // While paused only emergencies are sourced: the landlord still gets a number to call.
        if (emergency || !(await getSettings(ctx.userId)).paused) {
          await enqueueJob({
            userId: ctx.userId,
            type: 'case.source_contractors',
            payload: { caseId },
            idempotencyKey: `source:${caseId}`,
          });
        }
        break;
      }
      case 'notice_to_quit':
      case 'complaint': {
        await notify(ctx, {
          subject: `Needs your attention: ${triage.title}`,
          body: `${who}: ${triage.summary}\n\nNo reply has been sent. A holding reply is waiting for your review.`,
          urgency,
          email: true,
          caseId,
          suffix: 'flag',
        });
        const body = await draftBody(
          wctx,
          'Write a brief holding reply that thanks the tenant, says the message has been received and the landlord will respond properly soon. Do not discuss the substance, any notice, rights or legal terms.',
          '',
          email
        );
        await proposeReply(wctx, caseId, body, 'Holding reply only; the landlord must handle the substance', 'hold');
        break;
      }
      case 'rent_payment': {
        await notify(ctx, {
          subject: `Rent query: ${triage.title}`,
          body: `${who}: ${triage.summary}`,
          urgency,
          email: false,
          caseId,
          suffix: 'rent',
        });
        const body = await draftBody(
          wctx,
          'Write a factual reply to the tenant about their rent question using only the facts given.',
          await rentFacts(ctx.userId, picked.leaseId),
          email
        );
        await proposeReply(wctx, caseId, body, 'Drafted from recorded rent payments', 'rent');
        break;
      }
      case 'unclear': {
        await notify(ctx, {
          subject: `Needs you: could not classify "${triage.title}"`,
          body: `${who}: ${triage.summary}`,
          urgency,
          email: emergency,
          caseId,
          suffix: 'unclear',
        });
        await runFallback(wctx, { caseId, tenant, propertyId: picked.propertyId }, email);
        break;
      }
      default: {
        // access_request, general
        await notify(ctx, {
          subject: `Tenant message: ${triage.title}`,
          body: `${who}: ${triage.summary}`,
          urgency,
          email: false,
          caseId,
          suffix: 'general',
        });
        const body = await draftBody(
          wctx,
          'Write a short reply acknowledging the message. If the tenant asks to arrange access or a visit, say the landlord will confirm shortly. Do not commit to dates.',
          '',
          email
        );
        await proposeReply(wctx, caseId, body, 'Routine reply drafted for review', 'general');
      }
    }
  },

  /**
   * Emergency safety net. Runs on every failed attempt and on "needs attention"
   * outcomes. Uses only the keyword check, never the model: if the email looks like
   * an emergency, the landlord gets the raw email as an urgent alert.
   */
  async onFailure(ctx, error) {
    let payload: TriageJobPayload;
    try {
      payload = parsePayload(ctx.job);
    } catch {
      return;
    }
    const match = detectEmergencyKeywords(payload.email.subject, payload.email.body);
    if (!match) return;
    const base = `safety:${ctx.job.idempotencyKey}`;
    const done = await prisma.agentAction.findFirst({
      where: { dedupeKey: { startsWith: base }, status: 'executed' },
    });
    if (done) return;
    const tenant = payload.tenantId
      ? await prisma.tenant.findUnique({ where: { id: payload.tenantId } })
      : null;
    const reason = error instanceof Error ? error.message : String(error);
    await ctx.gate.propose({
      type: 'notify_landlord',
      payload: {
        subject: `URGENT: possible emergency from your tenant - ${payload.email.subject}`,
        body: [
          `Cohold could not finish processing this email, and it mentions: ${match.phrases.join(', ')}.`,
          `Please read it now. (${reason})`,
          '',
          `From: ${tenant ? `${tenant.firstName} ${tenant.lastName}` : payload.email.from}`,
          `Subject: ${payload.email.subject}`,
          '',
          payload.email.body.slice(0, 5000),
        ].join('\n'),
        urgency: 'emergency',
        email: true,
      },
      rationale: 'Safety net: emergency keywords and the workflow failed',
      dedupeKey: `${base}:${ctx.job.attempts}`,
      bypassPause: true,
    });
  },
};

