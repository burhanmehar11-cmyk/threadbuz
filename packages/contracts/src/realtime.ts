import { z } from './zod.ts';
import { Id, Seq } from './common.ts';

/** Socket events carry identifiers and sequences, never message text. */
export const RoomHint = z.object({ workspaceId: Id, roomId: Id, seq: Seq });
export type RoomHint = z.infer<typeof RoomHint>;
/** `what` is a word, and for a mark that only this person sees also the message: `saved:<id>` or `unsaved:<id>`. */
export const WorkspaceHint = z.object({ workspaceId: Id, what: z.string() });
export type WorkspaceHint = z.infer<typeof WorkspaceHint>;
export const TypingHint = z.object({ roomId: Id, rootId: Id.nullable(), userId: Id });
export type TypingHint = z.infer<typeof TypingHint>;
export const PresenceSnapshot = z.object({ workspaceId: Id, online: z.array(Id), away: z.array(Id) });
export type PresenceSnapshot = z.infer<typeof PresenceSnapshot>;

export const WatchInput = z.object({ workspaceId: Id });
export const ViewInput = z.object({ roomId: Id.nullable() });
export const TypingInput = z.object({ roomId: Id, rootId: Id.nullable() });
export const ActivityInput = z.object({ active: z.boolean() });

export type WatchReply =
  | {
      ok: true;
      rooms: { roomId: string; headSeq: string }[];
      presence: PresenceSnapshot;
      /** Hang up when nobody in the workspace has been active for this long. Null where open connections cost nothing. */
      restMs: number | null;
    }
  | { ok: false; code: 'not_found' | 'closed' | 'bad_request' | 'unavailable' };

export interface ServerEvents {
  'room.changed': (hint: RoomHint) => void;
  'workspace.changed': (hint: WorkspaceHint) => void;
  'access.revoked': (hint: { workspaceId: string }) => void;
  typing: (hint: TypingHint) => void;
  presence: (snapshot: PresenceSnapshot) => void;
  'session.ended': () => void;
}
export interface ClientEvents {
  watch: (input: { workspaceId: string }, reply: (result: WatchReply) => void) => void;
  view: (input: { roomId: string | null }) => void;
  typing: (input: { roomId: string; rootId: string | null }) => void;
  activity: (input: { active: boolean }) => void;
}
