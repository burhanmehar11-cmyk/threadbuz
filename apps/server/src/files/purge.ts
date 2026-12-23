import type pg from 'pg';
import type { FileStore } from './store.ts';

const AT_ONCE = 50;
/**
 * Deletes the bytes of files that are gone. The note about each goes after its bytes, so an interrupted run is repeated.
 * One that can't be removed doesn't hold up the others. It is reported, and tried again next time.
 */
export async function purgeDiscarded(pool: pg.Pool, files: FileStore): Promise<void> {
  const failures: unknown[] = [];
  for (let last = ''; ; ) {
    const { rows } = await pool.query<{ key: string }>('SELECT key FROM discarded_objects WHERE key > $1 ORDER BY key LIMIT $2', [last, AT_ONCE]);
    if (!rows.length) break;
    const removed: string[] = [];
    await Promise.all(rows.map(({ key }) => files.remove(key).then(() => removed.push(key), (error: unknown) => failures.push(error))));
    await pool.query('DELETE FROM discarded_objects WHERE key = ANY ($1)', [removed]);
    last = rows.at(-1)!.key;
  }
  if (failures.length) throw new AggregateError(failures, `${failures.length} stored objects could not be removed`);
}
