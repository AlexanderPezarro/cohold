import type { AgentActionView } from '../../../services/api/agent.service';

/** Story/test fixture for an agent action. */
export function makeAction(overrides: Partial<AgentActionView> = {}): AgentActionView {
  return {
    id: 'action-1',
    type: 'send_reply',
    label: 'Reply to tenant',
    status: 'proposed',
    riskTier: 'medium',
    requiresApproval: true,
    rationale: 'Tenant asked when the boiler engineer will visit; replies to tenants need approval.',
    error: null,
    rejectionReason: null,
    payload: {
      subject: 'Re: Boiler not working',
      body: 'Hi Jane,\n\nThanks for letting us know. We are arranging an engineer and will confirm a time shortly.\n\nKind regards',
    },
    edited: false,
    result: null,
    recipient: 'jane.smith@example.com',
    caseId: 'case-1',
    caseTitle: 'Boiler not working at 14 Elm Street',
    urgency: 'urgent',
    runId: 'run-1',
    undoable: false,
    createdAt: '2026-11-28T09:00:00.000Z',
    decidedAt: null,
    executedAt: null,
    ...overrides,
  };
}
