import {
  ACTION_DEFINITIONS,
  ACTION_TYPES,
  ConnectImapSchema,
  CreateContractorSchema,
  TriageResultSchema,
  UpdateAgentSettingsSchema,
} from '../agent/index.js';

describe('agent validation', () => {
  it('has a definition for every action type, locked ones default to approve', () => {
    for (const t of ACTION_TYPES) {
      const d = ACTION_DEFINITIONS[t];
      expect(d).toBeDefined();
      if (d.locked) expect(d.defaultMode).toBe('approve');
    }
  });

  it('applies IMAP defaults', () => {
    const v = ConnectImapSchema.parse({
      imapHost: 'imap.x.com',
      smtpHost: 'smtp.x.com',
      username: 'u',
      password: 'p',
      fromAddress: 'a@x.com',
    });
    expect(v.imapPort).toBe(993);
    expect(v.draftsFolder).toBe('Drafts');
  });

  it('validates quiet hours and contractor areas', () => {
    expect(UpdateAgentSettingsSchema.safeParse({ quietHoursStart: '25:00' }).success).toBe(false);
    expect(UpdateAgentSettingsSchema.safeParse({ quietHoursStart: '22:00' }).success).toBe(true);
    const c = CreateContractorSchema.parse({ name: 'A', trades: ['plumber'], areas: ['sw1'] });
    expect(c.areas).toEqual(['SW1']);
    expect(CreateContractorSchema.safeParse({ name: 'A', trades: [] }).success).toBe(false);
  });

  it('rejects out-of-range triage confidence', () => {
    const base = {
      category: 'repair',
      urgency: 'routine',
      trade: 'plumber',
      summary: 's',
      title: 't',
      categoryConfidence: 1.2,
      propertyConfidence: 1,
      propertyIndex: 0,
      evidenceAttachments: [],
      accessWindows: null,
    };
    expect(TriageResultSchema.safeParse(base).success).toBe(false);
    expect(TriageResultSchema.safeParse({ ...base, categoryConfidence: 0.9 }).success).toBe(true);
  });
});
