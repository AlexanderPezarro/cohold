import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { render } from '@react-email/render';
import type React from 'react';

const mockSendEmail =
  jest.fn<(type: string, to: string, subject: string, tpl: React.ReactElement) => Promise<boolean>>();
jest.unstable_mockModule('../../email/service.js', () => ({ sendEmail: mockSendEmail }));

const { resendNotifier, caseUrl } = await import('../notifier.js');
const { createUser, resetAgentTables } = await import('./helpers.js');

describe('landlord notifier', () => {
  const originalClientUrl = process.env.CLIENT_URL;

  beforeEach(async () => {
    await resetAgentTables();
    mockSendEmail.mockReset();
    mockSendEmail.mockResolvedValue(true);
  });

  afterEach(() => {
    process.env.CLIENT_URL = originalClientUrl;
  });

  it('builds case deep links from CLIENT_URL, tolerating a trailing slash', () => {
    process.env.CLIENT_URL = 'https://app.example.com/';
    expect(caseUrl('c1')).toBe('https://app.example.com/agent?case=c1');
    expect(caseUrl(null)).toBe('https://app.example.com/agent');
  });

  it('falls back to the dev client URL', () => {
    delete process.env.CLIENT_URL;
    expect(caseUrl()).toBe('http://localhost:5173/agent');
  });

  it("emails the landlord's own account address with case link and contractor", async () => {
    process.env.CLIENT_URL = 'https://app.example.com';
    const user = await createUser('owner@example.com');

    const ok = await resendNotifier.alert({
      userId: user.id,
      subject: 'Emergency: gas smell',
      body: 'Tenant reports a gas smell in the kitchen.',
      caseId: 'case-123',
      topContractor: { name: 'Ace Gas', phone: '07111111111' },
    });

    expect(ok).toBe(true);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    const [type, to, subject, tpl] = mockSendEmail.mock.calls[0];
    expect(type).toBe('agent_alert');
    expect(to).toBe('owner@example.com');
    expect(subject).toBe('Emergency: gas smell');

    const text = await render(tpl, { plainText: true });
    expect(text).toContain('Tenant reports a gas smell in the kitchen.');
    expect(text).toContain('Ace Gas, call 07111111111');
    expect(text).toContain('https://app.example.com/agent?case=case-123');
  });

  it('omits the contractor line when there is none', async () => {
    const user = await createUser();
    await resendNotifier.alert({ userId: user.id, subject: 's', body: 'b' });
    const text = await render(mockSendEmail.mock.calls[0][3], { plainText: true });
    expect(text).not.toContain('Top contractor');
  });

  it('returns false without sending when the user does not exist', async () => {
    const ok = await resendNotifier.alert({ userId: 'missing', subject: 's', body: 'b' });
    expect(ok).toBe(false);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('propagates a failed send', async () => {
    mockSendEmail.mockResolvedValue(false);
    const user = await createUser();
    expect(await resendNotifier.alert({ userId: user.id, subject: 's', body: 'b' })).toBe(false);
  });
});
