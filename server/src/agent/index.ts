import { createPlacesSource } from './contractors/places.js';
import { createWebSearchSource } from './contractors/webSearch.js';
import { registerAllExecutors } from './executors/index.js';
import { createAnthropicLlm, unconfiguredLlm } from './llm/index.js';
import { imapSmtpFactory } from './mail/credentials.js';
import { reconcileSendingActions } from './mail/outbound.js';
import { pollAllIntegrations } from './mail/watcher.js';
import { resendNotifier } from './notifier.js';
import { startWorker, type Worker } from './runner.js';
import { setServices, type AgentServices } from './services.js';
import { registerAllWorkflows } from './workflows/index.js';

/**
 * Wires the real services and starts the in-process worker. Returns null when the
 * agent is switched off (AGENT_ENABLED=false). Without ANTHROPIC_API_KEY the worker
 * still runs: mail intake works, LLM steps fail without retrying, and the emergency
 * keyword safety net still alerts the landlord.
 */
export function startAgent(env: NodeJS.ProcessEnv = process.env): Worker | null {
  if (env.AGENT_ENABLED === 'false') {
    console.log('[agent] disabled (AGENT_ENABLED=false)');
    return null;
  }
  registerAllExecutors();
  registerAllWorkflows();

  const llm = createAnthropicLlm(env) ?? unconfiguredLlm;
  const places = createPlacesSource({ apiKey: env.GOOGLE_PLACES_API_KEY });
  const contractorSources = [
    ...(places ? [places] : []),
    ...(env.ANTHROPIC_API_KEY ? [createWebSearchSource(llm)] : []),
  ];
  const services: AgentServices = {
    notifier: resendNotifier,
    llm,
    mail: imapSmtpFactory,
    contractorSources,
    now: () => new Date(),
  };
  setServices(services);

  const pollMs = Math.max(30_000, Number(env.AGENT_POLL_INTERVAL_MS) || 5 * 60_000);
  let lastPoll = 0;
  console.log(
    `[agent] started (llm: ${env.ANTHROPIC_API_KEY ? 'anthropic' : 'not configured'}, places: ${places ? 'on' : 'off'}, mail poll ${pollMs / 1000}s)`
  );
  return startWorker({
    intervalMs: 5000,
    onTick: async () => {
      const now = Date.now();
      if (now - lastPoll >= pollMs) {
        lastPoll = now;
        await pollAllIntegrations(services);
      }
      await reconcileSendingActions(services);
    },
  });
}
