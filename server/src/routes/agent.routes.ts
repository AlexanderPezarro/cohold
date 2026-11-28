import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AgentAction, Case, CaseContractor, CaseMessage, Contractor } from '@prisma/client';
import prisma from '../db/client.js';
import { requireAuth } from '../middleware/auth.js';
import { requireWrite } from '../middleware/permissions.js';
import { DomainError } from '../services/errors.js';
import { tenantScope } from '../services/scoping.js';
import {
  ACTION_DEFINITIONS,
  ActionTypeSchema,
  ApproveActionSchema,
  ConnectImapSchema,
  CreateContractorSchema,
  RejectActionSchema,
  UpdateAgentSettingsSchema,
  UpdateCaseSchema,
  UpdateContractorSchema,
  UpdatePolicySchema,
  type ActionType,
} from '../../../shared/validation/agent/index.js';
import { approveAction, rejectAction, retryAction, undoAction } from '../agent/gate.js';
import { getExecutor } from '../agent/executors.js';
import { budgetState } from '../agent/contractors/budget.js';
import { accountConfig, splitCredentials } from '../agent/mail/credentials.js';
import { enqueueJob, retryDeadJob } from '../agent/queue.js';
import { getServices } from '../agent/services.js';
import { getSettings, updateSettings } from '../agent/settings.js';
import { listPolicies, setPolicy } from '../agent/policy.js';

const router = Router();
router.use(requireAuth);

const idParam = z.string().uuid();

type Handler = (req: Request, res: Response) => Promise<unknown>;

/** Maps DomainError to its status and everything else to a logged 500. */
function handle(fn: Handler) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof DomainError) {
        res.status(error.statusCode).json({ success: false, error: error.message, code: error.errorCode });
        return;
      }
      console.error('Agent route error:', error);
      res.status(500).json({ success: false, error: 'An error occurred' });
    }
  };
}

function bad(res: Response, message: string, status = 400) {
  return res.status(status).json({ success: false, error: message });
}

function validId(req: Request, res: Response, name = 'id'): string | null {
  const parsed = idParam.safeParse(req.params[name]);
  if (!parsed.success) {
    bad(res, 'Invalid ID format');
    return null;
  }
  return parsed.data;
}

function parseJson<T>(text: string | null, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------- status

router.get(
  '/status',
  handle(async (req, res) => {
    const userId = req.user!.id;
    const now = getServices().now();
    const [settings, integration, pending, budget] = await Promise.all([
      getSettings(userId),
      prisma.integration.findUnique({ where: { userId_type: { userId, type: 'imap' } } }),
      prisma.agentAction.count({ where: { userId, status: 'proposed', requiresApproval: true } }),
      budgetState(userId, now),
    ]);
    return res.json({
      success: true,
      settings,
      pendingApprovals: pending,
      budget,
      llmConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
      placesConfigured: Boolean(process.env.GOOGLE_PLACES_API_KEY),
      integration: integrationView(integration),
    });
  })
);

// ---------------------------------------------------------- integration

function integrationView(row: Awaited<ReturnType<typeof prisma.integration.findFirst>>) {
  if (!row) return { connected: false };
  const config = parseJson<Record<string, unknown>>(row.config, {});
  return {
    connected: true,
    status: row.status,
    lastError: row.lastError,
    lastSyncAt: row.lastSyncAt,
    imapHost: config.imapHost,
    smtpHost: config.smtpHost,
    fromAddress: config.fromAddress,
    fromName: config.fromName ?? null,
  };
}

router.get(
  '/integration',
  handle(async (req, res) => {
    const row = await prisma.integration.findUnique({
      where: { userId_type: { userId: req.user!.id, type: 'imap' } },
    });
    return res.json({ success: true, integration: integrationView(row) });
  })
);

function testableAccount(input: z.infer<typeof ConnectImapSchema>) {
  const { config, encryptedCredentials } = splitCredentials(input);
  return { config, encryptedCredentials, account: accountConfig(config, encryptedCredentials) };
}

router.post(
  '/integration/test',
  requireWrite,
  handle(async (req, res) => {
    const parsed = ConnectImapSchema.safeParse(req.body);
    if (!parsed.success) return bad(res, parsed.error.issues[0].message);
    const { account } = testableAccount(parsed.data);
    const provider = getServices().mail.forAccount(account);
    try {
      const test = await provider.testConnection();
      return res.json({ success: true, test });
    } finally {
      await provider.close().catch(() => undefined);
    }
  })
);

router.put(
  '/integration',
  requireWrite,
  handle(async (req, res) => {
    const parsed = ConnectImapSchema.safeParse(req.body);
    if (!parsed.success) return bad(res, parsed.error.issues[0].message);
    const { config, encryptedCredentials, account } = testableAccount(parsed.data);
    const provider = getServices().mail.forAccount(account);
    let test;
    try {
      test = await provider.testConnection();
    } finally {
      await provider.close().catch(() => undefined);
    }
    if (!test.imap.ok || !test.smtp.ok) {
      return res.status(400).json({ success: false, error: 'Connection test failed', test });
    }
    const userId = req.user!.id;
    const row = await prisma.integration.upsert({
      where: { userId_type: { userId, type: 'imap' } },
      create: { userId, type: 'imap', config: JSON.stringify(config), encryptedCredentials },
      // New credentials re-baseline the mailbox so old mail is never ingested.
      update: {
        config: JSON.stringify(config),
        encryptedCredentials,
        status: 'active',
        lastError: null,
        lastUid: null,
        uidValidity: null,
      },
    });
    return res.json({ success: true, integration: integrationView(row), test });
  })
);

router.delete(
  '/integration',
  requireWrite,
  handle(async (req, res) => {
    await prisma.integration.deleteMany({ where: { userId: req.user!.id, type: 'imap' } });
    return res.json({ success: true });
  })
);

// ------------------------------------------------------------- settings

router.get(
  '/settings',
  handle(async (req, res) => res.json({ success: true, settings: await getSettings(req.user!.id) }))
);

router.patch(
  '/settings',
  requireWrite,
  handle(async (req, res) => {
    const parsed = UpdateAgentSettingsSchema.safeParse(req.body);
    if (!parsed.success) return bad(res, parsed.error.issues[0].message);
    return res.json({ success: true, settings: await updateSettings(req.user!.id, parsed.data) });
  })
);

// ------------------------------------------------------------- policies

router.get(
  '/policies',
  handle(async (req, res) => res.json({ success: true, policies: await listPolicies(req.user!.id) }))
);

router.put(
  '/policies/:actionType',
  requireWrite,
  handle(async (req, res) => {
    const type = ActionTypeSchema.safeParse(req.params.actionType);
    if (!type.success) return bad(res, 'Unknown action type', 404);
    const body = UpdatePolicySchema.safeParse(req.body);
    if (!body.success) return bad(res, body.error.issues[0].message);
    return res.json({ success: true, policies: await setPolicy(req.user!.id, type.data, body.data.mode) });
  })
);

// -------------------------------------------------------------- actions

const ACTIVITY_STATUSES = ['executed', 'sent', 'failed', 'undone', 'rejected', 'sending'];

async function recipientFor(action: AgentAction, theCase: (Case & { tenant: { email: string } | null }) | null) {
  const type = action.type as ActionType;
  if (['send_ack', 'send_reply', 'draft_reply'].includes(type)) return theCase?.tenant?.email ?? null;
  if (type === 'request_quote' || type === 'accept_quote') {
    const payload = parseJson<{ caseContractorId?: string }>(action.payload, {});
    if (!payload.caseContractorId) return null;
    const cc = await prisma.caseContractor.findFirst({
      where: { id: payload.caseContractorId, case: { userId: action.userId } },
      include: { contractor: true },
    });
    return cc?.contractor?.email ?? cc?.email ?? null;
  }
  return null;
}

async function serializeAction(action: AgentAction) {
  const theCase = action.caseId
    ? await prisma.case.findFirst({
        where: { id: action.caseId, userId: action.userId },
        include: { tenant: { select: { email: true } } },
      })
    : null;
  const payload = parseJson<Record<string, unknown>>(action.payload, {});
  const edited = parseJson<Record<string, unknown>>(action.editedPayload, {});
  const def = ACTION_DEFINITIONS[action.type as ActionType];
  const urgency = theCase?.urgency ?? (typeof payload.urgency === 'string' ? payload.urgency : 'routine');
  return {
    id: action.id,
    type: action.type,
    label: def?.label ?? action.type,
    status: action.status,
    riskTier: action.riskTier,
    requiresApproval: action.requiresApproval,
    rationale: action.rationale,
    error: action.error,
    rejectionReason: action.rejectionReason,
    payload: { ...payload, ...edited },
    edited: Object.keys(edited).length > 0,
    result: parseJson<Record<string, unknown> | null>(action.result, null),
    recipient: await recipientFor(action, theCase),
    caseId: action.caseId,
    caseTitle: theCase?.title ?? null,
    urgency,
    runId: action.runId,
    undoable: action.status === 'executed' && Boolean(getExecutor(action.type as ActionType)?.undo),
    createdAt: action.createdAt,
    decidedAt: action.decidedAt,
    executedAt: action.executedAt,
  };
}

const URGENCY_RANK: Record<string, number> = { emergency: 0, urgent: 1, routine: 2 };

router.get(
  '/actions',
  handle(async (req, res) => {
    const userId = req.user!.id;
    const view = req.query.view === 'activity' ? 'activity' : 'inbox';
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const caseId = typeof req.query.caseId === 'string' ? req.query.caseId : undefined;
    const rows = await prisma.agentAction.findMany({
      where:
        view === 'inbox'
          ? { userId, status: 'proposed', requiresApproval: true, ...(caseId ? { caseId } : {}) }
          : { userId, status: { in: ACTIVITY_STATUSES }, ...(caseId ? { caseId } : {}) },
      orderBy: { createdAt: view === 'inbox' ? 'asc' : 'desc' },
      take: limit,
    });
    const actions = await Promise.all(rows.map(serializeAction));
    if (view === 'inbox') {
      // Emergencies first, then oldest first.
      actions.sort(
        (a, b) =>
          (URGENCY_RANK[a.urgency] ?? 2) - (URGENCY_RANK[b.urgency] ?? 2) ||
          a.createdAt.getTime() - b.createdAt.getTime()
      );
    }
    return res.json({ success: true, actions });
  })
);

async function ownedAction(req: Request, res: Response) {
  const id = validId(req, res);
  if (!id) return null;
  const row = await prisma.agentAction.findFirst({ where: { id, userId: req.user!.id } });
  if (!row) {
    bad(res, 'Action not found', 404);
    return null;
  }
  return row;
}

router.get(
  '/actions/:id',
  handle(async (req, res) => {
    const row = await ownedAction(req, res);
    if (!row) return;
    const run = row.runId
      ? await prisma.agentRun.findFirst({ where: { id: row.runId, userId: req.user!.id } })
      : null;
    return res.json({
      success: true,
      action: await serializeAction(row),
      run: run && {
        id: run.id,
        workflow: run.workflow,
        status: run.status,
        steps: parseJson(run.steps, []),
        costGbp: run.costGbp,
        error: run.error,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
      },
    });
  })
);

router.post(
  '/actions/:id/approve',
  requireWrite,
  handle(async (req, res) => {
    const row = await ownedAction(req, res);
    if (!row) return;
    const body = ApproveActionSchema.safeParse(req.body ?? {});
    if (!body.success) return bad(res, body.error.issues[0].message);
    const updated = await approveAction(req.user!.id, row.id, body.data.edits);
    return res.json({ success: true, action: await serializeAction(updated) });
  })
);

router.post(
  '/actions/:id/reject',
  requireWrite,
  handle(async (req, res) => {
    const row = await ownedAction(req, res);
    if (!row) return;
    const body = RejectActionSchema.safeParse(req.body ?? {});
    if (!body.success) return bad(res, body.error.issues[0].message);
    const updated = await rejectAction(req.user!.id, row.id, body.data.reason);
    return res.json({ success: true, action: await serializeAction(updated) });
  })
);

router.post(
  '/actions/:id/undo',
  requireWrite,
  handle(async (req, res) => {
    const row = await ownedAction(req, res);
    if (!row) return;
    return res.json({ success: true, action: await serializeAction(await undoAction(req.user!.id, row.id)) });
  })
);

router.post(
  '/actions/:id/retry',
  requireWrite,
  handle(async (req, res) => {
    const row = await ownedAction(req, res);
    if (!row) return;
    return res.json({ success: true, action: await serializeAction(await retryAction(req.user!.id, row.id)) });
  })
);

// ----------------------------------------------------------------- jobs

router.get(
  '/jobs',
  handle(async (req, res) => {
    const status = req.query.status === 'all' ? undefined : 'dead';
    const jobs = await prisma.agentJob.findMany({
      where: { userId: req.user!.id, ...(status ? { status } : {}) },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    });
    return res.json({
      success: true,
      jobs: jobs.map((j) => ({
        id: j.id,
        type: j.type,
        status: j.status,
        attempts: j.attempts,
        lastError: j.lastError,
        createdAt: j.createdAt,
        updatedAt: j.updatedAt,
      })),
    });
  })
);

router.post(
  '/jobs/:id/retry',
  requireWrite,
  handle(async (req, res) => {
    const id = validId(req, res);
    if (!id) return;
    const ok = await retryDeadJob(req.user!.id, id);
    if (!ok) return bad(res, 'Only dead jobs can be retried', 409);
    return res.json({ success: true });
  })
);

router.get(
  '/runs/:id',
  handle(async (req, res) => {
    const id = validId(req, res);
    if (!id) return;
    const run = await prisma.agentRun.findFirst({ where: { id, userId: req.user!.id } });
    if (!run) return bad(res, 'Run not found', 404);
    return res.json({
      success: true,
      run: { ...run, steps: parseJson(run.steps, []) },
    });
  })
);

// ---------------------------------------------------------------- cases

function serializeCase(
  c: Case & { property?: { name: string } | null; tenant?: { firstName: string; lastName: string } | null }
) {
  return {
    id: c.id,
    title: c.title,
    summary: c.summary,
    category: c.category,
    urgency: c.urgency,
    trade: c.trade,
    status: c.status,
    confidence: c.confidence,
    needsAttention: c.needsAttention,
    propertyId: c.propertyId,
    propertyName: c.property?.name ?? null,
    tenantId: c.tenantId,
    tenantName: c.tenant ? `${c.tenant.firstName} ${c.tenant.lastName}` : null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    resolvedAt: c.resolvedAt,
  };
}

function serializeMessage(m: CaseMessage) {
  return {
    id: m.id,
    kind: m.kind,
    fromAddress: m.fromAddress,
    toAddress: m.toAddress,
    subject: m.subject,
    body: m.body,
    attachments: parseJson(m.attachments, []),
    createdAt: m.createdAt,
  };
}

function serializeCaseContractor(cc: CaseContractor & { contractor: Contractor | null }) {
  return {
    id: cc.id,
    contractorId: cc.contractorId,
    source: cc.source,
    name: cc.name,
    phone: cc.phone,
    hasEmail: Boolean(cc.contractor?.email ?? cc.email),
    website: cc.website,
    verified: cc.verified,
    flags: parseJson<string[]>(cc.flags, []),
    rank: cc.rank,
    status: cc.status,
    quotedAmount: cc.quotedAmount,
    availability: cc.availability,
    cost: cc.cost,
  };
}

router.get(
  '/cases',
  handle(async (req, res) => {
    const userId = req.user!.id;
    const where: Record<string, unknown> = { userId };
    if (typeof req.query.status === 'string' && req.query.status !== 'all') where.status = req.query.status;
    else if (req.query.status !== 'all') where.status = { not: 'resolved' };
    if (typeof req.query.propertyId === 'string') where.propertyId = req.query.propertyId;
    if (typeof req.query.tenantId === 'string') where.tenantId = req.query.tenantId;
    const rows = await prisma.case.findMany({
      where,
      include: { property: { select: { name: true } }, tenant: { select: { firstName: true, lastName: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    const cases = rows.map(serializeCase);
    cases.sort((a, b) => (URGENCY_RANK[a.urgency] ?? 2) - (URGENCY_RANK[b.urgency] ?? 2));
    return res.json({ success: true, cases });
  })
);

router.get(
  '/cases/:id',
  handle(async (req, res) => {
    const id = validId(req, res);
    if (!id) return;
    const c = await prisma.case.findFirst({
      where: { id, userId: req.user!.id },
      include: {
        property: { select: { name: true } },
        tenant: { select: { firstName: true, lastName: true } },
        messages: { orderBy: { createdAt: 'asc' } },
        contractors: { orderBy: { rank: 'asc' }, include: { contractor: true } },
        actions: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!c) return bad(res, 'Case not found', 404);
    return res.json({
      success: true,
      case: serializeCase(c),
      messages: c.messages.map(serializeMessage),
      contractors: c.contractors.map(serializeCaseContractor),
      actions: await Promise.all(c.actions.map(serializeAction)),
    });
  })
);

router.patch(
  '/cases/:id',
  requireWrite,
  handle(async (req, res) => {
    const id = validId(req, res);
    if (!id) return;
    const body = UpdateCaseSchema.safeParse(req.body);
    if (!body.success) return bad(res, body.error.issues[0].message);
    const existing = await prisma.case.findFirst({ where: { id, userId: req.user!.id } });
    if (!existing) return bad(res, 'Case not found', 404);
    const { status, note } = body.data;
    if (note) {
      await prisma.caseMessage.create({ data: { caseId: id, kind: 'note', body: note } });
    }
    const updated = await prisma.case.update({
      where: { id },
      data: {
        ...(status
          ? { status, resolvedAt: status === 'resolved' ? new Date() : null, needsAttention: false }
          : {}),
        updatedAt: new Date(),
      },
    });
    return res.json({ success: true, case: serializeCase(updated) });
  })
);

router.post(
  '/cases/:id/source',
  requireWrite,
  handle(async (req, res) => {
    const id = validId(req, res);
    if (!id) return;
    const existing = await prisma.case.findFirst({ where: { id, userId: req.user!.id } });
    if (!existing) return bad(res, 'Case not found', 404);
    const { job } = await enqueueJob({
      userId: req.user!.id,
      type: 'case.source_contractors',
      payload: { caseId: id },
      idempotencyKey: `source:${id}:manual:${Date.now()}`,
    });
    return res.json({ success: true, jobId: job.id });
  })
);

// ---------------------------------------------------------- contractors

function serializeContractor(c: Contractor) {
  return {
    id: c.id,
    name: c.name,
    trades: parseJson<string[]>(c.trades, []),
    phone: c.phone,
    email: c.email,
    website: c.website,
    areas: parseJson<string[]>(c.areas, []),
    gasSafeNumber: c.gasSafeNumber,
    niceicNumber: c.niceicNumber,
    rateNotes: c.rateNotes,
    preferred: c.preferred,
    rating: c.rating,
  };
}

function contractorData(input: Record<string, unknown>) {
  const { trades, areas, ...rest } = input as { trades?: string[]; areas?: string[] };
  return {
    ...rest,
    ...(trades ? { trades: JSON.stringify(trades) } : {}),
    ...(areas ? { areas: JSON.stringify(areas) } : {}),
  };
}

router.get(
  '/contractors',
  handle(async (req, res) => {
    const rows = await prisma.contractor.findMany({
      where: { userId: req.user!.id },
      orderBy: [{ preferred: 'desc' }, { name: 'asc' }],
    });
    return res.json({ success: true, contractors: rows.map(serializeContractor) });
  })
);

router.post(
  '/contractors',
  requireWrite,
  handle(async (req, res) => {
    const body = CreateContractorSchema.safeParse(req.body);
    if (!body.success) return bad(res, body.error.issues[0].message);
    const row = await prisma.contractor.create({
      data: { userId: req.user!.id, ...(contractorData(body.data) as { name: string }) },
    });
    return res.status(201).json({ success: true, contractor: serializeContractor(row) });
  })
);

router.patch(
  '/contractors/:id',
  requireWrite,
  handle(async (req, res) => {
    const id = validId(req, res);
    if (!id) return;
    const body = UpdateContractorSchema.safeParse(req.body);
    if (!body.success) return bad(res, body.error.issues[0].message);
    const existing = await prisma.contractor.findFirst({ where: { id, userId: req.user!.id } });
    if (!existing) return bad(res, 'Contractor not found', 404);
    const row = await prisma.contractor.update({ where: { id }, data: contractorData(body.data) });
    return res.json({ success: true, contractor: serializeContractor(row) });
  })
);

router.delete(
  '/contractors/:id',
  requireWrite,
  handle(async (req, res) => {
    const id = validId(req, res);
    if (!id) return;
    const result = await prisma.contractor.deleteMany({ where: { id, userId: req.user!.id } });
    if (!result.count) return bad(res, 'Contractor not found', 404);
    return res.json({ success: true });
  })
);

// ------------------------------------------------------- tenant aliases

const AliasSchema = z.object({ email: z.string().email().max(255) });

async function scopedTenant(req: Request, res: Response) {
  const id = validId(req, res, 'tenantId');
  if (!id) return null;
  const tenant = await prisma.tenant.findFirst({ where: { id, ...tenantScope(req.user!) } });
  if (!tenant) {
    bad(res, 'Tenant not found', 404);
    return null;
  }
  return tenant;
}

router.get(
  '/tenants/:tenantId/aliases',
  handle(async (req, res) => {
    const tenant = await scopedTenant(req, res);
    if (!tenant) return;
    const aliases = await prisma.tenantEmailAlias.findMany({ where: { tenantId: tenant.id } });
    return res.json({ success: true, aliases: aliases.map((a) => ({ id: a.id, email: a.email })) });
  })
);

router.post(
  '/tenants/:tenantId/aliases',
  requireWrite,
  handle(async (req, res) => {
    const tenant = await scopedTenant(req, res);
    if (!tenant) return;
    const body = AliasSchema.safeParse(req.body);
    if (!body.success) return bad(res, body.error.issues[0].message);
    const email = body.data.email.toLowerCase();
    const exists = await prisma.tenantEmailAlias.findFirst({ where: { tenantId: tenant.id, email } });
    if (exists) return bad(res, 'Alias already exists', 409);
    const alias = await prisma.tenantEmailAlias.create({ data: { tenantId: tenant.id, email } });
    return res.status(201).json({ success: true, alias: { id: alias.id, email: alias.email } });
  })
);

router.delete(
  '/tenants/:tenantId/aliases/:aliasId',
  requireWrite,
  handle(async (req, res) => {
    const tenant = await scopedTenant(req, res);
    if (!tenant) return;
    const aliasId = validId(req, res, 'aliasId');
    if (!aliasId) return;
    const result = await prisma.tenantEmailAlias.deleteMany({ where: { id: aliasId, tenantId: tenant.id } });
    if (!result.count) return bad(res, 'Alias not found', 404);
    return res.json({ success: true });
  })
);

export default router;
