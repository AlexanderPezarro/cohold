import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '../../primitives/Card';
import { Chip } from '../../primitives/Chip';
import { Spinner } from '../../primitives/Spinner';
import { agentService, type CaseView } from '../../../services/api/agent.service';
import styles from './AgentCasesPanel.module.scss';

export interface AgentCasesPanelViewProps {
  cases: CaseView[] | null;
}

const urgencyColor = (u: string) => (u === 'emergency' ? 'error' : u === 'urgent' ? 'warning' : 'default');

/** Presentational list of open agent cases, linking each to the /agent case view. */
export const AgentCasesPanelView: React.FC<AgentCasesPanelViewProps> = ({ cases }) => (
  <Card>
    <Card.Content>
      <h3 className={styles.title}>Agent</h3>
      {cases === null ? (
        <Spinner />
      ) : cases.length === 0 ? (
        <p className={styles.empty}>No open cases.</p>
      ) : (
        <ul className={styles.list}>
          {cases.map((c) => (
            <li key={c.id} className={styles.item}>
              <Link to={`/agent?case=${c.id}`} className={styles.link}>
                {c.title}
              </Link>
              <span className={styles.chips}>
                <Chip label={c.urgency} color={urgencyColor(c.urgency)} size="small" />
                <Chip label={c.status.replace(/_/g, ' ')} size="small" />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card.Content>
  </Card>
);

export interface AgentCasesPanelProps {
  propertyId?: string;
  tenantId?: string;
}

/** Loads the open cases for a property or tenant and renders them. */
export const AgentCasesPanel: React.FC<AgentCasesPanelProps> = ({ propertyId, tenantId }) => {
  const [cases, setCases] = useState<CaseView[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setCases(null);
    agentService
      .listCases({ propertyId, tenantId })
      .then((c) => !cancelled && setCases(c))
      .catch(() => !cancelled && setCases([]));
    return () => {
      cancelled = true;
    };
  }, [propertyId, tenantId]);

  return <AgentCasesPanelView cases={cases} />;
};
