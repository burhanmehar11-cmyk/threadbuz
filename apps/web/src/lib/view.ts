import { createContext, useContext } from 'react';
import type { Member, Message, Room, WorkspaceSummary } from '@threadbuz/contracts';
import type { Presence } from '../ui/Avatar.tsx';

/** What the shell shows. The live app fills this from the server, the preview from fixtures. */
export interface WorkspaceView {
  workspace: { id: string; name: string };
  workspaces: WorkspaceSummary[];
  me: Member;
  members: Member[];
  memberById: ReadonlyMap<string, Member>;
  rooms: Room[];
  presenceOf: (userId: string) => Presence;
  connection: 'online' | 'connecting' | 'polling' | 'offline' | 'trouble' | 'resting';
}
export const WorkspaceViewContext = createContext<WorkspaceView | null>(null);
export function useWorkspaceView(): WorkspaceView {
  const view = useContext(WorkspaceViewContext);
  if (!view) throw new Error('useWorkspaceView needs a WorkspaceViewContext');
  return view;
}

type Known = Pick<Member, 'displayName' | 'avatar' | 'statusEmoji' | 'statusText'>;
const UNKNOWN: Known = { displayName: 'Former member', avatar: null, statusEmoji: null, statusText: null };
export const personOf = (view: Pick<WorkspaceView, 'memberById'>, userId: string): Known =>
  view.memberById.get(userId) ?? UNKNOWN;

/** Who wrote a message. An imported one carries the name that stood in the file. */
export const authorOf = (view: Pick<WorkspaceView, 'memberById'>, message: Pick<Message, 'senderId' | 'importedFrom'>): Known =>
  message.importedFrom ? { ...UNKNOWN, displayName: message.importedFrom } : personOf(view, message.senderId);

export function roomTitle(view: Pick<WorkspaceView, 'memberById' | 'me'>, room: Room): string {
  return room.kind === 'dm' ? personOf(view, room.peerId ?? view.me.userId).displayName : (room.name ?? '');
}
/** "#design" for channels, a person's name for direct messages. */
export const roomLabel = (view: Pick<WorkspaceView, 'memberById' | 'me'>, room: Room): string =>
  room.kind === 'dm' ? roomTitle(view, room) : `#${room.name}`;

/** A message as the timeline shows it, including one that is still on its way to the server. */
export type TimelineMessage = Message & {
  local?: { state: 'sending' | 'failed'; error?: string };
};

/** What can be done with a message here. An action without a handler is not offered. */
export interface MessageActions {
  openThread: (message: TimelineMessage) => void;
  copyLink: (message: TimelineMessage) => void;
  edit: (message: TimelineMessage) => void;
  remove: (message: TimelineMessage) => void;
  openProfile: (userId: string) => void;
  retry: (message: TimelineMessage) => void;
  discard: (message: TimelineMessage) => void;
  openImage: (message: TimelineMessage, fileId: string) => void;
  react?: (message: TimelineMessage, emoji: string) => void;
  toggleSaved?: (message: TimelineMessage) => void;
  togglePinned?: (message: TimelineMessage) => void;
  markUnread?: (message: TimelineMessage) => void;
  requestReview?: (message: TimelineMessage) => void;
  openReview?: (deliverableId: string) => void;
}
