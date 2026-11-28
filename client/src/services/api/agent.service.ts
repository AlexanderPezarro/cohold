import { api } from '../api';
import type {
  ConnectImap,
  UpdateAgentSettings,
  PolicyView,
  PolicyMode,
  ActionType,
  CaseStatus,
} from '../../../../shared/validation/agent';

export type { ConnectImap, UpdateAgentSettings, PolicyView, PolicyMode, ActionType, CaseStatus };

export type Urgency = 'emergency' | 'urgent' | 'routine';

export interface AgentSettingsView {
  paused: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  timezone: string;
  monthlyBudgetGbp: number;
  signature: string;
  dailyDigest: boolean;
}

export interface BudgetView {
  spentGbp: number;
  limitGbp: number;
  exceeded: boolean;
}

export interface IntegrationView {
  connected: boolean;
  status?: 'active' | 'error' | 'paused';
  lastError?: string | null;
  lastSyncAt?: string | null;
  imapHost?: string;
  smtpHost?: string;
  fromAddress?: string;
  fromName?: string | null;
}

export interface ConnectionTestView {
  imap: { ok: boolean; error?: string };
  smtp: { ok: boolean; error?: string };
}

export interface AgentStatus {
  settings: AgentSettingsView;
  pendingApprovals: number;
  budget: BudgetView;
  llmConfigured: boolean;
  placesConfigured: boolean;
  integration: IntegrationView;
}

export type AgentActionStatus =
  | 'proposed'
  | 'approved'
  | 'rejected'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'executed'
  | 'undone';

export interface AgentActionView {
  id: string;
  type: ActionType;
  label: string;
  status: AgentActionStatus;
  riskTier: 'low' | 'medium' | 'high';
  requiresApproval: boolean;
  rationale: string | null;
  error: string | null;
  rejectionReason: string | null;
  payload: Record<string, unknown>;
  edited: boolean;
  result: Record<string, unknown> | null;
  recipient: string | null;
  caseId: string | null;
  caseTitle: string | null;
  urgency: Urgency;
  runId: string | null;
  undoable: boolean;
  createdAt: string;
  decidedAt: string | null;
  executedAt: string | null;
}

export interface AgentRunView {
  id: string;
  workflow: string;
  status: string;
  steps: Array<{ name?: string; [key: string]: unknown }>;
  costGbp: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface AgentJobView {
  id: string;
  type: string;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CaseView {
  id: string;
  title: string;
  summary: string | null;
  category: string;
  urgency: Urgency;
  trade: string | null;
  status: CaseStatus;
  confidence: number | null;
  needsAttention: boolean;
  propertyId: string | null;
  propertyName: string | null;
  tenantId: string | null;
  tenantName: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface CaseMessageView {
  id: string;
  kind: string;
  fromAddress: string | null;
  toAddress: string | null;
  subject: string | null;
  body: string;
  attachments: Array<{ filename?: string }>;
  createdAt: string;
}

export interface CaseContractorView {
  id: string;
  contractorId: string | null;
  source: 'directory' | 'places' | 'web';
  name: string;
  phone: string | null;
  hasEmail: boolean;
  website: string | null;
  verified: boolean;
  flags: string[];
  rank: number | null;
  status: string;
  quotedAmount: number | null;
  availability: string | null;
  cost: number | null;
}

export interface CaseDetail {
  case: CaseView;
  messages: CaseMessageView[];
  contractors: CaseContractorView[];
  actions: AgentActionView[];
}

/** Every body the agent API returns, with all fields optional-by-endpoint collapsed into one shape. */
interface AgentResponse {
  integration: IntegrationView;
  test: ConnectionTestView;
  settings: AgentSettingsView;
  policies: PolicyView[];
  actions: AgentActionView[];
  action: AgentActionView;
  run: AgentRunView | null;
  jobs: AgentJobView[];
  cases: CaseView[];
  case: CaseView;
  messages: CaseMessageView[];
  contractors: CaseContractorView[];
}

export const agentService = {
  async getStatus(): Promise<AgentStatus> {
    const { data } = await api.get<AgentStatus>('/agent/status');
    return data;
  },

  async getIntegration(): Promise<IntegrationView> {
    const { data } = await api.get<AgentResponse>('/agent/integration');
    return data.integration;
  },
  async testIntegration(input: ConnectImap): Promise<ConnectionTestView> {
    const { data } = await api.post<AgentResponse>('/agent/integration/test', input);
    return data.test;
  },
  async connectIntegration(input: ConnectImap): Promise<IntegrationView> {
    const { data } = await api.put<AgentResponse>('/agent/integration', input);
    return data.integration;
  },
  async disconnectIntegration(): Promise<void> {
    await api.delete('/agent/integration');
  },

  async updateSettings(input: UpdateAgentSettings): Promise<AgentSettingsView> {
    const { data } = await api.patch<AgentResponse>('/agent/settings', input);
    return data.settings;
  },

  async listPolicies(): Promise<PolicyView[]> {
    const { data } = await api.get<AgentResponse>('/agent/policies');
    return data.policies;
  },
  async setPolicy(actionType: ActionType, mode: PolicyMode): Promise<PolicyView[]> {
    const { data } = await api.put<AgentResponse>(`/agent/policies/${actionType}`, { mode });
    return data.policies;
  },

  async listActions(view: 'inbox' | 'activity', caseId?: string): Promise<AgentActionView[]> {
    const { data } = await api.get<AgentResponse>('/agent/actions', { params: { view, caseId } });
    return data.actions;
  },
  async getAction(id: string): Promise<{ action: AgentActionView; run: AgentRunView | null }> {
    const { data } = await api.get<AgentResponse>(`/agent/actions/${id}`);
    return { action: data.action, run: data.run };
  },
  async approve(id: string, edits?: { subject?: string; body?: string }): Promise<AgentActionView> {
    const { data } = await api.post<AgentResponse>(`/agent/actions/${id}/approve`, { edits });
    return data.action;
  },
  async reject(id: string, reason?: string): Promise<AgentActionView> {
    const { data } = await api.post<AgentResponse>(`/agent/actions/${id}/reject`, { reason });
    return data.action;
  },
  async undo(id: string): Promise<AgentActionView> {
    const { data } = await api.post<AgentResponse>(`/agent/actions/${id}/undo`);
    return data.action;
  },
  async retry(id: string): Promise<AgentActionView> {
    const { data } = await api.post<AgentResponse>(`/agent/actions/${id}/retry`);
    return data.action;
  },

  async listDeadJobs(): Promise<AgentJobView[]> {
    const { data } = await api.get<AgentResponse>('/agent/jobs');
    return data.jobs;
  },
  async retryJob(id: string): Promise<void> {
    await api.post<AgentResponse>(`/agent/jobs/${id}/retry`);
  },

  async listCases(
    params: { status?: string; propertyId?: string; tenantId?: string } = {}
  ): Promise<CaseView[]> {
    const { data } = await api.get<AgentResponse>('/agent/cases', { params });
    return data.cases;
  },
  async getCase(id: string): Promise<CaseDetail> {
    const { data } = await api.get<AgentResponse>(`/agent/cases/${id}`);
    return { case: data.case, messages: data.messages, contractors: data.contractors, actions: data.actions };
  },
  async updateCase(id: string, input: { status?: CaseStatus; note?: string }): Promise<CaseView> {
    const { data } = await api.patch<AgentResponse>(`/agent/cases/${id}`, input);
    return data.case;
  },
  async sourceContractors(id: string): Promise<void> {
    await api.post<AgentResponse>(`/agent/cases/${id}/source`);
  },
};
