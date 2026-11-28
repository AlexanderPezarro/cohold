import React from 'react';
import { Phone, Globe, ShieldAlert, BadgeCheck } from 'lucide-react';
import { Card } from '../../primitives/Card';
import { Chip } from '../../primitives/Chip';
import type { CaseContractorView } from '../../../services/api/agent.service';
import styles from './ContractorShortlist.module.scss';

export interface ContractorShortlistProps {
  contractors: CaseContractorView[];
  /** Emergency cases skip quotes: highlight who to call right now. */
  emergency?: boolean;
}

const SOURCE_LABEL = { directory: 'Your directory', places: 'Google Places', web: 'Web search' } as const;

const gbp = (n: number) => `£${n.toFixed(2)}`;

export const ContractorShortlist: React.FC<ContractorShortlistProps> = ({ contractors, emergency }) => {
  if (contractors.length === 0) {
    return <p className={styles.empty}>No contractors shortlisted yet.</p>;
  }
  return (
    <ul className={styles.list} aria-label="Contractor shortlist">
      {contractors.map((c, i) => (
        <li key={c.id}>
          <Card>
            <Card.Content>
              <div className={styles.header}>
                <span className={styles.name}>
                  {emergency && i === 0 ? 'Call first: ' : ''}
                  {c.name}
                </span>
                <div className={styles.chips}>
                  <Chip label={SOURCE_LABEL[c.source]} size="small" color={c.source === 'directory' ? 'primary' : 'default'} />
                  {c.verified ? (
                    <Chip label="Verified" size="small" color="success" />
                  ) : (
                    <Chip label="Unverified" size="small" color="warning" />
                  )}
                  {c.status !== 'shortlisted' && <Chip label={c.status} size="small" />}
                </div>
              </div>
              <div className={styles.contact}>
                {c.phone && (
                  <a href={`tel:${c.phone.replace(/\s+/g, '')}`} className={styles.call}>
                    <Phone size={14} aria-hidden /> {c.phone}
                  </a>
                )}
                {c.website && (
                  <span className={styles.site}>
                    <Globe size={14} aria-hidden /> {c.website.replace(/^https?:\/\//, '')}
                  </span>
                )}
                {c.hasEmail && (
                  <span className={styles.site}>
                    <BadgeCheck size={14} aria-hidden /> Can request quote by email
                  </span>
                )}
              </div>
              {c.flags.length > 0 && (
                <ul className={styles.flags}>
                  {c.flags.map((f) => (
                    <li key={f}>
                      <ShieldAlert size={14} aria-hidden /> {f}
                    </li>
                  ))}
                </ul>
              )}
              {(c.quotedAmount != null || c.availability) && (
                <p className={styles.quote}>
                  {c.quotedAmount != null && <strong>Quoted {gbp(c.quotedAmount)}</strong>}
                  {c.quotedAmount != null && c.availability ? ' · ' : ''}
                  {c.availability}
                </p>
              )}
            </Card.Content>
          </Card>
        </li>
      ))}
    </ul>
  );
};
