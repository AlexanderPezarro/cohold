import prisma from '../db/client.js';
import { DomainError } from '../services/errors.js';
import {
  ACTION_DEFINITIONS,
  ACTION_TYPES,
  type ActionType,
  type PolicyMode,
  type PolicyView,
} from '../../../shared/validation/agent/index.js';

/**
 * The definition wins over the stored row, so a tampered or stale row can never
 * make a locked action auto (or give an internal action an approval step).
 */
export function coerceMode(type: ActionType, mode: PolicyMode): PolicyMode {
  const def = ACTION_DEFINITIONS[type];
  if (def.allowed.includes(mode)) return mode;
  return def.locked ? 'approve' : def.defaultMode;
}

/** Creates any missing policy rows with their defaults. Never overwrites. */
export async function seedPolicies(userId: string): Promise<void> {
  const existing = await prisma.actionPolicy.findMany({
    where: { userId },
    select: { actionType: true },
  });
  const have = new Set(existing.map((p) => p.actionType));
  for (const type of ACTION_TYPES) {
    if (have.has(type)) continue;
    const def = ACTION_DEFINITIONS[type];
    try {
      await prisma.actionPolicy.create({
        data: { userId, actionType: type, mode: def.defaultMode, locked: def.locked },
      });
    } catch {
      // Concurrent seed created it first.
    }
  }
}

export async function listPolicies(userId: string): Promise<PolicyView[]> {
  await seedPolicies(userId);
  const rows = await prisma.actionPolicy.findMany({ where: { userId } });
  return ACTION_TYPES.map((type) => {
    const row = rows.find((r) => r.actionType === type)!;
    const def = ACTION_DEFINITIONS[type];
    return {
      actionType: type,
      label: def.label,
      mode: coerceMode(type, row.mode as PolicyMode),
      locked: def.locked,
      risk: def.risk,
    };
  });
}

export async function getEffectiveMode(userId: string, type: ActionType): Promise<PolicyMode> {
  await seedPolicies(userId);
  const row = await prisma.actionPolicy.findUnique({
    where: { userId_actionType: { userId, actionType: type } },
  });
  return coerceMode(type, (row?.mode ?? ACTION_DEFINITIONS[type].defaultMode) as PolicyMode);
}

export async function setPolicy(
  userId: string,
  type: ActionType,
  mode: PolicyMode
): Promise<PolicyView[]> {
  const def = ACTION_DEFINITIONS[type];
  if (!def) throw new DomainError('Unknown action type', 404, 'UNKNOWN_ACTION');
  if (!def.allowed.includes(mode)) {
    if (!def.locked) {
      throw new DomainError(`"${def.label}" cannot be set to ${mode}`, 400, 'POLICY_NOT_ALLOWED');
    }
    throw new DomainError(
      `"${def.label}" involves money or legal terms and always needs your approval`,
      400,
      'POLICY_LOCKED'
    );
  }
  await seedPolicies(userId);
  await prisma.actionPolicy.update({
    where: { userId_actionType: { userId, actionType: type } },
    data: { mode },
  });
  return listPolicies(userId);
}
