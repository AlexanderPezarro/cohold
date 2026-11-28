import { describe, it, expect, beforeEach } from '@jest/globals';
import prisma from '../../db/client.js';
import { approveAction, proposeAction, rejectAction, retryAction, undoAction } from '../gate.js';
import { listPolicies, seedPolicies, setPolicy } from '../policy.js';
import { updateSettings } from '../settings.js';
import { registerExecutor } from '../executors.js';
import { createPropertyWithTenant, createUser, installServices, resetAgentTables } from './helpers.js';

describe('action gate and policy', () => {
  let userId: string;
  let propertyId: string;
  let notifier: ReturnType<typeof installServices>['notifier'];

  beforeEach(async () => {
    await resetAgentTables();
    ({ notifier } = installServices());
    userId = (await createUser()).id;
    ({ property: { id: propertyId } } = await createPropertyWithTenant(userId));
  });

  const casePayload = () => ({
    propertyId,
    tenantId: null,
    title: 'Leak',
    summary: 's',
    category: 'repair',
    urgency: 'routine',
    trade: 'plumber',
    confidence: 0.9,
  });

  it('seeds the design defaults and marks accept_quote locked', async () => {
    await seedPolicies(userId);
    await seedPolicies(userId); // idempotent
    const policies = await listPolicies(userId);
    const by = Object.fromEntries(policies.map((p) => [p.actionType, p]));
    expect(by.create_case.mode).toBe('auto');
    expect(by.send_ack.mode).toBe('auto');
    expect(by.send_reply.mode).toBe('approve');
    expect(by.request_quote.mode).toBe('approve');
    expect(by.accept_quote).toMatchObject({ mode: 'approve', locked: true });
    expect(await prisma.actionPolicy.count({ where: { userId } })).toBe(policies.length);
  });

  it('refuses to set a locked action to auto', async () => {
    await expect(setPolicy(userId, 'accept_quote', 'auto')).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'POLICY_LOCKED',
    });
    await expect(setPolicy(userId, 'create_case', 'approve')).rejects.toMatchObject({
      errorCode: 'POLICY_NOT_ALLOWED',
    });
    const updated = await setPolicy(userId, 'send_reply', 'auto');
    expect(updated.find((p) => p.actionType === 'send_reply')?.mode).toBe('auto');
  });

  it('still requires approval if a locked row was tampered to auto in the database', async () => {
    await seedPolicies(userId);
    await prisma.actionPolicy.update({
      where: { userId_actionType: { userId, actionType: 'accept_quote' } },
      data: { mode: 'auto' },
    });
    registerExecutor('accept_quote', {
      async execute() {
        throw new Error('must not run');
      },
    });
    const action = await proposeAction(userId, null, { type: 'accept_quote', payload: {} });
    expect(action).toMatchObject({ status: 'proposed', requiresApproval: true });
  });

  it('executes auto actions immediately', async () => {
    const action = await proposeAction(userId, null, {
      type: 'create_case',
      payload: casePayload(),
    });
    expect(action.status).toBe('executed');
    expect(action.result?.caseId).toBeDefined();
    expect(await prisma.case.count()).toBe(1);
  });

  it('holds approve-mode actions in the inbox and runs them on approval with edits', async () => {
    const calls: Record<string, unknown>[] = [];
    registerExecutor('send_reply', {
      async execute(_a, { payload }) {
        calls.push(payload);
        return { status: 'sent' };
      },
    });
    const action = await proposeAction(userId, null, {
      type: 'send_reply',
      payload: { body: 'orig', subject: 'S' },
    });
    expect(action).toMatchObject({ status: 'proposed', requiresApproval: true });
    expect(calls).toHaveLength(0);

    const done = await approveAction(userId, action.id, { body: 'edited' });
    expect(done.status).toBe('sent');
    expect(calls[0]).toEqual({ body: 'edited', subject: 'S' });
    expect(JSON.parse(done.editedPayload!)).toEqual({ body: 'edited' });

    await expect(approveAction(userId, action.id)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('executes an approved action only once under concurrent approvals', async () => {
    let count = 0;
    registerExecutor('send_reply', {
      async execute() {
        count++;
        await new Promise((r) => setTimeout(r, 20));
        return { status: 'sent' };
      },
    });
    const action = await proposeAction(userId, null, { type: 'send_reply', payload: {} });
    const results = await Promise.allSettled([
      approveAction(userId, action.id),
      approveAction(userId, action.id),
    ]);
    expect(count).toBe(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  it('records rejection with a reason', async () => {
    const action = await proposeAction(userId, null, { type: 'send_reply', payload: {} });
    const row = await rejectAction(userId, action.id, 'too pushy');
    expect(row).toMatchObject({ status: 'rejected', rejectionReason: 'too pushy' });
  });

  it('does not let another user act on the action', async () => {
    const action = await proposeAction(userId, null, { type: 'send_reply', payload: {} });
    const other = await createUser('o@example.com');
    await expect(approveAction(other.id, action.id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('rejects immediately when the policy is off', async () => {
    await setPolicy(userId, 'send_reply', 'off');
    const action = await proposeAction(userId, null, { type: 'send_reply', payload: {} });
    expect(action.status).toBe('rejected');
  });

  it('pause holds everything except logging and bypassed emergency alerts', async () => {
    await updateSettings(userId, { paused: true });
    const logged = await proposeAction(userId, null, { type: 'create_case', payload: casePayload() });
    expect(logged.status).toBe('executed');

    const notify = await proposeAction(userId, null, {
      type: 'notify_landlord',
      payload: { subject: 's', body: 'b' },
    });
    expect(notify).toMatchObject({ status: 'proposed', requiresApproval: true });

    await expect(
      proposeAction(userId, null, { type: 'send_ack', payload: {}, bypassPause: true })
    ).rejects.toThrow('bypassPause');

    const alert = await proposeAction(userId, null, {
      type: 'notify_landlord',
      payload: { subject: 'URGENT', body: 'gas', urgency: 'emergency' },
      bypassPause: true,
    });
    expect(alert.status).toBe('executed');
    expect(notifier.alerts).toHaveLength(1);

    await expect(approveAction(userId, notify.id)).rejects.toMatchObject({ errorCode: 'AGENT_PAUSED' });
  });

  it('dedupes proposals with the same key', async () => {
    const a = await proposeAction(userId, null, { type: 'send_reply', payload: {}, dedupeKey: 'd1' });
    const b = await proposeAction(userId, null, { type: 'send_reply', payload: {}, dedupeKey: 'd1' });
    expect(b.id).toBe(a.id);
    expect(await prisma.agentAction.count()).toBe(1);
  });

  it('sends non-emergency notifications in-app only, emergencies by email', async () => {
    await proposeAction(userId, null, { type: 'notify_landlord', payload: { subject: 's', body: 'b' } });
    expect(notifier.alerts).toHaveLength(0);
    await proposeAction(userId, null, {
      type: 'notify_landlord',
      payload: { subject: 's', body: 'b', urgency: 'emergency' },
    });
    expect(notifier.alerts).toHaveLength(1);
  });

  it('holds non-emergency email in quiet hours but not emergencies', async () => {
    await updateSettings(userId, { quietHoursStart: '09:00', quietHoursEnd: '17:00', timezone: 'UTC' });
    // clock is 12:00 UTC, inside quiet hours
    const urgent = await proposeAction(userId, null, {
      type: 'notify_landlord',
      payload: { subject: 's', body: 'b', urgency: 'urgent', email: true },
    });
    expect(JSON.parse((await prisma.agentAction.findUniqueOrThrow({ where: { id: urgent.id } })).result!).delivered).toBe('in_app');
    expect(notifier.alerts).toHaveLength(0);
    await proposeAction(userId, null, {
      type: 'notify_landlord',
      payload: { subject: 's', body: 'b', urgency: 'emergency' },
    });
    expect(notifier.alerts).toHaveLength(1);
  });

  it('marks the action failed when an executor throws, and allows retry', async () => {
    notifier.fail = true;
    const action = await proposeAction(userId, null, {
      type: 'notify_landlord',
      payload: { subject: 's', body: 'b', urgency: 'emergency' },
    });
    expect(action.status).toBe('failed');
    const row = await retryAction(userId, action.id);
    expect(row).toMatchObject({ status: 'proposed', requiresApproval: true });
    await expect(retryAction(userId, action.id)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('returns failed mail actions to the inbox, and leaves unknown-outcome sends in sending', async () => {
    registerExecutor('send_reply', {
      async execute() {
        throw new Error('SMTP down');
      },
    });
    const a = await proposeAction(userId, null, { type: 'send_reply', payload: {} });
    const approved = await approveAction(userId, a.id);
    expect(approved).toMatchObject({ status: 'proposed', requiresApproval: true, error: 'SMTP down' });

    registerExecutor('send_reply', {
      async execute() {
        const e = new Error('timeout after DATA');
        e.name = 'SendOutcomeUnknownError';
        throw e;
      },
    });
    const b = await proposeAction(userId, null, { type: 'send_reply', payload: {} });
    expect((await approveAction(userId, b.id)).status).toBe('sending');
  });

  it('undoes a created case but not an action without an undo', async () => {
    const action = await proposeAction(userId, null, { type: 'create_case', payload: casePayload() });
    await undoAction(userId, action.id);
    expect(await prisma.case.count()).toBe(0);
    const n = await proposeAction(userId, null, { type: 'notify_landlord', payload: { subject: 's', body: 'b' } });
    await expect(undoAction(userId, n.id)).rejects.toMatchObject({ errorCode: 'NOT_UNDOABLE' });
  });

  it('adds and undoes case notes', async () => {
    const c = await proposeAction(userId, null, { type: 'create_case', payload: casePayload() });
    const caseId = c.result!.caseId as string;
    const note = await proposeAction(userId, null, {
      type: 'add_case_note',
      caseId,
      payload: { caseId, body: 'called tenant' },
    });
    expect(await prisma.caseMessage.count({ where: { caseId } })).toBe(1);
    await undoAction(userId, note.id);
    expect(await prisma.caseMessage.count({ where: { caseId } })).toBe(0);
  });
});
