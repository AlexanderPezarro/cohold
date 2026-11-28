import { z } from 'zod';

export const ACTION_TYPES = [
  'create_case',
  'add_case_note',
  'notify_landlord',
  'send_ack',
  'draft_reply',
  'send_reply',
  'request_quote',
  'accept_quote',
  'add_contractor',
  'save_shortlist',
  'record_quote',
] as const;
export const ActionTypeSchema = z.enum(ACTION_TYPES);
export type ActionType = z.infer<typeof ActionTypeSchema>;

export const ActionStatusSchema = z.enum([
  'proposed',
  'approved',
  'rejected',
  'sending',
  'sent',
  'failed',
  'executed',
  'undone',
]);
export type ActionStatus = z.infer<typeof ActionStatusSchema>;

export const PolicyModeSchema = z.enum(['auto', 'approve', 'off']);
export type PolicyMode = z.infer<typeof PolicyModeSchema>;

export const RiskTierSchema = z.enum(['low', 'medium', 'high']);
export type RiskTier = z.infer<typeof RiskTierSchema>;

export const JobStatusSchema = z.enum([
  'pending',
  'claimed',
  'done',
  'failed',
  'dead',
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const CaseCategorySchema = z.enum([
  'repair',
  'rent_payment',
  'notice_to_quit',
  'complaint',
  'access_request',
  'general',
  'unclear',
]);
export type CaseCategory = z.infer<typeof CaseCategorySchema>;

export const UrgencySchema = z.enum(['emergency', 'urgent', 'routine']);
export type Urgency = z.infer<typeof UrgencySchema>;

export const CaseStatusSchema = z.enum([
  'open',
  'awaiting_contractor',
  'scheduled',
  'resolved',
]);
export type CaseStatus = z.infer<typeof CaseStatusSchema>;

export const TRADES = [
  'plumber',
  'electrician',
  'gas_engineer',
  'heating_engineer',
  'locksmith',
  'roofer',
  'builder',
  'carpenter',
  'pest_control',
  'appliance_repair',
  'general_maintenance',
] as const;
export const TradeSchema = z.enum(TRADES);
export type Trade = z.infer<typeof TradeSchema>;

/** Trades whose practitioners must be on the Gas Safe register. */
export const GAS_TRADES: readonly Trade[] = [
  'gas_engineer',
  'heating_engineer',
];

export interface ActionDefinition {
  label: string;
  risk: RiskTier;
  defaultMode: PolicyMode;
  /** Money / legal actions: can never be set to auto. */
  locked: boolean;
  /**
   * Modes the landlord may choose. Internal bookkeeping (cases, notes, alerts)
   * has nothing to approve; money/legal actions can never be auto.
   */
  allowed: PolicyMode[];
}

/**
 * Single source of truth for risk tiers and default policies (design section 2).
 * `locked` rows are seeded as `approve` and refuse to be moved to `auto`.
 */
export const ACTION_DEFINITIONS: Record<ActionType, ActionDefinition> = {
  create_case: {
    label: 'Open a case',
    risk: 'low',
    defaultMode: 'auto',
    locked: false,
    allowed: ['auto', 'off'],
  },
  add_case_note: {
    label: 'Add case note',
    risk: 'low',
    defaultMode: 'auto',
    locked: false,
    allowed: ['auto', 'off'],
  },
  notify_landlord: {
    label: 'Notify me',
    risk: 'low',
    defaultMode: 'auto',
    locked: false,
    allowed: ['auto', 'off'],
  },
  send_ack: {
    label: 'Acknowledge tenant email',
    risk: 'medium',
    defaultMode: 'auto',
    locked: false,
    allowed: ['auto', 'approve', 'off'],
  },
  draft_reply: {
    label: 'Draft a reply (saved to Drafts)',
    risk: 'low',
    defaultMode: 'auto',
    locked: false,
    allowed: ['auto', 'approve', 'off'],
  },
  send_reply: {
    label: 'Send a reply to a tenant',
    risk: 'medium',
    defaultMode: 'approve',
    locked: false,
    allowed: ['auto', 'approve', 'off'],
  },
  request_quote: {
    label: 'Contact contractors for quotes',
    risk: 'medium',
    defaultMode: 'approve',
    locked: false,
    allowed: ['auto', 'approve', 'off'],
  },
  accept_quote: {
    label: 'Accept a quote / hire',
    risk: 'high',
    defaultMode: 'approve',
    locked: true,
    allowed: ['approve', 'off'],
  },
  add_contractor: {
    label: 'Add contractor to directory',
    risk: 'low',
    defaultMode: 'approve',
    locked: false,
    allowed: ['auto', 'approve', 'off'],
  },
  save_shortlist: {
    label: 'Shortlist contractors',
    risk: 'low',
    defaultMode: 'auto',
    locked: false,
    allowed: ['auto', 'off'],
  },
  record_quote: {
    label: 'Record a contractor quote',
    risk: 'low',
    defaultMode: 'auto',
    locked: false,
    allowed: ['auto', 'off'],
  },
};
