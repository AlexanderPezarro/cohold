import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Search } from 'lucide-react';
import { Card } from '../../components/primitives/Card';
import { Chip } from '../../components/primitives/Chip';
import { Button } from '../../components/primitives/Button';
import { Select } from '../../components/primitives/Select';
import { Spinner } from '../../components/primitives/Spinner';
import { TextField } from '../../components/primitives/TextField';
import { CaseTimeline } from '../../components/composed/CaseTimeline';
import { ContractorShortlist } from '../../components/composed/ContractorShortlist';
import { agentService, type CaseDetail, type CaseView, type CaseStatus } from '../../services/api/agent.service';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';
import { errorMessage } from './errors';
import { STATUS_OPTIONS, urgencyColor } from './caseOptions';
import styles from '../Agent.module.scss';

interface CasesTabProps {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

const CaseDetailView: React.FC<{ id: string; onBack: () => void }> = ({ id, onBack }) => {
  const toast = useToast();
  const { canWrite } = useAuth();
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setDetail(await agentService.getCase(id));
    } catch (err) {
      toast.error(errorMessage(err, 'Failed to load case'));
    }
  }, [id, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      await load();
    } catch (err) {
      toast.error(errorMessage(err, 'That did not work'));
    } finally {
      setBusy(false);
    }
  };

  if (!detail) return <div className={styles.center}><Spinner /></div>;
  const c = detail.case;

  return (
    <div className={styles.list}>
      <div>
        <Button variant="text" size="small" startIcon={<ArrowLeft size={16} />} onClick={onBack}>
          All cases
        </Button>
      </div>
      <Card>
        <Card.Content>
          <div className={styles.rowBetween}>
            <div>
              <h2 className={styles.caseTitle}>{c.title}</h2>
              <p className={styles.meta}>
                {[c.propertyName, c.tenantName, c.trade?.replace(/_/g, ' ')].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className={styles.chips}>
              <Chip label={c.urgency} color={urgencyColor(c.urgency)} size="small" />
              {c.needsAttention && <Chip label="Needs you" color="error" size="small" />}
            </div>
          </div>
          {c.summary && <p>{c.summary}</p>}
          <div className={styles.formRow}>
            <Select
              label="Status"
              size="small"
              options={STATUS_OPTIONS}
              value={c.status}
              disabled={busy || !canWrite()}
              onChange={(v) => act(() => agentService.updateCase(id, { status: v as CaseStatus }), 'Status updated')}
            />
          </div>
        </Card.Content>
      </Card>

      <h3 className={styles.subheading}>Timeline</h3>
      <CaseTimeline messages={detail.messages} actions={detail.actions} />

      <div className={styles.rowBetween}>
        <h3 className={styles.subheading}>Contractors</h3>
        <Button
          variant="secondary"
          size="small"
          startIcon={<Search size={16} />}
          disabled={busy || !canWrite()}
          onClick={() => act(() => agentService.sourceContractors(id), 'Looking for contractors')}
        >
          Find contractors
        </Button>
      </div>
      <ContractorShortlist contractors={detail.contractors} emergency={c.urgency === 'emergency'} />

      {canWrite() && (
        <div className={styles.noteForm}>
          <TextField
            label="Add a note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            multiline
            rows={3}
            fullWidth
          />
          <Button
            variant="secondary"
            disabled={!note.trim() || busy}
            onClick={() =>
              act(async () => {
                await agentService.updateCase(id, { note: note.trim() });
                setNote('');
              }, 'Note added')
            }
          >
            Add note
          </Button>
        </div>
      )}
    </div>
  );
};

export const CasesTab: React.FC<CasesTabProps> = ({ selectedId, onSelect }) => {
  const toast = useToast();
  const [cases, setCases] = useState<CaseView[] | null>(null);

  useEffect(() => {
    if (selectedId) return;
    agentService
      .listCases()
      .then(setCases)
      .catch((err) => {
        toast.error(errorMessage(err, 'Failed to load cases'));
        setCases([]);
      });
  }, [selectedId, toast]);

  if (selectedId) return <CaseDetailView id={selectedId} onBack={() => onSelect(null)} />;
  if (!cases) return <div className={styles.center}><Spinner /></div>;
  if (cases.length === 0) return <p className={styles.empty}>No open cases.</p>;

  return (
    <div className={styles.list}>
      {cases.map((c) => (
        <Card key={c.id} onClick={() => onSelect(c.id)}>
          <Card.Content>
            <div className={styles.rowBetween}>
              <div>
                <strong>{c.title}</strong>
                <p className={styles.meta}>
                  {[c.propertyName, c.tenantName].filter(Boolean).join(' · ')}
                </p>
              </div>
              <div className={styles.chips}>
                <Chip label={c.urgency} color={urgencyColor(c.urgency)} size="small" />
                <Chip label={STATUS_OPTIONS.find((s) => s.value === c.status)?.label ?? c.status} size="small" />
              </div>
            </div>
          </Card.Content>
        </Card>
      ))}
    </div>
  );
};
