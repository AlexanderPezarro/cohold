import { Anthropic } from './sdkErrors.js';
import { createGate } from './gate.js';
import { claimNextJob, completeJob, failJob } from './queue.js';
import { workflowForTrigger } from './registry.js';
import { createRunLogger, finishRun, startRun } from './runs.js';
import { getServices } from './services.js';
import { NeedsAttentionError, NonRetryableError } from './types.js';
import type { AgentJobRow } from './types.js';

/** 429, 5xx, timeouts and connection problems are worth retrying; 400/401/403/404 are not. */
export function isRetryable(error: unknown): boolean {
  if (error instanceof NonRetryableError) return false;
  if (error instanceof Anthropic.APIError) {
    const status = error.status;
    if (status === undefined) return true; // connection error / timeout
    return status === 408 || status === 409 || status === 429 || status >= 500;
  }
  return true;
}

/** Runs one claimed job to a terminal state for this attempt. */
export async function processJob(job: AgentJobRow): Promise<'done' | 'failed' | 'dead'> {
  const workflow = workflowForTrigger(job.type);
  if (!workflow) {
    await failJob(job, new Error(`No workflow handles ${job.type}`), false);
    return 'dead';
  }
  const run = await startRun(job.userId, workflow.name, job.id);
  const log = createRunLogger(run.id);
  const base = {
    userId: job.userId,
    job,
    runId: run.id,
    gate: createGate(job.userId, run.id),
    services: getServices(),
  };
  const runOnFailure = async (error: unknown) => {
    if (!workflow.onFailure) return;
    try {
      await workflow.onFailure(base, error);
    } catch (hookError) {
      console.error('[agent] onFailure hook failed:', hookError);
    }
  };
  try {
    await workflow.run({ ...base, log });
    await finishRun(run.id, 'succeeded');
    await completeJob(job.id);
    return 'done';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof NeedsAttentionError) {
      // Flagged for the landlord; the job is finished. The safety net still gets
      // its chance (an unclassifiable emergency email must still alert).
      await finishRun(run.id, 'needs_attention', message);
      await runOnFailure(error);
      await completeJob(job.id);
      return 'done';
    }
    await finishRun(run.id, 'failed', message);
    await runOnFailure(error);
    return failJob(job, error, isRetryable(error));
  }
}

/** Claims and processes at most one job. Returns false when the queue is empty. */
export async function runOnce(now = new Date()): Promise<boolean> {
  const job = await claimNextJob(now);
  if (!job) return false;
  await processJob(job);
  return true;
}

export interface Worker {
  stop(): Promise<void>;
}

/** Polling worker; `onTick` lets the mail watcher share the same loop. */
export function startWorker(options: { intervalMs?: number; onTick?: () => Promise<void> } = {}): Worker {
  const intervalMs = options.intervalMs ?? 5000;
  let stopped = false;
  let inFlight: Promise<void> = Promise.resolve();

  const tick = async () => {
    try {
      if (options.onTick) await options.onTick();
      while (!stopped && (await runOnce())) {
        /* drain */
      }
    } catch (error) {
      console.error('[agent] worker tick failed:', error);
    }
  };
  const timer = setInterval(() => {
    inFlight = inFlight.then(tick);
  }, intervalMs);
  timer.unref?.();
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await inFlight;
    },
  };
}

