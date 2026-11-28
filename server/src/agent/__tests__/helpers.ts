import { randomUUID } from 'node:crypto';
import prisma from '../../db/client.js';
import { registerAllExecutors } from '../executors/index.js';
import { setServices, type AgentServices } from '../services.js';
import type { LandlordAlert } from '../notifier.js';
import { FakeLlm } from '../llm/fake.js';
import { FakeMailFactory, InMemoryMailProvider } from '../mail/fake.js';

export interface FakeNotifier {
  alerts: LandlordAlert[];
  fail: boolean;
  alert(alert: LandlordAlert): Promise<boolean>;
}

export function makeNotifier(): FakeNotifier {
  const n: FakeNotifier = {
    alerts: [],
    fail: false,
    async alert(alert) {
      if (n.fail) return false;
      n.alerts.push(alert);
      return true;
    },
  };
  return n;
}

export function installServices(extra: Partial<AgentServices> = {}) {
  const notifier = makeNotifier();
  const clock = { now: new Date('2026-12-01T12:00:00Z') };
  const llm = new FakeLlm();
  const mailbox = new InMemoryMailProvider();
  const services = {
    notifier,
    llm,
    mail: new FakeMailFactory(mailbox),
    contractorSources: [],
    now: () => clock.now,
    ...extra,
  } as AgentServices;
  registerAllExecutors();
  setServices(services);
  return { services, notifier, clock, llm, mailbox };
}

export async function resetAgentTables() {
  await prisma.caseContractor.deleteMany();
  await prisma.caseMessage.deleteMany();
  await prisma.agentAction.deleteMany();
  await prisma.case.deleteMany();
  await prisma.agentRun.deleteMany();
  await prisma.agentJob.deleteMany();
  await prisma.actionPolicy.deleteMany();
  await prisma.agentSettings.deleteMany();
  await prisma.contractor.deleteMany();
  await prisma.integration.deleteMany();
  await prisma.tenantEmailAlias.deleteMany();
  await prisma.lease.deleteMany();
  await prisma.tenant.deleteMany();
  await prisma.propertyOwnership.deleteMany();
  await prisma.property.deleteMany();
  await prisma.emailLog.deleteMany();
  await prisma.user.deleteMany();
}

export async function createUser(email = `landlord-${randomUUID().slice(0, 6)}@example.com`) {
  return prisma.user.create({ data: { email, password: 'x', role: 'LANDLORD' } });
}

export async function createPropertyWithTenant(
  userId: string,
  opts: { tenantEmail?: string; postcode?: string; name?: string; aliasEmail?: string } = {}
) {
  const property = await prisma.property.create({
    data: {
      name: opts.name ?? '12 Test Street',
      street: '12 Test Street',
      city: 'London',
      county: 'Greater London',
      postcode: opts.postcode ?? 'SW1A 1AA',
      propertyType: 'FLAT',
    },
  });
  await prisma.propertyOwnership.create({
    data: { userId, propertyId: property.id, ownershipPercentage: 100 },
  });
  const tenant = await prisma.tenant.create({
    data: {
      firstName: 'Tina',
      lastName: 'Tenant',
      email: opts.tenantEmail ?? 'tina@example.com',
      phone: '07000000000',
    },
  });
  if (opts.aliasEmail) {
    await prisma.tenantEmailAlias.create({ data: { tenantId: tenant.id, email: opts.aliasEmail } });
  }
  const start = new Date();
  start.setFullYear(start.getFullYear() - 1);
  const lease = await prisma.lease.create({
    data: {
      propertyId: property.id,
      tenantId: tenant.id,
      startDate: start,
      monthlyRent: 1200,
      securityDepositAmount: 1200,
    },
  });
  return { property, tenant, lease };
}

/** Connects a (fake) IMAP integration so executors can resolve the From address. */
export async function connectMail(userId: string, fromAddress = 'landlord@example.com') {
  const { splitCredentials } = await import('../mail/credentials.js');
  const { config, encryptedCredentials } = splitCredentials({
    imapHost: 'imap.example.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.example.com',
    smtpPort: 465,
    smtpSecure: true,
    username: fromAddress,
    password: 'secret',
    fromAddress,
    fromName: 'Alex Landlord',
    draftsFolder: 'Drafts',
    sentFolder: 'Sent',
  });
  return prisma.integration.create({
    data: { userId, type: 'imap', config: JSON.stringify(config), encryptedCredentials },
  });
}

export const triageFixture = (over: Record<string, unknown> = {}) => ({
  category: 'repair',
  urgency: 'routine',
  trade: 'plumber',
  summary: 'The kitchen tap is dripping.',
  title: 'Dripping kitchen tap',
  categoryConfidence: 0.95,
  propertyConfidence: 0.9,
  propertyIndex: 0,
  evidenceAttachments: [],
  accessWindows: null,
  ...over,
});
