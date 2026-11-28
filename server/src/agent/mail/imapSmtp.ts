import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import {
  MailAuthError,
  SendOutcomeUnknownError,
  type ConnectionTest,
  type HeaderBatch,
  type InboundMail,
  type MailProvider,
  type OutboundMail,
} from './types.js';

export interface MailAccountConfig {
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  username: string;
  password: string;
  fromAddress: string;
  fromName?: string;
  draftsFolder: string;
  sentFolder: string;
  /** Append a copy to Sent after SMTP. Off for Gmail, which does it itself. */
  appendToSent?: boolean;
}

/** Minimal slices of the libraries so tests can inject stubs. */
export interface ImapLike {
  connect(): Promise<void>;
  logout(): Promise<void>;
  getMailboxLock(path: string): Promise<{ release(): void }>;
  mailbox: false | { uidValidity?: bigint | number; uidNext?: number };
  fetchAll(range: string, query: object, options?: object): Promise<
    Array<{
      uid: number;
      envelope?: {
        messageId?: string;
        inReplyTo?: string;
        subject?: string;
        date?: Date;
        from?: Array<{ address?: string }>;
      };
      headers?: Buffer;
    }>
  >;
  fetchOne(seq: string, query: object, options?: object): Promise<false | { source?: Buffer }>;
  append(path: string, content: Buffer, flags?: string[]): Promise<unknown>;
  search(query: object, options?: object): Promise<number[] | false | undefined>;
}

export interface TransportLike {
  sendMail(options: object): Promise<unknown>;
  verify(): Promise<unknown>;
}

export interface MailLibs {
  createImap(config: MailAccountConfig): ImapLike;
  createTransport(config: MailAccountConfig): TransportLike;
  /** Builds the raw RFC 822 bytes for an APPEND. */
  buildRaw(options: object): Promise<Buffer>;
}

const realLibs: MailLibs = {
  createImap: (c) =>
    new ImapFlow({
      host: c.imapHost,
      port: c.imapPort,
      secure: c.imapSecure,
      auth: { user: c.username, pass: c.password },
      logger: false,
    }) as unknown as ImapLike,
  createTransport: (c) =>
    nodemailer.createTransport({
      host: c.smtpHost,
      port: c.smtpPort,
      secure: c.smtpSecure,
      auth: { user: c.username, pass: c.password },
      connectionTimeout: 15_000,
      socketTimeout: 30_000,
    }) as unknown as TransportLike,
  async buildRaw(options) {
    const t = nodemailer.createTransport({ streamTransport: true, buffer: true });
    const info = (await t.sendMail(options)) as { message: Buffer };
    return info.message;
  },
};

/** nodemailer error codes where nothing can have been delivered. */
const NOT_SENT_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EDNS', 'EAUTH', 'ECONNECTION', 'ESOCKET', 'ETLS']);

function parseHeaderIds(value: string | undefined): string[] {
  return value ? (value.match(/<[^>]+>/g) ?? []) : [];
}

function headerValue(raw: Buffer | undefined, name: string): string | undefined {
  if (!raw) return undefined;
  // Unfold continuation lines, then find the header.
  const text = raw.toString('utf8').replace(/\r?\n[ \t]+/g, ' ');
  const match = new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(text);
  return match?.[1];
}

export function toMessageOptions(mail: OutboundMail) {
  return {
    from: mail.fromName ? { name: mail.fromName, address: mail.from } : mail.from,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    messageId: mail.messageId,
    inReplyTo: mail.inReplyTo ?? undefined,
    references: mail.references?.length ? mail.references : undefined,
  };
}

export class ImapSmtpMailProvider implements MailProvider {
  constructor(
    private readonly config: MailAccountConfig,
    private readonly libs: MailLibs = realLibs
  ) {}

  private async withImap<T>(fn: (imap: ImapLike) => Promise<T>): Promise<T> {
    const imap = this.libs.createImap(this.config);
    try {
      await imap.connect();
    } catch (error) {
      throw wrapImapError(error);
    }
    try {
      return await fn(imap);
    } finally {
      await imap.logout().catch(() => undefined);
    }
  }

  async fetchHeaders(afterUid: number | null): Promise<HeaderBatch> {
    return this.withImap(async (imap) => {
      const lock = await imap.getMailboxLock('INBOX');
      try {
        const box = imap.mailbox || { uidValidity: 0, uidNext: 1 };
        const uidValidity = String(box.uidValidity ?? 0);
        const highestUid = Math.max(0, (box.uidNext ?? 1) - 1);
        // Baselining (afterUid null) needs no messages at all.
        if (afterUid === null || highestUid <= afterUid) {
          return { uidValidity, highestUid, envelopes: [] };
        }
        const rows = await imap.fetchAll(
          `${afterUid + 1}:*`,
          { uid: true, envelope: true, headers: ['references', 'in-reply-to', 'message-id'] },
          { uid: true }
        );
        const envelopes = rows
          .filter((r) => r.uid > afterUid)
          .map((r) => ({
            uid: r.uid,
            messageId: r.envelope?.messageId ?? headerValue(r.headers, 'message-id') ?? null,
            inReplyTo: r.envelope?.inReplyTo ?? headerValue(r.headers, 'in-reply-to') ?? null,
            references: parseHeaderIds(headerValue(r.headers, 'references')),
            from: (r.envelope?.from?.[0]?.address ?? '').toLowerCase(),
            subject: r.envelope?.subject ?? '',
            date: r.envelope?.date ?? new Date(),
          }));
        return { uidValidity, highestUid, envelopes };
      } finally {
        lock.release();
      }
    });
  }

  async fetchBody(uid: number): Promise<InboundMail> {
    return this.withImap(async (imap) => {
      const lock = await imap.getMailboxLock('INBOX');
      try {
        const msg = await imap.fetchOne(String(uid), { source: true, uid: true }, { uid: true });
        if (!msg || !msg.source) throw new Error(`Message ${uid} not found`);
        const parsed = await simpleParser(msg.source);
        const from = parsed.from?.value?.[0]?.address?.toLowerCase() ?? '';
        const toField = Array.isArray(parsed.to) ? parsed.to[0] : parsed.to;
        return {
          uid,
          messageId: parsed.messageId ?? null,
          inReplyTo: parsed.inReplyTo ?? null,
          references: Array.isArray(parsed.references)
            ? parsed.references
            : parsed.references
              ? [parsed.references]
              : [],
          from,
          to: toField?.value?.[0]?.address ?? null,
          subject: parsed.subject ?? '',
          date: parsed.date ?? new Date(),
          text: parsed.text ?? '',
          attachments: parsed.attachments.map((a) => ({
            filename: a.filename ?? 'attachment',
            contentType: a.contentType,
            size: a.size,
          })),
        };
      } finally {
        lock.release();
      }
    });
  }

  async saveDraft(mail: OutboundMail): Promise<void> {
    const raw = await this.libs.buildRaw(toMessageOptions(mail));
    await this.withImap((imap) => imap.append(this.config.draftsFolder, raw, ['\\Draft']));
  }

  async send(mail: OutboundMail): Promise<void> {
    const transport = this.libs.createTransport(this.config);
    try {
      await transport.sendMail(toMessageOptions(mail));
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'EAUTH') throw new MailAuthError('SMTP authentication failed');
      if (code && NOT_SENT_CODES.has(code)) throw error;
      // Anything else (timeouts, dropped connection mid-DATA) may have delivered.
      throw new SendOutcomeUnknownError(
        `SMTP outcome unknown: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    if (this.config.appendToSent !== false) {
      try {
        const raw = await this.libs.buildRaw(toMessageOptions(mail));
        await this.withImap((imap) => imap.append(this.config.sentFolder, raw, ['\\Seen']));
      } catch (error) {
        // The mail is out; failing here would wrongly suggest it was not.
        console.error('[agent] could not append sent copy:', error);
      }
    }
  }

  async findInSent(messageId: string): Promise<boolean> {
    return this.withImap(async (imap) => {
      const lock = await imap.getMailboxLock(this.config.sentFolder);
      try {
        const found = await imap.search({ header: { 'message-id': messageId } }, { uid: true });
        return Array.isArray(found) && found.length > 0;
      } finally {
        lock.release();
      }
    });
  }

  async testConnection(): Promise<ConnectionTest> {
    const result: ConnectionTest = { imap: { ok: true }, smtp: { ok: true } };
    try {
      await this.withImap(async (imap) => {
        const lock = await imap.getMailboxLock('INBOX');
        lock.release();
      });
    } catch (error) {
      result.imap = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    try {
      await this.libs.createTransport(this.config).verify();
    } catch (error) {
      result.smtp = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    return result;
  }

  async close(): Promise<void> {
    /* connections are opened per operation */
  }
}

function wrapImapError(error: unknown): Error {
  const e = error as { authenticationFailed?: boolean; message?: string };
  if (e?.authenticationFailed) return new MailAuthError('IMAP authentication failed');
  return error instanceof Error ? error : new Error(String(error));
}
