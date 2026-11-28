import React, { useState } from 'react';
import { AlertTriangle, Check, Pencil, X, Undo2, RotateCcw } from 'lucide-react';
import { Card } from '../../primitives/Card';
import { Button } from '../../primitives/Button';
import { Chip } from '../../primitives/Chip';
import { TextField } from '../../primitives/TextField';
import type { AgentActionView } from '../../../services/api/agent.service';
import styles from './ApprovalCard.module.scss';

export interface ApprovalCardProps {
  action: AgentActionView;
  /** Approve, optionally with edits to the subject or body. */
  onApprove?: (edits?: { subject?: string; body?: string }) => void | Promise<void>;
  onReject?: (reason?: string) => void | Promise<void>;
  onUndo?: () => void | Promise<void>;
  onRetry?: () => void | Promise<void>;
  onViewCase?: (caseId: string) => void;
  busy?: boolean;
}

const STATUS_CHIP: Record<
  AgentActionView['status'],
  { label: string; color: 'default' | 'primary' | 'success' | 'warning' | 'error' }
> = {
  proposed: { label: 'Needs approval', color: 'warning' },
  approved: { label: 'Approved', color: 'primary' },
  rejected: { label: 'Rejected', color: 'default' },
  sending: { label: 'Sending', color: 'primary' },
  sent: { label: 'Sent', color: 'success' },
  failed: { label: 'Failed', color: 'error' },
  executed: { label: 'Done', color: 'success' },
  undone: { label: 'Undone', color: 'default' },
};

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export const ApprovalCard: React.FC<ApprovalCardProps> = ({
  action,
  onApprove,
  onReject,
  onUndo,
  onRetry,
  onViewCase,
  busy = false,
}) => {
  const hasMessage = 'body' in action.payload || 'subject' in action.payload;
  const [editing, setEditing] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [subject, setSubject] = useState(str(action.payload.subject));
  const [body, setBody] = useState(str(action.payload.body));
  const [reason, setReason] = useState('');

  const emergency = action.urgency === 'emergency';
  const pending = action.status === 'proposed';
  const status = STATUS_CHIP[action.status];

  const submitApprove = () => {
    const changed =
      editing && (subject !== str(action.payload.subject) || body !== str(action.payload.body));
    return onApprove?.(changed ? { subject, body } : undefined);
  };

  return (
    <Card className={emergency && pending ? styles.emergency : undefined}>
      <Card.Content>
        <div className={styles.header}>
          <div className={styles.titleRow}>
            {emergency && <AlertTriangle size={18} className={styles.emergencyIcon} aria-label="Emergency" />}
            <h3 className={styles.title}>{action.label}</h3>
          </div>
          <div className={styles.chips}>
            {emergency && <Chip label="Emergency" color="error" size="small" />}
            {action.edited && <Chip label="Edited" color="primary" size="small" />}
            <Chip label={status.label} color={status.color} size="small" />
          </div>
        </div>

        {action.caseTitle && (
          <p className={styles.caseLine}>
            Case:{' '}
            {onViewCase && action.caseId ? (
              <button type="button" className={styles.link} onClick={() => onViewCase(action.caseId!)}>
                {action.caseTitle}
              </button>
            ) : (
              action.caseTitle
            )}
          </p>
        )}
        {action.recipient && <p className={styles.meta}>To: {action.recipient}</p>}
        {action.rationale && <p className={styles.rationale}>Why: {action.rationale}</p>}

        {hasMessage && !editing && (
          <div className={styles.message}>
            {str(action.payload.subject) && <div className={styles.subject}>{str(action.payload.subject)}</div>}
            <pre className={styles.body}>{str(action.payload.body)}</pre>
          </div>
        )}
        {hasMessage && editing && (
          <div className={styles.editor}>
            <TextField label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} fullWidth />
            <TextField
              label="Message"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              multiline
              rows={8}
              fullWidth
            />
          </div>
        )}

        {action.error && <p className={styles.error}>Error: {action.error}</p>}
        {action.rejectionReason && <p className={styles.meta}>Reason: {action.rejectionReason}</p>}

        {rejecting && (
          <div className={styles.editor}>
            <TextField
              label="Reason (optional)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              fullWidth
            />
          </div>
        )}
      </Card.Content>

      <Card.Actions>
        {pending && !rejecting && (
          <>
            <Button startIcon={<Check size={16} />} onClick={submitApprove} disabled={busy} loading={busy}>
              {editing ? 'Save & approve' : 'Approve'}
            </Button>
            {hasMessage && (
              <Button
                variant="secondary"
                startIcon={<Pencil size={16} />}
                onClick={() => setEditing((e) => !e)}
                disabled={busy}
              >
                {editing ? 'Cancel edit' : 'Edit'}
              </Button>
            )}
            <Button variant="text" startIcon={<X size={16} />} onClick={() => setRejecting(true)} disabled={busy}>
              Reject
            </Button>
          </>
        )}
        {pending && rejecting && (
          <>
            <Button variant="secondary" onClick={() => onReject?.(reason || undefined)} disabled={busy}>
              Confirm reject
            </Button>
            <Button variant="text" onClick={() => setRejecting(false)}>
              Back
            </Button>
          </>
        )}
        {action.undoable && (
          <Button variant="secondary" size="small" startIcon={<Undo2 size={16} />} onClick={() => onUndo?.()} disabled={busy}>
            Undo
          </Button>
        )}
        {action.status === 'failed' && (
          <Button variant="secondary" size="small" startIcon={<RotateCcw size={16} />} onClick={() => onRetry?.()} disabled={busy}>
            Retry
          </Button>
        )}
      </Card.Actions>
    </Card>
  );
};
