import prisma from '../db/client.js';
import type { AgentJobRow } from './types.js';

export const LEASE_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 30_000;

export function backoffMs(attempts: number): number {
  return BASE_BACKOFF_MS * 4 ** Math.max(0, attempts - 1);
}

export interface EnqueueInput {
  userId: string;
  type: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  runAfter?: Date;
}

/** Inserts a job, or returns the existing one with the same idempotency key. */
export async function enqueueJob(
  input: EnqueueInput
): Promise<{ job: AgentJobRow; created: boolean }> {
  const existing = await prisma.agentJob.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existing) return { job: existing, created: false };
  try {
    const job = await prisma.agentJob.create({
      data: {
        userId: input.userId,
        type: input.type,
        payload: JSON.stringify(input.payload),
        idempotencyKey: input.idempotencyKey,
        runAfter: input.runAfter ?? new Date(),
        maxAttempts: MAX_ATTEMPTS,
      },
    });
    return { job, created: true };
  } catch (error) {
    // Lost a race against a concurrent enqueue with the same key.
    const raced = await prisma.agentJob.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (raced) return { job: raced, created: false };
    throw error;
  }
}

/**
 * Jobs whose lease expired were abandoned by a crashed worker. They go back to
 * the queue (the attempt was already counted when claimed) or die if they have
 * used all their attempts.
 */
export async function reclaimStaleJobs(now = new Date(), leaseMs = LEASE_MS): Promise<number> {
  const cutoff = new Date(now.getTime() - leaseMs);
  const stale = await prisma.agentJob.findMany({
    where: { status: 'claimed', claimedAt: { lt: cutoff } },
  });
  for (const job of stale) {
    const exhausted = job.attempts >= job.maxAttempts;
    await prisma.agentJob.updateMany({
      // Re-check status so a worker that finished meanwhile is not clobbered.
      where: { id: job.id, status: 'claimed', claimedAt: { lt: cutoff } },
      data: exhausted
        ? { status: 'dead', claimedAt: null, lastError: 'Lease expired after final attempt' }
        : {
            status: 'pending',
            claimedAt: null,
            runAfter: now,
            lastError: 'Lease expired; reclaimed',
          },
    });
  }
  return stale.length;
}

/** Atomically claims the next runnable job, or returns null. */
export async function claimNextJob(now = new Date()): Promise<AgentJobRow | null> {
  await reclaimStaleJobs(now);
  const candidates = await prisma.agentJob.findMany({
    where: { status: { in: ['pending', 'failed'] }, runAfter: { lte: now } },
    orderBy: { runAfter: 'asc' },
    take: 5,
  });
  for (const candidate of candidates) {
    const claimed = await prisma.agentJob.updateMany({
      where: { id: candidate.id, status: candidate.status },
      data: { status: 'claimed', claimedAt: now, attempts: { increment: 1 } },
    });
    if (claimed.count === 1) {
      return prisma.agentJob.findUniqueOrThrow({ where: { id: candidate.id } });
    }
  }
  return null;
}

export async function completeJob(jobId: string): Promise<void> {
  await prisma.agentJob.update({
    where: { id: jobId },
    data: { status: 'done', claimedAt: null, lastError: null },
  });
}

/**
 * Records a failed attempt. Retryable failures are rescheduled with backoff
 * until attempts run out; everything else goes straight to `dead`.
 */
export async function failJob(
  job: AgentJobRow,
  error: unknown,
  retryable: boolean,
  now = new Date()
): Promise<'failed' | 'dead'> {
  const message = error instanceof Error ? error.message : String(error);
  if (!retryable || job.attempts >= job.maxAttempts) {
    await prisma.agentJob.update({
      where: { id: job.id },
      data: { status: 'dead', claimedAt: null, lastError: message },
    });
    return 'dead';
  }
  await prisma.agentJob.update({
    where: { id: job.id },
    data: {
      status: 'failed',
      claimedAt: null,
      lastError: message,
      runAfter: new Date(now.getTime() + backoffMs(job.attempts)),
    },
  });
  return 'failed';
}

/** Retry a dead job from the Activity tab. */
export async function retryDeadJob(userId: string, jobId: string): Promise<boolean> {
  const res = await prisma.agentJob.updateMany({
    where: { id: jobId, userId, status: 'dead' },
    data: { status: 'pending', attempts: 0, runAfter: new Date(), claimedAt: null },
  });
  return res.count === 1;
}
