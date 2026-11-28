import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { ToggleGroup } from '../components/primitives/ToggleGroup';
import { agentService, type AgentStatus } from '../services/api/agent.service';
import { InboxTab } from './agent/InboxTab';
import { CasesTab } from './agent/CasesTab';
import { ActivityTab } from './agent/ActivityTab';
import styles from './Agent.module.scss';

type Tab = 'inbox' | 'cases' | 'activity';
const isTab = (v: string | null): v is Tab => v === 'inbox' || v === 'cases' || v === 'activity';

export const Agent: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<AgentStatus | null>(null);

  const tab: Tab = isTab(params.get('tab')) ? (params.get('tab') as Tab) : params.get('case') ? 'cases' : 'inbox';
  const caseId = params.get('case');

  const refreshStatus = useCallback(() => {
    agentService.getStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  const setTab = (t: string) => setParams({ tab: t });
  const openCase = (id: string | null) => setParams(id ? { tab: 'cases', case: id } : { tab: 'cases' });

  const pending = status?.pendingApprovals ?? 0;

  return (
    <div className={styles.page}>
      <h1 className={styles.pageTitle}>Estate agent</h1>

      {status?.settings.paused && (
        <div className={styles.banner} role="status">
          The agent is paused. New email is still logged, but nothing is sent or actioned.{' '}
          <Link to="/settings">Resume in Settings</Link>
        </div>
      )}
      {status && !status.integration.connected && (
        <div className={styles.banner} role="status">
          No mailbox is connected, so the agent cannot read tenant email yet.{' '}
          <Link to="/settings">Connect one in Settings</Link>
        </div>
      )}
      {status?.integration.status === 'error' && (
        <div className={styles.bannerError} role="alert">
          The mailbox connection is failing{status.integration.lastError ? `: ${status.integration.lastError}` : ''}.{' '}
          <Link to="/settings">Check Settings</Link>
        </div>
      )}
      {status && !status.llmConfigured && (
        <div className={styles.banner} role="status">
          No Anthropic API key is configured on the server, so emails are logged but not triaged.
        </div>
      )}

      <div className={styles.tabs}>
        <ToggleGroup
          value={tab}
          onChange={setTab}
          options={[
            { value: 'inbox', label: pending > 0 ? `Inbox (${pending})` : 'Inbox' },
            { value: 'cases', label: 'Cases' },
            { value: 'activity', label: 'Activity' },
          ]}
        />
      </div>

      {tab === 'inbox' && <InboxTab onViewCase={openCase} onChanged={refreshStatus} />}
      {tab === 'cases' && <CasesTab selectedId={caseId} onSelect={openCase} />}
      {tab === 'activity' && <ActivityTab onViewCase={openCase} onChanged={refreshStatus} />}
    </div>
  );
};

export default Agent;
