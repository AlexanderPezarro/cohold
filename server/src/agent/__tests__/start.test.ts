import { describe, it, expect } from '@jest/globals';
import { startAgent } from '../index.js';
import { getServices } from '../services.js';

describe('startAgent', () => {
  it('does nothing when disabled', () => {
    expect(startAgent({ AGENT_ENABLED: 'false' } as NodeJS.ProcessEnv)).toBeNull();
  });

  it('wires services and starts a stoppable worker, with optional sources only when configured', async () => {
    const worker = startAgent({ AGENT_POLL_INTERVAL_MS: '60000' } as NodeJS.ProcessEnv);
    expect(worker).not.toBeNull();
    expect(getServices().contractorSources).toEqual([]);
    await worker!.stop();

    const withKeys = startAgent({
      ANTHROPIC_API_KEY: 'sk-test-not-real',
      GOOGLE_PLACES_API_KEY: 'places-test',
    } as NodeJS.ProcessEnv);
    expect(getServices().contractorSources.map((s) => s.name)).toEqual(['places', 'web']);
    await withKeys!.stop();
  });
});
