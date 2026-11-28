import type { Effort, LlmStep } from './types.js';

export interface StepConfig {
  model: string;
  effort: Effort;
}

/** Design section 5. Model per step is configuration, overridable from env. */
export const DEFAULT_STEP_CONFIG: Record<LlmStep, StepConfig> = {
  triage: { model: 'claude-haiku-5-5', effort: 'low' },
  extract: { model: 'claude-haiku-5-5', effort: 'low' },
  draft: { model: 'claude-opus-5-5', effort: 'medium' },
  rank: { model: 'claude-opus-5-5', effort: 'medium' },
  web_search: { model: 'claude-opus-5-5', effort: 'medium' },
  fallback_loop: { model: 'claude-opus-5-5', effort: 'high' },
};

const EFFORTS: Effort[] = ['low', 'medium', 'high'];

/** AGENT_MODEL_TRIAGE=..., AGENT_EFFORT_TRIAGE=low, etc. */
export function loadStepConfig(env: NodeJS.ProcessEnv = process.env): Record<LlmStep, StepConfig> {
  const out = { ...DEFAULT_STEP_CONFIG };
  for (const step of Object.keys(out) as LlmStep[]) {
    const key = step.toUpperCase();
    const model = env[`AGENT_MODEL_${key}`];
    const effort = env[`AGENT_EFFORT_${key}`] as Effort | undefined;
    out[step] = {
      model: model || out[step].model,
      effort: effort && EFFORTS.includes(effort) ? effort : out[step].effort,
    };
  }
  return out;
}

/** Server-side refusal fallback is only offered on the Opus family. */
export function supportsFallback(model: string): boolean {
  return model.startsWith('claude-opus-');
}

interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** USD per million tokens (list prices). */
const PRICES: Record<string, Price> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};
const FALLBACK_PRICE = PRICES['claude-opus-5-5'];

/** Web search is billed per request on top of tokens. */
export const WEB_SEARCH_USD_PER_REQUEST = 0.01;

export function usdToGbp(): number {
  const rate = Number(process.env.AGENT_USD_TO_GBP);
  return Number.isFinite(rate) && rate > 0 ? rate : 0.79;
}

export function costGbp(
  model: string,
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number },
  webSearches = 0
): number {
  const p = PRICES[model] ?? FALLBACK_PRICE;
  const usd =
    (tokens.input * p.input +
      tokens.output * p.output +
      tokens.cacheRead * p.cacheRead +
      tokens.cacheWrite * p.cacheWrite) /
      1_000_000 +
    webSearches * WEB_SEARCH_USD_PER_REQUEST;
  return usd * usdToGbp();
}
