import type { ZodType } from 'zod';
import { NeedsAttentionError, type UsageRecord } from '../types.js';

export type LlmStep = 'triage' | 'extract' | 'draft' | 'rank' | 'web_search' | 'fallback_loop';

export type Effort = 'low' | 'medium' | 'high';

export interface UntrustedBlock {
  /** Short label shown to the model, e.g. "tenant_email". */
  label: string;
  text: string;
}

export interface StructuredRequest<T> {
  step: LlmStep;
  /** Stable instructions: identical across calls so the prefix caches. */
  system: string;
  /** Slowly-changing context (property list, policy summary). No timestamps/IDs per call. */
  context?: string;
  /** What to do with the untrusted content. Sits after the context, before the data. */
  instruction: string;
  /** Emails / web content. Always rendered last, wrapped as quoted data. */
  untrusted: UntrustedBlock[];
  schema: ZodType<T>;
}

export interface StructuredResult<T> {
  data: T;
  usage: UsageRecord;
}

export interface WebSearchRequest<T> {
  step: 'web_search';
  system: string;
  instruction: string;
  allowedDomains: string[];
  maxUses: number;
  /** Property town, used for user_location. */
  town: string;
  schema: ZodType<T>;
}

/** A read or draft-only tool for the fallback loop. Must never perform a send. */
export interface LlmTool {
  name: string;
  description: string;
  inputSchema: ZodType;
  run(input: unknown): Promise<string>;
}

export interface ToolLoopRequest {
  step: 'fallback_loop';
  system: string;
  context?: string;
  instruction: string;
  untrusted: UntrustedBlock[];
  tools: LlmTool[];
  maxTurns: number;
}

export interface ToolLoopResult {
  finalText: string;
  turns: number;
  usage: UsageRecord;
}

/**
 * The only way agent code talks to a model. Typed SDK errors are deliberately
 * not caught here: retryable ones (429/5xx) bubble to the job queue.
 */
export interface LlmClient {
  structured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>>;
  webSearch<T>(request: WebSearchRequest<T>): Promise<StructuredResult<T>>;
  runTools(request: ToolLoopRequest): Promise<ToolLoopResult>;
}

/** The model declined (after server-side fallback). Flag for the landlord. */
export class LlmRefusalError extends NeedsAttentionError {
  constructor(
    public readonly step: LlmStep,
    public readonly category: string | null
  ) {
    super(`Model refused the ${step} step${category ? ` (${category})` : ''}`);
    this.name = 'LlmRefusalError';
  }
}

/** Output did not match the schema even after one retry. */
export class LlmSchemaError extends NeedsAttentionError {
  constructor(
    public readonly step: LlmStep,
    detail: string
  ) {
    super(`Model output for ${step} did not match the expected schema: ${detail}`);
    this.name = 'LlmSchemaError';
  }
}
