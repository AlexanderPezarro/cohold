import type { Meta, StoryObj } from '@storybook/react-vite';
import { CaseTimeline } from './CaseTimeline';
import { makeAction } from '../ApprovalCard/fixtures';

const meta: Meta<typeof CaseTimeline> = {
  title: 'Composed/CaseTimeline',
  component: CaseTimeline,
};
export default meta;
type Story = StoryObj<typeof CaseTimeline>;

const inbound = {
  id: 'm1',
  kind: 'inbound',
  fromAddress: 'jane.smith@example.com',
  toAddress: null,
  subject: 'Boiler not working',
  body: 'Hi, the boiler stopped last night and there is no hot water.',
  attachments: [],
  createdAt: '2026-11-28T08:00:00.000Z',
};

export const Empty: Story = { args: { messages: [] } };

export const Pending: Story = {
  args: {
    messages: [inbound],
    actions: [makeAction({ id: 'a1', createdAt: '2026-11-28T08:01:00.000Z' })],
  },
};

export const Emergency: Story = {
  args: {
    messages: [{ ...inbound, subject: 'Gas smell', body: 'I can smell gas in the kitchen!' }],
    actions: [
      makeAction({
        id: 'a2',
        type: 'notify_landlord',
        label: 'Alert you',
        status: 'executed',
        urgency: 'emergency',
        requiresApproval: false,
        rationale: 'Emergency keywords matched: gas.',
        executedAt: '2026-11-28T08:00:30.000Z',
      }),
    ],
  },
};

export const SentAndEdited: Story = {
  args: {
    messages: [
      inbound,
      {
        ...inbound,
        id: 'm2',
        kind: 'outbound',
        fromAddress: null,
        toAddress: 'jane.smith@example.com',
        subject: 'Re: Boiler not working',
        body: 'Engineer booked for Tuesday morning.',
        createdAt: '2026-11-28T09:10:00.000Z',
      },
      { ...inbound, id: 'm3', kind: 'note', subject: null, body: 'Called Jane, access after 5pm.', createdAt: '2026-11-28T09:30:00.000Z' },
    ],
    actions: [
      makeAction({ id: 'a3', status: 'sent', edited: true, decidedAt: '2026-11-28T09:10:00.000Z' }),
    ],
  },
};

export const Failed: Story = {
  args: {
    messages: [inbound],
    actions: [makeAction({ id: 'a4', status: 'failed', error: 'SMTP connection refused. Nothing was sent.' })],
  },
};
