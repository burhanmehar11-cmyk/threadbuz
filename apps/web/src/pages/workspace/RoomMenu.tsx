import type { Room } from '@threadbuz/contracts';
import { messageOf } from '../../data/api.ts';
import { usePersonal } from '../../data/planning.ts';
import { useWorkspaceView } from '../../lib/view.ts';
import { Archive, Folder, FolderPlus, AtSign, Bell, BellOff, CircleAlert, Link2, LogOut, MailOpen, Star, UserPlus, Users } from '../../ui/Icon.tsx';
import { Menu, type Anchor, type MenuItem } from '../../ui/Menu.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { isManager, useShell } from './context.ts';

/** Joining, leaving and archiving, with the same words everywhere. */
export function useRoomActions(room: Room) {
  const view = useWorkspaceView();
  const { store, go } = useShell();
  const toast = useToast();
  const attempt = async (work: () => Promise<unknown>, done?: string) => {
    try {
      await work();
      await store.refreshRooms();
      if (done) toast(done);
    } catch (error) {
      toast(messageOf(error), { tone: 'error' });
    }
  };
  return {
    manages: room.kind !== 'dm' && isManager(view.me.role),
    prefer: (change: Parameters<typeof store.setPreferences>[1]) => attempt(() => store.setPreferences(room.id, change)),
    leave: () =>
      attempt(async () => {
        await store.api.del(`/rooms/${room.id}/members/${view.me.userId}`);
        // A private channel disappears from the list, so there is nothing left to show here.
        if (room.kind === 'private') go('', { replace: true });
      }, `You left #${room.name}.`),
    archive: (archived: boolean) => attempt(() => store.api.patch(`/rooms/${room.id}`, { archived }), archived ? `#${room.name} is archived.` : `#${room.name} is active again.`),
  };
}

export function RoomMenu({ room, anchor, onClose }: { room: Room; anchor: Anchor; onClose: () => void }) {
  const { open, store } = useShell();
  const toast = useToast();
  const { manages, prefer, leave, archive } = useRoomActions(room);
  const guest = Boolean(useWorkspaceView().me.company);
  const { folders, save } = usePersonal(store);
  const put = (folderId: string | null) =>
    void save({ folders: folders.map((folder) => ({ ...folder, roomIds: [...folder.roomIds.filter((id) => id !== room.id), ...(folder.id === folderId ? [room.id] : [])] })) }).catch((error: unknown) => toast(messageOf(error), { tone: 'error' }));
  const items: MenuItem[] = [{ label: 'View details', icon: CircleAlert, onSelect: () => open({ kind: 'details', roomId: room.id, tab: 'about' }) }];
  if (room.kind !== 'dm') {
    items.push({ label: 'Members', icon: Users, onSelect: () => open({ kind: 'details', roomId: room.id, tab: 'members' }) });
    if (room.joined && !room.archivedAt && !guest) items.push({ label: 'Add people', icon: UserPlus, onSelect: () => open({ kind: 'details', roomId: room.id, tab: 'members' }) });
  }
  items.push({
    label: 'Copy link',
    icon: Link2,
    onSelect: () => void navigator.clipboard.writeText(`${location.origin}/w/${store.id}/c/${room.id}`).then(() => toast('Link copied. It works for people who can see this conversation.')),
  });
  if (room.joined && !room.archivedAt) items.push({ label: 'Links at the top…', icon: Link2, onSelect: () => open({ kind: 'links', roomId: room.id }) });
  if (room.joined) {
    items.push('separator', { label: room.starred ? 'Remove star' : 'Star conversation', icon: Star, onSelect: () => void prefer({ starred: !room.starred }) });
    if (room.unread || room.mentions) items.push({ label: 'Mark as read', icon: MailOpen, onSelect: () => { store.clearUnread(room.id); store.markRead(room.id, room.headSeq); } });
    items.push('separator', { heading: 'Folder' }, ...folders.map((folder): MenuItem => {
      const inside = folder.roomIds.includes(room.id);
      return { label: folder.name, icon: Folder, checked: inside, onSelect: () => put(inside ? null : folder.id) };
    }), { label: 'New folder…', icon: FolderPlus, onSelect: () => open({ kind: 'folder', folder: null, withRoom: room.id }) });
    items.push('separator');
    // A direct message always concerns both people, so there it is all or nothing.
    if (room.kind !== 'dm') items.push(
      { heading: 'Notify me about' },
      { label: 'All messages', icon: Bell, checked: room.notify === 'all', onSelect: () => void prefer({ notify: 'all' }) },
      { label: 'Mentions only', icon: AtSign, checked: room.notify === 'mentions', onSelect: () => void prefer({ notify: 'mentions' }) },
      { label: 'Nothing', icon: BellOff, checked: room.notify === 'none', onSelect: () => void prefer({ notify: 'none' }) },
    );
    items.push({ label: 'Mute conversation', checked: room.muted, onSelect: () => void prefer({ muted: !room.muted }) });
  }
  if (room.kind !== 'dm') {
    const extra: MenuItem[] = [];
    if (room.joined && !room.isDefault) extra.push({ label: 'Leave channel', icon: LogOut, onSelect: () => void leave() });
    if (manages && !room.isDefault && room.joined) extra.push(room.archivedAt ? { label: 'Restore channel', icon: Archive, onSelect: () => void archive(false) } : { label: 'Archive channel', icon: Archive, danger: true, onSelect: () => void archive(true) });
    if (extra.length) items.push('separator', ...extra);
  }
  return <Menu anchor={anchor} label="Conversation options" items={items} onClose={onClose} />;
}
