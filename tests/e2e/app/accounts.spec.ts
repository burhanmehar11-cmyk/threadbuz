/** Every way into ThreadBuz, as people walk it: through the pages, with captured mail and a stand-in for Google. */
import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fits, google, linkIn, ORIGIN, PASSWORD, person, query, sit, studio, type Seat } from './support.ts';

const NEW_PASSWORD = 'river lantern copper sky';
const address = (name: string) => `${name}.${randomUUID().slice(0, 8)}@example.com`;
/** A browser nobody has used yet. */
const visitor = async (browser: Browser, options: Parameters<Browser['newContext']>[0] = {}): Promise<Page> => (await browser.newContext({ baseURL: ORIGIN, locale: 'en-US', ...options })).newPage();
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const follow = (page: Page, name: string) => page.getByRole('link', { name, exact: true }).click();
const title = (page: Page) => page.getByRole('heading', { level: 1 });
const composer = (page: Page) => page.getByRole('textbox', { name: /^Message / });
const password = (page: Page, label = 'Password') => page.getByLabel(label, { exact: true });
const invite = async (owner: Seat, placeId: string, email: string) => {
  const { results } = await owner.must<{ results: { email: string; outcome: string }[] }>('POST', `/workspaces/${placeId}/invites`, { emails: [email], role: 'member' });
  expect(results).toEqual([expect.objectContaining({ email, outcome: 'sent' })]);
  return linkIn(email, /invited you/);
};

test('an owner registers and opens a workspace, and a teammate follows the invitation', async ({ browser }) => {
  const [owner, mate] = [await visitor(browser), await visitor(browser)];
  const [email, other] = [address('owner'), address('mate')];
  await owner.goto('/signup');
  await owner.getByLabel('Your name').fill('Burhan');
  await owner.getByLabel('Email').fill(email);
  await password(owner).fill(PASSWORD);
  await press(owner, 'Create account');
  await expect(title(owner)).toHaveText('Check your email');
  await expect(owner.getByRole('button', { name: /^Send again in \d+ s$/ })).toBeDisabled();

  const link = await linkIn(email, /Confirm/);
  await owner.goto(link);
  await expect(title(owner)).toHaveText('Confirm your email');
  // The value behind the # is gone from the address bar, and from what the Back button remembers.
  expect(owner.url()).toBe(`${ORIGIN}/verify`);
  // Mail scanners open links by themselves. That must not confirm anything.
  const early = await visitor(browser);
  await early.goto('/signin');
  await early.getByLabel('Email').fill(email);
  await password(early).fill(PASSWORD);
  await press(early, 'Sign in');
  await expect(early.getByRole('alert')).toContainText('Confirm your email address first.');
  await press(owner, 'Confirm my email');
  await expect(title(owner)).toHaveText('Email confirmed');
  await follow(owner, 'Continue to sign in');
  await expect(owner.getByLabel('Email')).toHaveValue(email);
  await password(owner).fill(PASSWORD);
  await password(owner).press('Enter');

  await expect(owner).toHaveURL('/start');
  await owner.getByLabel('Workspace name').fill('Northstar Studio');
  await owner.getByLabel('First project or client').fill('North Bakery');
  await expect(owner.getByText('#north-bakery')).toBeVisible();
  await press(owner, 'Create workspace');
  await expect(title(owner)).toHaveText('Invite your team');
  await owner.getByLabel('Email addresses').fill(other);
  await press(owner, 'Send invitation');
  await expect(owner.getByRole('textbox', { name: 'Message #north-bakery' })).toBeVisible();

  await mate.goto(await linkIn(other, /invited you/));
  await expect(title(mate)).toHaveText('Join Northstar Studio');
  expect(mate.url()).toBe(`${ORIGIN}/join`);
  await follow(mate, 'Sign up with email');
  await expect(mate.getByLabel('Email')).toHaveValue(other);
  await expect(mate.getByLabel('Email')).not.toBeEditable();
  await mate.getByLabel('Your name').fill('Maya');
  await password(mate).fill(PASSWORD);
  await press(mate, 'Create account');
  await expect(title(mate)).toHaveText('Check your email');
  await mate.goto(await linkIn(other, /Confirm/));
  await press(mate, 'Confirm my email');
  await follow(mate, 'Continue to sign in');
  await password(mate).fill(PASSWORD);
  await press(mate, 'Sign in');
  // The invitation was kept while she confirmed her address.
  await expect(title(mate)).toHaveText('Join Northstar Studio');
  await expect(mate.getByLabel('Your name in this workspace')).toHaveValue('Maya');
  await press(mate, 'Join workspace');
  await expect(composer(mate)).toBeVisible();
  await expect(mate.getByRole('navigation', { name: 'Channels and direct messages' })).toContainText('general');

  await owner.getByRole('navigation', { name: 'Channels and direct messages' }).getByRole('button', { name: /^general/ }).click();
  await owner.getByRole('textbox', { name: 'Message #general' }).fill('Welcome, Maya.');
  await owner.keyboard.press('Enter');
  await expect(mate.locator('.timeline').first()).toContainText('Welcome, Maya.');

  // The link worked once.
  const third = await visitor(browser);
  await third.goto(await linkIn(other, /invited you/));
  await expect(title(third)).toHaveText('This invitation was already used');
});

test('a forgotten password is replaced once, and every other device is signed out', async ({ browser }) => {
  const elsewhere = await sit(browser, 'Maya');
  const place = await studio(elsewhere);
  await elsewhere.page.goto(place.at(`/c/${place.generalId}`));
  await expect(elsewhere.composer).toBeVisible();

  const page = await visitor(browser);
  await page.goto('/signin');
  await page.getByLabel('Email').fill(elsewhere.who.email);
  await password(page).fill('not the right one');
  await press(page, 'Sign in');
  await expect(page.getByRole('alert')).toHaveText('That email and password don’t match.');
  await follow(page, 'Forgot password?');
  await expect(page.getByLabel('Email')).toHaveValue(elsewhere.who.email);
  await press(page, 'Send the link');
  await expect(title(page)).toHaveText('Check your email');
  const link = await linkIn(elsewhere.who.email, /Reset/);
  await page.goto(link);
  await password(page, 'New password').fill('short');
  await press(page, 'Save password');
  await expect(password(page, 'New password')).toHaveAttribute('aria-invalid', 'true');
  await expect(password(page, 'New password')).toBeFocused();
  await password(page, 'New password').fill(NEW_PASSWORD);
  await press(page, 'Save password');
  await expect(title(page)).toHaveText('Password changed');

  await expect(elsewhere.page).toHaveURL('/signin');
  await expect(elsewhere.page.locator('body')).not.toContainText('general');
  await follow(page, 'Sign in');
  await page.getByLabel('Email').fill(elsewhere.who.email);
  await password(page).fill(PASSWORD);
  await press(page, 'Sign in');
  await expect(page.getByRole('alert')).toHaveText('That email and password don’t match.');
  await password(page).fill(NEW_PASSWORD);
  await press(page, 'Sign in');
  await expect(composer(page)).toBeVisible();

  const again = await visitor(browser);
  await again.goto(link);
  await password(again, 'New password').fill('another good password');
  await press(again, 'Save password');
  await expect(again.getByRole('alert')).toContainText('Get a new link');
});

test('nobody learns from the pages whether an address has an account', async ({ browser }) => {
  const known = await person('Zoe');
  const answers = await Promise.all([known.email, address('nobody')].map(async (email) => {
    const page = await visitor(browser);
    await page.goto('/forgot');
    await page.getByLabel('Email').fill(email);
    await press(page, 'Send the link');
    await expect(title(page)).toHaveText('Check your email');
    const recovery = (await page.locator('main').innerText()).replace(email, '…');
    await page.goto('/signup');
    await page.getByLabel('Your name').fill('Somebody');
    await page.getByLabel('Email').fill(email);
    await password(page).fill('some other password');
    await press(page, 'Create account');
    await expect(title(page)).toHaveText('Check your email');
    return [recovery, (await page.locator('main').innerText()).replace(email, '…')];
  }));
  expect(answers[0]).toEqual(answers[1]);
});

test('an invitation for someone else can’t be taken, only handed over', async ({ browser }) => {
  const owner = await sit(browser, 'Owner');
  const place = await studio(owner, 'Harbor Collective');
  const [ayaan, zoe] = [await sit(browser, 'Ayaan'), await person('Zoe')];
  const link = await invite(owner, place.id, zoe.email);
  await ayaan.page.goto(link);
  await expect(title(ayaan.page)).toHaveText('This invitation is for someone else');
  await expect(ayaan.page.locator('main')).toContainText(`It was sent to ${zoe.email}. You’re signed in as ${ayaan.who.email}.`);
  expect((await ayaan.api('POST', '/invites/accept', { token: link.split('#')[1], displayName: 'Ayaan' })).status).toBe(403);
  // It is Zoe's computer after all.
  await press(ayaan.page, 'Sign out and switch account');
  await expect(title(ayaan.page)).toHaveText('Join Harbor Collective');
  await follow(ayaan.page, 'Sign in with email');
  await expect(ayaan.page.getByLabel('Email')).toHaveValue(zoe.email);
  await password(ayaan.page).fill(PASSWORD);
  await press(ayaan.page, 'Sign in');
  await press(ayaan.page, 'Join workspace');
  await expect(composer(ayaan.page)).toBeVisible();
  expect(await query('SELECT u.name FROM memberships m JOIN auth."user" u ON u.id = m.user_id WHERE m.workspace_id = $1 ORDER BY u.name', [place.id])).toEqual([{ name: 'Owner' }, { name: 'Zoe' }]);
});

test('links that no longer work say so, and lead on', async ({ browser }) => {
  const owner = await sit(browser, 'Owner');
  const place = await studio(owner, 'Harbor');
  const [withdrawn, expired] = [address('withdrawn'), address('expired')];
  const links = [await invite(owner, place.id, withdrawn), await invite(owner, place.id, expired)];
  const { invites } = await owner.must<{ invites: { id: string; email: string }[] }>('GET', `/workspaces/${place.id}/invites`);
  await owner.must('DELETE', `/workspaces/${place.id}/invites/${invites.find((item) => item.email === withdrawn)!.id}`);
  await query(`UPDATE invites SET expires_at = now() - interval '1 minute' WHERE email = $1`, [expired]);
  const wrong = 'x'.repeat(43);
  for (const [link, heading, next] of [
    [links[0]!, 'This invitation was withdrawn', '/signin'],
    [links[1]!, 'This invitation has expired', '/signin'],
    [`/join#${wrong}`, 'This invitation isn’t valid', '/signin'],
    ['/join', 'This invitation isn’t valid', '/signin'],
    ['/verify', 'This link doesn’t work', '/signin'],
    ['/reset', 'This link doesn’t work', '/forgot'],
  ] as const) {
    const page = await visitor(browser);
    await page.goto(link);
    await expect(title(page), link).toHaveText(heading);
    await page.getByRole('main').getByRole('link').click();
    await expect(page).toHaveURL(next);
    await page.context().close();
  }
  const page = await visitor(browser);
  await page.goto(`/verify#${wrong}`);
  await press(page, 'Confirm my email');
  await expect(page.getByRole('alert')).toContainText('Sign in to get another.');
});

test('mistakes are named where they were made, and the first one gets the focus', async ({ browser }) => {
  const page = await visitor(browser);
  await page.goto('/signup');
  await press(page, 'Create account');
  for (const field of [page.getByLabel('Your name'), page.getByLabel('Email'), password(page)]) await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Your name')).toBeFocused();
  await page.getByLabel('Your name').fill('Leo');
  await page.getByLabel('Email').fill('leo@');
  await password(page).fill('long enough for this');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Email')).toBeFocused();
  await expect(page.getByText('Enter a valid email address.')).toBeVisible();
  await expect(page.getByLabel('Your name')).not.toHaveAttribute('aria-invalid', 'true');
  // Nothing typed so far is lost, and the password can be looked at.
  await expect(password(page)).toHaveValue('long enough for this');
  await press(page, 'Show password');
  await expect(password(page)).toHaveAttribute('type', 'text');
});

test.describe('with Google', () => {
  test('somebody new gets an account without a password', async ({ browser }) => {
    const page = await visitor(browser);
    const nora = { email: address('nora'), name: 'Nora' };
    await google(page.context(), nora);
    await page.goto('/signin');
    await press(page, 'Continue with Google');
    await expect(title(page)).toHaveText('Choose an account');
    await page.goBack();
    // Coming back leaves a button that works again.
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    await press(page, 'Continue with Google');
    await follow(page, nora.email);
    await expect(page).toHaveURL('/start');
    await expect(page.getByLabel('Your name')).toHaveValue('Nora');
    await expect(page.locator('body')).toContainText(`Signed in as ${nora.email}`);
    expect(await query('SELECT "providerId", password FROM auth.account a JOIN auth."user" u ON u.id = a."userId" WHERE u.email = $1', [nora.email])).toEqual([{ providerId: 'google', password: null }]);
  });

  test('somebody with a password reaches the same account and workspace', async ({ browser }) => {
    const maya = await sit(browser, 'Maya');
    const place = await studio(maya);
    const page = await visitor(browser);
    await google(page.context(), { email: maya.who.email, name: 'Maya at Google' });
    await page.goto(place.at(`/c/${place.generalId}`));
    await expect(page).toHaveURL('/signin');
    await press(page, 'Continue with Google');
    await follow(page, maya.who.email);
    // Back at the address that was asked for before signing in.
    await expect(page).toHaveURL(place.at(`/c/${place.generalId}`));
    await expect(composer(page)).toBeVisible();
    expect(await query('SELECT count(*)::int AS n FROM auth."user" WHERE email = $1', [maya.who.email])).toEqual([{ n: 1 }]);
  });

  test('an invitation survives the trip', async ({ browser }) => {
    const owner = await sit(browser, 'Owner');
    const place = await studio(owner, 'Harbor');
    const leo = { email: address('leo'), name: 'Leo' };
    const page = await visitor(browser);
    await google(page.context(), { email: address('private'), name: 'Leo in private' }, leo);
    await page.goto(await invite(owner, place.id, leo.email));
    await press(page, 'Continue with Google');
    await follow(page, leo.email);
    await expect(title(page)).toHaveText('Join Harbor');
    await press(page, 'Join workspace');
    await expect(composer(page)).toBeVisible();
  });

  test('turning back or an unconfirmed address is explained', async ({ browser }) => {
    const page = await visitor(browser);
    const zoe = { email: address('zoe'), name: 'Zoe', confirmed: false };
    await google(page.context(), zoe);
    await page.goto('/signin');
    await press(page, 'Continue with Google');
    await follow(page, 'Cancel');
    await expect(page.getByRole('alert')).toHaveText('You cancelled signing in with Google.');
    await press(page, 'Continue with Google');
    await follow(page, zoe.email);
    await expect(page).toHaveURL(/\/signin/);
    await expect(page.getByRole('alert')).toContainText('Google hasn’t confirmed that email address yet.');
    expect((await page.context().request.get(`${ORIGIN}/api/v1/me`)).status()).toBe(401);
  });
});

test('people see where they are signed in, and end it from anywhere', async ({ browser }) => {
  const desk = await sit(browser, 'Maya');
  const place = await studio(desk);
  const [phone, tablet] = [await sit(browser, desk.who), await sit(browser, desk.who)];
  for (const seat of [phone, tablet]) {
    await seat.page.goto(place.at(`/c/${place.generalId}`));
    await expect(seat.composer).toBeVisible();
  }
  await desk.page.goto(place.at('/settings/security'));
  const devices = desk.page.getByRole('region', { name: 'Where you’re signed in' }).getByRole('listitem');
  await expect(devices).toHaveCount(3);
  await expect(devices.filter({ hasText: 'Current' })).toHaveCount(1);
  // The most recent other one is the tablet.
  await devices.filter({ hasNotText: 'Current' }).first().getByRole('button', { name: 'Sign out' }).click();
  await expect(devices).toHaveCount(2);
  await expect.poll(() => [phone, tablet].filter((seat) => seat.page.url().endsWith('/signin')).length).toBe(1);

  await desk.page.getByLabel('Current password').fill('wrong');
  await password(desk.page, 'New password').fill(NEW_PASSWORD);
  await press(desk.page, 'Change password');
  await expect(desk.page.getByRole('region', { name: 'Signing in' }).getByRole('alert')).toBeVisible();
  await desk.page.getByLabel('Current password').fill(PASSWORD);
  await press(desk.page, 'Change password');
  await expect(desk.page.getByText('Password changed. Other devices were signed out.')).toBeVisible();
  await expect(devices).toHaveCount(1);
  for (const seat of [phone, tablet]) await expect(seat.page).toHaveURL('/signin');
  await expect(desk.page).toHaveURL(place.at('/settings/security'));
});

test('a new password signs nobody out here, even if the new session takes its time', async ({ browser }) => {
  const desk = await sit(browser, 'Maya');
  const place = await studio(desk);
  const other = await desk.context.newPage();
  await other.goto(place.at(`/c/${place.generalId}`));
  await expect(composer(other)).toBeVisible();
  await desk.page.goto(place.at('/settings/security'));
  // The old session ends first. Both tabs hear of it long before the cookie of the next one is here.
  const slow = `slow_${desk.who.id.replaceAll('-', '')}`;
  await query(`CREATE FUNCTION public.${slow}() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(1.5); RETURN NEW; END'`);
  await query(`CREATE TRIGGER ${slow} BEFORE INSERT ON auth.session FOR EACH ROW WHEN (NEW."userId" = '${desk.who.id}') EXECUTE FUNCTION public.${slow}()`);
  try {
    const asked: string[] = [];
    for (const page of [desk.page, other]) page.on('request', (request) => request.url().endsWith('/api/v1/me') && asked.push(page === other ? 'other tab' : 'this tab'));
    await desk.page.getByLabel('Current password').fill(PASSWORD);
    await password(desk.page, 'New password').fill(NEW_PASSWORD);
    await press(desk.page, 'Change password');
    await expect(desk.page.getByText('Password changed. Other devices were signed out.')).toBeVisible();
    await expect.poll(() => new Set(asked).size).toBe(2);
    expect(asked.length).toBeLessThan(8);
  } finally {
    await query(`DROP FUNCTION public.${slow} CASCADE`);
  }
  await expect(desk.page).toHaveURL(place.at('/settings/security'));
  await expect(other).toHaveURL(place.at(`/c/${place.generalId}`));
  await other.getByRole('textbox', { name: 'Message #general' }).fill('Still here');
  await other.keyboard.press('Enter');
  await expect(other.locator('.timeline').first()).toContainText('Still here');
  await expect.poll(() => query('SELECT count(*)::int AS n FROM messages WHERE workspace_id = $1', [place.id])).toEqual([{ n: 1 }]);
});

test('the picture beside the form plays once, asks for nothing and leads to the demo', async ({ browser }) => {
  /** Every movement on the page: how long after opening it is over, and whether it is still going. */
  const movements = (page: Page) => page.evaluate(() => document.getAnimations().map((item) => ({ over: Number(item.effect!.getComputedTiming().endTime), going: item.playState === 'running' })));
  const page = await visitor(browser);
  await page.goto('/signin');
  await expect(title(page)).toHaveText('Sign in to ThreadBuz');
  const all = await movements(page);
  expect(all.length).toBeGreaterThan(8);
  // What moves by itself for longer than five seconds would need a way to stop it.
  expect(Math.max(...all.map((one) => one.over))).toBeLessThanOrEqual(5000);
  await expect.poll(async () => (await movements(page)).filter((one) => one.going), { timeout: 8000 }).toEqual([]);
  await expect(page.locator('.scene')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('.scene').getByText('Sample conversation')).toBeVisible();
  // The next page of the same visit continues the picture instead of starting it again.
  await follow(page, 'Create an account');
  await expect(title(page)).toHaveText('Create your account');
  expect((await movements(page)).filter((one) => one.going && one.over > 600)).toEqual([]);

  const calm = await visitor(browser, { reducedMotion: 'reduce' });
  await calm.goto('/signin');
  await expect(calm.locator('.scene').getByText('Then it’s settled')).toBeVisible();
  expect((await movements(calm)).filter((one) => one.going)).toEqual([]);
  await follow(calm, 'Try the demo');
  await expect(title(calm)).toHaveText('Try a client review');
});

for (const [theme, width] of [['light', 320], ['dark', 390], ['dark', 1280]] as const) {
  test(`every account page fits at ${width} px in ${theme}`, async ({ browser }) => {
    const page = await visitor(browser, { viewport: { width, height: 760 } });
    await page.addInitScript((choice) => localStorage.setItem('threadbuz.appearance.v1', JSON.stringify({ theme: choice })), theme);
    const stop = async (where: string, heading: string | RegExp) => {
      await expect(title(page)).toHaveText(heading);
      await fits(page, where);
      if (process.env.E2E_PICTURES) await page.screenshot({ path: `${process.env.E2E_PICTURES}/${where}-${width}-${theme}.png`, fullPage: true });
    };
    const email = address('a.rather.long.address.for.a.phone');
    await page.goto('/signin');
    await stop('sign-in', 'Sign in to ThreadBuz');
    await page.goto('/signup');
    await press(page, 'Create account');
    await stop('sign-up-with-mistakes', 'Create your account');
    await page.getByLabel('Your name').fill('Alexandria Montgomery-Featherstonehaugh');
    await page.getByLabel('Email').fill(email);
    await password(page).fill(PASSWORD);
    await press(page, 'Create account');
    await stop('sign-up-sent', 'Check your email');
    await page.goto(await linkIn(email, /Confirm/));
    await stop('verify', 'Confirm your email');
    await press(page, 'Confirm my email');
    await stop('verified', 'Email confirmed');
    await page.goto('/forgot');
    await stop('forgot', 'Reset your password');
    await press(page, 'Send the link');
    await stop('forgot-sent', 'Check your email');
    await page.goto(await linkIn(email, /Reset/));
    await stop('reset', 'Choose a new password');
    await page.goto('/verify');
    await stop('broken-link', 'This link doesn’t work');

    const owner = await sit(browser, 'Owner');
    const place = await studio(owner, 'A studio with quite a long name for a small screen');
    await page.goto(await invite(owner, place.id, email));
    await stop('join-as-visitor', /^Join A studio/);
    const other = await sit(browser, 'Ayaan');
    await page.context().addCookies(await other.context.cookies());
    await page.reload();
    await stop('join-wrong-account', 'This invitation is for someone else');
    await press(page, 'Sign out and switch account');
    await follow(page, 'Sign in with email');
    await password(page).fill(PASSWORD);
    await press(page, 'Sign in');
    await expect(page.getByLabel('Your name in this workspace')).toBeVisible();
    await stop('join', /^Join A studio/);
    await page.goto('/start');
    await stop('start', 'Create a workspace');
    await page.getByLabel('Workspace name').fill('Northstar');
    await press(page, 'Create workspace');
    await stop('invite', 'Invite your team');
    await press(page, 'Skip for now');
    await expect(composer(page)).toBeVisible();
  });
}
