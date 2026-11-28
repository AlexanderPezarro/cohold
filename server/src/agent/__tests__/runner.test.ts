import { describe, it, expect, beforeEach } from '@jest/globals';
import Anthropic from '@anthropic-ai/sdk';
import prisma from '../../db/client.js';
import { enqueueJob } from '../queue.js';
import { clearWorkflows, registerWorkflow } from '../registry.js';
import { isRetryable, runOnce } from '../runner.js';
import { NeedsAttentionError, NonRetryableError } from '../types.js';
import { createUser, installServices, resetAgentTables } from './helpers.js';

describe('agent runner', () => {
  let userId: string;
  beforeEach(async () => {
    await resetAgentTables();
    clearWorkflows();
    installServices();
    userId = (await createUser()).id;
  });

  const enqueue = () =>
    enqueueJob({ userId, type: 'test.trigger', payload: {}, idempotencyKey: `k-${Math.random()}` });

  it('runs a workflow, logs steps and usage, and completes the job', async () => {
    registerWorkflow({
      name: 'test',
      triggers: ['test.trigger'],
      async run(ctx) {
        await ctx.log.step('hello', { a: 1 });
        await ctx.log.addUsage('llm', {
          inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, costGbp: 0.01,
        });
      },
    });
    await enqueue();
    expect(await runOnce()).toBe(true);
    expect(await runOnce()).toBe(false);
    const run = await prisma.agentRun.findFirstOrThrow();
    expect(run).toMatchObject({ workflow: 'test', status: 'succeeded', inputTokens: 10, costGbp: 0.01 });
    expect(JSON.parse(run.steps)).toHaveLength(2);
    expect((await prisma.agentJob.findFirstOrThrow()).status).toBe('done');
  });

  it('retries failures, invokes onFailure each time, and dies after 3 attempts', async () => {
    let failures = 0;
    registerWorkflow({
      name: 'test',
      triggers: ['test.trigger'],
      async run() {
        throw new Error('boom');
      },
      async onFailure() {
        failures++;
      },
    });
    await enqueue();
    for (let i = 0; i < 3; i++) {
      await prisma.agentJob.updateMany({ data: { runAfter: new Date(0) } });
      await runOnce();
    }
    expect(failures).toBe(3);
    const job = await prisma.agentJob.findFirstOrThrow();
    expect(job).toMatchObject({ status: 'dead', attempts: 3, lastError: 'boom' });
    expect(await prisma.agentRun.count({ where: { status: 'failed' } })).toBe(3);
  });

  it('kills non-retryable failures immediately', async () => {
    registerWorkflow({
      name: 'test',
      triggers: ['test.trigger'],
      async run() {
        throw new NonRetryableError('schema mismatch');
      },
    });
    await enqueue();
    await runOnce();
    expect((await prisma.agentJob.findFirstOrThrow()).status).toBe('dead');
  });

  it('treats NeedsAttentionError as a finished job flagged for the landlord', async () => {
    registerWorkflow({
      name: 'test',
      triggers: ['test.trigger'],
      async run() {
        throw new NeedsAttentionError('refused');
      },
    });
    await enqueue();
    await runOnce();
    expect((await prisma.agentJob.findFirstOrThrow()).status).toBe('done');
    expect((await prisma.agentRun.findFirstOrThrow()).status).toBe('needs_attention');
  });

  it('survives a throwing onFailure hook', async () => {
    registerWorkflow({
      name: 'test',
      triggers: ['test.trigger'],
      async run() {
        throw new Error('x');
      },
      async onFailure() {
        throw new Error('hook broke');
      },
    });
    await enqueue();
    await expect(runOnce()).resolves.toBe(true);
  });

  it('kills jobs with no registered workflow', async () => {
    await enqueue();
    await runOnce();
    expect((await prisma.agentJob.findFirstOrThrow()).status).toBe('dead');
  });

  it('classifies SDK errors as retryable or not', () => {
    const h = new Headers();
    expect(isRetryable(new Anthropic.RateLimitError(429, {}, 'rl', h))).toBe(true);
    expect(isRetryable(new Anthropic.InternalServerError(500, {}, 'x', h))).toBe(true);
    expect(isRetryable(new Anthropic.BadRequestError(400, {}, 'bad', h))).toBe(false);
    expect(isRetryable(new Anthropic.AuthenticationError(401, {}, 'no', h))).toBe(false);
    expect(isRetryable(new Error('network'))).toBe(true);
  });
});
