import { TextEncoder, TextDecoder } from 'util';

if (typeof globalThis.TextEncoder === 'undefined') {
  Object.assign(globalThis, { TextEncoder, TextDecoder });
}

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Agent } from '../Agent';
import { agentService } from '../../services/api/agent.service';
import { makeAction } from '../../components/composed/ApprovalCard/fixtures';

jest.mock('../../services/api/agent.service', () => ({
  agentService: {
    getStatus: jest.fn(),
    listActions: jest.fn(),
    listCases: jest.fn(),
    listDeadJobs: jest.fn(),
    approve: jest.fn(),
    reject: jest.fn(),
  },
}));
jest.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() }),
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ canWrite: () => true }),
}));

const svc = agentService as jest.Mocked<typeof agentService>;

const status = (over: Record<string, unknown> = {}) => ({
  settings: { paused: false, quietHoursStart: null, quietHoursEnd: null, timezone: 'Europe/London', monthlyBudgetGbp: 10, signature: '', dailyDigest: false },
  pendingApprovals: 1,
  budget: { spentGbp: 0, limitGbp: 10, exceeded: false },
  llmConfigured: true,
  placesConfigured: false,
  integration: { connected: true, status: 'active' },
  ...over,
});

describe('Agent page', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    svc.getStatus.mockResolvedValue(status() as never);
    svc.listActions.mockResolvedValue([makeAction()]);
    svc.listCases.mockResolvedValue([]);
    svc.listDeadJobs.mockResolvedValue([]);
  });

  const renderPage = (url = '/agent') =>
    render(
      <MemoryRouter initialEntries={[url]}>
        <Agent />
      </MemoryRouter>
    );

  it('shows pending approvals and approves one', async () => {
    svc.approve.mockResolvedValue(makeAction({ status: 'executed' }));
    renderPage();
    expect(await screen.findByText('Reply to tenant')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /inbox \(1\)/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^approve$/i }));
    await waitFor(() => expect(svc.approve).toHaveBeenCalledWith('action-1', undefined));
  });

  it('warns when paused or when no mailbox is connected', async () => {
    svc.getStatus.mockResolvedValue(
      status({ settings: { ...status().settings, paused: true }, integration: { connected: false } }) as never
    );
    renderPage();
    expect(await screen.findByText(/agent is paused/i)).toBeInTheDocument();
    expect(screen.getByText(/no mailbox is connected/i)).toBeInTheDocument();
  });

  it('switches to the activity tab and lists dead jobs', async () => {
    svc.listActions.mockResolvedValue([]);
    svc.listDeadJobs.mockResolvedValue([
      { id: 'j1', type: 'email.received', status: 'dead', attempts: 3, lastError: 'boom', createdAt: '', updatedAt: '' },
    ]);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /activity/i }));
    expect(await screen.findByText(/gave up after 3 attempts: boom/i)).toBeInTheDocument();
  });
});
