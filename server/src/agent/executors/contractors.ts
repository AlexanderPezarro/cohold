import prisma from '../../db/client.js';
import { proposeAction } from '../gate.js';
import { registerExecutor, type ExecutorContext } from '../executors.js';
import type { Candidate } from '../contractors/types.js';
import { postcodeDistrict } from '../contractors/postcode.js';
import { TRADE_QUERY } from '../contractors/places.js';
import { ratingFlag } from '../contractors/merge.js';
import { sendTracked } from '../mail/outbound.js';
import type { OutboundMail } from '../mail/types.js';
import { getSettings } from '../settings.js';
import { withProvider, withSignature, recordOutbound } from './mail.js';
import type { IntegrationConfig } from '../mail/credentials.js';
import type { AgentAction } from '@prisma/client';
import type { Trade } from '../../../../shared/validation/agent/index.js';

async function sender(userId: string): Promise<{ from: string; fromName?: string }> {
  const row = await prisma.integration.findUnique({ where: { userId_type: { userId, type: 'imap' } } });
  if (!row) throw new Error('No email account is connected');
  const config = JSON.parse(row.config) as IntegrationConfig;
  return { from: config.fromAddress, fromName: config.fromName };
}

/** Loads a shortlisted contractor, scoped to this landlord. Email comes only from the directory row. */
async function loadContractorTarget(userId: string, caseId: string, caseContractorId: string) {
  const cc = await prisma.caseContractor.findFirst({
    where: { id: caseContractorId, caseId, case: { userId } },
    include: { contractor: true, case: { include: { property: true, tenant: true } } },
  });
  if (!cc) throw new Error('Contractor is not on this case');
  return cc;
}

function str(payload: Record<string, unknown>, key: string): string {
  const v = payload[key];
  return typeof v === 'string' ? v : '';
}

function candidateFlags(c: Candidate): string[] {
  const rating = ratingFlag(c);
  return [...(rating ? [rating] : []), ...(c.preferred ? ['Preferred'] : []), ...c.flags];
}

async function sendToContractor(
  action: AgentAction,
  ctx: ExecutorContext,
  to: string,
  caseId: string,
  subject: string,
  body: string
): Promise<OutboundMail> {
  const [from, settings] = await Promise.all([sender(action.userId), getSettings(action.userId)]);
  const mail: Omit<OutboundMail, 'messageId'> = {
    from: from.from,
    fromName: from.fromName,
    to: [to],
    subject,
    text: withSignature(body, settings.signature),
  };
  const sent = await withProvider(ctx, action.userId, (provider) => sendTracked(action, provider, mail));
  await recordOutbound(caseId, sent);
  return sent;
}

export function registerContractorExecutors(): void {
  registerExecutor('save_shortlist', {
    async execute(action, { payload }) {
      const caseId = str(payload, 'caseId');
      const candidates = (payload.candidates ?? []) as Candidate[];
      const theCase = await prisma.case.findFirst({ where: { id: caseId, userId: action.userId } });
      if (!theCase) throw new Error('Case not found');
      // A re-run replaces the old shortlist but never touches contractors already contacted.
      await prisma.caseContractor.deleteMany({ where: { caseId, status: 'shortlisted' } });
      const ids: string[] = [];
      for (const [index, c] of candidates.entries()) {
        const row = await prisma.caseContractor.create({
          data: {
            caseId,
            contractorId: c.contractorId,
            source: c.source,
            name: c.name,
            phone: c.phone,
            // Only directory contractors carry an email, copied from our own record.
            email: c.source === 'directory' ? c.email : null,
            website: c.website,
            verified: c.verified,
            flags: JSON.stringify(candidateFlags(c)),
            rank: index + 1,
          },
        });
        ids.push(row.id);
      }
      if (theCase.status === 'open') {
        await prisma.case.update({ where: { id: caseId }, data: { status: 'awaiting_contractor' } });
      }
      return { result: { caseContractorIds: ids, previousStatus: theCase.status } };
    },
    async undo(action) {
      const result = action.result
        ? (JSON.parse(action.result) as { caseContractorIds?: string[]; previousStatus?: string })
        : {};
      if (result.caseContractorIds?.length) {
        await prisma.caseContractor.deleteMany({
          where: { id: { in: result.caseContractorIds }, status: 'shortlisted' },
        });
      }
      if (action.caseId && result.previousStatus === 'open') {
        await prisma.case.updateMany({
          where: { id: action.caseId, status: 'awaiting_contractor' },
          data: { status: 'open' },
        });
      }
    },
  });

  registerExecutor('record_quote', {
    async execute(action, { payload }) {
      const caseId = str(payload, 'caseId');
      const cc = await loadContractorTarget(action.userId, caseId, str(payload, 'caseContractorId'));
      const declined = payload.declined === true;
      const amount = typeof payload.amountGbp === 'number' ? payload.amountGbp : null;
      await prisma.caseContractor.update({
        where: { id: cc.id },
        data: {
          status: declined ? 'declined' : 'quoted',
          quotedAmount: amount,
          availability: typeof payload.availability === 'string' ? payload.availability : null,
        },
      });
      return { result: { caseContractorId: cc.id, amountGbp: amount } };
    },
  });

  registerExecutor('request_quote', {
    async execute(action, ctx) {
      const caseId = str(ctx.payload, 'caseId');
      const cc = await loadContractorTarget(action.userId, caseId, str(ctx.payload, 'caseContractorId'));
      const to = cc.contractor?.email;
      if (!to) throw new Error(`${cc.name} has no email address on file`);
      const trade = (cc.case.trade ?? 'general_maintenance') as Trade;
      const district = postcodeDistrict(cc.case.property.postcode);
      const sent = await sendToContractor(
        action,
        ctx,
        to,
        caseId,
        str(ctx.payload, 'subject') || `Quote request: ${TRADE_QUERY[trade]} in ${district}`,
        str(ctx.payload, 'body')
      );
      await prisma.caseContractor.update({
        where: { id: cc.id },
        data: { status: 'quote_requested', email: to },
      });
      return { status: 'sent', result: { messageId: sent.messageId } };
    },
  });

  registerExecutor('accept_quote', {
    async execute(action, ctx) {
      const caseId = str(ctx.payload, 'caseId');
      const cc = await loadContractorTarget(action.userId, caseId, str(ctx.payload, 'caseContractorId'));
      const to = cc.contractor?.email ?? cc.email;
      if (!to) throw new Error(`${cc.name} has no email address on file`);
      const amount = cc.quotedAmount ?? (typeof ctx.payload.amountGbp === 'number' ? ctx.payload.amountGbp : null);
      const { property, tenant } = cc.case;
      const details = [
        `Address: ${property.street}, ${property.city}, ${property.postcode}`,
        tenant ? `Tenant: ${tenant.firstName}, ${tenant.phone}` : null,
        cc.availability ? `Your availability: ${cc.availability}` : null,
      ].filter((line): line is string => line !== null);
      const body = [
        `Hello ${cc.name},`,
        `Thank you for your quote${amount !== null ? ` of £${amount.toFixed(2)}` : ''}. I'd like to go ahead with: ${cc.case.title}.`,
        details.join('\n'),
        'Please contact the tenant to arrange a time, and let me know once it is booked.',
      ].join('\n\n');
      const sent = await sendToContractor(action, ctx, to, caseId, `Re: ${cc.case.title}`, body);

      await prisma.caseContractor.update({
        where: { id: cc.id },
        data: { status: 'hired', cost: amount },
      });
      await prisma.case.update({ where: { id: caseId }, data: { status: 'scheduled' } });
      await prisma.caseMessage.create({
        data: {
          caseId,
          kind: 'event',
          body: `Hired ${cc.name}${amount !== null ? ` for £${amount.toFixed(2)}` : ''}. Log the invoice as a transaction once you receive it.`,
        },
      });

      // Follow-ups, each through the gate so policy and approval still apply.
      const followUp = async (input: Parameters<typeof proposeAction>[2]) => {
        try {
          await proposeAction(action.userId, action.runId, input);
        } catch (error) {
          console.error('[agent] accept_quote follow-up failed:', error);
        }
      };
      if (tenant) {
        const note = `Hi ${tenant.firstName},\n\nI've arranged for ${cc.name} to look at "${cc.case.title}". They'll contact you directly to agree a time${cc.availability ? ` (they mentioned: ${cc.availability})` : ''}. Please let me know if you have any problems.`;
        await followUp({
          type: 'draft_reply',
          caseId,
          payload: { caseId, body: note },
          rationale: 'Tell the tenant who is coming',
          dedupeKey: `accept-draft:${action.id}`,
        });
        await followUp({
          type: 'send_reply',
          caseId,
          payload: { caseId, body: note },
          rationale: 'Access confirmation for the tenant',
          dedupeKey: `accept-reply:${action.id}`,
        });
      }
      if (!cc.contractorId) {
        await followUp({
          type: 'add_contractor',
          caseId,
          payload: { caseId, caseContractorId: cc.id },
          rationale: `Keep ${cc.name} in your directory for next time`,
          dedupeKey: `accept-add:${action.id}`,
        });
      }
      return { status: 'sent', result: { messageId: sent.messageId, amountGbp: amount } };
    },
  });

  registerExecutor('add_contractor', {
    async execute(action, { payload }) {
      const caseId = str(payload, 'caseId');
      const cc = await loadContractorTarget(action.userId, caseId, str(payload, 'caseContractorId'));
      if (cc.contractorId) return { result: { contractorId: cc.contractorId, existing: true } };
      const created = await prisma.contractor.create({
        data: {
          userId: action.userId,
          name: cc.name,
          phone: cc.phone,
          website: cc.website,
          trades: JSON.stringify(cc.case.trade ? [cc.case.trade] : []),
          areas: JSON.stringify([postcodeDistrict(cc.case.property.postcode)]),
        },
      });
      await prisma.caseContractor.update({ where: { id: cc.id }, data: { contractorId: created.id } });
      return { result: { contractorId: created.id, caseContractorId: cc.id } };
    },
    async undo(action) {
      const result = action.result
        ? (JSON.parse(action.result) as { contractorId?: string; existing?: boolean; caseContractorId?: string })
        : {};
      if (result.contractorId && !result.existing) {
        await prisma.contractor.deleteMany({ where: { id: result.contractorId, userId: action.userId } });
      }
    },
  });
}
