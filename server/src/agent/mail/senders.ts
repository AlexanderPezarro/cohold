import prisma from '../../db/client.js';

export type SenderMatch =
  | { kind: 'tenant'; tenantId: string }
  | { kind: 'contractor'; contractorId: string | null; caseContractorId: string | null; caseId: string | null };

function norm(address: string): string {
  return address.trim().toLowerCase();
}

/**
 * Who is allowed to reach the LLM: tenants of this landlord's properties (by
 * email or alias) and contractors the landlord knows or has contacted. Mail from
 * anyone else is never fetched beyond its headers.
 */
export async function buildSenderIndex(userId: string): Promise<Map<string, SenderMatch>> {
  const index = new Map<string, SenderMatch>();

  const tenants = await prisma.tenant.findMany({
    where: { leases: { some: { property: { ownerships: { some: { userId } } } } } },
    select: { id: true, email: true, emailAliases: { select: { email: true } } },
  });
  for (const t of tenants) {
    index.set(norm(t.email), { kind: 'tenant', tenantId: t.id });
    for (const alias of t.emailAliases) index.set(norm(alias.email), { kind: 'tenant', tenantId: t.id });
  }

  const contractors = await prisma.contractor.findMany({
    where: { userId, email: { not: null } },
    select: { id: true, email: true },
  });
  for (const c of contractors) {
    const key = norm(c.email!);
    // A tenant address always wins: never treat a tenant as a contractor.
    if (!index.has(key)) {
      index.set(key, { kind: 'contractor', contractorId: c.id, caseContractorId: null, caseId: null });
    }
  }

  const contacted = await prisma.caseContractor.findMany({
    where: { case: { userId }, email: { not: null }, status: { in: ['quote_requested', 'quoted', 'hired'] } },
    select: { id: true, caseId: true, contractorId: true, email: true },
  });
  for (const c of contacted) {
    const key = norm(c.email!);
    const existing = index.get(key);
    if (existing?.kind === 'tenant') continue;
    index.set(key, {
      kind: 'contractor',
      contractorId: c.contractorId,
      caseContractorId: c.id,
      caseId: c.caseId,
    });
  }
  return index;
}
