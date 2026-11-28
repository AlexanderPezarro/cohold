import { describe, it, expect, beforeEach } from '@jest/globals';
import prisma from '../../db/client.js';
import { buildFallbackTools, type FallbackToolState } from '../workflows/fallbackTools.js';
import { createPropertyWithTenant, createUser, resetAgentTables } from './helpers.js';

async function setupLandlord(email: string, tenantEmail: string) {
  const user = await createUser(email);
  const { property, tenant, lease } = await createPropertyWithTenant(user.id, { tenantEmail });
  const kase = await prisma.case.create({
    data: {
      userId: user.id,
      propertyId: property.id,
      tenantId: tenant.id,
      title: `${email} case`,
      category: 'unclear',
    },
  });
  await prisma.caseMessage.create({
    data: { caseId: kase.id, kind: 'email_in', subject: `${email} subject`, body: 'x'.repeat(2000) },
  });
  await prisma.transaction.create({
    data: {
      propertyId: property.id,
      leaseId: lease.id,
      type: 'INCOME',
      category: 'RENT',
      amount: 1200,
      transactionDate: new Date('2026-11-01'),
      description: `${email} rent`,
    },
  });
  return { user, property, tenant, lease, kase };
}

function tools(
  scope: { userId: string; caseId: string; tenantId: string; propertyId: string },
  state: FallbackToolState = { draft: null }
) {
  return Object.fromEntries(buildFallbackTools(scope, state).map((t) => [t.name, t]));
}

describe('fallback loop tools', () => {
  let a: Awaited<ReturnType<typeof setupLandlord>>;
  let b: Awaited<ReturnType<typeof setupLandlord>>;

  beforeEach(async () => {
    await resetAgentTables();
    await prisma.transaction.deleteMany();
    a = await setupLandlord('a@example.com', 'tenant-a@example.com');
    b = await setupLandlord('b@example.com', 'tenant-b@example.com');
  });

  const scopeOf = (x: typeof a) => ({
    userId: x.user.id,
    caseId: x.kase.id,
    tenantId: x.tenant.id,
    propertyId: x.property.id,
  });

  it('exposes only read and draft tools, none taking an id', () => {
    const list = buildFallbackTools(scopeOf(a), { draft: null });
    expect(list.map((t) => t.name).sort()).toEqual([
      'get_case_history',
      'get_lease_and_property',
      'list_recent_payments',
      'list_tenant_cases',
      'save_draft_reply',
    ]);
    for (const t of list) {
      const keys = Object.keys((t.inputSchema as unknown as { shape: object }).shape);
      expect(keys).toEqual(t.name === 'save_draft_reply' ? ['body'] : []);
    }
  });

  it("returns the scoped landlord's data, truncating long message bodies", async () => {
    const t = tools(scopeOf(a));
    const history = JSON.parse(await t.get_case_history.run({}));
    expect(history).toHaveLength(1);
    expect(history[0].subject).toBe('a@example.com subject');
    expect(history[0].body).toHaveLength(1500);

    const lease = JSON.parse(await t.get_lease_and_property.run({}));
    expect(lease).toMatchObject({ tenant: 'Tina Tenant', property: '12 Test Street, London', monthlyRent: 1200 });

    const payments = JSON.parse(await t.list_recent_payments.run({}));
    expect(payments.map((p: { description: string }) => p.description)).toEqual(['a@example.com rent']);
  });

  it("never returns another landlord's records, even with a mismatched scope", async () => {
    // A's userId paired with B's case, tenant and property ids.
    const t = tools({ ...scopeOf(b), userId: a.user.id });
    expect(JSON.parse(await t.get_case_history.run({}))).toEqual([]);
    expect(await t.get_lease_and_property.run({})).toBe('No lease found.');
    expect(JSON.parse(await t.list_recent_payments.run({}))).toEqual([]);
    expect(JSON.parse(await t.list_tenant_cases.run({}))).toEqual([]);
  });

  it('lists other cases for the tenant but not the current one', async () => {
    await prisma.case.create({
      data: {
        userId: a.user.id,
        propertyId: a.property.id,
        tenantId: a.tenant.id,
        title: 'Earlier boiler issue',
        category: 'repair',
        status: 'resolved',
      },
    });
    const cases = JSON.parse(await tools(scopeOf(a)).list_tenant_cases.run({}));
    expect(cases).toEqual([expect.objectContaining({ title: 'Earlier boiler issue', status: 'resolved' })]);
  });

  it('save_draft_reply only records text in state', async () => {
    const state: FallbackToolState = { draft: null };
    const before = await prisma.agentAction.count();
    const msg = await tools(scopeOf(a), state).save_draft_reply.run({ body: 'Thanks, we will look into it.' });
    expect(msg).toMatch(/not sent|review/i);
    expect(state.draft).toBe('Thanks, we will look into it.');
    expect(await prisma.agentAction.count()).toBe(before);
  });
});
