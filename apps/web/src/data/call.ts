import type { Call, JoinedCall, KeptCall, Signal, SignalList } from '@threadbuz/contracts';
import { Store } from '../lib/store.ts';
import { isCode, messageOf, type Api } from './api.ts';

const KEEP_MS = 10_000;
/** While browsers are finding each other, signals are also asked for: a hint can get lost. */
const EAGER_MS = 1000;
const GATHER_MS = 2500;
/** A connection that breaks for longer than this is set up again. */
const BROKEN_MS = 4000;

export interface Devices {
  audio?: string | undefined;
  video?: string | undefined;
}
export interface Remote {
  /** Sound, camera and screen, in the order both sides agreed on. */
  sound: MediaStream;
  camera: MediaStream;
  screen: MediaStream;
  state: 'connecting' | 'connected' | 'broken';
}
export interface CallState {
  status: 'joining' | 'live' | 'ended';
  /** Why it ended, if somebody should know. */
  why: string | null;
  callId: string | null;
  peerId: string | null;
  audio: boolean;
  video: boolean;
  screen: boolean;
  /** One's own picture. */
  camera: MediaStream | null;
  display: MediaStream | null;
  remotes: ReadonlyMap<string, Remote>;
  /** A device that couldn't be used. */
  problem: string | null;
}

interface Link {
  pc: RTCPeerConnection;
  /** Whoever came later calls the others. It also sets a broken connection up again. */
  caller: boolean;
  round: number;
  relayed: number;
  brokenSince: number | null;
}

export function deviceProblem(error: unknown, what: string): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError') return `Your browser doesn’t let this site use the ${what}. Allow it in the site settings next to the address.`;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return `No ${what} was found.`;
  return `The ${what} can’t be used right now. Another program may be using it.`;
}

/**
 * One browser's part in a call. Everybody is connected with everybody directly, so there is nothing on the server that
 * could listen or record. Each connection has three lines from the beginning: sound, camera and screen. Switching one
 * on only changes what is sent through it.
 */
export class CallSession extends Store<CallState> {
  readonly roomId: string;
  readonly #api: Api;
  readonly #links = new Map<string, Link>();
  #ice: RTCIceServer[] = [];
  #tracks: { audio: MediaStreamTrack | null; video: MediaStreamTrack | null; screen: MediaStreamTrack | null } = { audio: null, video: null, screen: null };
  #after = '0';
  #reading = false;
  #again = false;
  #timers: ReturnType<typeof setInterval>[] = [];
  #relayed = 0;
  #devices: Devices = {};

  constructor(api: Api, roomId: string) {
    super({ status: 'joining', why: null, callId: null, peerId: null, audio: false, video: false, screen: false, camera: null, display: null, remotes: new Map(), problem: null });
    this.#api = api;
    this.roomId = roomId;
  }

  async join(wanted: { audio: boolean; video: boolean }, devices: Devices): Promise<void> {
    this.#devices = devices;
    try {
      if (wanted.audio) await this.#take('audio');
      if (wanted.video) await this.#take('video');
      const joined = await this.#api.post<JoinedCall>(`/rooms/${this.roomId}/call`, { audio: this.state.audio, video: this.state.video });
      if (this.state.status === 'ended') return void this.#api.del(`/calls/people/${joined.peerId}`).catch(() => undefined);
      this.#ice = joined.iceServers;
      this.set({ status: 'live', callId: joined.callId, peerId: joined.peerId });
      this.#timers = [setInterval(() => void this.#keep(), KEEP_MS), setInterval(() => this.#tend(), EAGER_MS)];
      window.addEventListener('online', this.#onNetwork);
      window.addEventListener('pagehide', this.#onLeave);
    } catch (error) {
      this.#end(messageOf(error));
    }
  }
  /** Who is in the call now, as the server knows. */
  people(call: Call | undefined): void {
    const { status, peerId } = this.state;
    if (status !== 'live' || !peerId || !call) return;
    const me = call.people.findIndex((person) => person.id === peerId);
    // The list may be from before this browser joined. Whether it was taken out is what the next sign of life tells.
    if (me < 0) return void this.#keep();
    for (const id of [...this.#links.keys()]) if (!call.people.some((person) => person.id === id)) this.#drop(id);
    call.people.forEach((person, index) => {
      if (index < me && !this.#links.has(person.id)) void this.#offer(this.#connect(person.id, true), person.id);
    });
  }
  /** The server has something from another browser. */
  async signals(): Promise<void> {
    if (this.#reading) return void (this.#again = true);
    this.#reading = true;
    try {
      do {
        this.#again = false;
        const { signals } = await this.#api.get<SignalList>(`/calls/people/${this.state.peerId}/signals?after=${this.#after}`);
        for (const { id, from, signal } of signals) {
          this.#after = id;
          await this.#hear(from, signal).catch(() => undefined);
        }
      } while (this.#again && this.state.status === 'live');
    } catch {
      // Asked for again within a second.
    } finally {
      this.#reading = false;
    }
  }

  async mute(audio: boolean): Promise<void> {
    if (audio && !this.#tracks.audio) await this.#take('audio');
    else if (this.#tracks.audio) {
      this.#tracks.audio.enabled = audio;
      this.set({ audio });
    }
    this.#sendTracks();
    void this.#keep();
  }
  async show(video: boolean): Promise<void> {
    if (video) await this.#take('video');
    else {
      this.#tracks.video?.stop();
      this.#tracks.video = null;
      this.set({ video: false, camera: null });
    }
    this.#sendTracks();
    void this.#keep();
  }
  async share(on: boolean): Promise<void> {
    if (on) {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      } catch (error) {
        // Closing the browser's own window means no.
        if (!(error instanceof Error && error.name === 'NotAllowedError')) this.set({ problem: 'The screen can’t be shared from this browser.' });
        return;
      }
      const [track] = stream.getVideoTracks();
      this.#tracks.screen = track!;
      // The browser has its own button to stop.
      track!.addEventListener('ended', () => this.#tracks.screen === track && void this.share(false));
      this.set({ screen: true, display: stream, problem: null });
    } else {
      this.#tracks.screen?.stop();
      this.#tracks.screen = null;
      this.set({ screen: false, display: null });
    }
    this.#sendTracks();
    void this.#keep();
  }
  /** Goes on with another microphone or camera. */
  async use(devices: Devices): Promise<void> {
    this.#devices = devices;
    if (this.#tracks.audio) await this.#take('audio');
    if (this.#tracks.video) await this.#take('video');
    this.#sendTracks();
  }
  leave(): void {
    this.#end(null);
  }

  async #take(kind: 'audio' | 'video'): Promise<void> {
    const id = this.#devices[kind];
    const device = id ? { deviceId: { exact: id } } : {};
    try {
      const stream = await navigator.mediaDevices.getUserMedia(kind === 'audio' ? { audio: { echoCancellation: true, noiseSuppression: true, ...device } } : { video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { max: 24 }, ...device } });
      if (this.state.status === 'ended') return stream.getTracks().forEach((track) => track.stop());
      this.#tracks[kind]?.stop();
      this.#tracks[kind] = stream.getTracks()[0]!;
      this.set(kind === 'audio' ? { audio: true, problem: null } : { video: true, camera: stream, problem: null });
    } catch (error) {
      // Somebody can take part without it.
      this.set({ problem: deviceProblem(error, kind === 'audio' ? 'microphone' : 'camera') });
    }
  }
  #connect(id: string, caller: boolean): Link {
    const pc = new RTCPeerConnection({ iceServers: this.#ice });
    const link: Link = { pc, caller, round: 0, relayed: 0, brokenSince: null };
    this.#links.set(id, link);
    const remote: Remote = { sound: new MediaStream(), camera: new MediaStream(), screen: new MediaStream(), state: 'connecting' };
    this.#remote(id, remote);
    if (caller) for (const kind of ['audio', 'video', 'video'] as const) pc.addTransceiver(kind, { direction: 'sendrecv' });
    pc.addEventListener('track', ({ track, transceiver }) => {
      const line = pc.getTransceivers().indexOf(transceiver);
      (line === 0 ? remote.sound : line === 1 ? remote.camera : remote.screen).addTrack(track);
    });
    pc.addEventListener('connectionstatechange', () => {
      const connected = pc.connectionState === 'connected';
      const broken = pc.connectionState === 'failed' || pc.connectionState === 'disconnected';
      link.brokenSince = broken ? (link.brokenSince ?? Date.now()) : null;
      this.#remote(id, { state: connected ? 'connected' : broken ? 'broken' : 'connecting' });
    });
    return link;
  }
  #remote(id: string, change: Partial<Remote>): void {
    const old = this.state.remotes.get(id);
    this.set({ remotes: new Map(this.state.remotes).set(id, { ...old, ...change } as Remote) });
  }
  #drop(id: string): void {
    this.#links.get(id)?.pc.close();
    this.#links.delete(id);
    const remotes = new Map(this.state.remotes);
    remotes.delete(id);
    this.set({ remotes });
  }
  #sendTracks(only?: Link): void {
    for (const { pc } of only ? [only] : this.#links.values()) {
      const [sound, camera, screen] = pc.getTransceivers();
      void sound?.sender.replaceTrack(this.#tracks.audio).catch(() => undefined);
      void camera?.sender.replaceTrack(this.#tracks.video).catch(() => undefined);
      void screen?.sender.replaceTrack(this.#tracks.screen).catch(() => undefined);
    }
  }
  /** Everything about the ways to reach this browser goes into one message. */
  async #describe({ pc }: Link): Promise<string> {
    if (pc.iceGatheringState !== 'complete') {
      await new Promise<void>((resolve) => {
        const done = () => pc.iceGatheringState === 'complete' && resolve();
        pc.addEventListener('icegatheringstatechange', done);
        setTimeout(resolve, GATHER_MS);
      });
    }
    return pc.localDescription!.sdp;
  }
  #send = (to: string, signal: Signal) => this.#api.post(`/calls/people/${this.state.peerId}/signals`, { to, signal });
  async #offer(link: Link, id: string): Promise<void> {
    const round = ++link.round;
    try {
      this.#sendTracks(link);
      await link.pc.setLocalDescription(await link.pc.createOffer({ iceRestart: round > 1 }));
      const sdp = await this.#describe(link);
      if (link.round === round) await this.#send(id, { type: 'offer', sdp, round });
    } catch {
      link.brokenSince ??= Date.now();
    }
  }
  async #hear(id: string, signal: Signal): Promise<void> {
    const link = this.#links.get(id) ?? (signal.type === 'offer' ? this.#connect(id, false) : undefined);
    if (!link) return;
    const { pc } = link;
    if (signal.type === 'offer') {
      link.round = signal.round;
      await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
      for (const line of pc.getTransceivers()) line.direction = 'sendrecv';
      this.#sendTracks(link);
      await pc.setLocalDescription(await pc.createAnswer());
      const sdp = await this.#describe(link);
      if (link.round === signal.round) await this.#send(id, { type: 'answer', sdp, round: signal.round });
    } else if (signal.type === 'answer') {
      if (signal.round === link.round && pc.signalingState === 'have-local-offer') await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
    } else if (link.caller) await this.#offer(link, id);
  }
  /** Looks after connections that are being made or have broken. */
  #tend(): void {
    let making = false;
    for (const [id, link] of this.#links) {
      if (link.pc.connectionState !== 'connected') making = true;
      if (link.brokenSince === null || Date.now() - link.brokenSince < BROKEN_MS) continue;
      link.brokenSince = Date.now();
      if (link.caller) void this.#offer(link, id);
      else void this.#send(id, { type: 'again' }).catch(() => undefined);
    }
    if (making) void this.signals();
  }
  readonly #onNetwork = () => {
    for (const [id, link] of this.#links) {
      if (link.caller) void this.#offer(link, id);
      else void this.#send(id, { type: 'again' }).catch(() => undefined);
    }
  };
  readonly #onLeave = () => void this.#api.del(`/calls/people/${this.state.peerId}`, { keepalive: true }).catch(() => undefined);

  async #keep(): Promise<void> {
    const { status, peerId, audio, video, screen } = this.state;
    if (status !== 'live') return;
    await this.#measure();
    const relayed = this.#relayed;
    try {
      const { here } = await this.#api.put<KeptCall>(`/calls/people/${peerId}`, { audio, video, screen, relayed });
      this.#relayed -= relayed;
      if (!here) this.#end('You’re no longer in this call.');
    } catch (error) {
      if (isCode(error, 'not_found', 'forbidden', 'unauthenticated')) this.#end('You’re no longer in this call.');
    }
  }
  /** Bytes that went through a relay cost whoever runs it money, so they are counted. */
  async #measure(): Promise<void> {
    for (const link of this.#links.values()) {
      const stats = await link.pc.getStats().catch(() => null);
      let bytes = 0;
      stats?.forEach((report: { type: string; localCandidateId?: string; bytesSent?: number; bytesReceived?: number }) => {
        if (report.type !== 'candidate-pair' || !report.localCandidateId) return;
        const local = stats.get(report.localCandidateId) as { candidateType?: string } | undefined;
        if (local?.candidateType === 'relay') bytes += (report.bytesSent ?? 0) + (report.bytesReceived ?? 0);
      });
      this.#relayed += Math.max(0, bytes - link.relayed);
      link.relayed = bytes;
    }
  }
  #end(why: string | null): void {
    if (this.state.status === 'ended') return;
    const { peerId } = this.state;
    this.#timers.forEach(clearInterval);
    window.removeEventListener('online', this.#onNetwork);
    window.removeEventListener('pagehide', this.#onLeave);
    for (const track of Object.values(this.#tracks)) track?.stop();
    this.#tracks = { audio: null, video: null, screen: null };
    for (const { pc } of this.#links.values()) pc.close();
    this.#links.clear();
    this.set({ status: 'ended', why, camera: null, display: null, audio: false, video: false, screen: false, remotes: new Map() });
    if (peerId) void this.#api.del(`/calls/people/${peerId}`).catch(() => undefined);
  }
}
