import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** Opens a link the way a browser does: a new document with this address, in which people then go from page to page. */
async function open(address: string) {
  const place = new URL(address, 'https://threadbuz.test');
  const kept: string[] = [];
  vi.stubGlobal('location', place);
  vi.stubGlobal('history', { state: null, replaceState: (_: unknown, __: string, to: string) => { kept.push(to); place.hash = ''; } });
  vi.stubGlobal('window', { addEventListener: () => undefined });
  const { linkToken } = await import('../src/lib/pending.ts');
  return { kept, linkToken, goTo: (path: string) => { place.pathname = path; } };
}

describe('the one-time value in a link', () => {
  it('belongs to the page the link was made for, and to no page after it', async () => {
    const { linkToken, goTo } = await open('/verify#confirmation');
    expect(linkToken()).toBe('confirmation');
    for (const path of ['/signin', '/open', '/join', '/reset']) {
      goTo(path);
      expect(linkToken(), path).toBeNull();
    }
    // The Back button leads to the page it was made for.
    goTo('/verify');
    expect(linkToken()).toBe('confirmation');
  });
  it('leaves the address at once and keeps the rest of it', async () => {
    const { kept, linkToken } = await open('/join?from=mail#invitation');
    expect([kept, linkToken()]).toEqual([['/join?from=mail'], 'invitation']);
  });
  it('is not looked for on other pages', async () => {
    const { kept, linkToken } = await open('/signin#anything');
    expect([kept, linkToken()]).toEqual([[], null]);
  });
});
