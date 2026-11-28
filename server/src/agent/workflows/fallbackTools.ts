import { z } from 'zod';
import prisma from '../../db/client.js';
import type { LlmTool } from '../llm/types.js';

export interface FallbackToolState {
  draft: string | null;
}

const NoInput = z.object({});

/**
 * Read + draft-only tools for the open-ended fallback loop. Every query is scoped
 * to the one case, tenant and landlord this job belongs to, and none of the tools
 * takes an id: the model cannot ask for anyone else's data. `save_draft_reply`
 * only records text; the workflow later proposes it through the action gate.
 */
export function buildFallbackTools(
  scope: { userId: string; caseId: string; tenantId: string; propertyId: string },
  state: FallbackToolState
): LlmTool[] {
  return [
    {
      name: 'get_case_history',
      description: 'Messages and notes already logged on this case, oldest first.',
      inputSchema: NoInput,
      async run() {
        const rows = await prisma.caseMessage.findMany({
          where: { caseId: scope.caseId, case: { userId: scope.userId } },
          orderBy: { createdAt: 'asc' },
          take: 20,
        });
        return JSON.stringify(
          rows.map((r) => ({ kind: r.kind, at: r.createdAt, subject: r.subject, body: r.body.slice(0, 1500) }))
        );
      },
    },
    {
      name: 'get_lease_and_property',
      description: 'The tenant name, property address and current lease terms.',
      inputSchema: NoInput,
      async run() {
        const lease = await prisma.lease.findFirst({
          where: {
            tenantId: scope.tenantId,
            propertyId: scope.propertyId,
            property: { ownerships: { some: { userId: scope.userId } } },
          },
          orderBy: { startDate: 'desc' },
          include: { tenant: true, property: true },
        });
        if (!lease) return 'No lease found.';
        return JSON.stringify({
          tenant: `${lease.tenant.firstName} ${lease.tenant.lastName}`,
          property: `${lease.property.street}, ${lease.property.city}`,
          monthlyRent: lease.monthlyRent,
          startDate: lease.startDate,
          endDate: lease.endDate,
        });
      },
    },
    {
      name: 'list_recent_payments',
      description: 'The most recent rent payments recorded for this lease.',
      inputSchema: NoInput,
      async run() {
        const rows = await prisma.transaction.findMany({
          where: {
            type: 'INCOME',
            lease: { tenantId: scope.tenantId, propertyId: scope.propertyId },
            property: { ownerships: { some: { userId: scope.userId } } },
          },
          orderBy: { transactionDate: 'desc' },
          take: 6,
        });
        return JSON.stringify(
          rows.map((r) => ({ date: r.transactionDate, amount: r.amount, description: r.description }))
        );
      },
    },
    {
      name: 'list_tenant_cases',
      description: "Other cases logged for this tenant (title, category, status).",
      inputSchema: NoInput,
      async run() {
        const rows = await prisma.case.findMany({
          where: { userId: scope.userId, tenantId: scope.tenantId, id: { not: scope.caseId } },
          orderBy: { createdAt: 'desc' },
          take: 10,
        });
        return JSON.stringify(
          rows.map((r) => ({ title: r.title, category: r.category, status: r.status, at: r.createdAt }))
        );
      },
    },
    {
      name: 'save_draft_reply',
      description: 'Save a draft reply body for the landlord to review. It is NOT sent.',
      inputSchema: z.object({ body: z.string().min(1).max(4000) }),
      async run(input) {
        state.draft = (input as { body: string }).body;
        return 'Draft saved for the landlord to review.';
      },
    },
  ];
}
