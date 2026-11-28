import type { ActionType } from '../../../shared/validation/agent/index.js';

export interface AgentJobRow {
  id: string;
  userId: string;
  type: string;
  payload: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  claimedAt: Date | null;
  runAfter: Date;
  idempotencyKey: string;
  lastError: string | null;
}

export interface ProposeInput {
  type: ActionType;
  caseId?: string | null;
  payload: Record<string, unknown>;
  rationale?: string;
  /** Stable key so a retried job cannot create the same action twice. */
  dedupeKey?: string;
  /** Pre-generated Message-ID for mail actions. */
  messageId?: string;
  /**
   * Emergency landlord alerts only: act even while the agent is paused. Refused
   * for every other action type.
   */
  bypassPause?: boolean;
}

export interface ProposedAction {
  id: string;
  type: ActionType;
  status: string;
  requiresApproval: boolean;
  /** Executor result, e.g. { caseId } for create_case. */
  result?: Record<string, unknown>;
}

/** The only thing a workflow can use to cause a side effect. */
export interface ActionGate {
  propose(input: ProposeInput): Promise<ProposedAction>;
}

export interface WorkflowContext {
  userId: string;
  job: AgentJobRow;
  runId: string;
  gate: ActionGate;
  log: RunLogger;
  services: import('./services.js').AgentServices;
}

export interface Workflow {
  name: string;
  /** Job types this workflow handles. */
  triggers: string[];
  run(ctx: WorkflowContext): Promise<void>;
  /**
   * Called on every failed attempt (and on non-retryable failure), after the
   * run is recorded as failed. Used for the emergency safety net. Must be
   * idempotent - it can fire on each retry.
   */
  onFailure?(ctx: Omit<WorkflowContext, 'log'>, error: unknown): Promise<void>;
}

export interface UsageRecord {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costGbp: number;
}

export interface RunLogger {
  step(name: string, detail?: Record<string, unknown>): Promise<void>;
  addUsage(step: string, usage: UsageRecord): Promise<void>;
  addCost(step: string, costGbp: number): Promise<void>;
}

/** Thrown by anything that knows a retry will not help. */
export class NonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableError';
  }
}

/** Marks a run as needing the landlord's attention without failing the job. */
export class NeedsAttentionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NeedsAttentionError';
  }
}
