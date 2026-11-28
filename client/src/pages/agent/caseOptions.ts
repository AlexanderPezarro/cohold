import type { CaseStatus } from '../../services/api/agent.service';

export const STATUS_OPTIONS: Array<{ value: CaseStatus; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'awaiting_contractor', label: 'Awaiting contractor' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'resolved', label: 'Resolved' },
];

export const urgencyColor = (u: string) => (u === 'emergency' ? 'error' : u === 'urgent' ? 'warning' : 'default');
