import type { AgentAction } from '@prisma/client';
import prisma from '../db/client.js';
import { DomainError } from '../services/errors.js';
import {
  ACTION_DEFINITIONS,
  type ActionType,
  type ApproveAction,
} from '../../../shared/validation/agent/index.js';
import { getExecutor } from './executors.js';
import { getEffectiveMode } from './policy.js';
import { getServices } from './services.js';
import { getSettings } from './settings.js';
import type { ActionGate, ProposedAction, ProposeInput } from './types.js';

/** Internal bookkeeping keeps running while the agent is paused ("intake still logs"). */
const LOGGING_TYPES: ReadonlySet<ActionType> = new Set([
  'create_case',
  'add_case_note',
  'save_shortlist',
  'record_quote',
]);

function toProposed(row: AgentAction): ProposedAction {
  return {
    id: row.id,
    type: row.type as ActionType,
    status: row.status,
    requiresApproval: row.requiresApproval,
    result: row.result ? (JSON.parse(row.result) as Record<string, unknown>) : undefined,
  };
}

function mergedPayload(row: AgentAction): Record<string, unknown> {
  const base = JSON.parse(row.payload) as Record<string, unknown>;
  const edits = row.editedPayload ? (JSON.parse(row.editedPayload) as Record<string, unknown>) : {};
  return { ...base, ...edits };
}

/**
 * Runs an approved action's executor. Exactly one caller wins the
 * `approved -> sending` claim, so a double click or a retry loop cannot execute
 * the same action twice. Failures never throw: they are recorded on the action
 * (back to the inbox for mail, `failed` otherwise) so the caller sees the row.
 */
async function execute(actionId: string): Promise<AgentAction> {
  const row = await prisma.agentAction.findUniqueOrThrow({ where: { id: actionId } });
  const type = row.type as ActionType;
  const executor = getExecutor(type);
  if (!executor) {
    return prisma.agentAction.update({
      where: { id: actionId },
      data: { status: 'failed', error: `No executor registered for ${type}` },
    });
  }
  // Claim: approved -> sending. Mail executors then rely on this for at-most-once.
  const claim = await prisma.agentAction.updateMany({
    where: { id: actionId, status: 'approved' },
    data: { status: 'sending', error: null },
  });
  if (claim.count !== 1) return prisma.agentAction.findUniqueOrThrow({ where: { id: actionId } });
  const claimed = await prisma.agentAction.findUniqueOrThrow({ where: { id: actionId } });

  try {
    const outcome = await executor.execute(claimed, {
      services: getServices(),
      payload: mergedPayload(claimed),
    });
    return await prisma.agentAction.update({
      where: { id: actionId },
      data: {
        status: outcome.status ?? 'executed',
        result: outcome.result ? JSON.stringify(outcome.result) : null,
        executedAt: new Date(),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const sendsMail = ['send_ack', 'send_reply', 'request_quote', 'accept_quote'].includes(type);
    // A send whose SMTP call may have started stays in `sending` for
    // reconciliation; it must never be auto-resent. Anything else goes back to
    // the inbox (mail) or is marked failed.
    if (error instanceof Error && error.name === 'SendOutcomeUnknownError') {
      return prisma.agentAction.update({ where: { id: actionId }, data: { error: message } });
    }
    return prisma.agentAction.update({
      where: { id: actionId },
      data: sendsMail
        ? { status: 'proposed', requiresApproval: true, error: message }
        : { status: 'failed', error: message },
    });
  }
}

export function createGate(userId: string, runId: string | null): ActionGate {
  return {
    async propose(input: ProposeInput): Promise<ProposedAction> {
      return proposeAction(userId, runId, input);
    },
  };
}

export async function proposeAction(
  userId: string,
  runId: string | null,
  input: ProposeInput
): Promise<ProposedAction> {
  if (input.dedupeKey) {
    const existing = await prisma.agentAction.findUnique({ where: { dedupeKey: input.dedupeKey } });
    if (existing) return toProposed(existing);
  }
  if (input.bypassPause && input.type !== 'notify_landlord') {
    throw new Error('bypassPause is only allowed for notify_landlord');
  }

  const def = ACTION_DEFINITIONS[input.type];
  const [mode, settings] = await Promise.all([
    getEffectiveMode(userId, input.type),
    getSettings(userId),
  ]);
  const held = settings.paused && !input.bypassPause && !LOGGING_TYPES.has(input.type);

  let status = 'proposed';
  let requiresApproval = false;
  let rationale = input.rationale ?? null;
  let rejectionReason: string | null = null;
  if (mode === 'off') {
    status = 'rejected';
    rejectionReason = 'Policy for this action is set to off';
  } else if (held) {
    requiresApproval = true;
    rationale = `${rationale ?? ''} (held because the agent is paused)`.trim();
  } else if (mode === 'approve') {
    requiresApproval = true;
  } else {
    status = 'approved';
  }

  let row: AgentAction;
  try {
    row = await prisma.agentAction.create({
      data: {
        userId,
        runId,
        caseId: input.caseId ?? null,
        type: input.type,
        status,
        riskTier: def.risk,
        requiresApproval,
        payload: JSON.stringify(input.payload),
        rationale,
        rejectionReason,
        messageId: input.messageId ?? null,
        dedupeKey: input.dedupeKey ?? null,
        decidedAt: status === 'approved' || status === 'rejected' ? new Date() : null,
      },
    });
  } catch (error) {
    if (input.dedupeKey) {
      const raced = await prisma.agentAction.findUnique({ where: { dedupeKey: input.dedupeKey } });
      if (raced) return toProposed(raced);
    }
    throw error;
  }

  if (status === 'approved') row = await execute(row.id);
  return toProposed(row);
}

async function loadOwned(userId: string, actionId: string): Promise<AgentAction> {
  const row = await prisma.agentAction.findFirst({ where: { id: actionId, userId } });
  if (!row) throw new DomainError('Action not found', 404, 'NOT_FOUND');
  return row;
}

/** Approve (optionally with edits) and run. Refused while the agent is paused. */
export async function approveAction(
  userId: string,
  actionId: string,
  edits?: ApproveAction['edits']
): Promise<AgentAction> {
  const row = await loadOwned(userId, actionId);
  if (row.status !== 'proposed') {
    throw new DomainError(`Action is ${row.status}, not awaiting approval`, 409, 'NOT_PROPOSED');
  }
  if ((await getSettings(userId)).paused) {
    throw new DomainError('The agent is paused', 409, 'AGENT_PAUSED');
  }
  const mode = await getEffectiveMode(userId, row.type as ActionType);
  if (mode === 'off') throw new DomainError('That action is switched off', 409, 'POLICY_OFF');

  const cleanEdits = edits && Object.keys(edits).length ? edits : undefined;
  const claim = await prisma.agentAction.updateMany({
    where: { id: actionId, userId, status: 'proposed' },
    data: {
      status: 'approved',
      decidedAt: new Date(),
      editedPayload: cleanEdits ? JSON.stringify(cleanEdits) : null,
    },
  });
  if (claim.count !== 1) {
    throw new DomainError('Action was already handled', 409, 'NOT_PROPOSED');
  }
  return execute(actionId);
}

export async function rejectAction(
  userId: string,
  actionId: string,
  reason?: string
): Promise<AgentAction> {
  const row = await loadOwned(userId, actionId);
  if (row.status !== 'proposed') {
    throw new DomainError(`Action is ${row.status}, not awaiting approval`, 409, 'NOT_PROPOSED');
  }
  return prisma.agentAction.update({
    where: { id: actionId },
    data: { status: 'rejected', rejectionReason: reason ?? null, decidedAt: new Date() },
  });
}

export async function undoAction(userId: string, actionId: string): Promise<AgentAction> {
  const row = await loadOwned(userId, actionId);
  const executor = getExecutor(row.type as ActionType);
  if (!executor?.undo || row.status !== 'executed') {
    throw new DomainError('This action cannot be undone', 409, 'NOT_UNDOABLE');
  }
  await executor.undo(row);
  return prisma.agentAction.update({ where: { id: actionId }, data: { status: 'undone' } });
}

/** Failed non-mail action: put it back in the inbox for another go. */
export async function retryAction(userId: string, actionId: string): Promise<AgentAction> {
  const row = await loadOwned(userId, actionId);
  if (row.status !== 'failed') {
    throw new DomainError('Only failed actions can be retried', 409, 'NOT_FAILED');
  }
  return prisma.agentAction.update({
    where: { id: actionId },
    data: { status: 'proposed', requiresApproval: true, error: null },
  });
}
