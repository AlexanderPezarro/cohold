import React, { useCallback, useEffect, useState } from 'react';
import { ApprovalCard } from '../../components/composed/ApprovalCard';
import { Spinner } from '../../components/primitives/Spinner';
import { agentService, type AgentActionView } from '../../services/api/agent.service';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';
import { errorMessage } from './errors';
import styles from '../Agent.module.scss';

interface InboxTabProps {
  onViewCase: (caseId: string) => void;
  onChanged: () => void;
}

export const InboxTab: React.FC<InboxTabProps> = ({ onViewCase, onChanged }) => {
  const toast = useToast();
  const { canWrite } = useAuth();
  const [actions, setActions] = useState<AgentActionView[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setActions(await agentService.listActions('inbox'));
    } catch (err) {
      toast.error(errorMessage(err, 'Failed to load approvals'));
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
      await load();
      onChanged();
    } catch (err) {
      toast.error(errorMessage(err, 'That did not work'));
      await load();
    } finally {
      setBusyId(null);
    }
  };

  if (!actions) return <div className={styles.center}><Spinner /></div>;
  if (actions.length === 0) {
    return <p className={styles.empty}>Nothing is waiting for you. New approvals appear here, emergencies first.</p>;
  }

  return (
    <div className={styles.list}>
      {actions.map((a) => (
        <ApprovalCard
          key={a.id}
          action={a}
          busy={busyId === a.id || !canWrite()}
          onViewCase={onViewCase}
          onApprove={(edits) => run(a.id, () => agentService.approve(a.id, edits), 'Approved')}
          onReject={(reason) => run(a.id, () => agentService.reject(a.id, reason), 'Rejected')}
        />
      ))}
    </div>
  );
};
