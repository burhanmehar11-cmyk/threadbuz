/**
 * Lets in only as much at once as the machine can take. The others wait in the order they came, except that nobody can
 * hold more than `each` places: whoever has them waits, and the next person goes first.
 */
export function createTurnstile(room: number, each: number) {
  let free = room;
  const inside = new Map<string, number>();
  const waiting: { who: string; size: number; enter: () => void }[] = [];

  const admit = () => {
    for (let at = 0; at < waiting.length; ) {
      const { who, size, enter } = waiting[at]!;
      const count = inside.get(who) ?? 0;
      if (count >= each) {
        at++;
        continue;
      }
      if (size > free) return;
      waiting.splice(at, 1);
      free -= size;
      inside.set(who, count + 1);
      enter();
    }
  };

  /** Runs the work when there is room for it. */
  return async function pass<T>(who: string, size: number, work: () => Promise<T>): Promise<T> {
    await new Promise<void>((enter) => {
      waiting.push({ who, size: Math.min(size, room), enter });
      admit();
    });
    try {
      return await work();
    } finally {
      free += Math.min(size, room);
      const count = inside.get(who)! - 1;
      if (count) inside.set(who, count);
      else inside.delete(who);
      admit();
    }
  };
}
