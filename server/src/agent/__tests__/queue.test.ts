import { describe, it, expect, beforeEach } from '@jest/globals';
import prisma from '../../db/client.js';
import {
  backoffMs,
  claimNextJob,
  completeJob,
  enqueueJob,
  failJob,
  reclaimStaleJobs,
  retryDeadJob,
} from '../queue.js';
import { createUser, resetAgentTables } from './helpers.js';

describe('agent job queue', () => {
  let userId: string;
  beforeEach(async () => {
    await resetAgentTables();
    userId = (await createUser()).id;
  });

  const enqueue = (key = 'k1', runAfter?: Date) =>
    enqueueJob({ userId, type: 'email.received', payload: { a: 1 }, idempotencyKey: key, runAfter });

  it('is idempotent on the idempotency key', async () => {
    const first = await enqueue();
    const second = await enqueue();
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(await prisma.agentJob.count()).toBe(1);
  });

  it('claims a job once, counting the attempt and setting the lease', async () => {
    await enqueue();
    const claimed = await claimNextJob();
    expect(claimed?.status).toBe('claimed');
    expect(claimed?.attempts).toBe(1);
    expect(claimed?.claimedAt).toBeInstanceOf(Date);
    expect(await claimNextJob()).toBeNull();
  });

  it('does not claim jobs scheduled for the future', async () => {
    await enqueue('later', new Date(Date.now() + 60_000));
    expect(await claimNextJob()).toBeNull();
  });

  it('reclaims jobs whose lease is older than 10 minutes', async () => {
    await enqueue();
    const claimed = await claimNextJob();
    const later = new Date(claimed!.claimedAt!.getTime() + 11 * 60_000);
    expect(await reclaimStaleJobs(new Date(claimed!.claimedAt!.getTime() + 5 * 60_000))).toBe(0);
    expect(await reclaimStaleJobs(later)).toBe(1);
    const again = await claimNextJob(later);
    expect(again?.id).toBe(claimed!.id);
    expect(again?.attempts).toBe(2);
  });

  it('kills a stale job that has used all attempts', async () => {
    const { job } = await enqueue();
    await prisma.agentJob.update({
      where: { id: job.id },
      data: { status: 'claimed', attempts: 3, claimedAt: new Date(Date.now() - 20 * 60_000) },
    });
    await reclaimStaleJobs();
    expect((await prisma.agentJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('dead');
  });

  it('retries with backoff up to 3 attempts, then goes dead', async () => {
    await enqueue();
    const t0 = new Date('2026-12-01T10:00:00Z');
    let job = (await claimNextJob(t0))!;
    expect(await failJob(job, new Error('x'), true, t0)).toBe('failed');
    const row = await prisma.agentJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(row.runAfter.getTime()).toBe(t0.getTime() + backoffMs(1));
    expect(await claimNextJob(t0)).toBeNull();

    job = (await claimNextJob(new Date(t0.getTime() + 60_000)))!;
    expect(job.attempts).toBe(2);
    await failJob(job, new Error('x'), true, t0);
    job = (await claimNextJob(new Date(t0.getTime() + 3_600_000)))!;
    expect(job.attempts).toBe(3);
    expect(await failJob(job, new Error('final'), true, t0)).toBe('dead');
    expect((await prisma.agentJob.findUniqueOrThrow({ where: { id: job.id } })).lastError).toBe('final');
  });

  it('backoff grows', () => {
    expect(backoffMs(1)).toBeLessThan(backoffMs(2));
    expect(backoffMs(2)).toBeLessThan(backoffMs(3));
  });

  it('non-retryable failures go straight to dead and can be retried by the owner only', async () => {
    await enqueue();
    const job = (await claimNextJob())!;
    expect(await failJob(job, new Error('bad'), false)).toBe('dead');
    const other = await createUser('other@example.com');
    expect(await retryDeadJob(other.id, job.id)).toBe(false);
    expect(await retryDeadJob(userId, job.id)).toBe(true);
    const row = await prisma.agentJob.findUniqueOrThrow({ where: { id: job.id } });
    expect([row.status, row.attempts]).toEqual(['pending', 0]);
  });

  it('completeJob marks done', async () => {
    await enqueue();
    const job = (await claimNextJob())!;
    await completeJob(job.id);
    expect((await prisma.agentJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('done');
  });
});
