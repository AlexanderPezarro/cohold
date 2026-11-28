import type { AgentActionView, CaseMessageView } from '../../../services/api/agent.service';

export interface Entry {
  key: string;
  at: string;
  kind: 'inbound' | 'outbound' | 'note' | 'action';
  title: string;
  detail?: string;
  failed?: boolean;
}

/** Messages that are already represented by an executed action would be noise. */
const TIMELINE_ACTIONS = new Set([
  'send_ack',
  'send_reply',
  'draft_reply',
  'request_quote',
  'accept_quote',
  'notify_landlord',
  'add_contractor',
]);

export function buildEntries(messages: CaseMessageView[], actions: AgentActionView[] = []): Entry[] {
  const entries: Entry[] = messages.map((m) => ({
    key: `m-${m.id}`,
    at: m.createdAt,
    kind: m.kind === 'inbound' ? 'inbound' : m.kind === 'outbound' ? 'outbound' : 'note',
    title:
      m.kind === 'inbound'
        ? `From ${m.fromAddress ?? 'unknown'}`
        : m.kind === 'outbound'
          ? `To ${m.toAddress ?? 'unknown'}`
          : 'Note',
    detail: [m.subject, m.body].filter(Boolean).join('\n\n'),
  }));
  for (const a of actions) {
    if (!TIMELINE_ACTIONS.has(a.type)) continue;
    entries.push({
      key: `a-${a.id}`,
      at: a.executedAt ?? a.decidedAt ?? a.createdAt,
      kind: 'action',
      title: `${a.label}: ${a.status === 'proposed' ? 'waiting for approval' : a.status}`,
      detail: a.error ?? a.rationale ?? undefined,
      failed: a.status === 'failed',
    });
  }
  return entries.sort((x, y) => new Date(x.at).getTime() - new Date(y.at).getTime());
}
