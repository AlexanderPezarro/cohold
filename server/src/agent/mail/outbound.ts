import { randomUUID } from 'node:crypto';
import prisma from '../../db/client.js';
import type { AgentServices } from '../services.js';
import type { MailProvider, OutboundMail } from './types.js';

export function newMessageId(fromAddress: string): string {
  const domain = fromAddress.split('@')[1] || 'cohold.local';
  return `<${randomUUID()}@${domain}>`;
}

/**
 * At-most-once send. The gate has already moved the action to `sending`; here we
 * make sure its Message-ID is persisted *before* the SMTP conversation starts, so
 * a crash mid-send can later be reconciled against the Sent folder. If SMTP's
 * outcome is unclear the provider throws SendOutcomeUnknownError and the action
 * stays `sending` - it is never retried automatically.
 */
export async function sendTracked(
  action: { id: string; messageId: string | null },
  provider: MailProvider,
  mail: Omit<OutboundMail, 'messageId'>
): Promise<OutboundMail> {
  let messageId = action.messageId;
  if (!messageId) {
    messageId = newMessageId(mail.from);
    await prisma.agentAction.update({ where: { id: action.id }, data: { messageId } });
  }
  const full: OutboundMail = { ...mail, messageId };
  await provider.send(full);
  return full;
}

export const SEND_GRACE_MS = 2 * 60 * 1000;
export const SEND_GIVE_UP_MS = 15 * 60 * 1000;
const MAIL_TYPES = ['send_ack', 'send_reply', 'request_quote', 'accept_quote'];

/**
 * Resolves actions stuck in `sending` by looking for their Message-ID in Sent.
 * Found -> `sent`. Still absent after the give-up window -> back to the inbox
 * for the landlord to decide; never auto-resent.
 */
export async function reconcileSendingActions(services: AgentServices): Promise<number> {
  const now = services.now();
  const stuck = await prisma.agentAction.findMany({
    where: {
      status: 'sending',
      messageId: { not: null },
      type: { in: MAIL_TYPES },
      updatedAt: { lt: new Date(now.getTime() - SEND_GRACE_MS) },
    },
  });
  let resolved = 0;
  for (const action of stuck) {
    const provider = await services.mail.forUser(action.userId);
    if (!provider) continue;
    try {
      const found = await provider.findInSent(action.messageId!);
      if (found) {
        await prisma.agentAction.updateMany({
          where: { id: action.id, status: 'sending' },
          data: { status: 'sent', executedAt: now, error: null },
        });
        resolved++;
      } else if (now.getTime() - action.updatedAt.getTime() >= SEND_GIVE_UP_MS) {
        await prisma.agentAction.updateMany({
          where: { id: action.id, status: 'sending' },
          data: {
            status: 'proposed',
            requiresApproval: true,
            error:
              'Could not confirm this was sent (not found in your Sent folder). Check before sending again.',
          },
        });
        resolved++;
      }
    } catch (error) {
      console.error('[agent] reconcile failed for', action.id, error);
    }
  }
  return resolved;
}
