import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PolicyTable } from '../PolicyTable';
import type { PolicyView } from '../../../../services/api/agent.service';

const policies: PolicyView[] = [
  { actionType: 'send_reply', label: 'Reply to tenant', mode: 'approve', locked: false, risk: 'medium' },
  { actionType: 'accept_quote', label: 'Accept a quote', mode: 'approve', locked: true, risk: 'high' },
  { actionType: 'save_shortlist', label: 'Save shortlist', mode: 'auto', locked: false, risk: 'low' },
];

describe('PolicyTable', () => {
  it('lets unlocked rows change and greys out locked rows', async () => {
    const onChange = jest.fn();
    render(<PolicyTable policies={policies} onChange={onChange} />);
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.getByText(/always ask me first/i)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole('combobox'), 'auto');
    expect(onChange).toHaveBeenCalledWith('send_reply', 'auto');
  });

  it('hides internal bookkeeping actions', () => {
    render(<PolicyTable policies={policies} onChange={jest.fn()} />);
    expect(screen.queryByText('Save shortlist')).not.toBeInTheDocument();
  });
});
