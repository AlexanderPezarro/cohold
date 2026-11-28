import type { AgentAction } from '@prisma/client';
import type { ActionType } from '../../../shared/validation/agent/index.js';
import type { AgentServices } from './services.js';

export interface ExecutorOutcome {
  /** Terminal status; defaults to "executed". Mail executors return "sent". */
  status?: 'executed' | 'sent';
  result?: Record<string, unknown>;
}

export interface ExecutorContext {
  services: AgentServices;
  /** Payload with the landlord's edits applied. */
  payload: Record<string, unknown>;
}

export interface Executor {
  execute(action: AgentAction, ctx: ExecutorContext): Promise<ExecutorOutcome>;
  /** Present only for actions that can be undone (sent mail cannot). */
  undo?(action: AgentAction): Promise<void>;
}

const executors = new Map<ActionType, Executor>();

/**
 * Executors are the only code that performs side effects, and only the gate
 * invokes them. Workflows never import this module.
 */
export function registerExecutor(type: ActionType, executor: Executor): void {
  executors.set(type, executor);
}

export function getExecutor(type: ActionType): Executor | undefined {
  return executors.get(type);
}
