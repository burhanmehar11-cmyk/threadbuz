import nodemailer from 'nodemailer';
import type { Config } from '../config.ts';

export interface OutgoingMail {
  /** Job id. The same message is never sent twice by a provider that supports it. */
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}
export interface MailTransport {
  /** Resolves with the provider's reference once the message was accepted. */
  send: (mail: OutgoingMail) => Promise<string>;
  close: () => void;
}
/** `permanent` means trying again cannot help. `kind` is safe to log and store. */
export class MailError extends Error {
  readonly permanent: boolean;
  readonly kind: string;
  readonly retryAfterMs: number | undefined;
  constructor(kind: string, permanent: boolean, retryAfterMs?: number) {
    super(kind);
    this.name = 'MailError';
    this.kind = kind;
    this.permanent = permanent;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Development mail viewer. Messages never leave the machine. */
function mailpit(config: Config): MailTransport {
  const smtp = nodemailer.createTransport({ host: config.SMTP_HOST, port: config.SMTP_PORT, secure: false, ignoreTLS: true, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10_000 });
  return {
    async send(mail) {
      try {
        await smtp.sendMail({ from: config.MAIL_FROM, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, messageId: `<${mail.id}@threadbuz>`, disableFileAccess: true, disableUrlAccess: true });
        return mail.id;
      } catch (error) {
        const { responseCode } = error as { responseCode?: number };
        throw new MailError(responseCode ? `smtp_${responseCode}` : 'smtp_unreachable', responseCode !== undefined && responseCode >= 500);
      }
    },
    close: () => smtp.close(),
  };
}

/** Transactional mail over HTTPS. The job id makes a repeated request harmless. */
function resend(config: Config): MailTransport {
  return {
    async send(mail) {
      let response: Response;
      try {
        response = await fetch(`${config.RESEND_API_URL}/emails`, {
          method: 'POST',
          headers: { authorization: `Bearer ${config.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': mail.id },
          body: JSON.stringify({ from: config.MAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
          signal: AbortSignal.timeout(15_000),
          redirect: 'error',
        });
      } catch {
        throw new MailError('provider_unreachable', false);
      }
      if (response.ok) return ((await response.json().catch(() => ({}))) as { id?: string }).id ?? mail.id;
      await response.body?.cancel();
      const seconds = Number(response.headers.get('retry-after'));
      // A rejected address or a bad key stays rejected. Throttling and outages pass.
      const passing = response.status === 429 || response.status === 409 || response.status >= 500;
      throw new MailError(`provider_${response.status}`, !passing, Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined);
    },
    close: () => undefined,
  };
}

export function createTransport(config: Config): MailTransport {
  if (config.MAIL_DRIVER === 'mailpit') return mailpit(config);
  if (config.MAIL_DRIVER === 'resend') return resend(config);
  return { send: () => Promise.reject(new MailError('mail_disabled', true)), close: () => undefined };
}
