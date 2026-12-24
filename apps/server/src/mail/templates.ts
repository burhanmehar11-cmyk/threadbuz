import type { LinkState, Outcome } from '@threadbuz/contracts';

export interface Letter {
  subject: string;
  /** Paragraphs of plain text. */
  lines: string[];
  /** Something to type somewhere else, shown large and in one piece. */
  code?: string;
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
  const text = [...letter.lines, ...(letter.code ? [letter.code] : []), ...(letter.action ? [`${letter.action.label}:\n${letter.action.url}`] : []), letter.footer].join('\n\n');
  const paragraph = (line: string, style: string) => `<p style="margin:0 0 16px;${style}">${escape(line)}</p>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>${escape(letter.subject)}</title></head>
<body style="margin:0;padding:32px 16px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px"><tr><td>
<p style="margin:0 0 24px;font-weight:700;font-size:18px">ThreadBuz</p>
${letter.lines.map((line) => paragraph(line, '')).join('\n')}
${letter.code ? `<p style="margin:24px 0;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:6px">${escape(letter.code)}</p>` : ''}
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

/* Letters to clients. They name the workspace and the title, which the client sees anyway, and nothing else of the team:
   no person, conversation, caption or picture. */

/** With the time zone, because nobody here knows where the reader is. */
const deadline = (at: string) =>
  `${new Date(at).toLocaleString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} UTC`;
const openReview = (origin: string, locator: string) => ({ label: 'Open the review', url: `${origin}/review/${locator}` });
const HOW = 'The page asks for a code that we send to this address. You don’t need an account.';

export const reviewLetter = (origin: string, locator: string, workspace: string, title: string, expiresAt: string): Letter => ({
  subject: `${quoted(workspace)} asks for your decision: ${quoted(title)}`,
  lines: [`${quoted(workspace)} has something ready for you: “${quoted(title)}”. Take a look, then approve it or say what should change.`, HOW],
  action: openReview(origin, locator),
  footer: `The page is open until ${deadline(expiresAt)}, and only for this address. If you don’t know the sender, ignore this message.`,
});
export const reviewReminder = (origin: string, locator: string, workspace: string, title: string, expiresAt: string): Letter => ({
  subject: `Still waiting for your decision: ${quoted(title)}`,
  lines: [`“${quoted(title)}” from ${quoted(workspace)} is still waiting for your decision. This is the only reminder.`, HOW],
  action: openReview(origin, locator),
  footer: `The page is open until ${deadline(expiresAt)}, and only for this address. If you don’t know the sender, ignore this message.`,
});
/** The code stays out of the subject, which phones show on a locked screen. */
export const codeLetter = (code: string, workspace: string): Letter => ({
  subject: 'Your code to open the review',
  lines: [`Enter this code to see what ${quoted(workspace)} sent you:`],
  code: `${code.slice(0, 3)} ${code.slice(3)}`,
  footer: 'The code works once, for 10 minutes. Nobody will ever ask you for it. If you didn’t request it, ignore this message.',
});
const CLOSED: Partial<Record<LinkState, string>> = {
  superseded: 'It was replaced by a newer version. Look for a later message about it.',
  renewed: 'A newer link to it was sent. Use the one in the latest message about it.',
  withdrawn: 'The team withdrew it, so there’s nothing left for you to do.',
  expired: 'The time to answer has run out. If it still matters, ask the team to send it again.',
};
export const closedLetter = (workspace: string, title: string, state: LinkState): Letter => ({
  subject: `This link is closed: ${quoted(title)}`,
  lines: [`Someone asked for a code to open “${quoted(title)}” from ${quoted(workspace)}. This link no longer opens it.`, CLOSED[state] ?? 'It isn’t available right now. Ask the team if you still need it.'],
  footer: 'If this wasn’t you, there’s nothing to do.',
});

const openPage = (origin: string, locator: string) => ({ label: 'Open your page', url: `${origin}/client/${locator}` });
const PRIVATE = 'The page opens only for this address. If you don’t know the sender, ignore this message.';
export const clientInvite = (origin: string, locator: string, workspace: string): Letter => ({
  subject: `${quoted(workspace)} opened a page for you`,
  lines: [`${quoted(workspace)} keeps a page for you: what comes next, links, questions for you and work that waits for your decision. Keep this message, the link stays the same.`, HOW],
  action: openPage(origin, locator),
  footer: PRIVATE,
});
export const clientNews = (origin: string, locator: string, workspace: string): Letter => ({
  subject: `There’s something new for you from ${quoted(workspace)}`,
  lines: [`${quoted(workspace)} changed something on your page and would like you to take a look.`, HOW],
  action: openPage(origin, locator),
  footer: PRIVATE,
});
export const clientCode = (code: string, workspace: string): Letter => ({ ...codeLetter(code, workspace), subject: 'Your code to open your page', lines: [`Enter this code to open the page that ${quoted(workspace)} keeps for you:`] });
export const clientWrote = (url: string, workspace: string, client: string): Letter => ({
  subject: `${quoted(client)} wrote to you`,
  lines: [`${quoted(client)} wrote something on their page.`],
  action: { label: 'Read it in ThreadBuz', url },
  footer: `You get this because you look after this page in ${quoted(workspace)}. There’s at most one such message an hour.`,
});

/** To whoever follows the request up. What the client wrote is read in the app, where it stays with the team. */
export const decidedLetter = (url: string, workspace: string, title: string, ordinal: number, outcome: Outcome): Letter => ({
  subject: `${outcome === 'approved' ? 'Approved' : 'Changes requested'}: ${quoted(title)}`,
  lines: [outcome === 'approved' ? `The client approved version ${ordinal} of “${quoted(title)}”.` : `The client asked for changes to version ${ordinal} of “${quoted(title)}” and left a comment.`],
  action: { label: 'Open it in ThreadBuz', url },
  footer: `You get this because you follow up this request in ${quoted(workspace)}.`,
});
