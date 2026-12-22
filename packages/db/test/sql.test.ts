import { expect, it } from 'vitest';
import { join, none, sql, uuidv7 } from '../src/index.ts';

it('binds every value and never interpolates text', () => {
  const query = sql`SELECT * FROM t WHERE a = ${"x'; DROP TABLE t; --"} AND b = ${2}`.toQuery();
  expect(query).toEqual({ text: 'SELECT * FROM t WHERE a = $1 AND b = $2', values: ["x'; DROP TABLE t; --", 2] });
});
it('renumbers nested fragments', () => {
  const filter = join([sql`a = ${1}`, sql`b = ${2}`], ' AND ');
  expect(sql`SELECT ${0} WHERE ${filter} LIMIT ${3}`.toQuery()).toEqual({ text: 'SELECT $1 WHERE a = $2 AND b = $3 LIMIT $4', values: [0, 1, 2, 3] });
});
it('allows empty fragments', () => {
  expect(sql`SELECT 1${none}`.toQuery()).toEqual({ text: 'SELECT 1', values: [] });
  expect(join([]).toQuery()).toEqual({ text: '', values: [] });
});
it('creates ordered version 7 identifiers', () => {
  const [a, b] = [uuidv7(1_700_000_000_000), uuidv7(1_700_000_000_001)];
  expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(a < b).toBe(true);
});
