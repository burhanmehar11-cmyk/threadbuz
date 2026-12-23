import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.ts';

const secret = (letter: string) => letter.repeat(43);
const local = {
  APP_ENV: 'development',
  APP_ORIGIN: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://app:dev_only@localhost:5432/teamchat',
  WORKER_DATABASE_URL: 'postgresql://worker:dev_only@localhost:5432/teamchat',
  REVIEW_DATABASE_URL: 'postgresql://review_portal:dev_only@localhost:5432/teamchat',
  OPS_DATABASE_URL: 'postgresql://ops_reader:dev_only@localhost:5432/teamchat',
  BETTER_AUTH_SECRET: secret('a'),
  REVIEW_AUTH_SECRET: secret('b'),
  OUTBOX_SECRET: secret('c'),
  MAIL_DRIVER: 'mailpit',
};
const strong = 'k3v9w2x8q7r4t6y1';
const hosted = {
  ...local,
  APP_ENV: 'production',
  APP_ORIGIN: 'https://chat.example.com',
  DATABASE_URL: `postgresql://app:${strong}@db:5432/teamchat`,
  WORKER_DATABASE_URL: `postgresql://worker:${strong}@db:5432/teamchat`,
  REVIEW_DATABASE_URL: `postgresql://review_portal:${strong}@db:5432/teamchat`,
  OPS_DATABASE_URL: `postgresql://ops_reader:${strong}@db:5432/teamchat`,
  MAIL_DRIVER: 'resend',
  RESEND_API_KEY: 're_test_placeholder',
  MAIL_FROM: 'ThreadBuz <hello@example.com>',
};
const problem = (env: Record<string, string | undefined>) => {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.message;
    throw error;
  }
  return 'accepted';
};

describe('configuration', () => {
  it('accepts the local contract with safe defaults', () => {
    const config = loadConfig(local);
    expect(config).toMatchObject({ hosted: false, secureCookies: false, ALLOW_PUBLIC_SIGNUP: false, ENABLE_MEDIA_CALLS: false, trustProxy: false, MAX_UPLOAD_BYTES: 10_485_760 });
  });
  it('accepts a complete hosted contract', () => {
    expect(loadConfig(hosted)).toMatchObject({ hosted: true, secureCookies: true });
  });
  it('applies production rules when APP_ENV is missing', () => {
    expect(problem({ ...local, APP_ENV: undefined })).toMatch(/https outside development/);
  });
  it.each([
    ['example secrets', { ...local, BETTER_AUTH_SECRET: 'generate_locally' }, /BETTER_AUTH_SECRET/],
    ['shared secrets', { ...local, REVIEW_AUTH_SECRET: secret('a') }, /must all be different/],
    ['a privileged database role', { ...local, DATABASE_URL: 'postgresql://postgres:dev_only@localhost/teamchat' }, /DATABASE_URL must connect as the app role/],
    ['the migration role for the API', { ...local, DATABASE_URL: 'postgresql://migrator:dev_only@localhost/teamchat' }, /DATABASE_URL must connect as the app role/],
    ['plain http when hosted', { ...hosted, APP_ORIGIN: 'http://chat.example.com' }, /must use https/],
    ['localhost when hosted', { ...hosted, APP_ORIGIN: 'https://localhost:3000' }, /cannot be a localhost/],
    ['the mail viewer when hosted', { ...hosted, MAIL_DRIVER: 'mailpit' }, /development mail viewer/],
    ['example database passwords when hosted', { ...hosted, DATABASE_URL: local.DATABASE_URL }, /DATABASE_URL needs a generated password/],
    ['a sender no provider would accept', { ...hosted, MAIL_FROM: '' }, /MAIL_FROM must be/],
    ['a mail provider without its key', { ...hosted, RESEND_API_KEY: '' }, /RESEND_API_KEY is required/],
    ['billing fixtures when hosted', { ...hosted, BILLING_DRIVER: 'fixture', BILLING_WEBHOOK_SECRET: secret('w') }, /for tests/],
    ['a place for files that nobody has built', { ...local, FILE_DRIVER: 's3' }, /FILE_DRIVER/],
    ['a public address in development', { ...local, APP_ORIGIN: 'http://chat.example.com' }, /must be a localhost address/],
    ['an origin with a path', { ...local, APP_ORIGIN: 'http://localhost:3000/app' }, /origin without a path/],
  ])('refuses %s', (_name, env, expected) => expect(problem(env)).toMatch(expected));
  it('never prints a rejected value', () => {
    const message = problem({ ...local, BETTER_AUTH_SECRET: 'my-real-but-short', DATABASE_URL: 'postgresql://root:hunter2@localhost/x' });
    expect(message).not.toMatch(/my-real-but-short|hunter2/);
  });
});
