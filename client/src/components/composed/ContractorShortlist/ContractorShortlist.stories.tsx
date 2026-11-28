import type { Meta, StoryObj } from '@storybook/react-vite';
import { ContractorShortlist } from './ContractorShortlist';
import type { CaseContractorView } from '../../../services/api/agent.service';

function make(overrides: Partial<CaseContractorView>): CaseContractorView {
  return {
    id: 'cc-1',
    contractorId: null,
    source: 'directory',
    name: 'Safe Gas Ltd',
    phone: '020 7946 0001',
    hasEmail: true,
    website: null,
    verified: true,
    flags: [],
    rank: 1,
    status: 'shortlisted',
    quotedAmount: null,
    availability: null,
    cost: null,
    ...overrides,
  };
}

const meta: Meta<typeof ContractorShortlist> = {
  title: 'Composed/ContractorShortlist',
  component: ContractorShortlist,
};
export default meta;
type Story = StoryObj<typeof ContractorShortlist>;

export const Empty: Story = { args: { contractors: [] } };

export const Mixed: Story = {
  args: {
    contractors: [
      make({}),
      make({ id: 'cc-2', source: 'places', name: 'Heat Right', phone: '020 7946 0002', hasEmail: false, website: 'https://heatright.example', verified: false, rank: 2 }),
      make({
        id: 'cc-3',
        source: 'web',
        name: 'Quick Boilers',
        phone: null,
        hasEmail: false,
        verified: false,
        flags: ['No Gas Safe number: verify on the Gas Safe register'],
        rank: 3,
      }),
    ],
  },
};

export const Emergency: Story = { args: { ...Mixed.args, emergency: true } };

export const Quoted: Story = {
  args: { contractors: [make({ status: 'quoted', quotedAmount: 180, availability: 'Tuesday morning' })] },
};
