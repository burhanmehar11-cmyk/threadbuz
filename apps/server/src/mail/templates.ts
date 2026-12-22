export interface Letter {
  subject: string;
  /** Paragraphs of plain text. */
  lines: string[];
  action?: { label: string; url: string };
  footer: string;
}

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
/**
 * Names typed by people, quoted in mail to someone else. Kept short and on one line, and split so that no
 * mail program turns "visit bad.example" into a link that seems to come from us.
 */
export const quoted = (name: string) => name.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 80).replace(/([./:@])(?=\S)/g, '$1\u2060');

export function render(letter: Letter): { subject: string; text: string; html: string } {
  const text = [...letter.lines, ...(letter.action ? [`${letter.action.label}:\n${letter.action.url}`] : []), letter.footer].join('\n\n');
  const paragraph = (line: string, style: string) => `<p style="margin:0 0 16px;${style}">${escape(line)}</p>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>${escape(letter.subject)}</title></head>
<body style="margin:0;padding:32px 16px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px"><tr><td>
<p style="margin:0 0 24px;font-weight:700;font-size:18px">ThreadBuz</p>
${letter.lines.map((line) => paragraph(line, '')).join('\n')}
${letter.action ? `<p style="margin:24px 0"><a href="${escape(letter.action.url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#3e1c58;color:#ffffff;text-decoration:none;font-weight:600">${escape(letter.action.label)}</a></p>
<p style="margin:0 0 16px;font-size:13px;color:#6b6b6b;word-break:break-all">${escape(letter.action.url)}</p>` : ''}
${paragraph(letter.footer, 'font-size:13px;color:#6b6b6b')}
</td></tr></table></td></tr></table></body></html>`;
  return { subject: letter.subject.replace(/[\r\n]+/g, ' ').slice(0, 150), text, html };
}

/* One-time values sit after the `#`, which browsers never send to a server. */
export const verifyLetter = (origin: string, token: string): Letter => ({
  subject: 'Confirm your email address',
  lines: ['Someone used this address to create a ThreadBuz account. If that was you, confirm it to finish.'],
  action: { label: 'Confirm email address', url: `${origin}/verify#${token}` },
  footer: 'The link works for 24 hours. If this wasn’t you, ignore this message and nothing happens.',
});
export const resetLetter = (origin: string, token: string): Letter => ({
  subject: 'Reset your ThreadBuz password',
  lines: ['Use this link to choose a new password. You’ll be signed out on every device.'],
  action: { label: 'Choose a new password', url: `${origin}/reset#${token}` },
  footer: 'The link works once, for one hour. If you didn’t ask for it, ignore this message. Your password stays the same.',
});
export const existsLetter = (origin: string): Letter => ({
  subject: 'You already have a ThreadBuz account',
  lines: ['Someone tried to create an account with this address, but one already exists. You can sign in with it.', 'Forgot the password? Choose “Forgot password” on the sign-in page.'],
  action: { label: 'Sign in', url: `${origin}/signin` },
  footer: 'If this wasn’t you, there’s nothing to do. Nobody got into your account.',
});
export const inviteLetter = (origin: string, token: string, inviter: string, workspace: string): Letter => ({
  subject: `${quoted(inviter)} invited you to ${quoted(workspace)} on ThreadBuz`,
  lines: [`${quoted(inviter)} invited you to join the “${quoted(workspace)}” workspace, where the team talks and gets client work approved.`],
  action: { label: 'Join the workspace', url: `${origin}/join#${token}` },
  footer: 'The invitation is for this address only and works for 7 days. If you don’t know the sender, ignore this message.',
});
