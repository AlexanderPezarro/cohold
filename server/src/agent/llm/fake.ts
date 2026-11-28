import type { UsageRecord } from '../types.js';
import {
  type LlmClient,
  type LlmStep,
  type StructuredRequest,
  type StructuredResult,
  type ToolLoopRequest,
  type ToolLoopResult,
  type WebSearchRequest,
} from './types.js';

export const FAKE_USAGE: UsageRecord = {
  inputTokens: 100,
  outputTokens: 20,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costGbp: 0.001,
};

type Responder<I, O> = O | Error | ((request: I) => O | Promise<O>);

export interface FakeCall {
  kind: 'structured' | 'webSearch' | 'runTools';
  step: LlmStep;
  request: StructuredRequest<unknown> | WebSearchRequest<unknown> | ToolLoopRequest;
}

export interface ToolScript {
  tool: string;
  input: unknown;
}

/**
 * Scripted LLM for tests. Queue one response per expected call, per step; a
 * response may be a value, an Error to throw, or a function of the request.
 * Structured responses are re-validated through the real schema, so fixtures
 * that drift from the schema fail loudly. Never touches the network.
 */
export class FakeLlm implements LlmClient {
  readonly calls: FakeCall[] = [];
  private readonly queues = new Map<LlmStep, Responder<never, unknown>[]>();
  toolScripts: ToolScript[] = [];
  toolLoopFinalText = 'Done.';
  toolResults: string[] = [];

  on<T>(step: LlmStep, ...responses: Responder<StructuredRequest<T>, T>[]): this {
    const q = this.queues.get(step) ?? [];
    q.push(...(responses as Responder<never, unknown>[]));
    this.queues.set(step, q);
    return this;
  }

  callsFor(step: LlmStep): FakeCall[] {
    return this.calls.filter((c) => c.step === step);
  }

  private async next(step: LlmStep, request: unknown): Promise<unknown> {
    const q = this.queues.get(step);
    if (!q || q.length === 0) throw new Error(`FakeLlm: no response queued for step "${step}"`);
    const item = q.length > 1 ? q.shift()! : q[0]; // last response repeats
    if (item instanceof Error) throw item;
    return typeof item === 'function' ? await (item as (r: unknown) => unknown)(request) : item;
  }

  async structured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push({ kind: 'structured', step: request.step, request: request as never });
    const raw = await this.next(request.step, request);
    return { data: request.schema.parse(raw), usage: FAKE_USAGE };
  }

  async webSearch<T>(request: WebSearchRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push({ kind: 'webSearch', step: 'web_search', request: request as never });
    const raw = await this.next('web_search', request);
    return { data: request.schema.parse(raw), usage: { ...FAKE_USAGE, costGbp: 0.05 } };
  }

  async runTools(request: ToolLoopRequest): Promise<ToolLoopResult> {
    this.calls.push({ kind: 'runTools', step: 'fallback_loop', request });
    let turns = 0;
    for (const script of this.toolScripts) {
      if (turns >= request.maxTurns) break;
      turns++;
      const tool = request.tools.find((t) => t.name === script.tool);
      if (!tool) {
        this.toolResults.push(`error: unknown tool ${script.tool}`);
        continue;
      }
      this.toolResults.push(await tool.run(tool.inputSchema.parse(script.input)));
    }
    return { finalText: this.toolLoopFinalText, turns: turns + 1, usage: FAKE_USAGE };
  }
}
