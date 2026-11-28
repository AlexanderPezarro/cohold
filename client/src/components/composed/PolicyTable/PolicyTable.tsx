import React from 'react';
import { Lock } from 'lucide-react';
import { Table } from '../../primitives/Table';
import { Select } from '../../primitives/Select';
import { Chip } from '../../primitives/Chip';
import type { PolicyView, PolicyMode } from '../../../services/api/agent.service';
import styles from './PolicyTable.module.scss';

export interface PolicyTableProps {
  policies: PolicyView[];
  onChange: (actionType: PolicyView['actionType'], mode: PolicyMode) => void;
  disabled?: boolean;
}

const MODE_OPTIONS = [
  { value: 'auto', label: 'Automatic' },
  { value: 'approve', label: 'Ask me first' },
  { value: 'off', label: 'Off' },
];

const RISK_COLOR = { low: 'success', medium: 'warning', high: 'error' } as const;

/** Internal bookkeeping actions are not worth a row in the settings UI. */
const HIDDEN = new Set(['save_shortlist', 'record_quote']);

export const PolicyTable: React.FC<PolicyTableProps> = ({ policies, onChange, disabled }) => (
  <Table.Container>
    <Table>
      <Table.Head>
        <Table.Row>
          <Table.Cell>Action</Table.Cell>
          <Table.Cell>Risk</Table.Cell>
          <Table.Cell>When the agent wants to do this</Table.Cell>
        </Table.Row>
      </Table.Head>
      <Table.Body>
        {policies
          .filter((p) => !HIDDEN.has(p.actionType))
          .map((p) => (
            <Table.Row key={p.actionType} className={p.locked ? styles.locked : undefined}>
              <Table.Cell>{p.label}</Table.Cell>
              <Table.Cell>
                <Chip label={p.risk} color={RISK_COLOR[p.risk]} size="small" />
              </Table.Cell>
              <Table.Cell>
                {p.locked ? (
                  <span className={styles.lockedLabel}>
                    <Lock size={14} aria-hidden /> Always ask me first
                  </span>
                ) : (
                  <Select
                    size="small"
                    options={MODE_OPTIONS}
                    value={p.mode}
                    disabled={disabled}
                    onChange={(v) => onChange(p.actionType, v as PolicyMode)}
                  />
                )}
              </Table.Cell>
            </Table.Row>
          ))}
      </Table.Body>
    </Table>
  </Table.Container>
);
