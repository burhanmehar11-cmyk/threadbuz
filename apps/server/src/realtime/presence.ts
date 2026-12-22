/** Reloading a page is not leaving. */
export const LEAVE_GRACE_MS = 4_000;
/** Rows expire after 90 seconds. After a pause of this length another instance may have removed ours. */
const MAY_BE_GONE_MS = 75_000;

export interface PresenceStore {
  /** Null removes the row. */
  set: (workspaceId: string, userId: string, active: boolean | null) => Promise<unknown>;
  extend: () => Promise<unknown>;
  clear: () => Promise<unknown>;
}
interface Person {
  /** Null once they have no connection here any more. */
  wanted: boolean | null;
  /** What the database holds. Undefined while that is uncertain: during a change, and after one that failed. */
  known: boolean | null | undefined;
  writing: boolean;
}

/**
 * Who is connected to this instance, as it tells the others: one row per person and workspace, written when it changes.
 * The changes of one person go one after another. Two under way at once could arrive in the wrong order, and somebody
 * would look away or gone who is here, or the reverse.
 */
export class PresenceRows {
  readonly #store: PresenceStore;
  readonly #people = new Map<string, Person>();
  readonly #leaving = new Map<string, NodeJS.Timeout>();
  readonly #writes = new Set<Promise<void>>();
  #extendedAt = Date.now();
  #closed = false;

  constructor(store: PresenceStore) {
    this.#store = store;
  }

  /** `active` is null when the last connection of this person has closed. */
  update(workspaceId: string, userId: string, active: boolean | null): void {
    const key = `${workspaceId}/${userId}`;
    clearTimeout(this.#leaving.get(key));
    this.#leaving.delete(key);
    if (this.#closed) return;
    if (active !== null) this.#want(key, active);
    else if (this.#people.has(key)) this.#leaving.set(key, setTimeout(() => (this.#leaving.delete(key), this.#want(key, null)), LEAVE_GRACE_MS));
  }

  /** Has to run a few times per lifetime of a row. Keeps the rows alive and repeats what failed. */
  async beat(): Promise<void> {
    if (!this.#people.size) return void (this.#extendedAt = Date.now());
    if (Date.now() - this.#extendedAt > MAY_BE_GONE_MS) this.renew();
    else for (const [key, person] of this.#people) this.#write(key, person);
    await Promise.all(this.#writes);
    await this.#store.extend();
    this.#extendedAt = Date.now();
  }
  /** Writes everybody again, after the database may have lost them. */
  renew(): void {
    for (const [key, person] of this.#people) {
      if (person.known !== null) person.known = undefined;
      this.#write(key, person);
    }
  }
  async close(): Promise<void> {
    this.#closed = true;
    for (const timer of this.#leaving.values()) clearTimeout(timer);
    this.#leaving.clear();
    // A change still under way would arrive after the clearing, and somebody who is gone would stay.
    await Promise.all(this.#writes);
    if (this.#people.size) await this.#store.clear();
  }

  #want(key: string, active: boolean | null): void {
    let person = this.#people.get(key);
    if (!person) this.#people.set(key, (person = { wanted: null, known: null, writing: false }));
    person.wanted = active;
    this.#write(key, person);
  }
  #write(key: string, person: Person): void {
    if (person.writing || person.known === person.wanted) return;
    person.writing = true;
    const work = this.#settle(key, person).finally(() => this.#writes.delete(work));
    this.#writes.add(work);
  }
  async #settle(key: string, person: Person): Promise<void> {
    const [workspaceId, userId] = key.split('/') as [string, string];
    try {
      while (person.known !== person.wanted) {
        const next = person.wanted;
        person.known = undefined;
        await this.#store.set(workspaceId, userId, next);
        person.known = next;
      }
      if (person.wanted === null) this.#people.delete(key);
    } catch {
      // Uncertain now. The next beat writes it again.
    } finally {
      person.writing = false;
    }
  }
}
