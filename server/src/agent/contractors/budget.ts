import prisma from '../../db/client.js';
import { getSettings } from '../settings.js';

export interface BudgetState {
  spentGbp: number;
  limitGbp: number;
  exceeded: boolean;
}

export function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Month-to-date spend, summed from AgentRun (LLM and paid API alike). */
export async function monthlySpend(userId: string, now: Date): Promise<number> {
  const agg = await prisma.agentRun.aggregate({
    where: { userId, startedAt: { gte: monthStart(now) } },
    _sum: { costGbp: true },
  });
  return agg._sum.costGbp ?? 0;
}

export async function budgetState(userId: string, now: Date): Promise<BudgetState> {
  const [spentGbp, settings] = await Promise.all([monthlySpend(userId, now), getSettings(userId)]);
  const limitGbp = settings.monthlyBudgetGbp;
  return { spentGbp, limitGbp, exceeded: spentGbp >= limitGbp };
}
