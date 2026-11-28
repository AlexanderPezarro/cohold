import type { Workflow } from './types.js';

const workflows = new Map<string, Workflow>();
const byTrigger = new Map<string, Workflow>();

/** Workflows are TypeScript modules registered here, like onboarding steps. */
export function registerWorkflow(workflow: Workflow): void {
  workflows.set(workflow.name, workflow);
  for (const trigger of workflow.triggers) byTrigger.set(trigger, workflow);
}

export function workflowForTrigger(jobType: string): Workflow | undefined {
  return byTrigger.get(jobType);
}

export function listWorkflows(): Workflow[] {
  return [...workflows.values()];
}

/** Test helper. */
export function clearWorkflows(): void {
  workflows.clear();
  byTrigger.clear();
}
