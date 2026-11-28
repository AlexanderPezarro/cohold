import { z } from 'zod';
import { CaseCategorySchema, TradeSchema, UrgencySchema } from './enums.js';

/** Structured output of the triage (classify/extract) step. */
export const TriageResultSchema = z.object({
  category: CaseCategorySchema,
  /** Only meaningful for repairs; use "routine" otherwise. */
  urgency: UrgencySchema,
  trade: TradeSchema.nullable(),
  summary: z.string().max(600),
  title: z.string().max(120),
  /** 0..1 confidence in the category. */
  categoryConfidence: z.number().min(0).max(1),
  /** 0..1 confidence in the property when several leases are active. */
  propertyConfidence: z.number().min(0).max(1),
  /** Index into the candidate property list given in the prompt, or null. */
  propertyIndex: z.number().int().min(0).nullable(),
  /** Attachment filenames that look like photo evidence. */
  evidenceAttachments: z.array(z.string()).max(20),
  accessWindows: z.string().max(300).nullable(),
});
export type TriageResult = z.infer<typeof TriageResultSchema>;

/** Draft text only. Recipients, subject threading etc. are never LLM output. */
export const DraftSchema = z.object({
  body: z.string().min(1).max(4000),
});
export type Draft = z.infer<typeof DraftSchema>;

export const QuoteExtractionSchema = z.object({
  hasQuote: z.boolean(),
  amountGbp: z.number().nonnegative().nullable(),
  availability: z.string().max(300).nullable(),
  declined: z.boolean(),
  summary: z.string().max(400),
});
export type QuoteExtraction = z.infer<typeof QuoteExtractionSchema>;

/** Ranking returns indices into the candidate list shown in the prompt. */
export const RankingSchema = z.object({
  order: z.array(z.number().int().min(0)).max(30),
  notes: z.array(z.object({ index: z.number().int().min(0), note: z.string().max(200) })).max(30),
});
export type Ranking = z.infer<typeof RankingSchema>;

/** Candidates parsed out of web search results (always unverified). */
export const WebCandidatesSchema = z.object({
  candidates: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        phone: z.string().max(40).nullable(),
        website: z.string().max(300).nullable(),
        rating: z.number().min(0).max(5).nullable(),
        reviewCount: z.number().int().nonnegative().nullable(),
      })
    )
    .max(10),
});
export type WebCandidates = z.infer<typeof WebCandidatesSchema>;
