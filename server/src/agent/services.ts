import type { ContractorSource } from './contractors/types.js';
import type { LlmClient } from './llm/types.js';
import type { MailProviderFactory } from './mail/types.js';
import type { LandlordNotifier } from './notifier.js';

/**
 * Everything with a side effect or a network connection, injected so tests can
 * swap fakes in. Only executors (executors.ts) use the outbound members;
 * workflows get an `ActionGate` and the read-only members.
 */
export interface AgentServices {
  notifier: LandlordNotifier;
  llm: LlmClient;
  mail: MailProviderFactory;
  /** Paid/external contractor sources (Places, web search). The directory is always used. */
  contractorSources: ContractorSource[];
  now(): Date;
}

let current: AgentServices | null = null;

export function setServices(services: AgentServices | null): void {
  current = services;
}

export function getServices(): AgentServices {
  if (!current) throw new Error('Agent services have not been configured');
  return current;
}
