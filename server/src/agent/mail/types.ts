export interface MailEnvelope {
  uid: number;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  /** Lower-cased sender address. */
  from: string;
  subject: string;
  date: Date;
}

export interface InboundMail extends MailEnvelope {
  to: string | null;
  text: string;
  attachments: { filename: string; contentType: string; size: number }[];
}

export interface OutboundMail {
  /** Pre-generated RFC Message-ID (with angle brackets). */
  messageId: string;
  from: string;
  fromName?: string;
  to: string[];
  subject: string;
  text: string;
  inReplyTo?: string | null;
  references?: string[];
}

export interface HeaderBatch {
  uidValidity: string;
  /** Highest UID currently in the mailbox, used to baseline a fresh connection. */
  highestUid: number;
  envelopes: MailEnvelope[];
}

export interface ConnectionTest {
  imap: { ok: boolean; error?: string };
  smtp: { ok: boolean; error?: string };
}

/**
 * Everything the agent needs from a mailbox. The IMAP/SMTP implementation and
 * the in-memory fake both satisfy it, so workflows and tests never care which.
 */
export interface MailProvider {
  /** Headers only (never bodies) for messages with UID greater than `afterUid`. */
  fetchHeaders(afterUid: number | null): Promise<HeaderBatch>;
  fetchBody(uid: number): Promise<InboundMail>;
  /** IMAP APPEND into the Drafts folder, flagged \Draft. */
  saveDraft(mail: OutboundMail): Promise<void>;
  /** SMTP send. Resolves only once the server accepted the message. */
  send(mail: OutboundMail): Promise<void>;
  /** Is a message with this Message-ID in the Sent folder? */
  findInSent(messageId: string): Promise<boolean>;
  testConnection(): Promise<ConnectionTest>;
  close(): Promise<void>;
}

export interface MailProviderFactory {
  forUser(userId: string): Promise<MailProvider | null>;
  /** A provider for a not-yet-saved account, used by the Settings "test connection" button. */
  forAccount(config: import('./imapSmtp.js').MailAccountConfig): MailProvider;
}

/** The SMTP conversation may have delivered the mail; never resend automatically. */
export class SendOutcomeUnknownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SendOutcomeUnknownError';
  }
}

/** Authentication failed: surfaces as an Integration `error` state. */
export class MailAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MailAuthError';
  }
}
