import { TextEncoder, TextDecoder } from 'util';

if (typeof globalThis.TextEncoder === 'undefined') {
  Object.assign(globalThis, { TextEncoder, TextDecoder });
}

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AgentSection } from '../AgentSection';
import { toConnectPayload } from '../mailForm';
import { agentService } from '../../../services/api/agent.service';

jest.mock('../../../services/api/agent.service', () => ({
  agentService: {
    getStatus: jest.fn(),
    listPolicies: jest.fn(),
    testIntegration: jest.fn(),
    connectIntegration: jest.fn(),
    updateSettings: jest.fn(),
    setPolicy: jest.fn(),
    disconnectIntegration: jest.fn(),
  },
}));
jest.mock('../../../contexts/ToastContext', () => ({
  useToast: () => ({ success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() }),
}));
jest.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ canWrite: () => true }),
}));

const svc = agentService as jest.Mocked<typeof agentService>;

describe('AgentSection', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    svc.getStatus.mockResolvedValue({
      settings: { paused: false, quietHoursStart: null, quietHoursEnd: null, timezone: 'Europe/London', monthlyBudgetGbp: 10, signature: '', dailyDigest: false },
      pendingApprovals: 0,
      budget: { spentGbp: 2.5, limitGbp: 10, exceeded: false },
      llmConfigured: true,
      placesConfigured: false,
      integration: { connected: false },
    });
    svc.listPolicies.mockResolvedValue([
      { actionType: 'accept_quote', label: 'Accept a quote', mode: 'approve', locked: true, risk: 'high' },
    ]);
  });

  it('shows the privacy disclosure, spend and locked policy rows', async () => {
    render(<AgentSection />);
    expect(await screen.findByText(/sent to the Anthropic API/i)).toBeInTheDocument();
    expect(screen.getByText(/Spent this month: £2.50 of £10.00/)).toBeInTheDocument();
    expect(screen.getByText(/always ask me first/i)).toBeInTheDocument();
  });

  it('tests the connection and reports each side', async () => {
    svc.testIntegration.mockResolvedValue({ imap: { ok: true }, smtp: { ok: false, error: 'auth failed' } });
    render(<AgentSection />);
    await screen.findByText('Mailbox');
    const fill = (label: string, value: string) => userEvent.type(screen.getByLabelText(label), value);
    await fill('IMAP host', 'imap.example.com');
    await fill('SMTP host', 'smtp.example.com');
    await fill('Username', 'me@example.com');
    await fill('App password', 'secret');
    await fill('From address', 'me@example.com');
    await userEvent.click(screen.getByRole('button', { name: /test connection/i }));
    await waitFor(() => expect(svc.testIntegration).toHaveBeenCalled());
    expect(await screen.findByText(/SMTP: auth failed/)).toBeInTheDocument();
    expect(screen.getByText(/IMAP: connected/)).toBeInTheDocument();
  });

  it('builds the connect payload from the form', () => {
    expect(
      toConnectPayload({
        imapHost: ' imap.x.com ',
        imapPort: '993',
        smtpHost: 'smtp.x.com',
        smtpPort: '587',
        username: 'u',
        password: 'p',
        fromAddress: 'a@x.com',
        fromName: '',
      })
    ).toMatchObject({ imapHost: 'imap.x.com', imapSecure: true, smtpPort: 587, smtpSecure: false });
  });
});
