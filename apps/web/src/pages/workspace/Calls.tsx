import type { Call, CallList, Room } from '@threadbuz/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { messageOf } from '../../data/api.ts';
import type { CallSession, Remote } from '../../data/call.ts';
import { listsKey, useUpToDate } from '../../data/lists.ts';
import type { WorkspaceStore } from '../../data/workspace.ts';
import { listed } from '../../lib/activity.ts';
import { show } from '../../lib/alerts.ts';
import { useStore } from '../../lib/store.ts';
import { personOf, roomLabel, useWorkspaceView } from '../../lib/view.ts';
import { Avatar } from '../../ui/Avatar.tsx';
import { Button, IconButton } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { ChevronDown, ChevronUp, Icon, Link2, Mic, MicOff, MonitorUp, Phone, PhoneOff, Settings2, Video, VideoOff } from '../../ui/Icon.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { useShell } from './context.ts';

const NONE: Call[] = [];
export const callsOn = (store: WorkspaceStore): boolean => {
  const { boot } = store.state;
  return Boolean(boot?.workspace.callsEnabled && boot.limits.callPeople) && 'RTCPeerConnection' in window;
};
/** The calls that go on in this person's conversations. */
export function useCalls(): Call[] {
  const { store } = useShell();
  const { callsAt } = useStore(store);
  const on = callsOn(store);
  const queryKey = [...listsKey(store), 'calls'];
  const { data } = useQuery({
    queryKey,
    queryFn: ({ signal }) => store.api.get<CallList>('/calls', { signal }),
    enabled: on,
    // Somebody whose browser vanished leaves without a word.
    refetchInterval: (query) => (query.state.data?.calls.length ? 15_000 : false),
  });
  useUpToDate(queryKey, String(callsAt));
  return on ? (data?.calls ?? NONE) : NONE;
}

export function CallButton({ room }: { room: Room }) {
  const { store, open } = useShell();
  const { call } = useStore(store);
  const running = useCalls().find((item) => item.roomId === room.id);
  if (!callsOn(store) || !room.joined || room.archivedAt || call?.roomId === room.id) return null;
  const join = () => open({ kind: 'join-call', roomId: room.id });
  return running ? <Button variant="primary" className="join-call" onClick={join}><Icon as={Phone} size={15} />Join call <span aria-hidden="true">· {running.people.length}</span><span className="sr-only">, {running.people.length} in it</span></Button> : <IconButton icon={Phone} label="Start a call" onClick={join} />;
}

/** Tells somebody that a call has begun in a direct message, wherever in the workspace they are. */
export function useRinging(calls: readonly Call[]): void {
  const view = useWorkspaceView();
  const { store, open, go } = useShell();
  const toast = useToast();
  const heard = useRef<Set<string> | null>(null);
  useEffect(() => {
    const known = heard.current ?? new Set(calls.filter((call) => Date.now() - Date.parse(call.startedAt) > 60_000).map((call) => call.id));
    heard.current = known;
    for (const call of calls) {
      const room = view.rooms.find((item) => item.id === call.roomId);
      if (known.has(call.id) || !room) continue;
      known.add(call.id);
      if (room.kind !== 'dm' || room.muted || call.people.some((person) => person.userId === view.me.userId)) continue;
      const who = personOf(view, call.startedBy).displayName;
      toast(`${who} is calling.`, { action: { label: 'Join', run: () => open({ kind: 'join-call', roomId: room.id }) } });
      if (document.visibilityState === 'hidden' || !document.hasFocus()) show([{ tag: `${store.id}:call:${call.id}`, title: `${who} is calling`, body: 'Open ThreadBuz to join.', onOpen: () => { go(`c/${room.id}`); open({ kind: 'join-call', roomId: room.id }); } }]);
    }
  }, [calls, go, open, store, toast, view]);
}

interface Found {
  audio: MediaDeviceInfo[];
  video: MediaDeviceInfo[];
}
function useDevices(): Found {
  const [found, setFound] = useState<Found>({ audio: [], video: [] });
  useEffect(() => {
    const look = () => void navigator.mediaDevices.enumerateDevices().then((all) => setFound({ audio: all.filter((item) => item.kind === 'audioinput' && item.deviceId), video: all.filter((item) => item.kind === 'videoinput' && item.deviceId) }), () => undefined);
    look();
    navigator.mediaDevices.addEventListener('devicechange', look);
    return () => navigator.mediaDevices.removeEventListener('devicechange', look);
  }, []);
  return found;
}
const CHOSEN = 'threadbuz.devices.v1';
interface Chosen {
  audio?: string | undefined;
  video?: string | undefined;
}
function chosenDevices(): Chosen {
  try {
    return JSON.parse(localStorage.getItem(CHOSEN) ?? '{}') as Chosen;
  } catch {
    return {};
  }
}
function DeviceChoice({ value, onChange }: { value: Chosen; onChange: (next: Chosen) => void }) {
  const found = useDevices();
  return (
    <>
      {(['audio', 'video'] as const).map((kind) => (
        <label key={kind} className="field"><span className="label">{kind === 'audio' ? 'Microphone' : 'Camera'}</span>
          <select className="select" value={found[kind].some((item) => item.deviceId === value[kind]) ? value[kind] : ''} onChange={(event) => {
            const next = { ...value, [kind]: event.target.value || undefined };
            try {
              localStorage.setItem(CHOSEN, JSON.stringify(next));
            } catch {
              // Chosen for this time only.
            }
            onChange(next);
          }}>
            <option value="">{kind === 'audio' ? 'The usual microphone' : 'The usual camera'}</option>
            {found[kind].filter((item) => item.label).map((item) => <option key={item.deviceId} value={item.deviceId}>{item.label}</option>)}
          </select>
        </label>
      ))}
    </>
  );
}

export function JoinCall({ room, onClose }: { room: Room; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const running = useCalls().find((item) => item.roomId === room.id);
  const [audio, setAudio] = useState(true);
  const [video, setVideo] = useState(false);
  const [devices, setDevices] = useState(chosenDevices);
  const inside = running?.people.map((person) => personOf(view, person.userId).displayName) ?? [];
  if (!callsOn(store)) return <Dialog title="Calls" onClose={onClose}><p>Calls are switched off in this workspace. An owner or admin can switch them on in the workspace settings.</p></Dialog>;
  return (
    <Dialog title={running ? 'Join the call' : 'Start a call'} onClose={onClose}>
      <p><b>{roomLabel(view, room)}</b>{inside.length ? ` · ${listed(inside)} ${inside.length === 1 ? 'is' : 'are'} in it` : ''}</p>
      <label className="check"><input type="checkbox" checked={audio} onChange={(event) => setAudio(event.target.checked)} /><span>Microphone on</span></label>
      <label className="check"><input type="checkbox" checked={video} onChange={(event) => setVideo(event.target.checked)} /><span>Camera on</span></label>
      <DeviceChoice value={devices} onChange={setDevices} />
      <p className="sub">Nothing is recorded. Sound and picture go straight from browser to browser, so the others’ browsers learn your network address.</p>
      <div className="modal-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" data-autofocus onClick={() => { store.startCall(room.id, { audio, video }, devices); onClose(); }}><Icon as={Phone} size={16} />{running ? 'Join' : 'Start'}</Button>
      </div>
    </Dialog>
  );
}

function Picture({ stream, label, mirrored }: { stream: MediaStream; label: string; mirrored?: boolean }) {
  return <video className={mirrored ? 'mirrored' : ''} aria-label={label} autoPlay playsInline muted ref={(element) => { if (element && element.srcObject !== stream) element.srcObject = stream; }} />;
}
function Sound({ stream }: { stream: MediaStream }) {
  return <audio autoPlay ref={(element) => { if (element && element.srcObject !== stream) element.srcObject = stream; }} />;
}

/** The call one is in. It stays while somebody moves about in the workspace. */
export function CallDock({ call, session }: { call: Call | undefined; session: CallSession }) {
  const view = useWorkspaceView();
  const { store, openRoom } = useShell();
  const toast = useToast();
  const state = useSyncExternalStore((listener) => session.subscribe(listener), () => session.state);
  const [small, setSmall] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [devices, setDevices] = useState(chosenDevices);
  const room = view.rooms.find((item) => item.id === session.roomId);
  const { status, why } = state;
  useEffect(() => session.people(call), [session, call]);
  useEffect(() => {
    if (status !== 'ended') return;
    if (why) toast(why, { tone: 'error' });
    store.endCall(session);
  }, [status, why, session, store, toast]);
  if (status === 'ended') return null;
  const others = call?.people.filter((person) => person.id !== state.peerId) ?? [];
  const label = room ? roomLabel(view, room) : 'a conversation';
  const screens = [...(state.display ? [{ id: 'me', stream: state.display, name: 'Your screen' }] : []), ...others.flatMap((person) => {
    const remote = state.remotes.get(person.id);
    return person.screen && remote ? [{ id: person.id, stream: remote.screen, name: `${personOf(view, person.userId).displayName}’s screen` }] : [];
  })];
  const tile = (id: string, userId: string, stream: MediaStream | null, audio: boolean, mine: boolean, remote?: Remote) => {
    const person = personOf(view, userId);
    return (
      <li key={id} className="call-tile" data-state={mine ? 'connected' : (remote?.state ?? 'connecting')}>
        {stream ? <Picture stream={stream} label={`${person.displayName}’s camera`} mirrored={mine} /> : <Avatar id={userId} name={person.displayName} src={person.avatar} size={44} />}
        <span className="call-name"><Icon as={audio ? Mic : MicOff} size={12} /><span className="truncate">{mine ? 'You' : person.displayName}</span><span className="sr-only">{audio ? '' : ', muted'}</span>{mine || remote?.state === 'connected' ? null : <small>{remote?.state === 'broken' ? 'Reconnecting…' : 'Connecting…'}</small>}</span>
        {remote ? <Sound stream={remote.sound} /> : null}
      </li>
    );
  };
  const attempt = (work: Promise<void>) => void work.catch((error: unknown) => toast(messageOf(error), { tone: 'error' }));
  return (
    <section className={`call-dock surface ${screens.length && !small ? 'sharing' : ''} ${small ? 'small' : ''}`} aria-label={`Call in ${label}`}>
      <header>
        <button type="button" className="link truncate" onClick={() => openRoom(session.roomId)}>{label}</button>
        <span className="sub" role="status">{status === 'joining' ? 'Joining…' : others.length ? `${others.length + 1} people` : 'Waiting for others'}</span>
        <span className="push" />
        <IconButton icon={Link2} size={16} label="Copy a link to this call" onClick={() => void navigator.clipboard.writeText(`${location.origin}/w/${store.id}/c/${session.roomId}?call=1`).then(() => toast('Link copied. It works for people in this conversation.'), () => toast('Your browser didn’t allow copying.', { tone: 'error' }))} />
        <IconButton icon={Settings2} size={16} label="Microphone and camera" onClick={() => setChoosing(true)} />
        <IconButton icon={small ? ChevronDown : ChevronUp} size={16} label={small ? 'Show the pictures' : 'Hide the pictures'} aria-expanded={!small} onClick={() => setSmall(!small)} />
      </header>
      {screens.map((screen) => <figure key={screen.id} className="call-screen"><Picture stream={screen.stream} label={screen.name} /><figcaption>{screen.name}</figcaption></figure>)}
      <ul className="call-people" aria-label="People in the call">
        {tile('me', view.me.userId, state.video ? state.camera : null, state.audio, true)}
        {others.map((person) => tile(person.id, person.userId, person.video ? (state.remotes.get(person.id)?.camera ?? null) : null, person.audio, false, state.remotes.get(person.id)))}
      </ul>
      {state.problem ? <p className="error" role="alert">{state.problem}</p> : null}
      <div className="call-controls" role="group" aria-label="Call controls">
        <IconButton icon={state.audio ? Mic : MicOff} label={state.audio ? 'Mute' : 'Unmute'} active={!state.audio} onClick={() => attempt(session.mute(!state.audio))} />
        <IconButton icon={state.video ? Video : VideoOff} label={state.video ? 'Turn the camera off' : 'Turn the camera on'} active={!state.video} onClick={() => attempt(session.show(!state.video))} />
        {'getDisplayMedia' in navigator.mediaDevices ? <IconButton icon={MonitorUp} label={state.screen ? 'Stop sharing your screen' : 'Share your screen'} active={state.screen} onClick={() => attempt(session.share(!state.screen))} /> : null}
        <Button variant="danger" onClick={() => session.leave()}><Icon as={PhoneOff} size={16} />Leave</Button>
      </div>
      {choosing ? <Dialog title="Microphone and camera" onClose={() => setChoosing(false)}><DeviceChoice value={devices} onChange={(next) => { setDevices(next); attempt(session.use(next)); }} /></Dialog> : null}
    </section>
  );
}

/** The switch for the whole workspace. Off until somebody decides otherwise. */
export function CallSettings() {
  const { store } = useShell();
  const toast = useToast();
  const { boot } = useStore(store);
  const on = Boolean(boot!.workspace.callsEnabled);
  const change = useMutation({
    mutationFn: async (callsEnabled: boolean) => {
      await store.api.patch('', { callsEnabled });
      await store.refresh();
    },
    onSuccess: (_, enabled) => toast(enabled ? 'Calls are on.' : 'Calls are off. Running calls end within seconds.'),
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
  });
  if (!boot!.limits.callPeople) return null;
  return (
    <section className="panel" aria-labelledby="calls">
      <div className="panel-head"><h2 id="calls">Calls</h2><span className={`tag ${on ? 'ok' : ''}`}>{on ? 'On' : 'Off'}</span></div>
      <p className="sub">Up to {boot!.limits.callPeople} people of a conversation can talk, show their camera and share a screen. Nothing is recorded. Browsers connect directly, so the people in a call can learn each other’s network address.</p>
      <div className="intro-actions"><Button variant={on ? undefined : 'primary'} busy={change.isPending} onClick={() => change.mutate(!on)}>{on ? 'Turn calls off' : 'Turn calls on'}</Button></div>
    </section>
  );
}
