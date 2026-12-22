import { useSyncExternalStore } from 'react';

/** A value that changes over time, readable from React and from plain code. The value itself is never mutated. */
export class Store<T extends object> {
  readonly #listeners = new Set<() => void>();
  #state: T;
  constructor(initial: T) {
    this.#state = initial;
  }
  get state(): T {
    return this.#state;
  }
  protected set(change: Partial<T>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of [...this.#listeners]) listener();
  }
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
}

export const useStore = <T extends object>(store: Store<T>): T => useSyncExternalStore(store.subscribe, () => store.state);
