import { registerWorkflow } from '../registry.js';
import { tenantTriageWorkflow } from './triage.js';

/** Registers every workflow. Safe to call repeatedly (the registry is keyed by name). */
export function registerAllWorkflows(): void {
  registerWorkflow(tenantTriageWorkflow);
}
