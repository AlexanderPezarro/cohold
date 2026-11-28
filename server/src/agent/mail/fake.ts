import {
  SendOutcomeUnknownError,
  type ConnectionTest,
  type HeaderBatch,
  type InboundMail,
  type MailProvider,
  type MailProviderFactory,
  type OutboundMail,
} from './types.js';

export interface FakeInboundInit {
  from: string;
  subject: string;
  text: string;
  messageId?: string;
  inReplyTo?: string | null;
  references?: string[];
  to?: string;
  attachments?: InboundMail['attachments'];
}

/** In-memory mailbox + SMTP. Deterministic, no network. */
export class InMemoryMailProvider implements MailProvider {
  inbox: InboundMail[] = [];
  drafts: OutboundMail[] = [];
  sent: OutboundMail[] = [];
  /** What SMTP actually delivered (may differ from `sent` after a simulated timeout). */
  delivered: OutboundMail[] = [];
  uidValidity = '1';
  private nextUid = 1;
  bodyFetches: number[] = [];

  /** Next send throws before delivering anything (refused / auth). */
  failNextSend: Error | null = null;
  /** Next send delivers, then reports a timeout, and skips the Sent copy. */
  timeoutAfterDelivery = false;
  /** Whether successful sends leave a copy in Sent. */
  savesToSent = true;
  connection: ConnectionTest = { imap: { ok: true }, smtp: { ok: true } };

  deliver(init: FakeInboundInit): InboundMail {
    const mail: InboundMail = {
      uid: this.nextUid++,
      messageId: init.messageId ?? `<in-${this.nextUid}@tenant.example>`,
      inReplyTo: init.inReplyTo ?? null,
      references: init.references ?? [],
      from: init.from.toLowerCase(),
      to: init.to ?? null,
      subject: init.subject,
      text: init.text,
      date: new Date(),
      attachments: init.attachments ?? [],
    };
    this.inbox.push(mail);
    return mail;
  }

  async fetchHeaders(afterUid: number | null): Promise<HeaderBatch> {
    const highestUid = this.inbox.reduce((m, x) => Math.max(m, x.uid), 0);
    const envelopes = this.inbox
      .filter((m) => afterUid === null || m.uid > afterUid)
      .map(({ uid, messageId, inReplyTo, references, from, subject, date }) => ({
        uid, messageId, inReplyTo, references, from, subject, date,
      }));
    return { uidValidity: this.uidValidity, highestUid, envelopes };
  }

  async fetchBody(uid: number): Promise<InboundMail> {
    this.bodyFetches.push(uid);
    const mail = this.inbox.find((m) => m.uid === uid);
    if (!mail) throw new Error(`No message with uid ${uid}`);
    return mail;
  }

  async saveDraft(mail: OutboundMail): Promise<void> {
    this.drafts.push(mail);
  }

  async send(mail: OutboundMail): Promise<void> {
    if (this.failNextSend) {
      const error = this.failNextSend;
      this.failNextSend = null;
      throw error;
    }
    this.delivered.push(mail);
    if (this.timeoutAfterDelivery) {
      this.timeoutAfterDelivery = false;
      throw new SendOutcomeUnknownError('SMTP timed out after DATA');
    }
    if (this.savesToSent) this.sent.push(mail);
  }

  async findInSent(messageId: string): Promise<boolean> {
    return this.sent.some((m) => m.messageId === messageId);
  }

  async testConnection(): Promise<ConnectionTest> {
    return this.connection;
  }

  async close(): Promise<void> {
    /* nothing to release */
  }
}

/** Hands every user the same provider unless told otherwise. */
export class FakeMailFactory implements MailProviderFactory {
  providers = new Map<string, InMemoryMailProvider>();
  constructor(private readonly shared?: InMemoryMailProvider) {}
  forAccount(): MailProvider {
    return this.shared ?? new InMemoryMailProvider();
  }
  forUser(userId: string): Promise<MailProvider | null> {
    if (this.shared) return Promise.resolve(this.shared);
    return Promise.resolve(this.providers.get(userId) ?? null);
  }
}
