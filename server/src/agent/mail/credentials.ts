import prisma from '../../db/client.js';
import { decryptToken, encryptToken } from '../../services/encryption.js';
import type { ConnectImap } from '../../../../shared/validation/agent/index.js';
import { ImapSmtpMailProvider, type MailAccountConfig } from './imapSmtp.js';
import type { MailProvider, MailProviderFactory } from './types.js';

export type IntegrationConfig = Omit<ConnectImap, 'username' | 'password'>;

/** Secrets are encrypted with the existing AES-256-GCM service; the rest stays readable. */
export function splitCredentials(input: ConnectImap): {
  config: IntegrationConfig;
  encryptedCredentials: string;
} {
  const { username, password, ...config } = input;
  return {
    config,
    encryptedCredentials: encryptToken(JSON.stringify({ username, password })),
  };
}

export function accountConfig(
  config: IntegrationConfig,
  encryptedCredentials: string
): MailAccountConfig {
  const creds = JSON.parse(decryptToken(encryptedCredentials)) as {
    username: string;
    password: string;
  };
  return {
    ...config,
    ...creds,
    appendToSent: !/gmail|googlemail/i.test(config.smtpHost),
  };
}

export const imapSmtpFactory: MailProviderFactory = {
  forAccount(config: MailAccountConfig): MailProvider {
    return new ImapSmtpMailProvider(config);
  },
  async forUser(userId: string): Promise<MailProvider | null> {
    const row = await prisma.integration.findUnique({
      where: { userId_type: { userId, type: 'imap' } },
    });
    if (!row || row.status === 'paused') return null;
    return new ImapSmtpMailProvider(
      accountConfig(JSON.parse(row.config) as IntegrationConfig, row.encryptedCredentials)
    );
  },
};
