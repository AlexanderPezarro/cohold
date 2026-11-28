import prisma from '../db/client.js';
import type { RunLogger, UsageRecord } from './types.js';

export async function startRun(userId: string, workflow: string, jobId?: string) {
  return prisma.agentRun.create({ data: { userId, workflow, jobId: jobId ?? null } });
}

const MAX_STEP_BYTES = 4000;

function clip(detail: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!detail) return undefined;
  const json = JSON.stringify(detail);
  if (json.length <= MAX_STEP_BYTES) return detail;
  return { truncated: json.slice(0, MAX_STEP_BYTES) };
}

/** Appends to the run's step log and usage counters. */
export function createRunLogger(runId: string): RunLogger {
  async function appendStep(entry: Record<string, unknown>): Promise<void> {
    const run = await prisma.agentRun.findUniqueOrThrow({
      where: { id: runId },
      select: { steps: true },
    });
    const steps = JSON.parse(run.steps) as unknown[];
    steps.push({ at: new Date().toISOString(), ...entry });
    await prisma.agentRun.update({ where: { id: runId }, data: { steps: JSON.stringify(steps) } });
  }
  return {
    async step(name, detail) {
      await appendStep({ step: name, detail: clip(detail) });
    },
    async addUsage(step: string, usage: UsageRecord) {
      await prisma.agentRun.update({
        where: { id: runId },
        data: {
          inputTokens: { increment: usage.inputTokens },
          outputTokens: { increment: usage.outputTokens },
          cacheReadTokens: { increment: usage.cacheReadTokens },
          cacheWriteTokens: { increment: usage.cacheWriteTokens },
          costGbp: { increment: usage.costGbp },
        },
      });
      await appendStep({ step, usage });
    },
    async addCost(step, costGbp) {
      await prisma.agentRun.update({
        where: { id: runId },
        data: { costGbp: { increment: costGbp } },
      });
      await appendStep({ step, costGbp });
    },
  };
}

export async function finishRun(
  runId: string,
  status: 'succeeded' | 'failed' | 'needs_attention',
  error?: string
) {
  await prisma.agentRun.update({
    where: { id: runId },
    data: { status, error: error ?? null, finishedAt: new Date() },
  });
}
