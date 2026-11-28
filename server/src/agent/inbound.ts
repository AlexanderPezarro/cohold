/** Shape of an inbound email as carried on a job and stored on a CaseMessage. */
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

/** Payload of the `email.received` job. */
export interface TriageJobPayload {
  email: InboundEmailPayload;
  tenantId?: string;
}
