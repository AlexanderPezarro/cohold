import prisma from '../../db/client.js';
import { proposeAction } from '../gate.js';
import { enqueueJob } from '../queue.js';
import type { AgentServices } from '../services.js';
import { buildSenderIndex } from './senders.js';
import { MailAuthError, type InboundMail } from './types.js';

const MAX_BODY_CHARS = 20_000;

/** Job payload for both mail triggers. */
export interface EmailJobPayload {
  integrationId: string;
  uid: number;
  email: {
    messageId: string | null;
    inReplyTo: string | null;
    references: string[];
    from: string;
    to: string | null;
    subject: string;
    body: string;
    attachments: InboundMail['attachments'];
  };
  tenantId?: string;
  contractorId?: string | null;
  caseContractorId?: string | null;
  caseId?: string | null;
}

export function toPayloadEmail(mail: InboundMail): EmailJobPayload['email'] {
  return {
    messageId: mail.messageId,
    inReplyTo: mail.inReplyTo,
    references: mail.references,
    from: mail.from,
    to: mail.to,
    subject: mail.subject,
    body: mail.text.length > MAX_BODY_CHARS ? `${mail.text.slice(0, MAX_BODY_CHARS)}\n[truncated]` : mail.text,
    attachments: mail.attachments,
  };
}

export interface PollResult {
  seen: number;
  enqueued: number;
  baselined: boolean;
}

/**
 * One poll of one user's mailbox. Headers first; only mail from a known tenant or
 * contractor has its body fetched and turned into a job. The last UID is persisted
 * as we go so a crash re-reads at most one message, and the idempotency key makes
 * even that harmless.
 */
export async function pollUser(userId: string, services: AgentServices): Promise<PollResult> {
  const integration = await prisma.integration.findUnique({
    where: { userId_type: { userId, type: 'imap' } },
  });
  const result: PollResult = { seen: 0, enqueued: 0, baselined: false };
  if (!integration || integration.status === 'paused') return result;
  const provider = await services.mail.forUser(userId);
  if (!provider) return result;

  try {
    const first = await provider.fetchHeaders(integration.lastUid);
    let lastUid = integration.lastUid;
    const validityChanged =
      integration.uidValidity !== null && integration.uidValidity !== first.uidValidity;

    // Fresh connection, or the server renumbered the mailbox: start from "now"
    // rather than ingesting the whole history.
    if (lastUid === null || validityChanged) {
      await prisma.integration.update({
        where: { id: integration.id },
        data: {
          lastUid: first.highestUid,
          uidValidity: first.uidValidity,
          lastSyncAt: services.now(),
          status: 'active',
          lastError: null,
        },
      });
      return { ...result, baselined: true };
    }

    const batch = first;
    const index = await buildSenderIndex(userId);
    const envelopes = [...batch.envelopes].sort((a, b) => a.uid - b.uid);
    result.seen = envelopes.length;

    for (const envelope of envelopes) {
      const match = index.get(envelope.from);
      if (match) {
        const mail = await provider.fetchBody(envelope.uid);
        const workflow = match.kind === 'tenant' ? 'tenant_triage' : 'contractor_reply';
        const jobType = match.kind === 'tenant' ? 'email.received' : 'contractor.replied';
        const key = `email:${userId}:${envelope.messageId ?? `uid-${batch.uidValidity}-${envelope.uid}`}:${workflow}`;
        const payload: EmailJobPayload = {
          integrationId: integration.id,
          uid: envelope.uid,
          email: toPayloadEmail(mail),
          ...(match.kind === 'tenant'
            ? { tenantId: match.tenantId }
            : {
                contractorId: match.contractorId,
                caseContractorId: match.caseContractorId,
                caseId: match.caseId,
              }),
        };
        const { created } = await enqueueJob({ userId, type: jobType, payload: payload as never, idempotencyKey: key });
        if (created) result.enqueued++;
      }
      lastUid = envelope.uid;
      await prisma.integration.update({
        where: { id: integration.id },
        data: { lastUid },
      });
    }
    await prisma.integration.update({
      where: { id: integration.id },
      data: {
        lastUid: Math.max(lastUid ?? 0, batch.highestUid),
        uidValidity: batch.uidValidity,
        lastSyncAt: services.now(),
        status: 'active',
        lastError: null,
      },
    });
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const isAuth = error instanceof MailAuthError;
    await prisma.integration.update({
      where: { id: integration.id },
      data: { lastError: message, ...(isAuth ? { status: 'error' } : {}) },
    });
    if (isAuth && integration.status !== 'error') {
      await proposeAction(userId, null, {
        type: 'notify_landlord',
        payload: {
          subject: 'Cohold agent: your email connection stopped working',
          body: `The agent could not sign in to your mailbox (${message}). Update the app password in Settings > Agent.`,
          urgency: 'urgent',
          email: true,
        },
        dedupeKey: `integration-error:${integration.id}:${integration.updatedAt.getTime()}`,
      });
    }
    return result;
  }
}

/** Per-integration reconnect backoff so a dead mailbox is not hammered. */
const nextAttempt = new Map<string, number>();

export async function pollAllIntegrations(services: AgentServices): Promise<void> {
  const integrations = await prisma.integration.findMany({
    where: { type: 'imap', status: { in: ['active', 'error'] } },
    select: { id: true, userId: true, status: true },
  });
  const now = services.now().getTime();
  for (const integration of integrations) {
    if ((nextAttempt.get(integration.id) ?? 0) > now) continue;
    await pollUser(integration.userId, services);
    const after = await prisma.integration.findUnique({ where: { id: integration.id } });
    if (after?.status === 'error' || after?.lastError) {
      const failures = (nextAttempt.get(`${integration.id}:n`) ?? 0) + 1;
      nextAttempt.set(`${integration.id}:n`, failures);
      nextAttempt.set(integration.id, now + Math.min(30 * 60_000, 60_000 * 2 ** failures));
    } else {
      nextAttempt.delete(integration.id);
      nextAttempt.delete(`${integration.id}:n`);
    }
  }
}
