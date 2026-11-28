import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { betaZodOutputFormat, betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { UsageRecord } from '../types.js';
import { costGbp, loadStepConfig, supportsFallback, type StepConfig } from './config.js';
import { withRules, wrapUntrusted } from './prompt.js';
import {
  LlmRefusalError,
  LlmSchemaError,
  type LlmClient,
  type LlmStep,
  type StructuredRequest,
  type StructuredResult,
  type ToolLoopRequest,
  type ToolLoopResult,
  type UntrustedBlock,
  type WebSearchRequest,
} from './types.js';

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MAX_TOKENS = 16000;

interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
}

function toUsage(model: string, usage: UsageLike): UsageRecord {
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const searches = usage.server_tool_use?.web_search_requests ?? 0;
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    costGbp: costGbp(
      model,
      { input: usage.input_tokens, output: usage.output_tokens, cacheRead, cacheWrite },
      searches
    ),
  };
}

function addUsage(a: UsageRecord, b: UsageRecord): UsageRecord {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    costGbp: a.costGbp + b.costGbp,
  };
}

const ZERO: UsageRecord = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costGbp: 0,
};

/** Refusal check must come before any content is read. */
function assertNotRefused(
  step: LlmStep,
  message: { stop_reason: string | null; stop_details?: { category?: string | null } | null }
): void {
  if (message.stop_reason === 'refusal') {
    throw new LlmRefusalError(step, message.stop_details?.category ?? null);
  }
}

/**
 * Prefix order: stable system (1h cache) -> context (cached) -> instruction ->
 * untrusted data last. Nothing per-request sits before the data.
 */
function buildUserContent(
  context: string | undefined,
  instruction: string,
  untrusted: UntrustedBlock[]
) {
  const content: Array<{
    type: 'text';
    text: string;
    cache_control?: { type: 'ephemeral' };
  }> = [];
  if (context) {
    content.push({ type: 'text', text: context, cache_control: { type: 'ephemeral' } });
  }
  content.push({ type: 'text', text: instruction });
  for (const block of untrusted) content.push({ type: 'text', text: wrapUntrusted(block) });
  return content;
}

function buildSystem(system: string) {
  return [
    {
      type: 'text' as const,
      text: withRules(system),
      cache_control: { type: 'ephemeral' as const, ttl: '1h' as const },
    },
  ];
}

export class AnthropicLlm implements LlmClient {
  private readonly steps: Record<LlmStep, StepConfig>;

  constructor(
    private readonly client: Anthropic,
    steps: Record<LlmStep, StepConfig> = loadStepConfig()
  ) {
    this.steps = steps;
  }

  /**
   * Common request fields. Deliberately absent: `thinking` (disabling or a
   * budget 400s on these models), assistant prefill, and forced `tool_choice`.
   */
  private base(step: LlmStep, system: string) {
    const { model, effort } = this.steps[step];
    return {
      model,
      effort,
      params: {
        model,
        max_tokens: MAX_TOKENS,
        system: buildSystem(system),
      },
    };
  }

  async structured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
    // Schema mismatch gets exactly one retry (design section 6).
    let lastDetail = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const { model, effort, params } = this.base(request.step, request.system);
      const messages = [
        {
          role: 'user' as const,
          content: buildUserContent(
            request.context,
            attempt === 0
              ? request.instruction
              : `${request.instruction}\n\nYour previous reply did not match the required JSON schema (${lastDetail}). Reply again with valid JSON only.`,
            request.untrusted
          ),
        },
      ];
      let message;
      try {
        if (supportsFallback(model)) {
          message = await this.client.beta.messages.parse({
            ...params,
            messages,
            betas: [FALLBACK_BETA],
            fallbacks: 'default',
            output_config: { effort, format: betaZodOutputFormat(request.schema) },
          });
        } else {
          message = await this.client.messages.parse({
            ...params,
            messages,
            output_config: { effort, format: zodOutputFormat(request.schema) },
          });
        }
      } catch (error) {
        // Typed API errors bubble (retryable ones to the job queue). Only parse
        // failures of the response body are handled here.
        if (error instanceof Anthropic.APIError) throw error;
        lastDetail = error instanceof Error ? error.message.slice(0, 200) : 'parse error';
        continue;
      }
      assertNotRefused(request.step, message);
      const usage = toUsage(message.model || model, message.usage);
      if (message.stop_reason === 'max_tokens') {
        lastDetail = 'output was cut off';
        continue;
      }
      const parsed = message.parsed_output as T | null | undefined;
      if (parsed == null) {
        lastDetail = 'no parseable output';
        continue;
      }
      return { data: parsed, usage };
    }
    throw new LlmSchemaError(request.step, lastDetail);
  }

  async webSearch<T>(request: WebSearchRequest<T>): Promise<StructuredResult<T>> {
    const { model, effort, params } = this.base('web_search', request.system);
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      { role: 'user', content: buildUserContent(undefined, request.instruction, []) },
    ];
    let usage = ZERO;
    // Server-side tools can pause a long turn; resume it a few times.
    for (let i = 0; i < 4; i++) {
      const message = await this.client.beta.messages.parse({
        ...params,
        messages,
        betas: supportsFallback(model) ? [FALLBACK_BETA] : [],
        ...(supportsFallback(model) ? { fallbacks: 'default' as const } : {}),
        tools: [
          {
            type: 'web_search_20260209',
            name: 'web_search',
            max_uses: request.maxUses,
            allowed_domains: request.allowedDomains,
            user_location: { type: 'approximate', city: request.town, country: 'GB' },
          },
        ],
        output_config: { effort, format: betaZodOutputFormat(request.schema) },
      });
      assertNotRefused('web_search', message);
      usage = addUsage(usage, toUsage(message.model || model, message.usage));
      if (message.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: message.content as Anthropic.Beta.BetaContentBlockParam[] });
        continue;
      }
      const parsed = message.parsed_output as T | null | undefined;
      if (parsed == null) throw new LlmSchemaError('web_search', 'no parseable output');
      return { data: parsed, usage };
    }
    throw new LlmSchemaError('web_search', 'search did not finish');
  }

  async runTools(request: ToolLoopRequest): Promise<ToolLoopResult> {
    const { model, effort, params } = this.base('fallback_loop', request.system);
    const tools = request.tools.map((tool) =>
      betaZodTool({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        run: (input) => tool.run(input),
      })
    );
    const runner = this.client.beta.messages.toolRunner({
      ...params,
      messages: [
        {
          role: 'user',
          content: buildUserContent(request.context, request.instruction, request.untrusted),
        },
      ],
      tools,
      max_iterations: request.maxTurns,
      betas: supportsFallback(model) ? [FALLBACK_BETA] : [],
      ...(supportsFallback(model) ? { fallbacks: 'default' as const } : {}),
      output_config: { effort },
    });
    let usage = ZERO;
    let turns = 0;
    let last: Anthropic.Beta.BetaMessage | undefined;
    for await (const message of runner) {
      turns++;
      assertNotRefused('fallback_loop', message);
      usage = addUsage(usage, toUsage(message.model || model, message.usage));
      last = message;
    }
    const finalText = (last?.content ?? [])
      .flatMap((b) => (b.type === 'text' ? [b.text] : []))
      .join('\n')
      .trim();
    return { finalText, turns, usage };
  }
}

export function createAnthropicLlm(env: NodeJS.ProcessEnv = process.env): AnthropicLlm | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  return new AnthropicLlm(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }), loadStepConfig(env));
}
