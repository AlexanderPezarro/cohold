import prisma from '../../db/client.js';
import { QuoteExtractionSchema } from '../../../../shared/validation/agent/index.js';
import type { InboundEmailPayload } from '../inbound.js';
import { NonRetryableError, type Workflow } from '../types.js';

const EXTRACT_SYSTEM = `You read a reply from a tradesperson to a landlord's request for a quote (UK). Extract whether it contains a price, the price in pounds as a single number (for a range use the upper figure; for hourly rates only, null), their availability in a short phrase, whether they declined or cannot help, and a one-sentence summary. Never invent figures that are not in the email.`;

interface ReplyPayload {
  email: InboundEmailPayload;
  contractorId?: string | null;
  caseContractorId?: string | null;
  caseId?: string | null;
}

export const contractorReplyWorkflow: Workflow = {
  name: 'contractor_reply',
  triggers: ['contractor.replied'],

  async run(ctx) {
    const payload = JSON.parse(ctx.job.payload) as ReplyPayload;
    const { email } = payload;
    if (!email) throw new NonRetryableError('Job has no email');
    const from = email.from.toLowerCase();

    // Threading wins: a reply to our request points at the exact case it belongs to.
    const refs = [email.inReplyTo, ...email.references].filter((v): v is string => !!v);
    let cc = null as Awaited<ReturnType<typeof findByThread>> | null;
    if (refs.length) cc = await findByThread(ctx.userId, refs, from);
    if (!cc && payload.caseContractorId) {
      cc = await prisma.caseContractor.findFirst({
        where: { id: payload.caseContractorId, case: { userId: ctx.userId } },
        include: { case: true },
      });
    }

    if (!cc) {
      await ctx.gate.propose({
        type: 'notify_landlord',
        payload: {
          subject: `Message from ${email.from} (not linked to a case)`,
          body: `${email.subject}\n\n${email.body.slice(0, 1500)}`,
          urgency: 'routine',
          email: false,
        },
        dedupeKey: `contractor-unmatched:${ctx.job.idempotencyKey}`,
      });
      return;
    }

    await ctx.gate.propose({
      type: 'add_case_note',
      caseId: cc.caseId,
      payload: { caseId: cc.caseId, email },
      dedupeKey: `note:${ctx.job.idempotencyKey}`,
    });

    const { data: quote, usage } = await ctx.services.llm.structured({
      step: 'extract',
      system: EXTRACT_SYSTEM,
      instruction: 'Extract the quote details from the contractor reply below.',
      untrusted: [{ label: 'contractor_email', text: `Subject: ${email.subject}\n\n${email.body}` }],
      schema: QuoteExtractionSchema,
    });
    await ctx.log.addUsage('extract', usage);

    // Implausible figures are dropped rather than trusted.
    const amount =
      quote.amountGbp !== null && quote.amountGbp > 0 && quote.amountGbp <= 100_000 ? quote.amountGbp : null;
    await ctx.gate.propose({
      type: 'record_quote',
      caseId: cc.caseId,
      payload: {
        caseId: cc.caseId,
        caseContractorId: cc.id,
        amountGbp: amount,
        availability: quote.availability,
        declined: quote.declined,
      },
      dedupeKey: `quote-record:${ctx.job.idempotencyKey}`,
    });

    if (quote.hasQuote && !quote.declined && amount !== null) {
      // Always an approval: accept_quote is locked and can never run automatically.
      await ctx.gate.propose({
        type: 'accept_quote',
        caseId: cc.caseId,
        payload: {
          caseId: cc.caseId,
          caseContractorId: cc.id,
          contractorName: cc.name,
          amountGbp: amount,
          availability: quote.availability,
          summary: quote.summary,
        },
        rationale: `${cc.name} quoted £${amount.toFixed(2)}`,
        dedupeKey: `accept:${cc.id}:${ctx.job.idempotencyKey}`,
      });
    }
    await ctx.gate.propose({
      type: 'notify_landlord',
      caseId: cc.caseId,
      payload: {
        subject: quote.declined
          ? `${cc.name} can't help: ${cc.case.title}`
          : `Quote from ${cc.name}${amount !== null ? `: £${amount.toFixed(2)}` : ''}`,
        body: quote.summary,
        urgency: 'routine',
        email: quote.hasQuote && !quote.declined,
      },
      dedupeKey: `quote-notify:${ctx.job.idempotencyKey}`,
    });
  },
};

async function findByThread(userId: string, refs: string[], from: string) {
  const message = await prisma.caseMessage.findFirst({
    where: { messageId: { in: refs }, case: { userId } },
  });
  if (!message) return null;
  const rows = await prisma.caseContractor.findMany({
    where: { caseId: message.caseId },
    include: { case: true },
  });
  return rows.find((r) => r.email?.toLowerCase() === from) ?? null;
}
