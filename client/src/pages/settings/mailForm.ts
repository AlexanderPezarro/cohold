import type { ConnectImap } from '../../services/api/agent.service';

export type MailForm = {
  imapHost: string;
  imapPort: string;
  smtpHost: string;
  smtpPort: string;
  username: string;
  password: string;
  fromAddress: string;
  fromName: string;
};

export const EMPTY_FORM: MailForm = {
  imapHost: '',
  imapPort: '993',
  smtpHost: '',
  smtpPort: '465',
  username: '',
  password: '',
  fromAddress: '',
  fromName: '',
};

export function toConnectPayload(f: MailForm): ConnectImap {
  const imapPort = Number(f.imapPort);
  const smtpPort = Number(f.smtpPort);
  return {
    imapHost: f.imapHost.trim(),
    imapPort,
    imapSecure: imapPort === 993,
    smtpHost: f.smtpHost.trim(),
    smtpPort,
    smtpSecure: smtpPort === 465,
    username: f.username.trim(),
    password: f.password,
    fromAddress: f.fromAddress.trim(),
    ...(f.fromName.trim() ? { fromName: f.fromName.trim() } : {}),
    draftsFolder: 'Drafts',
    sentFolder: 'Sent',
  };
}
