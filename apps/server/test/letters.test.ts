import { describe, expect, it } from 'vitest';
import { existsLetter, inviteLetter, quoted, render, resetLetter, verifyLetter } from '../src/mail/templates.ts';

const ORIGIN = 'https://chat.example.com';
const TOKEN = 'k3nQ-_'.repeat(7).slice(0, 43);

describe('letters', () => {
  it('say the same as text and as HTML, with the link spelled out', () => {
    for (const letter of [verifyLetter(ORIGIN, TOKEN), resetLetter(ORIGIN, TOKEN), existsLetter(ORIGIN), inviteLetter(ORIGIN, TOKEN, 'Maya', 'Northstar')]) {
      const { text, html, subject } = render(letter);
      const visible = html.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));
      expect(subject).not.toBe('');
      for (const part of [...letter.lines, letter.footer, letter.action!.label, letter.action!.url]) {
        expect(text).toContain(part);
        expect(visible).toContain(part);
      }
      // One address, ours, and nothing that is loaded when the message is opened.
      expect(new Set([...html.matchAll(/https?:\/\/[^\s"'<&]+/g)].map(([url]) => new URL(url).origin))).toEqual(new Set([ORIGIN]));
      expect(html).not.toMatch(/<img|<script|<link|@import|url\(/i);
    }
  });
  it('keep one-time values behind the #, where no server log sees them', () => {
    for (const [letter, page] of [[verifyLetter(ORIGIN, TOKEN), 'verify'], [resetLetter(ORIGIN, TOKEN), 'reset'], [inviteLetter(ORIGIN, TOKEN, 'Maya', 'Northstar'), 'join']] as const) {
      const url = new URL(letter.action!.url);
      expect([url.pathname, url.search, url.hash]).toEqual([`/${page}`, '', `#${TOKEN}`]);
    }
  });
});

describe('names that people chose, in mail to somebody else', () => {
  it('can’t add HTML, lines or further recipients', () => {
    const { subject, html, text } = render(inviteLetter(ORIGIN, TOKEN, '<b onclick="x">Maya</b>', 'Studio\r\nBcc: everyone@example.com\r\n\r\nHello'));
    expect(subject).not.toMatch(/[\r\n]/);
    expect(html).not.toContain('<b onclick');
    expect(html).toContain('&#60;b onclick=&#34;x&#34;&#62;');
    expect(text.split('\n').some((line) => line.startsWith('Bcc'))).toBe(false);
  });
  it('don’t become links that seem to come from ThreadBuz', () => {
    for (const name of ['Prize at bad.example', 'https://bad.example/win', 'win@bad.example', 'bad.example:8080']) {
      // An invisible character that mail programs don't take for a part of an address.
      expect(quoted(name), name).not.toMatch(/[\w-][.:@/][\w/]/);
      expect(quoted(name).replaceAll('\u2060', '')).toBe(name);
    }
    expect(quoted('Dr. Maya Singh, M.A.').replaceAll('\u2060', '')).toBe('Dr. Maya Singh, M.A.');
  });
  it('are short, on one line, and free of characters nobody can see', () => {
    expect(quoted(`  Maya\t\n Singh\u202e\u0000 `)).toBe('Maya Singh');
    expect(quoted('x'.repeat(500))).toHaveLength(80);
    expect(render(inviteLetter(ORIGIN, TOKEN, 'y'.repeat(500), 'z'.repeat(500))).subject.length).toBeLessThanOrEqual(150);
  });
});
