import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApprovalCard } from '../ApprovalCard';
import { makeAction } from '../fixtures';

describe('ApprovalCard', () => {
  it('approves without edits when the message was not changed', async () => {
    const onApprove = jest.fn();
    render(<ApprovalCard action={makeAction()} onApprove={onApprove} />);
    await userEvent.click(screen.getByRole('button', { name: /^approve$/i }));
    expect(onApprove).toHaveBeenCalledWith(undefined);
  });

  it('sends only subject and body edits', async () => {
    const onApprove = jest.fn();
    render(<ApprovalCard action={makeAction()} onApprove={onApprove} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    const body = screen.getByLabelText('Message');
    await userEvent.clear(body);
    await userEvent.type(body, 'New text');
    await userEvent.click(screen.getByRole('button', { name: /save & approve/i }));
    expect(onApprove).toHaveBeenCalledWith({ subject: 'Re: Boiler not working', body: 'New text' });
  });

  it('rejects with an optional reason', async () => {
    const onReject = jest.fn();
    render(<ApprovalCard action={makeAction()} onReject={onReject} />);
    await userEvent.click(screen.getByRole('button', { name: /reject/i }));
    await userEvent.type(screen.getByLabelText(/reason/i), 'Will call');
    await userEvent.click(screen.getByRole('button', { name: /confirm reject/i }));
    expect(onReject).toHaveBeenCalledWith('Will call');
  });

  it('flags emergencies and shows the recipient from the server', () => {
    render(<ApprovalCard action={makeAction({ urgency: 'emergency' })} />);
    expect(screen.getAllByText('Emergency').length).toBeGreaterThan(0);
    expect(screen.getByText(/jane.smith@example.com/)).toBeInTheDocument();
  });

  it('offers retry on failed actions and undo on undoable ones, but no approve', async () => {
    const onRetry = jest.fn();
    const onUndo = jest.fn();
    const { rerender } = render(
      <ApprovalCard action={makeAction({ status: 'failed', error: 'SMTP down' })} onRetry={onRetry} />
    );
    expect(screen.getByText(/SMTP down/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^approve$/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalled();

    rerender(<ApprovalCard action={makeAction({ status: 'executed', undoable: true })} onUndo={onUndo} />);
    await userEvent.click(screen.getByRole('button', { name: /undo/i }));
    expect(onUndo).toHaveBeenCalled();
  });
});
