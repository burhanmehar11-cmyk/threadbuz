import { describe, expect, it } from 'vitest';
import { isAway } from '../src/client.ts';

const error = (message: string, code?: string, cause?: unknown) => Object.assign(new Error(message, { cause }), code ? { code } : {});

describe('telling an absent database from a wrong request', () => {
  it.each([
    ['nobody listens', error('connect ECONNREFUSED 127.0.0.1:5432', 'ECONNREFUSED')],
    ['the line went dead', error('read ECONNRESET', 'ECONNRESET')],
    ['the name is unknown for the moment', error('getaddrinfo EAI_AGAIN db', 'EAI_AGAIN')],
    ['it is shutting down', error('terminating connection due to administrator command', '57P01')],
    ['another part of it crashed', error('terminating connection because of crash of another server process', '57P02')],
    ['it is starting', error('the database system is starting up', '57P03')],
    ['it has no free connection', error('sorry, too many clients already', '53300')],
    ['a statement took too long', error('canceling statement due to statement timeout', '57014')],
    ['it broke off in the middle', error('Connection terminated unexpectedly')],
    ['the pool waited too long', error('timeout exceeded when trying to connect')],
    ['a library wrapped the reason', error('Failed to get session', undefined, error('connect ECONNREFUSED', 'ECONNREFUSED'))],
  ])('it is away when %s', (_name, reason) => expect(isAway(reason)).toBe(true));

  it.each([
    ['a duplicate', error('duplicate key value violates unique constraint', '23505')],
    ['a refusal by row security', error('new row violates row-level security policy', '42501')],
    ['a mistake in a statement', error('syntax error at or near "FORM"', '42601')],
    ['a removed schema', error('relation "messages" does not exist', '42P01')],
    ['a wrong password', error('password authentication failed for user "app"', '28P01')],
    ['a mistake in the code', new TypeError('Cannot read properties of undefined')],
    ['something that is no error', 'Connection terminated'],
    ['nothing', null],
  ])('it is there when the answer is %s', (_name, reason) => expect(isAway(reason)).toBe(false));

  it('does not follow a chain of reasons forever', () => {
    const loop = error('a');
    loop.cause = error('b', undefined, loop);
    expect(isAway(loop)).toBe(false);
  });
});
