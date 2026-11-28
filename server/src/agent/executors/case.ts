import prisma from '../../db/client.js';
import { registerExecutor } from '../executors.js';
import { mayEmailNow, getSettings } from '../settings.js';

export interface InboundEmailPayload {
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: string;
  to: string | null;
  subject: string;
  body: string;
  attachments: { filename: string; contentType: string; size: number }[];
}

function messageData(caseId: string, email: InboundEmailPayload) {
  return {
    caseId,
    kind: 'email_in',
    messageId: email.messageId,
    inReplyTo: email.inReplyTo,
    references: JSON.stringify(email.references),
    fromAddress: email.from,
    toAddress: email.to,
    subject: email.subject,
    body: email.body,
    attachments: JSON.stringify(email.attachments),
  };
}

export function registerCaseExecutors(): void {
  registerExecutor('create_case', {
    async execute(action, { payload }) {
      const p = payload as {
        propertyId: string;
        tenantId: string | null;
        title: string;
        summary: string;
        category: string;
        urgency: string;
        trade: string | null;
        confidence: number | null;
        needsAttention?: boolean;
        email?: InboundEmailPayload;
      };
      const created = await prisma.case.create({
        data: {
          userId: action.userId,
          propertyId: p.propertyId,
          tenantId: p.tenantId,
          title: p.title,
          summary: p.summary,
          category: p.category,
          urgency: p.urgency,
          trade: p.trade,
          confidence: p.confidence,
          needsAttention: p.needsAttention ?? false,
        },
      });
      if (p.email) await prisma.caseMessage.create({ data: messageData(created.id, p.email) });
      await prisma.agentAction.update({ where: { id: action.id }, data: { caseId: created.id } });
      return { result: { caseId: created.id } };
    },
    async undo(action) {
      const result = action.result ? (JSON.parse(action.result) as { caseId?: string }) : {};
      if (result.caseId) await prisma.case.deleteMany({ where: { id: result.caseId } });
    },
  });

  registerExecutor('add_case_note', {
    async execute(_action, { payload }) {
      const p = payload as {
        caseId: string;
        kind?: 'note' | 'event';
        body?: string;
        email?: InboundEmailPayload;
      };
      const row = p.email
        ? await prisma.caseMessage.create({ data: messageData(p.caseId, p.email) })
        : await prisma.caseMessage.create({
            data: { caseId: p.caseId, kind: p.kind ?? 'note', body: p.body ?? '' },
          });
      await prisma.case.update({ where: { id: p.caseId }, data: { updatedAt: new Date() } });
      return { result: { messageRowId: row.id } };
    },
    async undo(action) {
      const result = action.result ? (JSON.parse(action.result) as { messageRowId?: string }) : {};
      if (result.messageRowId) {
        await prisma.caseMessage.deleteMany({ where: { id: result.messageRowId } });
      }
    },
  });

  registerExecutor('notify_landlord', {
    async execute(action, { payload, services }) {
      const p = payload as {
        subject: string;
        body: string;
        urgency?: 'emergency' | 'urgent' | 'routine';
        email?: boolean;
        topContractor?: { name: string; phone: string | null } | null;
      };
      const urgency = p.urgency ?? 'routine';
      // Everything but emergencies is in-app only unless asked to email.
      const wantsEmail = urgency === 'emergency' || p.email === true;
      if (!wantsEmail) return { result: { delivered: 'in_app' } };
      const settings = await getSettings(action.userId);
      if (!mayEmailNow(settings, urgency, services.now())) {
        return { result: { delivered: 'in_app', note: 'email held for quiet hours' } };
      }
      const ok = await services.notifier.alert({
        userId: action.userId,
        subject: p.subject,
        body: p.body,
        caseId: action.caseId,
        topContractor: p.topContractor ?? null,
      });
      if (!ok) throw new Error('Landlord alert email failed to send');
      return { result: { delivered: 'email' } };
    },
  });
}
