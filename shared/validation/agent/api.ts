import { z } from 'zod';
import { ActionTypeSchema, PolicyModeSchema, TradeSchema } from './enums.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

export const ConnectImapSchema = z.object({
  imapHost: z.string().min(1).max(255),
  imapPort: z.number().int().min(1).max(65535).default(993),
  imapSecure: z.boolean().default(true),
  smtpHost: z.string().min(1).max(255),
  smtpPort: z.number().int().min(1).max(65535).default(465),
  smtpSecure: z.boolean().default(true),
  username: z.string().min(1).max(255),
  password: z.string().min(1).max(500),
  fromAddress: z.string().email(),
  fromName: z.string().max(100).optional(),
  draftsFolder: z.string().max(100).default('Drafts'),
  sentFolder: z.string().max(100).default('Sent'),
});
export type ConnectImap = z.infer<typeof ConnectImapSchema>;

export const UpdatePolicySchema = z.object({
  mode: PolicyModeSchema,
});
export type UpdatePolicy = z.infer<typeof UpdatePolicySchema>;

export const PolicyViewSchema = z.object({
  actionType: ActionTypeSchema,
  label: z.string(),
  mode: PolicyModeSchema,
  locked: z.boolean(),
  risk: z.enum(['low', 'medium', 'high']),
});
export type PolicyView = z.infer<typeof PolicyViewSchema>;

export const ApproveActionSchema = z.object({
  /** Edited fields; only the listed keys are accepted. */
  edits: z
    .object({
      subject: z.string().max(300).optional(),
      body: z.string().max(10000).optional(),
    })
    .optional(),
});
export type ApproveAction = z.infer<typeof ApproveActionSchema>;

export const RejectActionSchema = z.object({
  reason: z.string().max(1000).optional(),
});
export type RejectAction = z.infer<typeof RejectActionSchema>;

export const UpdateAgentSettingsSchema = z.object({
  paused: z.boolean().optional(),
  quietHoursStart: hhmm.nullable().optional(),
  quietHoursEnd: hhmm.nullable().optional(),
  timezone: z.string().min(1).max(64).optional(),
  monthlyBudgetGbp: z.number().min(0).max(10000).optional(),
  signature: z.string().max(1000).optional(),
  dailyDigest: z.boolean().optional(),
});
export type UpdateAgentSettings = z.infer<typeof UpdateAgentSettingsSchema>;

const postcodeDistrict = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{1,2}\d[A-Z\d]?$/, 'Postcode district, e.g. SW1 or E14');

export const CreateContractorSchema = z.object({
  name: z.string().min(1).max(120),
  trades: z.array(TradeSchema).min(1),
  phone: z.string().max(40).nullable().optional(),
  email: z.string().email().nullable().optional(),
  website: z.string().max(300).nullable().optional(),
  areas: z.array(postcodeDistrict).max(50).default([]),
  gasSafeNumber: z.string().max(20).nullable().optional(),
  niceicNumber: z.string().max(20).nullable().optional(),
  rateNotes: z.string().max(500).nullable().optional(),
  preferred: z.boolean().default(false),
  rating: z.number().int().min(1).max(5).nullable().optional(),
});
export type CreateContractor = z.infer<typeof CreateContractorSchema>;

export const UpdateContractorSchema = CreateContractorSchema.partial();
export type UpdateContractor = z.infer<typeof UpdateContractorSchema>;

export const UpdateCaseSchema = z.object({
  status: z.enum(['open', 'awaiting_contractor', 'scheduled', 'resolved']).optional(),
  note: z.string().max(4000).optional(),
});
export type UpdateCase = z.infer<typeof UpdateCaseSchema>;
