import type { Meta, StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';
import { PolicyTable } from './PolicyTable';
import type { PolicyView } from '../../../services/api/agent.service';

const policies: PolicyView[] = [
  { actionType: 'create_case', label: 'Open a case', mode: 'auto', locked: false, risk: 'low' },
  { actionType: 'add_case_note', label: 'Add a case note', mode: 'auto', locked: false, risk: 'low' },
  { actionType: 'notify_landlord', label: 'Alert you', mode: 'auto', locked: false, risk: 'low' },
  { actionType: 'send_ack', label: 'Acknowledge tenant email', mode: 'auto', locked: false, risk: 'low' },
  { actionType: 'send_reply', label: 'Reply to tenant', mode: 'approve', locked: false, risk: 'medium' },
  { actionType: 'request_quote', label: 'Ask contractor for a quote', mode: 'approve', locked: false, risk: 'medium' },
  { actionType: 'accept_quote', label: 'Accept a quote', mode: 'approve', locked: true, risk: 'high' },
];

const meta: Meta<typeof PolicyTable> = {
  title: 'Composed/PolicyTable',
  component: PolicyTable,
  args: { policies, onChange: fn() },
};
export default meta;
type Story = StoryObj<typeof PolicyTable>;

export const Default: Story = {};
export const Disabled: Story = { args: { disabled: true } };
export const AllOff: Story = {
  args: { policies: policies.map((p) => (p.locked ? p : { ...p, mode: 'off' as const })) },
};
