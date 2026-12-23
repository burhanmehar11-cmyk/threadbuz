import type { Message, SavedState } from '@threadbuz/contracts';
import type { Api } from './api.ts';

/** The message as it looks with one person's reaction added or taken away. */
export function withReaction(message: Message, emoji: string, userId: string, wanted: boolean): Message {
  const { reactions } = message;
  const existing = reactions.find((reaction) => reaction.emoji === emoji);
  if (!existing) return wanted ? { ...message, reactions: [...reactions, { emoji, count: 1, mine: true, userIds: [userId] }] } : message;
  if (existing.mine === wanted) return message;
  const userIds = wanted ? [...existing.userIds, userId] : existing.userIds.filter((id) => id !== userId);
  return { ...message, reactions: userIds.length ? reactions.map((reaction) => (reaction === existing ? { emoji, count: userIds.length, mine: wanted, userIds } : reaction)) : reactions.filter((reaction) => reaction !== existing) };
}

interface Chain {
  /** The last copy that came from the server. */
  sure: Message;
  open: number;
  turn: Promise<unknown>;
}

/**
 * Reactions, pins and saved messages. A click shows at once and is confirmed afterwards. Changes to one message go
 * out one after the other, so the last click wins, and what the server refused is taken back at the end.
 */
export class Marks {
  readonly #api: Api;
  readonly #userId: string;
  readonly #show: (message: Message) => void;
  readonly #settled: () => void;
  readonly #chains = new Map<string, Chain>();

  constructor(api: Api, userId: string, show: (message: Message) => void, settled: () => void = () => undefined) {
    this.#api = api;
    this.#userId = userId;
    this.#show = show;
    this.#settled = settled;
  }

  react(message: Message, emoji: string): Promise<void> {
    const wanted = !message.reactions.find((reaction) => reaction.emoji === emoji)?.mine;
    const path = `/messages/${message.id}/reactions/${encodeURIComponent(emoji)}`;
    return this.#change(message, withReaction(message, emoji, this.#userId, wanted), () => (wanted ? this.#api.put<Message>(path) : this.#api.del<Message>(path)));
  }
  pin(message: Message, pinned: boolean): Promise<void> {
    const path = `/messages/${message.id}/pin`;
    return this.#change(message, { ...message, pinned }, () => (pinned ? this.#api.put<Message>(path) : this.#api.del<Message>(path)));
  }
  /** For later, done with it, or not on the list at all. */
  save(message: Message, state: SavedState | null): Promise<void> {
    const path = `/messages/${message.id}/saved`;
    return this.#change(message, { ...message, saved: state === 'open' }, () => (state ? this.#api.put<Message>(path, { state }) : this.#api.del<Message>(path)));
  }

  async #change(message: Message, shown: Message, ask: () => Promise<Message>): Promise<void> {
    const chain = this.#chains.get(message.id) ?? { sure: message, open: 0, turn: Promise.resolve() };
    this.#chains.set(message.id, chain);
    chain.open++;
    this.#show(shown);
    const turn = chain.turn.then(ask);
    chain.turn = turn.catch(() => undefined);
    try {
      chain.sure = await turn;
    } finally {
      if (--chain.open === 0) {
        this.#chains.delete(message.id);
        this.#show(chain.sure);
        this.#settled();
      }
    }
  }
}
