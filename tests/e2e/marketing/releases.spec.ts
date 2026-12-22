import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { at, type Release } from './releases.ts';
import { ready, visit } from './support.ts';

const names = (page: Page, selector: string) => page.locator(selector).getByRole('link').allTextContents();
/** What the header and the first section offer. */
async function offers(page: Page, release: Release, path = '/') {
  await visit(page, at(release, path));
  await ready(page, 'Header');
  return { header: await names(page, '.bar-actions'), hero: path === '/' ? await names(page, '.hero-copy .actions') : [] };
}
/** The mark the application leaves in a browser while somebody is signed in. */
const signedIn = async (context: BrowserContext, as: string) => {
  await context.addInitScript(() => localStorage.setItem('threadbuz.signed-in.v1', '1'));
  for (const release of ['local', 'pilot', 'launch'] as const) await context.addCookies([{ name: 'stand-in', value: as, url: at(release) }]);
};

test.describe('a visitor who isn’t signed in', () => {
  test('sees only doors that open', async ({ page }) => {
    const questions: string[] = [];
    page.on('request', (request) => new URL(request.url()).pathname.startsWith('/api') && questions.push(request.url()));
    expect(await offers(page, 'local')).toEqual({ header: ['Try the demo'], hero: ['Try the demo', 'See how it works'] });
    expect(await offers(page, 'pilot')).toEqual({ header: ['Sign in', 'Try the demo'], hero: ['Try the demo', 'See plans'] });
    expect(await offers(page, 'launch')).toEqual({ header: ['Sign in', 'Start a workspace'], hero: ['Start a workspace', 'View demo'] });
    // And nobody is asked about them.
    expect(questions).toEqual([]);
  });
  test('can’t unlock anything through the address or the browser', async ({ page, context }) => {
    await context.addInitScript(() => {
      for (const key of ['SITE_MODE', 'ALLOW_PUBLIC_SIGNUP', 'signup']) localStorage.setItem(key, 'public');
    });
    const query = '/?SITE_MODE=public&ALLOW_PUBLIC_SIGNUP=true&PRICING_CONFIRMED=true&signup=true#signup';
    expect(await offers(page, 'local', query)).toEqual(await offers(page, 'local', '/x').then(() => ({ header: ['Try the demo'], hero: [] })));
    await visit(page, at('pilot', '/pricing?PRICING_CONFIRMED=true'));
    await expect(page.getByText('Pricing is being tested. Try the free demo.')).toBeVisible();
    await expect(page.getByText(/\$\d/)).toHaveCount(0);
  });
  test('isn’t offered the page they are on', async ({ page }) => {
    expect((await offers(page, 'pilot', '/demo')).header).toEqual(['Sign in']);
    expect((await offers(page, 'local', '/demo')).header).toEqual([]);
    await visit(page, at('pilot', '/pricing'));
    expect(await names(page, 'main .actions')).toEqual(['Try the demo']);
  });
});

test.describe('somebody who is signed in', () => {
  test('is led to their workspace, whose name the page never learns', async ({ page, context }) => {
    await signedIn(context, 'member');
    for (const release of ['pilot', 'launch'] as const) {
      await visit(page, at(release));
      await expect(page.locator('.bar-actions').getByRole('link')).toHaveText(['Open workspace']);
      await expect(page.locator('.hero-copy .actions').getByRole('link')).toHaveText(['Open workspace', 'View demo']);
      await expect(page.locator('.hero-copy').getByRole('link', { name: 'Open workspace' })).toHaveAttribute('href', '/open');
      expect(await page.content()).not.toMatch(/\/w\/|Northstar Studio’s|@example/);
    }
    // The page itself stays the same file for everyone.
    const [mine, theirs] = await Promise.all([page.request.get(at('pilot'), { headers: { cookie: 'stand-in=member' } }), page.request.get(at('pilot'), { headers: { cookie: '' } })]);
    expect(await mine.text()).toBe(await theirs.text());
    expect(mine.headers()['cache-control']).toBe('public, max-age=0, must-revalidate');
  });
  for (const [who, why] of [['newcomer', 'has no workspace, or lost it'], ['stranger', 'was signed out meanwhile'], ['broken', 'can’t be recognised because the service is down']] as const) {
    test(`keeps the ordinary buttons if this person ${why}`, async ({ page, context }) => {
      await signedIn(context, who);
      const answered = page.waitForResponse('**/api/v1/session');
      await visit(page, at('pilot'));
      await answered;
      await ready(page, 'Header');
      expect(await names(page, '.bar-actions')).toEqual(['Sign in', 'Try the demo']);
      if (who === 'stranger') expect(await page.evaluate(() => localStorage.getItem('threadbuz.signed-in.v1'))).toBeNull();
    });
  }
  test('means nothing where signing in isn’t offered', async ({ page, context }) => {
    await signedIn(context, 'member');
    expect((await offers(page, 'local')).header).toEqual(['Try the demo']);
  });
});

test.describe('commercial terms', () => {
  test('are a labelled proposal in a local review', async ({ page }) => {
    await visit(page, at('local', '/pricing'));
    await expect(page.getByText('Proposed plans · Prices and limits may change. No payment is collected here.')).toBeVisible();
    await expect(page.locator('.price')).toHaveText(['$0 for 14 days', '$11 per month', '$22 per month']);
  });
  test('are complete after a launch, without a badge or a checkout', async ({ page }) => {
    await visit(page, at('launch', '/pricing'));
    await expect(page.getByText('Proposed plans')).toHaveCount(0);
    await expect(page.locator('.price')).toHaveText(['$0 for 14 days', '$11 per month', '$22 per month']);
    await expect(page.locator('main')).toContainText('Reviewers do not take staff seats.');
    await expect(page.locator('main')).not.toContainText(/most popular|save|buy|checkout|unlimited/i);
    await visit(page, at('launch'));
    await expect(page.locator('main')).toContainText('Studio is $11 a month and Agency is $22 a month per workspace.');
    await expect(page.locator('main')).toContainText('Send your client the image and caption for review.');
  });
});

test('the header stays on one line at every width, whatever it offers', async ({ page }) => {
  for (const release of ['pilot', 'launch'] as const) {
    await visit(page, at(release));
    await ready(page, 'Header');
    for (const width of [320, 360, 390, 640, 768, 959, 960, 1024, 1100, 1280]) {
      await page.setViewportSize({ width, height: 700 });
      // 44 px is one line. Two lines need 58.
      const tall = await page.locator('.site-head').locator('a:visible, button:visible').evaluateAll((all) => all.filter((node) => node.getBoundingClientRect().height > 50).map((node) => node.textContent));
      expect(tall, `${release} at ${width} px`).toEqual([]);
      expect(await page.locator('.site-head').evaluate((node) => node.scrollWidth - node.clientWidth), `${release} at ${width} px`).toBeLessThanOrEqual(0);
    }
  }
});

test('support leads to the address the owner gave, and nowhere without one', async ({ page }) => {
  await visit(page, at('launch', '/contact'));
  await expect(page.getByRole('link', { name: 'Write to help@example.com' })).toHaveAttribute('href', 'mailto:help@example.com');
  await visit(page, at('local', '/contact'));
  await expect(page.getByText('Support contact is not connected in this preview.')).toBeVisible();
  await expect(page.locator('main').getByRole('link')).toHaveText(['See the guides']);
});

test('sources of a comparison can be opened, and are dated', async ({ page }) => {
  for (const [path, sources] of [['slack', 2], ['pumble', 1], ['microsoft-teams', 1], ['planable', 1]] as const) {
    await visit(page, at('pilot', `/compare/${path}`));
    const links = page.locator('.sources a');
    await expect(links).toHaveCount(sources);
    for (const link of await links.all()) await expect(link).toHaveAttribute('href', /^https:\/\/(?:slack\.com|pumble\.com|www\.microsoft\.com|planable\.io)\//);
    await expect(page.locator('.sources time')).toHaveAttribute('datetime', '2026-12-22');
    await expect(page.getByRole('link', { name: 'Try the review flow' })).toHaveAttribute('href', '/demo');
    await expect(page.getByRole('columnheader')).toHaveCount(3);
  }
});
