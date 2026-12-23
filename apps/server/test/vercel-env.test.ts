import { describe, expect, it } from 'vitest';
import { configOn, databaseOn, derive, fromVercel, mailHint, originOn, ownerStep, siteOn } from '../src/hosting/vercel-env.ts';

const neon = 'postgres://neondb_owner:npg_Ab1cd2@ep-cool-sun-123-pooler.us-east-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require';
const direct = neon.replace('-pooler', '');
const system = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_URL: 'threadbuz-1a2b.vercel.app', VERCEL_BRANCH_URL: 'threadbuz-git-main.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'threadbuz.vercel.app' };
const google = { GOOGLE_CLIENT_ID: '12-ab.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'GOCSPX-abcdefghijklmnop' };
const ready = { ...system, ...google, DATABASE_URL: neon, OWNER_EMAIL: 'owner@example.com' };

describe('settings on Vercel', () => {
  it('needs nothing but a database, Google and the owner', () => {
    const { config, steps } = configOn(ready);
    expect(steps).toEqual({});
    expect(config).toMatchObject({ APP_ENV: 'production', APP_ORIGIN: 'https://threadbuz.vercel.app', hosted: true, trustProxy: true, MAIL_DRIVER: 'none', DATABASE_POOL_MAX: 5, OWNER_EMAIL: 'owner@example.com' });
    expect(config!.google).toEqual({ clientId: google.GOOGLE_CLIENT_ID, clientSecret: google.GOOGLE_CLIENT_SECRET });
    expect(ownerStep(ready)).toEqual({});
  });

  it('keeps pictures in the database, within what the platform carries and the free database holds', () => {
    expect(configOn(ready).config).toMatchObject({ FILE_DRIVER: 'database', MAX_UPLOAD_BYTES: 4_194_304, STORAGE_LIMIT_BYTES: 300_000_000 });
    expect(configOn({ ...ready, STORAGE_LIMIT_BYTES: '9000000000', FILE_DRIVER: 'local' }).config).toMatchObject({ FILE_DRIVER: 'database', STORAGE_LIMIT_BYTES: 9_000_000_000 });
  });

  it('sends email once there is a service and a sender, and says what is missing', () => {
    const key = { RESEND_API_KEY: 're_test_placeholder' };
    const from = { MAIL_FROM: 'ThreadBuz <hello@example.com>' };
    expect(configOn({ ...ready, ...key, ...from }).config).toMatchObject({ MAIL_DRIVER: 'resend', ...from });
    expect(mailHint({ ...ready, ...key, ...from })).toBeNull();
    expect(mailHint(ready)).toBeNull();
    // The rest of the site doesn't suffer from a forgotten setting.
    for (const [half, missing] of [[key, 'MAIL_FROM'], [from, 'RESEND_API_KEY'], [{ ...key, MAIL_FROM: 'ThreadBuz <no-reply@threadbuz.localhost>' }, 'MAIL_FROM']] as const) {
      expect(configOn({ ...ready, ...half })).toMatchObject({ steps: {}, config: { MAIL_DRIVER: 'none' } });
      expect(mailHint({ ...ready, ...half })).toMatch(`because ${missing} is missing`);
    }
  });

  it('gives every part its own database login and every purpose its own secret', () => {
    const { adminUrl, urls } = databaseOn(ready)!;
    expect(new URL(adminUrl)).toMatchObject({ username: 'neondb_owner', hostname: 'ep-cool-sun-123.us-east-1.aws.neon.tech', search: '?sslmode=verify-full' });
    const logins = Object.entries(urls).map(([role, url]) => [role, new URL(url)] as const);
    for (const [role, url] of logins) expect([url.username, url.hostname]).toEqual([role, 'ep-cool-sun-123.us-east-1.aws.neon.tech']);
    const { config } = configOn(ready);
    const secrets = [...logins.map(([, url]) => url.password), config!.BETTER_AUTH_SECRET, config!.REVIEW_AUTH_SECRET, config!.OUTBOX_SECRET, 'npg_Ab1cd2'];
    expect(new Set(secrets).size).toBe(secrets.length);
    // The same at build time and at run time, and on every instance.
    expect(databaseOn(ready)).toEqual(databaseOn({ ...ready }));
    expect(derive('root', 'a')).not.toBe(derive('root', 'b'));
    // The application is never given the login that owns the database.
    expect(JSON.stringify(config)).not.toContain('npg_Ab1cd2');
  });

  it.each([
    ['a prefix chosen in the dialog', { STORAGE_DATABASE_URL: neon, STORAGE_POSTGRES_URL: neon }],
    ['only the older names', { POSTGRES_URL: neon, POSTGRES_URL_NON_POOLING: direct }],
    ['both the pooled and the direct one', { DATABASE_URL: neon, DATABASE_URL_UNPOOLED: direct }],
    ['quotes and spaces around the value', { DATABASE_URL: ` "${neon}" ` }],
  ])('finds the database with %s', (_name, env) => {
    expect(databaseOn({ ...system, ...env })?.adminUrl).toBe('postgres://neondb_owner:npg_Ab1cd2@ep-cool-sun-123.us-east-1.aws.neon.tech/neondb?sslmode=verify-full');
  });

  it('does not guess between two databases', () => {
    const { steps } = configOn({ ...ready, DATABASE_URL: '', A_DATABASE_URL: neon, B_DATABASE_URL: neon.replace('cool-sun', 'warm-moon') });
    expect(steps.database).toMatch(/More than one/);
  });

  it('finds Google’s values under another name, but only when there is one of each', () => {
    const named = { ...ready, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', AUTH_GOOGLE_ID: google.GOOGLE_CLIENT_ID, AUTH_GOOGLE_SECRET: google.GOOGLE_CLIENT_SECRET };
    expect(configOn(named).config?.google?.clientId).toBe(google.GOOGLE_CLIENT_ID);
    expect(configOn({ ...named, OTHER_ID: '99-zz.apps.googleusercontent.com' }).config).toBeNull();
  });

  it('ignores values copied from the development example', () => {
    const copied = { ...system, ...google, DATABASE_URL: 'postgresql://app:dev_only@localhost:5432/teamchat', APP_ORIGIN: 'http://localhost:3000', BETTER_AUTH_SECRET: 'generate_locally', APP_ENV: 'development' };
    expect(configOn(copied).steps.database).toMatch(/Connect an empty PostgreSQL database/);
    const env = fromVercel({ ...copied, DATABASE_URL: neon });
    expect([env.APP_ENV, env.APP_ORIGIN]).toEqual(['production', 'https://threadbuz.vercel.app']);
    expect(env.BETTER_AUTH_SECRET).toHaveLength(43);
  });

  it('keeps what the owner set on purpose', () => {
    const own = 'x'.repeat(40);
    expect(fromVercel({ ...ready, BETTER_AUTH_SECRET: own, APP_ORIGIN: 'https://chat.example.com' })).toMatchObject({ BETTER_AUTH_SECRET: own, APP_ORIGIN: 'https://chat.example.com' });
    const roles = Object.fromEntries([['DATABASE_URL', 'app'], ['WORKER_DATABASE_URL', 'worker'], ['REVIEW_DATABASE_URL', 'review_portal'], ['OPS_DATABASE_URL', 'ops_reader']].map(([key, role]) => [key, `postgres://${role}:k3v9w2x8q7r4t6y1@db.example.com/chat`]));
    expect(databaseOn({ ...ready, ...roles })).toBeNull();
    expect(configOn({ ...ready, ...roles, BETTER_AUTH_SECRET: own }).config?.DATABASE_URL).toBe(roles.DATABASE_URL);
  });

  it('gives a preview its own address', () => {
    expect(originOn({ ...system, VERCEL_ENV: 'preview', APP_ORIGIN: 'https://chat.example.com' })).toBe('https://threadbuz-git-main.vercel.app');
    expect(fromVercel({ ...ready, VERCEL_ENV: 'preview' }).APP_ENV).toBe('staging');
  });

  it('says everything that is missing at once, without a single value', () => {
    const { config, steps } = configOn({ ...system, SOME_KEY: 'very-secret-value' });
    expect(config).toBeNull();
    expect(Object.keys({ ...steps, ...ownerStep(system) })).toEqual(['database', 'signin', 'owner']);
    expect(steps.signin).toContain('https://threadbuz.vercel.app/api/auth/callback/google');
    const wrong = configOn({ ...ready, GOOGLE_CLIENT_ID: 'my-mistyped-id' });
    expect(wrong.steps.settings).toMatch(/GOOGLE_CLIENT_ID must end in/);
    expect(JSON.stringify([steps, wrong.steps])).not.toMatch(/very-secret|npg_|GOCSPX|my-mistyped-id/);
  });
});

describe('the public pages of a deployment', () => {
  it('offer signing in once it works, and only then', () => {
    expect(siteOn(ready)).toMatchObject({ APP_ORIGIN: 'https://threadbuz.vercel.app', SITE_MODE: 'pilot' });
    for (const missing of ['DATABASE_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) expect(siteOn({ ...ready, SITE_MODE: 'public', [missing]: '' }), missing).toMatchObject({ SITE_MODE: 'preview' });
    expect(siteOn({ ...ready, SITE_MODE: 'public' })).toMatchObject({ SITE_MODE: 'public' });
  });
  it('are for search engines in production alone, under the address people use, unless the owner says no', () => {
    expect(siteOn(ready)).toMatchObject({ MARKETING_INDEXABLE: 'true', PUBLIC_SITE_ORIGIN: 'https://threadbuz.vercel.app' });
    expect(siteOn({ ...ready, APP_ORIGIN: 'https://chat.example.com' })).toMatchObject({ PUBLIC_SITE_ORIGIN: 'https://chat.example.com' });
    expect(siteOn({ ...ready, PUBLIC_SITE_ORIGIN: 'https://www.example.com' })).toMatchObject({ MARKETING_INDEXABLE: 'true', PUBLIC_SITE_ORIGIN: 'https://www.example.com' });
    expect(siteOn({ ...ready, MARKETING_INDEXABLE: 'false' })).toMatchObject({ MARKETING_INDEXABLE: 'false' });
    expect(siteOn({ ...ready, VERCEL_ENV: 'preview', MARKETING_INDEXABLE: 'true' })).toMatchObject({ MARKETING_INDEXABLE: 'false', PUBLIC_SITE_ORIGIN: undefined, APP_ORIGIN: 'https://threadbuz-git-main.vercel.app' });
    expect(siteOn({ ...ready, DATABASE_URL: '' })).toMatchObject({ MARKETING_INDEXABLE: 'false' });
  });
});
