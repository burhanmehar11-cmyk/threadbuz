import { Id, Timestamp } from './common.ts';
import { z } from './zod.ts';

/** One browser in a call. `id` names it to the others. */
export const CallPerson = z.object({ id: Id, userId: Id, joinedAt: Timestamp, audio: z.boolean(), video: z.boolean(), screen: z.boolean() });
export type CallPerson = z.infer<typeof CallPerson>;
export const Call = z.object({ id: Id, roomId: Id, startedBy: Id, startedAt: Timestamp, people: z.array(CallPerson) });
export type Call = z.infer<typeof Call>;
/** The calls that go on in one's conversations. */
export const CallList = z.object({ calls: z.array(Call) });
export type CallList = z.infer<typeof CallList>;

export const IceServer = z.object({ urls: z.array(z.string()), username: z.string().optional(), credential: z.string().optional() });
export const JoinCallInput = z.object({ audio: z.boolean(), video: z.boolean() });
export const JoinedCall = z.object({ callId: Id, peerId: Id, iceServers: z.array(IceServer), /** Whether a relay is offered for networks that let nothing else through. */ relay: z.boolean() });
export type JoinedCall = z.infer<typeof JoinedCall>;
/** A sign of life, what is switched on, and the bytes that went through a relay since the last one. */
export const KeepCallInput = z.object({ audio: z.boolean(), video: z.boolean(), screen: z.boolean(), relayed: z.number().int().min(0).max(1e12).default(0) });
export const KeptCall = z.object({ here: z.boolean() });
export type KeptCall = z.infer<typeof KeptCall>;

/** What browsers tell each other through the server to connect directly. */
export const Signal = z.discriminatedUnion('type', [
  z.object({ type: z.literal('offer'), sdp: z.string().max(60_000), round: z.number().int() }),
  z.object({ type: z.literal('answer'), sdp: z.string().max(60_000), round: z.number().int() }),
  z.object({ type: z.literal('again') }),
]);
export type Signal = z.infer<typeof Signal>;
export const SendSignalInput = z.object({ to: Id, signal: Signal });
export const SignalList = z.object({ signals: z.array(z.object({ id: z.string(), from: Id, signal: Signal })) });
export type SignalList = z.infer<typeof SignalList>;

export const SOUND_TYPES = ['audio/webm', 'audio/mp4'] as const;
/** The longest spoken message. */
export const SOUND_SECONDS = 300;
