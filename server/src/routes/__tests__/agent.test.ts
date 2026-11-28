import { describe, it, expect, beforeAll, beforeEach } from '@jest/globals';
import request from 'supertest';
import { createApp } from '../../app.js';
import prisma from '../../db/client.js';
import authService from '../../services/auth.service.js';
import { Roles } from '../../../../shared/types/user.types.js';
import { proposeAction } from '../../agent/gate.js';
import {
  connectMail,
  createPropertyWithTenant,
  installServices,
  resetAgentTables,
} from '../../agent/__tests__/helpers.js';

const app = createApp();

const connect = {
  imapHost: 'imap.example.com',
  smtpHost: 'smtp.example.com',
  username: 'me@example.com',
  password: 'super-secret-app-password',
  fromAddress: 'me@example.com',
};

describe('Agent routes', () => {
  let ctx: ReturnType<typeof installServices>;
  let cookies: string[];
  let viewerCookies: string[];
  let otherCookies: string[];
  let userId: string;
  let otherId: string;
  let tenantId: string;
  let propertyId: string;

  async function login(email: string) {
    const res = await request(app).post('/api/auth/login').send({ email, password: 'testPassword123' });
    return [res.headers['set-cookie']];
  }
  const get = (path: string, c = cookies) => request(app).get(`/api/agent${path}`).set('Cookie', c);
  const post = (path: string, body: object = {}, c = cookies) =>
    request(app).post(`/api/agent${path}`).set('Cookie', c).send(body);

  beforeAll(async () => {
    await resetAgentTables();
    userId = (await authService.createUser('agent-landlord@example.com', 'testPassword123')).id;
    otherId = (await authService.createUser('agent-other@example.com', 'testPassword123')).id;
    await authService.createUser('agent-viewer@example.com', 'testPassword123', Roles.VIEWER);
    cookies = await login('agent-landlord@example.com');
    otherCookies = await login('agent-other@example.com');
    viewerCookies = await login('agent-viewer@example.com');
  });

  beforeEach(async () => {
    ctx = installServices();
    await prisma.caseContractor.deleteMany();
    await prisma.caseMessage.deleteMany();
    await prisma.agentAction.deleteMany();
    await prisma.case.deleteMany();
    await prisma.agentJob.deleteMany();
    await prisma.agentRun.deleteMany();
    await prisma.actionPolicy.deleteMany();
    await prisma.agentSettings.deleteMany();
    await prisma.contractor.deleteMany();
    await prisma.integration.deleteMany();
    await prisma.tenantEmailAlias.deleteMany();
    await prisma.lease.deleteMany();
    await prisma.tenant.deleteMany();
    await prisma.propertyOwnership.deleteMany();
    await prisma.property.deleteMany();
    ({ tenant: { id: tenantId }, property: { id: propertyId } } = await createPropertyWithTenant(userId));
    await connectMail(userId).catch(() => undefined);
  });

  async function makeCase(over: Record<string, unknown> = {}, owner = userId) {
    return prisma.case.create({
      data: { userId: owner, propertyId, tenantId, title: 'Leaky tap', category: 'repair', urgency: 'routine', ...over },
    });
  }

  it('requires authentication on every route', async () => {
    for (const path of ['/status', '/integration', '/settings', '/policies', '/actions', '/cases', '/contractors', '/jobs']) {
      expect((await request(app).get(`/api/agent${path}`)).status).toBe(401);
    }
    expect((await request(app).post('/api/agent/actions/x/approve')).status).toBe(401);
  });

  it('lets viewers read but not change anything', async () => {
    expect((await get('/settings', viewerCookies)).status).toBe(200);
    expect((await request(app).patch('/api/agent/settings').set('Cookie', viewerCookies).send({ paused: true })).status).toBe(403);
    expect((await post('/integration/test', connect, viewerCookies)).status).toBe(403);
    expect((await post('/contractors', {}, viewerCookies)).status).toBe(403);
  });

  describe('integration', () => {
    beforeEach(async () => {
      await prisma.integration.deleteMany();
    });

    it('tests a connection without saving it', async () => {
      const res = await post('/integration/test', connect);
      expect(res.status).toBe(200);
      expect(res.body.test).toEqual({ imap: { ok: true }, smtp: { ok: true } });
      expect(await prisma.integration.count()).toBe(0);
    });

    it('refuses to save an account that fails its test', async () => {
      ctx.mailbox.connection = { imap: { ok: false, error: 'auth failed' }, smtp: { ok: true } };
      const res = await request(app).put('/api/agent/integration').set('Cookie', cookies).send(connect);
      expect(res.status).toBe(400);
      expect(res.body.test.imap.error).toBe('auth failed');
      expect(await prisma.integration.count()).toBe(0);
    });

    it('saves encrypted credentials and never returns them', async () => {
      const res = await request(app).put('/api/agent/integration').set('Cookie', cookies).send(connect);
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain('super-secret');
      const row = await prisma.integration.findFirstOrThrow();
      expect(row.encryptedCredentials).not.toContain('super-secret');
      expect(row.config).not.toContain('super-secret');
      expect(row).toMatchObject({ status: 'active', lastUid: null });
      const view = await get('/integration');
      expect(view.body.integration).toMatchObject({ connected: true, fromAddress: 'me@example.com', imapHost: 'imap.example.com' });
      expect(JSON.stringify(view.body)).not.toContain('super-secret');
      expect((await get('/integration', otherCookies)).body.integration).toEqual({ connected: false });
      expect((await request(app).delete('/api/agent/integration').set('Cookie', cookies)).status).toBe(200);
      expect(await prisma.integration.count()).toBe(0);
    });

    it('validates input', async () => {
      expect((await post('/integration/test', { imapHost: 'x' })).status).toBe(400);
    });
  });

  it('reads and updates settings, and reports status', async () => {
    expect((await get('/settings')).body.settings).toMatchObject({ paused: false, monthlyBudgetGbp: 10 });
    const res = await request(app)
      .patch('/api/agent/settings')
      .set('Cookie', cookies)
      .send({ paused: true, quietHoursStart: '22:00', quietHoursEnd: '07:00', signature: 'Alex' });
    expect(res.body.settings).toMatchObject({ paused: true, quietHoursStart: '22:00', signature: 'Alex' });
    expect((await request(app).patch('/api/agent/settings').set('Cookie', cookies).send({ quietHoursStart: '25:99' })).status).toBe(400);
    const status = await get('/status');
    expect(status.body).toMatchObject({ pendingApprovals: 0, settings: { paused: true } });
    expect(status.body.budget).toMatchObject({ limitGbp: 10, exceeded: false });
  });

  describe('policies', () => {
    it('lists, updates, and protects locked rows', async () => {
      const list = await get('/policies');
      expect(list.body.policies.find((p: { actionType: string }) => p.actionType === 'accept_quote')).toMatchObject({ mode: 'approve', locked: true });
      const put = (type: string, mode: string) =>
        request(app).put(`/api/agent/policies/${type}`).set('Cookie', cookies).send({ mode });
      const ok = await put('send_reply', 'auto');
      expect(ok.body.policies.find((p: { actionType: string }) => p.actionType === 'send_reply').mode).toBe('auto');
      expect((await put('accept_quote', 'auto')).status).toBe(400);
      expect((await put('create_case', 'approve')).status).toBe(400);
      expect((await put('nonsense', 'auto')).status).toBe(404);
      expect((await put('send_reply', 'bogus')).status).toBe(400);
    });
  });

  describe('actions', () => {
    async function proposeReply(urgentCase = false) {
      const c = await makeCase(urgentCase ? { urgency: 'emergency', title: 'Gas' } : {});
      return proposeAction(userId, null, {
        type: 'send_reply',
        caseId: c.id,
        payload: { caseId: c.id, body: 'Hello Tina' },
        rationale: 'test',
      });
    }

    it('lists the inbox with emergencies first and the exact recipient', async () => {
      await proposeReply(false);
      await proposeReply(true);
      const res = await get('/actions');
      expect(res.body.actions.map((a: { caseTitle: string }) => a.caseTitle)).toEqual(['Gas', 'Leaky tap']);
      expect(res.body.actions[0]).toMatchObject({ type: 'send_reply', recipient: 'tina@example.com', requiresApproval: true });
      expect((await get('/actions', otherCookies)).body.actions).toEqual([]);
      expect((await get('/status')).body.pendingApprovals).toBe(2);
    });

    it('approves with edits and sends only to the stored recipient', async () => {
      const a = await proposeReply();
      const res = await post(`/actions/${a.id}/approve`, { edits: { body: 'Edited body', to: ['evil@x.example'] } });
      expect(res.status).toBe(200);
      expect(res.body.action).toMatchObject({ status: 'sent', edited: true });
      expect(ctx.mailbox.sent[0].to).toEqual(['tina@example.com']);
      expect(ctx.mailbox.sent[0].text).toContain('Edited body');
      expect((await post(`/actions/${a.id}/approve`)).status).toBe(409);
    });

    it('cannot approve, reject or read another landlord\'s action', async () => {
      const a = await proposeReply();
      expect((await post(`/actions/${a.id}/approve`, {}, otherCookies)).status).toBe(404);
      expect((await post(`/actions/${a.id}/reject`, {}, otherCookies)).status).toBe(404);
      expect((await get(`/actions/${a.id}`, otherCookies)).status).toBe(404);
      expect((await get('/actions/not-a-uuid')).status).toBe(400);
    });

    it('rejects with a reason and keeps it as feedback', async () => {
      const a = await proposeReply();
      const res = await post(`/actions/${a.id}/reject`, { reason: 'Too formal' });
      expect(res.body.action).toMatchObject({ status: 'rejected', rejectionReason: 'Too formal' });
      expect(ctx.mailbox.sent).toHaveLength(0);
    });

    it('refuses approvals while paused', async () => {
      const a = await proposeReply();
      await prisma.agentSettings.create({ data: { userId, paused: true } });
      const res = await post(`/actions/${a.id}/approve`);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AGENT_PAUSED');
    });

    it('shows activity with undo for reversible actions, and retries failed ones', async () => {
      const created = await proposeAction(userId, null, {
        type: 'create_case',
        payload: { propertyId, tenantId, title: 'Auto case', summary: '', category: 'general', urgency: 'routine', trade: null, confidence: 0.9 },
      });
      const act = await get('/actions?view=activity');
      const row = act.body.actions.find((a: { id: string }) => a.id === created.id);
      expect(row).toMatchObject({ status: 'executed', undoable: true });
      const undo = await post(`/actions/${created.id}/undo`);
      expect(undo.body.action.status).toBe('undone');
      expect(await prisma.case.count({ where: { title: 'Auto case' } })).toBe(0);
      expect((await post(`/actions/${created.id}/undo`)).status).toBe(409);

      const failed = await prisma.agentAction.create({
        data: { userId, type: 'notify_landlord', status: 'failed', payload: '{}', error: 'boom' },
      });
      expect((await get('/actions?view=activity')).body.actions.some((a: { id: string }) => a.id === failed.id)).toBe(true);
      expect((await post(`/actions/${failed.id}/retry`)).body.action).toMatchObject({ status: 'proposed' });
    });

    it('returns the run behind an action', async () => {
      const run = await prisma.agentRun.create({ data: { userId, workflow: 'tenant_triage', steps: '[{"step":"intake"}]' } });
      const a = await proposeAction(userId, run.id, { type: 'send_reply', payload: { body: 'x' } });
      const res = await get(`/actions/${a.id}`);
      expect(res.body.run).toMatchObject({ workflow: 'tenant_triage', steps: [{ step: 'intake' }] });
    });
  });

  describe('jobs and runs', () => {
    it('lists dead jobs and retries them', async () => {
      const job = await prisma.agentJob.create({
        data: { userId, type: 'email.received', payload: '{}', status: 'dead', attempts: 3, idempotencyKey: 'k1', lastError: 'x' },
      });
      expect((await get('/jobs')).body.jobs).toHaveLength(1);
      expect((await post(`/jobs/${job.id}/retry`, {}, otherCookies)).status).toBe(409);
      expect((await post(`/jobs/${job.id}/retry`)).status).toBe(200);
      expect((await prisma.agentJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('pending');
      expect((await post(`/jobs/${job.id}/retry`)).status).toBe(409);
      const run = await prisma.agentRun.create({ data: { userId, workflow: 'w' } });
      expect((await get(`/runs/${run.id}`)).status).toBe(200);
      expect((await get(`/runs/${run.id}`, otherCookies)).status).toBe(404);
    });
  });

  describe('cases', () => {
    it('lists open cases (urgent first), filters, and scopes to the user', async () => {
      await makeCase({ title: 'Routine' });
      await makeCase({ title: 'Flood', urgency: 'emergency' });
      await makeCase({ title: 'Done', status: 'resolved' });
      const list = await get('/cases');
      expect(list.body.cases.map((c: { title: string }) => c.title)).toEqual(['Flood', 'Routine']);
      expect(list.body.cases[0]).toMatchObject({ propertyName: '12 Test Street', tenantName: 'Tina Tenant' });
      expect((await get('/cases?status=all')).body.cases).toHaveLength(3);
      expect((await get('/cases?status=resolved')).body.cases).toHaveLength(1);
      expect((await get(`/cases?propertyId=${propertyId}`)).body.cases).toHaveLength(2);
      expect((await get('/cases', otherCookies)).body.cases).toEqual([]);
    });

    it('returns a case timeline with contractors and actions, and updates it', async () => {
      const c = await makeCase();
      await prisma.caseMessage.create({ data: { caseId: c.id, kind: 'email_in', fromAddress: 'tina@example.com', subject: 'Tap', body: 'It drips' } });
      await prisma.contractor.create({ data: { userId, name: 'Pete', email: 'pete@x.com', trades: '["plumber"]' } });
      await prisma.caseContractor.create({ data: { caseId: c.id, source: 'directory', name: 'Pete', email: 'pete@x.com', flags: '["Preferred"]', rank: 1 } });
      const res = await get(`/cases/${c.id}`);
      expect(res.body.messages).toHaveLength(1);
      expect(res.body.contractors[0]).toMatchObject({ name: 'Pete', hasEmail: true, flags: ['Preferred'] });
      expect(JSON.stringify(res.body.contractors)).not.toContain('pete@x.com');
      expect((await get(`/cases/${c.id}`, otherCookies)).status).toBe(404);

      const patch = await request(app).patch(`/api/agent/cases/${c.id}`).set('Cookie', cookies).send({ status: 'resolved', note: 'Fixed' });
      expect(patch.body.case.status).toBe('resolved');
      expect(await prisma.caseMessage.count({ where: { caseId: c.id, kind: 'note' } })).toBe(1);
      expect((await request(app).patch(`/api/agent/cases/${c.id}`).set('Cookie', otherCookies).send({ status: 'open' })).status).toBe(404);
      expect((await request(app).patch(`/api/agent/cases/${c.id}`).set('Cookie', cookies).send({ status: 'nope' })).status).toBe(400);
    });

    it('queues a manual contractor search', async () => {
      const c = await makeCase();
      expect((await post(`/cases/${c.id}/source`)).status).toBe(200);
      expect(await prisma.agentJob.count({ where: { type: 'case.source_contractors' } })).toBe(1);
      expect((await post(`/cases/${c.id}/source`, {}, otherCookies)).status).toBe(404);
    });
  });

  describe('contractors', () => {
    it('supports CRUD scoped to the owner', async () => {
      const created = await post('/contractors', { name: 'Pete', trades: ['plumber'], areas: ['sw1a'], email: 'pete@x.com' });
      expect(created.status).toBe(201);
      expect(created.body.contractor).toMatchObject({ trades: ['plumber'], areas: ['SW1A'] });
      const id = created.body.contractor.id;
      expect((await get('/contractors')).body.contractors).toHaveLength(1);
      expect((await get('/contractors', otherCookies)).body.contractors).toHaveLength(0);
      const patch = await request(app).patch(`/api/agent/contractors/${id}`).set('Cookie', cookies).send({ preferred: true, rating: 5 });
      expect(patch.body.contractor).toMatchObject({ preferred: true, rating: 5 });
      expect((await request(app).patch(`/api/agent/contractors/${id}`).set('Cookie', otherCookies).send({ rating: 1 })).status).toBe(404);
      expect((await request(app).delete(`/api/agent/contractors/${id}`).set('Cookie', otherCookies)).status).toBe(404);
      expect((await request(app).delete(`/api/agent/contractors/${id}`).set('Cookie', cookies)).status).toBe(200);
      expect((await post('/contractors', { name: 'x', trades: [] })).status).toBe(400);
      expect((await post('/contractors', { name: 'x', trades: ['wizard'] })).status).toBe(400);
    });
  });

  describe('tenant aliases', () => {
    it('adds, lists and removes aliases for tenants the user owns', async () => {
      const add = await post(`/tenants/${tenantId}/aliases`, { email: 'Tina.Work@Corp.com' });
      expect(add.status).toBe(201);
      expect(add.body.alias.email).toBe('tina.work@corp.com');
      expect((await post(`/tenants/${tenantId}/aliases`, { email: 'tina.work@corp.com' })).status).toBe(409);
      expect((await get(`/tenants/${tenantId}/aliases`)).body.aliases).toHaveLength(1);
      expect((await post(`/tenants/${tenantId}/aliases`, { email: 'nope' })).status).toBe(400);
      // Another landlord cannot see or change them.
      expect((await get(`/tenants/${tenantId}/aliases`, otherCookies)).status).toBe(404);
      expect((await post(`/tenants/${tenantId}/aliases`, { email: 'x@y.com' }, otherCookies)).status).toBe(404);
      const del = await request(app).delete(`/api/agent/tenants/${tenantId}/aliases/${add.body.alias.id}`).set('Cookie', otherCookies);
      expect(del.status).toBe(404);
      expect((await request(app).delete(`/api/agent/tenants/${tenantId}/aliases/${add.body.alias.id}`).set('Cookie', cookies)).status).toBe(200);
      expect(otherId).toBeTruthy();
    });
  });
});
