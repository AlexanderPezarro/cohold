import prisma from '../db/client.js';

export interface AgentSettingsView {
  paused: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  timezone: string;
  monthlyBudgetGbp: number;
  signature: string;
  dailyDigest: boolean;
}

export const DEFAULT_SETTINGS: AgentSettingsView = {
  paused: false,
  quietHoursStart: null,
  quietHoursEnd: null,
  timezone: 'Europe/London',
  monthlyBudgetGbp: 10,
  signature: '',
  dailyDigest: false,
};

export async function getSettings(userId: string): Promise<AgentSettingsView> {
  const row = await prisma.agentSettings.findUnique({ where: { userId } });
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    paused: row.paused,
    quietHoursStart: row.quietHoursStart,
    quietHoursEnd: row.quietHoursEnd,
    timezone: row.timezone,
    monthlyBudgetGbp: row.monthlyBudgetGbp,
    signature: row.signature,
    dailyDigest: row.dailyDigest,
  };
}

export async function updateSettings(
  userId: string,
  patch: Partial<AgentSettingsView>
): Promise<AgentSettingsView> {
  await prisma.agentSettings.upsert({
    where: { userId },
    create: { userId, ...patch },
    update: patch,
  });
  return getSettings(userId);
}

function minutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Local wall-clock minutes since midnight in `timeZone`. */
function localMinutes(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

/** Quiet hours may wrap midnight (22:00-07:00). */
export function inQuietHours(settings: AgentSettingsView, now = new Date()): boolean {
  if (!settings.quietHoursStart || !settings.quietHoursEnd) return false;
  const start = minutesOfDay(settings.quietHoursStart);
  const end = minutesOfDay(settings.quietHoursEnd);
  if (start === end) return false;
  const cur = localMinutes(now, settings.timezone);
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}

/** Emergencies always get through; everything else waits out quiet hours. */
export function mayEmailNow(
  settings: AgentSettingsView,
  urgency: 'emergency' | 'urgent' | 'routine',
  now = new Date()
): boolean {
  return urgency === 'emergency' || !inQuietHours(settings, now);
}
