import React, { useCallback, useEffect, useState } from 'react';
import { ApprovalCard } from '../../components/composed/ApprovalCard';
import { Spinner } from '../../components/primitives/Spinner';
import { Card } from '../../components/primitives/Card';
import { Button } from '../../components/primitives/Button';
import {
  agentService,
  type AgentActionView,
  type AgentJobView,
} from '../../services/api/agent.service';
import { useToast } from '../../contexts/ToastContext';
import { errorMessage } from './errors';
import styles from '../Agent.module.scss';

interface ActivityTabProps {
  onViewCase: (caseId: string) => void;
  onChanged: () => void;
}

export const ActivityTab: React.FC<ActivityTabProps> = ({ onViewCase, onChanged }) => {
  const toast = useToast();
  const [actions, setActions] = useState<AgentActionView[] | null>(null);
  const [jobs, setJobs] = useState<AgentJobView[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, j] = await Promise.all([agentService.listActions('activity'), agentService.listDeadJobs()]);
      setActions(a);
      setJobs(j);
    } catch (err) {
      toast.error(errorMessage(err, 'Failed to load activity'));
      setActions([]);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (id: string, fn: () => Promise<unknown>, ok: string) => {
    setBusyId(id);
    try {
      await fn();
      toast.success(ok);
    } catch (err) {
      toast.error(errorMessage(err, 'That did not work'));
    } finally {
      setBusyId(null);
      await load();
      onChanged();
    }
  };

  if (!actions) return <div className={styles.center}><Spinner /></div>;

  return (
    <div className={styles.list}>
      {jobs.length > 0 && (
        <section aria-label="Failed jobs">
          <h2 className={styles.subheading}>Needs attention</h2>
          {jobs.map((j) => (
            <Card key={j.id}>
              <Card.Content>
                <div className={styles.rowBetween}>
                  <div>
                    <strong>{j.type}</strong>
                    <p className={styles.errorText}>
                      Gave up after {j.attempts} attempts{j.lastError ? `: ${j.lastError}` : ''}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="small"
                    loading={busyId === j.id}
                    onClick={() => run(j.id, () => agentService.retryJob(j.id), 'Job queued again')}
                  >
                    Retry
                  </Button>
                </div>
              </Card.Content>
            </Card>
          ))}
        </section>
      )}

      <h2 className={styles.subheading}>Recent activity</h2>
      {actions.length === 0 && <p className={styles.empty}>The agent has not done anything yet.</p>}
      {actions.map((a) => (
        <ApprovalCard
          key={a.id}
          action={a}
          busy={busyId === a.id}
          onViewCase={onViewCase}
          onUndo={() => run(a.id, () => agentService.undo(a.id), 'Undone')}
          onRetry={() => run(a.id, () => agentService.retry(a.id), 'Back in your inbox')}
        />
      ))}
    </div>
  );
};
