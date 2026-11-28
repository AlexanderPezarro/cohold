import type { Trade, Urgency } from '../../../../shared/validation/agent/index.js';

export type CandidateSource = 'directory' | 'places' | 'web';

export interface Candidate {
  source: CandidateSource;
  contractorId: string | null;
  name: string;
  phone: string | null;
  /** Only ever set from a directory Contractor row; never from the web or the model. */
  email: string | null;
  website: string | null;
  rating: number | null;
  reviewCount: number | null;
  /** Position in the source's own results (proximity proxy); lower is closer. */
  proximity: number;
  verified: boolean;
  preferred: boolean;
  /** Landlord's own 1-5 rating, directory only. */
  ownRating: number | null;
  /** Past hires with a good outcome (directory only). */
  history: number;
  gasSafeNumber: string | null;
  flags: string[];
}

export interface SearchQuery {
  userId: string;
  trade: Trade;
  postcode: string;
  /** Outward code, e.g. SW1A. */
  district: string;
  town: string;
  urgency: Urgency;
}

export interface SourceResult {
  candidates: Candidate[];
  /** Paid-API / LLM spend for this search, in GBP. */
  costGbp: number;
}

export interface ContractorSource {
  name: string;
  search(query: SearchQuery): Promise<SourceResult>;
}
