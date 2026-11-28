import * as React from 'react';
import prisma from '../db/client.js';
import { sendEmail } from '../email/service.js';
import AgentAlertEmail from '../email/templates/AgentAlertEmail.js';

export interface LandlordAlert {
  userId: string;
  subject: string;
  /** Plain-text body; for the safety net this contains the raw email. */
  body: string;
  caseId?: string | null;
  topContractor?: { name: string; phone: string | null } | null;
}

export interface LandlordNotifier {
  /** Emails the landlord via the app's own outbound service (not their IMAP). */
  alert(alert: LandlordAlert): Promise<boolean>;
}

export function caseUrl(caseId?: string | null): string {
  const base = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
  return caseId ? `${base}/agent?case=${caseId}` : `${base}/agent`;
}

export const resendNotifier: LandlordNotifier = {
  async alert(alert) {
    const user = await prisma.user.findUnique({
      where: { id: alert.userId },
      select: { email: true },
    });
    if (!user) return false;
    return sendEmail(
      'agent_alert',
      user.email,
      alert.subject,
      React.createElement(AgentAlertEmail, {
        body: alert.body,
        caseUrl: caseUrl(alert.caseId),
        contractorName: alert.topContractor?.name,
        contractorPhone: alert.topContractor?.phone ?? undefined,
      })
    );
  },
};
