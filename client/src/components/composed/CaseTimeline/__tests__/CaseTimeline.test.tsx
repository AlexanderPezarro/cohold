import { render, screen } from '@testing-library/react';
import { buildEntries } from '../timelineEntries';
import { CaseTimeline } from '../CaseTimeline';
import { makeAction } from '../../ApprovalCard/fixtures';

const msg = (id: string, kind: string, createdAt: string) => ({
  id,
  kind,
  fromAddress: 'jane@example.com',
  toAddress: 'me@example.com',
  subject: 'Hello',
  body: `body ${id}`,
  attachments: [],
  createdAt,
});

describe('CaseTimeline', () => {
  it('orders messages and actions chronologically and skips internal actions', () => {
    const entries = buildEntries(
      [msg('2', 'outbound', '2026-11-28T10:00:00Z'), msg('1', 'inbound', '2026-11-28T08:00:00Z')],
      [
        makeAction({ id: 'a', createdAt: '2026-11-28T09:00:00Z' }),
        makeAction({ id: 'b', type: 'save_shortlist', createdAt: '2026-11-28T09:30:00Z' }),
      ]
    );
    expect(entries.map((e) => e.key)).toEqual(['m-1', 'a-a', 'm-2']);
  });

  it('shows an empty state and failed actions', () => {
    const { rerender } = render(<CaseTimeline messages={[]} />);
    expect(screen.getByText(/nothing on this case yet/i)).toBeInTheDocument();
    rerender(<CaseTimeline messages={[]} actions={[makeAction({ status: 'failed', error: 'SMTP down' })]} />);
    expect(screen.getByText(/SMTP down/)).toBeInTheDocument();
  });
});
