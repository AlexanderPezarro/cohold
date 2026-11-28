import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router-dom';
import { AgentCasesPanelView } from './AgentCasesPanel';
import type { CaseView } from '../../../services/api/agent.service';

function makeCase(overrides: Partial<CaseView>): CaseView {
  return {
    id: 'case-1',
    title: 'Boiler not working',
    summary: null,
    category: 'repair',
    urgency: 'urgent',
    trade: 'heating_engineer',
    status: 'open',
    confidence: 0.9,
    needsAttention: false,
    propertyId: 'prop-1',
    propertyName: '14 Elm Street',
    tenantId: 'tenant-1',
    tenantName: 'Jane Smith',
    createdAt: '2026-11-28T08:00:00.000Z',
    updatedAt: '2026-11-28T08:00:00.000Z',
    resolvedAt: null,
    ...overrides,
  };
}

const meta: Meta<typeof AgentCasesPanelView> = {
  title: 'Composed/AgentCasesPanel',
  component: AgentCasesPanelView,
  decorators: [(Story) => <MemoryRouter><Story /></MemoryRouter>],
};
export default meta;
type Story = StoryObj<typeof AgentCasesPanelView>;

export const Loading: Story = { args: { cases: null } };
export const Empty: Story = { args: { cases: [] } };
export const WithCases: Story = {
  args: {
    cases: [
      makeCase({ id: 'a', title: 'Gas smell in kitchen', urgency: 'emergency' }),
      makeCase({ id: 'b', status: 'awaiting_contractor' }),
      makeCase({ id: 'c', title: 'Dripping tap', urgency: 'routine', status: 'scheduled' }),
    ],
  },
};
