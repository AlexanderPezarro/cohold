import { registerWorkflow } from '../registry.js';
import { contractorReplyWorkflow } from './contractorReply.js';
import { contractorSourcingWorkflow } from './sourcing.js';
import { tenantTriageWorkflow } from './triage.js';

/** Registers every workflow. Safe to call repeatedly (the registry is keyed by name). */
export function registerAllWorkflows(): void {
  registerWorkflow(tenantTriageWorkflow);
  registerWorkflow(contractorSourcingWorkflow);
  registerWorkflow(contractorReplyWorkflow);
}
