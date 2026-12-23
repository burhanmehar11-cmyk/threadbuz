import type { Folder, Message, Room } from '@threadbuz/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState, type FormEvent } from 'react';
import { ApiError, messageOf } from '../../data/api.ts';
import { schedule, suggestions, usePersonal, wallClock, zoneHere } from '../../data/planning.ts';
import { excerptOf, pathTo } from '../../lib/activity.ts';
import { clock, when } from '../../lib/time.ts';
import { authorOf, roomLabel, useWorkspaceView } from '../../lib/view.ts';
import { RoomIcon } from '../../shell/Sidebar.tsx';
import { Button } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Field, FormError } from '../../ui/Field.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { useShell, type Planned } from './context.ts';
import { lockReason } from './Conversation.tsx';
import { placeOf, Portrait } from './lists/parts.tsx';

/** "today at 3:00 PM" or "Dec 24, 9:00 AM". */
export const moment = (iso: string) => (when(iso) === clock(iso) ? `today at ${clock(iso)}` : when(iso));

/** Chooses when: for a message, for a reminder, or again for something that is planned already. */
export function WhenDialog({ plan, onClose }: { plan: Planned; onClose: () => void }) {
  const { store } = useShell();
  const toast = useToast();
  const zone = zoneHere();
  const [own, setOwn] = useState(() => (plan.kind === 'move' ? { day: plan.item.local.slice(0, 10), time: plan.item.local.slice(11), zone: plan.item.zone } : { day: '', time: '09:00', zone }));
  const [offers] = useState(() => suggestions(zone));
  const today = wallClock(new Date(), own.zone).slice(0, 10);
  const save = useMutation({
    mutationFn: async (at: { local: string; zone: string }) => {
      if (plan.kind === 'move') await store.api.patch(`/scheduled/${plan.item.id}`, { at });
      else if (plan.kind === 'remind') await schedule(store, { kind: 'reminder', messageId: plan.message.id, at });
      else await schedule(store, { kind: 'message', roomId: plan.roomId, rootId: plan.rootId, body: plan.outgoing.body, mentionIds: plan.outgoing.mentionIds, mentionEveryone: plan.outgoing.mentionEveryone, at });
    },
    onSuccess: () => {
      store.ownChanged();
      if (plan.kind === 'send') plan.done();
      toast(plan.kind === 'remind' ? 'You’ll be reminded in Activity.' : 'It’s planned. You find it under Drafts.');
      onClose();
    },
  });
  const title = plan.kind === 'remind' ? 'Remind me' : plan.kind === 'move' ? 'Change the time' : 'Send later';
  const { error } = save;
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="option-list plain">
        {offers.map(({ label, at }) => <button key={label} type="button" className="option" disabled={save.isPending} onClick={() => save.mutate(at)}>{label}</button>)}
      </div>
      <form
        className="when-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (own.day && own.time) save.mutate({ local: `${own.day}T${own.time}`, zone: own.zone });
        }}
      >
        <label>Day<input className="input" type="date" required min={today} value={own.day} onChange={(event) => setOwn({ ...own, day: event.target.value })} /></label>
        <label>Time<input className="input" type="time" required value={own.time} onChange={(event) => setOwn({ ...own, time: event.target.value })} /></label>
        <Button type="submit" variant="primary" busy={save.isPending} disabled={!own.day || !own.time}>{title}</Button>
      </form>
      <p className="sub">Time zone: {own.zone.replaceAll('_', ' ')}.{plan.kind === 'remind' ? ' Only you see the reminder.' : ' It’s sent even if you’re offline then.'}</p>
      <FormError>{error ? ((error instanceof ApiError && error.fields?.at) || messageOf(error)) : null}</FormError>
    </Dialog>
  );
}

/** Sends a link to a message into another conversation. Whoever may not read the message sees only that there is one. */
export function ShareMessage({ message, onClose }: { message: Message; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store, openRoom } = useShell();
  const toast = useToast();
  const [roomId, setRoomId] = useState('');
  const [note, setNote] = useState('');
  const from = view.rooms.find((room) => room.id === message.roomId);
  const rooms = view.rooms.filter((room) => lockReason(view, room) === null).sort((a, b) => Number(a.kind === 'dm') - Number(b.kind === 'dm') || roomLabel(view, a).localeCompare(roomLabel(view, b)));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!roomId) return;
    const link = `${location.origin}/w/${store.id}/${pathTo(message)}`;
    store.outbox.add({ roomId, rootId: null, body: note.trim() ? `${note.trim()}\n${link}` : link, files: [], mentionIds: [], mentionEveryone: false });
    toast('Shared.', { action: { label: 'Open', run: () => openRoom(roomId) } });
    onClose();
  };
  return (
    <Dialog title="Share this message" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="shared"><SharedBody message={message} /></div>
        <label className="field"><span className="label">Share in</span>
          <select className="select" required value={roomId} data-autofocus onChange={(event) => setRoomId(event.target.value)}>
            <option value="">Choose a conversation</option>
            {rooms.map((room) => <option key={room.id} value={room.id}>{roomLabel(view, room)}</option>)}
          </select>
        </label>
        <label className="field"><span className="label">Add a note (optional)</span><input className="input" maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        <p className="sub">{from?.kind === 'public' ? 'Everyone in the workspace can read this message.' : 'Only people who can already read this message will see its text. Others see that they have no access.'}</p>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={!roomId}>Share</Button></div>
      </form>
    </Dialog>
  );
}
function SharedBody({ message }: { message: Message }) {
  const view = useWorkspaceView();
  return (
    <>
      <Portrait message={message} size={24} />
      <span className="shared-what"><small><b>{authorOf(view, message).displayName}</b> in {placeOf(view, message.roomId)} · {when(message.createdAt)}</small><span dir="auto">{excerptOf(message, 400)}</span></span>
    </>
  );
}
/** A message that somebody linked to, shown below their words. The server decides anew for everyone who looks. */
export function SharedMessage({ id }: { id: string }) {
  const { store, go } = useShell();
  const { data, isPending } = useQuery({ queryKey: ['message', store.userId, store.id, id], queryFn: ({ signal }) => store.api.get<Message>(`/messages/${id}`, { signal }), retry: false });
  if (isPending) return <div className="shared waiting" aria-hidden="true" />;
  if (!data || data.deletedAt) return <div className="shared gone">{data ? 'The linked message was deleted.' : 'You can’t see the linked message.'}</div>;
  return <button type="button" className="shared" aria-label="Open the linked message" onClick={() => go(pathTo(data))}><SharedBody message={data} /></button>;
}

/** Names a folder of the sidebar and says what is in it. */
export function FolderDialog({ folder, withRoom, onClose }: { folder: Folder | null; withRoom?: string | undefined; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const { folders, save } = usePersonal(store);
  const [name, setName] = useState(folder?.name ?? '');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set([...(folder?.roomIds ?? []), ...(withRoom ? [withRoom] : [])]));
  const rooms = useMemo(() => view.rooms.filter((room) => room.joined && !room.archivedAt).sort((a, b) => Number(a.kind === 'dm') - Number(b.kind === 'dm') || roomLabel(view, a).localeCompare(roomLabel(view, b))), [view]);
  const keep = useMutation({ mutationFn: (next: Folder[]) => save({ folders: next }), onSuccess: onClose });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    const mine: Folder = { id: folder?.id ?? crypto.randomUUID(), name: name.trim(), roomIds: [...chosen] };
    const others = folders.map((item) => (item.id === mine.id ? mine : { ...item, roomIds: item.roomIds.filter((id) => !chosen.has(id)) }));
    keep.mutate(folder ? others : [...others, mine]);
  };
  const toggle = (room: Room) => {
    const next = new Set(chosen);
    if (!next.delete(room.id)) next.add(room.id);
    setChosen(next);
  };
  return (
    <Dialog title={folder ? 'Folder' : 'New folder'} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Name" name="name" value={name} maxLength={40} data-autofocus onChange={(event) => setName(event.target.value)} />
        <fieldset className="field folder-rooms">
          <legend className="label">Conversations</legend>
          {rooms.map((room) => <label key={room.id} className="check"><input type="checkbox" checked={chosen.has(room.id)} onChange={() => toggle(room)} /><RoomIcon room={room} size={15} /><span className="truncate">{roomLabel(view, room)}</span></label>)}
        </fieldset>
        <p className="sub">Folders are yours alone and the same on every device.</p>
        <FormError>{keep.error ? messageOf(keep.error) : null}</FormError>
        <div className="modal-actions">
          {folder ? <Button variant="danger" onClick={() => keep.mutate(folders.filter((item) => item.id !== folder.id))}>Delete folder</Button> : null}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={keep.isPending} disabled={!name.trim()}>Save</Button>
        </div>
      </form>
    </Dialog>
  );
}
