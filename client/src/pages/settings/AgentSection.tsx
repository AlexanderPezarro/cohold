import React, { useCallback, useEffect, useState } from 'react';
import { Card } from '../../components/primitives/Card';
import { Button } from '../../components/primitives/Button';
import { TextField } from '../../components/primitives/TextField';
import { Chip } from '../../components/primitives/Chip';
import { Spinner } from '../../components/primitives/Spinner';
import { Divider } from '../../components/primitives/Divider';
import { PolicyTable } from '../../components/composed/PolicyTable';
import {
  agentService,
  type AgentStatus,
  type ConnectionTestView,
  type PolicyView,
} from '../../services/api/agent.service';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';
import { errorMessage } from '../agent/errors';
import settingsStyles from '../Settings.module.scss';
import { EMPTY_FORM, toConnectPayload, type MailForm } from './mailForm';
import styles from './AgentSection.module.scss';

const TestResult: React.FC<{ test: ConnectionTestView }> = ({ test }) => (
  <ul className={styles.testResult} aria-label="Connection test result">
    {(['imap', 'smtp'] as const).map((k) => (
      <li key={k} className={test[k].ok ? styles.ok : styles.bad}>
        {k.toUpperCase()}: {test[k].ok ? 'connected' : (test[k].error ?? 'failed')}
      </li>
    ))}
  </ul>
);

export const AgentSection: React.FC = () => {
  const toast = useToast();
  const { canWrite } = useAuth();
  const writable = canWrite();

  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [policies, setPolicies] = useState<PolicyView[]>([]);
  const [form, setForm] = useState<MailForm>(EMPTY_FORM);
  const [test, setTest] = useState<ConnectionTestView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [quietStart, setQuietStart] = useState('');
  const [quietEnd, setQuietEnd] = useState('');
  const [budget, setBudget] = useState('10');
  const [signature, setSignature] = useState('');
  const [digest, setDigest] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([agentService.getStatus(), agentService.listPolicies()]);
      setStatus(s);
      setPolicies(p);
      setQuietStart(s.settings.quietHoursStart ?? '');
      setQuietEnd(s.settings.quietHoursEnd ?? '');
      setBudget(String(s.settings.monthlyBudgetGbp));
      setSignature(s.settings.signature);
      setDigest(s.settings.dailyDigest);
    } catch (err) {
      toast.error(errorMessage(err, 'Failed to load agent settings'));
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const guard = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast.error(errorMessage(err, 'That did not work'));
    } finally {
      setBusy(null);
    }
  };

  const set = (k: keyof MailForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const formReady = Object.entries(form).every(([k, v]) => k === 'fromName' || String(v).trim() !== '');

  const runTest = () =>
    guard('test', async () => {
      const result = await agentService.testIntegration(toConnectPayload(form));
      setTest(result);
    });

  const connect = () =>
    guard('connect', async () => {
      await agentService.connectIntegration(toConnectPayload(form));
      setForm(EMPTY_FORM);
      setTest(null);
      toast.success('Mailbox connected');
      await load();
    });

  const disconnect = () =>
    guard('disconnect', async () => {
      await agentService.disconnectIntegration();
      toast.success('Mailbox disconnected');
      await load();
    });

  const saveSettings = () =>
    guard('settings', async () => {
      const monthly = Number(budget);
      if (!Number.isFinite(monthly) || monthly < 0) {
        toast.error('Budget must be zero or more');
        return;
      }
      await agentService.updateSettings({
        quietHoursStart: quietStart || null,
        quietHoursEnd: quietEnd || null,
        monthlyBudgetGbp: monthly,
        signature,
        dailyDigest: digest,
      });
      toast.success('Agent settings saved');
      await load();
    });

  const togglePause = (paused: boolean) =>
    guard('pause', async () => {
      await agentService.updateSettings({ paused });
      toast.success(paused ? 'Agent paused' : 'Agent resumed');
      await load();
    });

  const changePolicy = (actionType: PolicyView['actionType'], mode: PolicyView['mode']) =>
    guard('policy', async () => {
      setPolicies(await agentService.setPolicy(actionType, mode));
    });

  if (!status) {
    return (
      <Card className={settingsStyles.section}>
        <Card.Content>
          <div className={settingsStyles.loadingCenter}>
            <Spinner />
          </div>
        </Card.Content>
      </Card>
    );
  }

  const { integration, budget: spend } = status;

  return (
    <Card className={settingsStyles.section}>
      <Card.Content>
        <div className={settingsStyles.sectionHeader}>
          <h2 className={settingsStyles.sectionTitle}>Agent</h2>
          <label className={styles.pause}>
            <input
              type="checkbox"
              checked={status.settings.paused}
              disabled={!writable || busy === 'pause'}
              onChange={(e) => togglePause(e.target.checked)}
            />
            Pause agent
          </label>
        </div>

        <p className={styles.privacy}>
          Privacy: when the agent triages an email from one of your tenants, the email text and the
          related tenant, property and lease details are sent to the Anthropic API. Mail from
          anyone who is not a known tenant or shortlisted contractor is never sent. Pausing keeps
          logging new email but stops the agent acting on it.
        </p>

        <h3 className={styles.heading}>Mailbox</h3>
        {integration.connected ? (
          <div className={styles.connected}>
            <div>
              <Chip
                label={integration.status === 'error' ? 'Connection problem' : 'Connected'}
                color={integration.status === 'error' ? 'error' : 'success'}
                size="small"
              />{' '}
              {integration.fromAddress} via {integration.imapHost}
              {integration.lastError && <p className={styles.bad}>{integration.lastError}</p>}
            </div>
            <Button variant="secondary" size="small" disabled={!writable} loading={busy === 'disconnect'} onClick={disconnect}>
              Disconnect
            </Button>
          </div>
        ) : (
          <p className={styles.hint}>
            Connect a mailbox with an app password (Gmail, Outlook and Fastmail all support them).
            Credentials are stored encrypted and never shown again.
          </p>
        )}

        {writable && (
          <div className={styles.form}>
            <TextField label="IMAP host" value={form.imapHost} onChange={set('imapHost')} />
            <TextField label="IMAP port" value={form.imapPort} onChange={set('imapPort')} inputMode="numeric" />
            <TextField label="SMTP host" value={form.smtpHost} onChange={set('smtpHost')} />
            <TextField label="SMTP port" value={form.smtpPort} onChange={set('smtpPort')} inputMode="numeric" />
            <TextField label="Username" value={form.username} onChange={set('username')} autoComplete="off" />
            <TextField label="App password" type="password" value={form.password} onChange={set('password')} autoComplete="new-password" />
            <TextField label="From address" type="email" value={form.fromAddress} onChange={set('fromAddress')} />
            <TextField label="From name (optional)" value={form.fromName} onChange={set('fromName')} />
          </div>
        )}
        {test && <TestResult test={test} />}
        {writable && (
          <div className={styles.buttons}>
            <Button variant="secondary" disabled={!formReady} loading={busy === 'test'} onClick={runTest}>
              Test connection
            </Button>
            <Button disabled={!formReady} loading={busy === 'connect'} onClick={connect}>
              {integration.connected ? 'Replace mailbox' : 'Connect mailbox'}
            </Button>
          </div>
        )}

        <Divider />

        <h3 className={styles.heading}>What the agent may do</h3>
        <PolicyTable policies={policies} onChange={changePolicy} disabled={!writable || busy === 'policy'} />

        <Divider />

        <h3 className={styles.heading}>Preferences</h3>
        <div className={styles.form}>
          <TextField label="Quiet hours start" type="time" value={quietStart} onChange={(e) => setQuietStart(e.target.value)} disabled={!writable} />
          <TextField label="Quiet hours end" type="time" value={quietEnd} onChange={(e) => setQuietEnd(e.target.value)} disabled={!writable} />
          <TextField
            label="Monthly budget (£)"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            inputMode="decimal"
            disabled={!writable}
            helperText={`Spent this month: £${spend.spentGbp.toFixed(2)} of £${spend.limitGbp.toFixed(2)}${
              spend.exceeded ? ' (limit reached, contractor search is directory-only)' : ''
            }`}
          />
          <label className={styles.pause}>
            <input type="checkbox" checked={digest} disabled={!writable} onChange={(e) => setDigest(e.target.checked)} />
            Daily digest email
          </label>
        </div>
        <p className={styles.hint}>Emergencies always alert you immediately, ignoring quiet hours.</p>
        <TextField
          label="Email signature"
          value={signature}
          onChange={(e) => setSignature(e.target.value)}
          multiline
          rows={3}
          fullWidth
          disabled={!writable}
        />
        {writable && (
          <div className={styles.buttons}>
            <Button loading={busy === 'settings'} onClick={saveSettings}>
              Save preferences
            </Button>
          </div>
        )}
      </Card.Content>
    </Card>
  );
};
