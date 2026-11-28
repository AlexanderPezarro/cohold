import prisma from '../../db/client.js';
import { registerExecutor, type ExecutorContext } from '../executors.js';
import type { IntegrationConfig } from '../mail/credentials.js';
import { newMessageId, sendTracked } from '../mail/outbound.js';
import type { MailProvider, OutboundMail } from '../mail/types.js';
import { getSettings } from '../settings.js';
import type { AgentAction } from '@prisma/client';

interface Sender {
  from: string;
  fromName?: string;
}

async function senderFor(userId: string): Promise<Sender> {
  const row = await prisma.integration.findUnique({
    where: { userId_type: { userId, type: 'imap' } },
  });
  if (!row) throw new Error('No email account is connected');
  const config = JSON.parse(row.config) as IntegrationConfig;
  return { from: config.fromAddress, fromName: config.fromName };
}

export function withSignature(body: string, signature: string): string {
  const trimmed = body.trim();
  return signature.trim() ? `${trimmed}\n\n--\n${signature.trim()}` : trimmed;
}

export function replySubject(subject: string): string {
  return /^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`;
}

/**
 * Everything needed to reply to a tenant on a case. The recipient is the case's
 * tenant as stored in the database: payload fields (and therefore model output
 * or landlord edits) can never redirect the mail.
 */
export async function buildTenantReply(
  action: AgentAction,
  payload: Record<string, unknown>
): Promise<{ mail: Omit<OutboundMail, 'messageId'>; caseId: string }> {
  const caseId = typeof payload.caseId === 'string' ? payload.caseId : action.caseId;
  if (!caseId) throw new Error('Reply has no case');
  const theCase = await prisma.case.findFirst({
    where: { id: caseId, userId: action.userId },
    include: { tenant: true },
  });
  if (!theCase?.tenant) throw new Error('Case has no tenant to reply to');

  const last = await prisma.caseMessage.findFirst({
    where: { caseId, kind: 'email_in' },
    orderBy: { createdAt: 'desc' },
  });
  const [sender, settings] = await Promise.all([senderFor(action.userId), getSettings(action.userId)]);
  const body = typeof payload.body === 'string' ? payload.body : '';
  if (!body.trim()) throw new Error('Reply is empty');
  const baseSubject = last?.subject || theCase.title;
  const subject =
    typeof payload.subject === 'string' && payload.subject.trim()
      ? payload.subject.trim()
      : replySubject(baseSubject);
  const refs = last?.references ? (JSON.parse(last.references) as string[]) : [];
  return {
    caseId,
    mail: {
      from: sender.from,
      fromName: sender.fromName,
      to: [theCase.tenant.email],
      subject,
      text: withSignature(body, settings.signature),
      inReplyTo: last?.messageId ?? null,
      references: last?.messageId ? [...refs, last.messageId] : refs,
    },
  };
}

async function recordOutbound(caseId: string, mail: OutboundMail): Promise<void> {
  await prisma.caseMessage.create({
    data: {
      caseId,
      kind: 'email_out',
      messageId: mail.messageId,
      inReplyTo: mail.inReplyTo ?? null,
      references: JSON.stringify(mail.references ?? []),
      fromAddress: mail.from,
      toAddress: mail.to.join(', '),
      subject: mail.subject,
      body: mail.text,
    },
  });
  await prisma.case.update({ where: { id: caseId }, data: { updatedAt: new Date() } });
}

export async function withProvider<T>(
  ctx: ExecutorContext,
  userId: string,
  fn: (provider: MailProvider) => Promise<T>
): Promise<T> {
  const provider = await ctx.services.mail.forUser(userId);
  if (!provider) throw new Error('No email account is connected');
  try {
    return await fn(provider);
  } finally {
    await provider.close().catch(() => undefined);
  }
}

async function sendToTenant(action: AgentAction, ctx: ExecutorContext) {
  const { mail, caseId } = await buildTenantReply(action, ctx.payload);
  const sent = await withProvider(ctx, action.userId, (provider) =>
    sendTracked(action, provider, mail)
  );
  await recordOutbound(caseId, sent);
  return { status: 'sent' as const, result: { messageId: sent.messageId } };
}

export { recordOutbound };

export function registerMailExecutors(): void {
  // send_ack and send_reply share one path; the only difference is policy.
  registerExecutor('send_ack', { execute: sendToTenant });
  registerExecutor('send_reply', { execute: sendToTenant });

  registerExecutor('draft_reply', {
    async execute(action, ctx) {
      const { mail } = await buildTenantReply(action, ctx.payload);
      const messageId = newMessageId(mail.from);
      await withProvider(ctx, action.userId, (provider) => provider.saveDraft({ ...mail, messageId }));
      return { result: { draftMessageId: messageId } };
    },
  });
}
