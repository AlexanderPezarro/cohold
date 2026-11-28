export * from './types.js';
export { FakeLlm } from './fake.js';
export { AnthropicLlm, createAnthropicLlm } from './anthropic.js';
export { DEFAULT_STEP_CONFIG, loadStepConfig } from './config.js';

import { NonRetryableError } from '../types.js';
import type { LlmClient } from './types.js';

/** Stand-in when ANTHROPIC_API_KEY is unset: every call fails without retrying. */
export const unconfiguredLlm: LlmClient = {
  async structured() {
    throw new NonRetryableError('ANTHROPIC_API_KEY is not configured');
  },
  async webSearch() {
    throw new NonRetryableError('ANTHROPIC_API_KEY is not configured');
  },
  async runTools() {
    throw new NonRetryableError('ANTHROPIC_API_KEY is not configured');
  },
};
