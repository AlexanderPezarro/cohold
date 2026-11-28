import type { Meta, StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';
import { ApprovalCard } from './ApprovalCard';
import { makeAction } from './fixtures';

const meta: Meta<typeof ApprovalCard> = {
  title: 'Composed/ApprovalCard',
  component: ApprovalCard,
  args: {
    onApprove: fn(),
    onReject: fn(),
    onUndo: fn(),
    onRetry: fn(),
    onViewCase: fn(),
  },
};
export default meta;
type Story = StoryObj<typeof ApprovalCard>;

export const Pending: Story = { args: { action: makeAction() } };

export const Emergency: Story = {
  args: {
    action: makeAction({
      type: 'request_quote',
      label: 'Ask contractor for a quote',
      urgency: 'emergency',
      caseTitle: 'Gas smell in kitchen',
      recipient: 'office@safegas.example',
      rationale: 'Emergency gas job; top-ranked Gas Safe contractor from your directory.',
    }),
  },
};

export const Edited: Story = {
  args: {
    action: makeAction({
      edited: true,
      payload: { subject: 'Re: Boiler not working', body: 'Hi Jane,\n\nEngineer booked for Tuesday morning.' },
    }),
  },
};

export const Sent: Story = {
  args: {
    action: makeAction({ status: 'sent', requiresApproval: false, decidedAt: '2026-11-28T09:05:00.000Z' }),
  },
};

export const Failed: Story = {
  args: {
    action: makeAction({
      status: 'failed',
      error: 'SMTP connection refused. Nothing was sent.',
    }),
  },
};

export const AutoExecutedUndoable: Story = {
  args: {
    action: makeAction({
      type: 'create_case',
      label: 'Open a case',
      status: 'executed',
      requiresApproval: false,
      undoable: true,
      recipient: null,
      payload: { title: 'Boiler not working' },
      rationale: 'Tenant email classified as a repair.',
    }),
  },
};

export const Rejected: Story = {
  args: { action: makeAction({ status: 'rejected', rejectionReason: 'I will call her instead.' }) },
};
