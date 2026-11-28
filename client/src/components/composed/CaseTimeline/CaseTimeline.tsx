import React from 'react';
import { Mail, Send, StickyNote, Bot, AlertTriangle } from 'lucide-react';
import type { AgentActionView, CaseMessageView } from '../../../services/api/agent.service';
import { buildEntries } from './timelineEntries';
import styles from './CaseTimeline.module.scss';

export interface CaseTimelineProps {
  messages: CaseMessageView[];
  actions?: AgentActionView[];
}

const KIND_ICON = {
  inbound: Mail,
  outbound: Send,
  note: StickyNote,
  action: Bot,
} as const;

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const CaseTimeline: React.FC<CaseTimelineProps> = ({ messages, actions }) => {
  const entries = buildEntries(messages, actions);
  if (entries.length === 0) return <p className={styles.empty}>Nothing on this case yet.</p>;
  return (
    <ol className={styles.timeline} aria-label="Case timeline">
      {entries.map((e) => {
        const Icon = e.failed ? AlertTriangle : KIND_ICON[e.kind];
        return (
          <li key={e.key} className={`${styles.entry} ${styles[e.kind]} ${e.failed ? styles.failed : ''}`}>
            <span className={styles.icon}>
              <Icon size={16} />
            </span>
            <div className={styles.content}>
              <div className={styles.head}>
                <span className={styles.title}>{e.title}</span>
                <time className={styles.time} dateTime={e.at}>
                  {fmt(e.at)}
                </time>
              </div>
              {e.detail && <pre className={styles.detail}>{e.detail}</pre>}
            </div>
          </li>
        );
      })}
    </ol>
  );
};
