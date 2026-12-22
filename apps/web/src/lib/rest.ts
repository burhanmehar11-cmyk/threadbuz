/** The first look for news while resting. Each further pause is twice as long. */
const FIRST_LOOK_MS = 15 * 60_000;

export type RestStep = 'stay' | 'rest' | 'look' | 'wake';

/**
 * Some hosts count every minute in which a connection is open, so there a browser hangs up when nobody in the workspace
 * has been active for a while. Until somebody is back it looks for news after 15, 30, 60 minutes and so on: soon enough
 * for the number in the tab, and rare enough to let the server and the database sleep.
 */
export class Rest {
  /** How long the server wants to wait. Null where open connections cost nothing. */
  after: number | null = null;
  #activeAt: number;
  #since: number | null = null;
  #looks = 0;

  constructor(now: number) {
    this.#activeAt = now;
  }
  get resting(): boolean {
    return this.#since !== null;
  }
  /** What to do now. `active` is whether anybody is, here or in another browser. */
  step(now: number, active: boolean): RestStep {
    if (active) {
      this.#activeAt = now;
      if (this.#since === null) return 'stay';
      this.#since = null;
      return 'wake';
    }
    if (this.#since === null) {
      if (this.after === null || now - this.#activeAt < this.after) return 'stay';
      this.#since = now;
      this.#looks = 0;
      return 'rest';
    }
    if (now - this.#since < FIRST_LOOK_MS * (2 ** (this.#looks + 1) - 1)) return 'stay';
    this.#looks++;
    return 'look';
  }
}
