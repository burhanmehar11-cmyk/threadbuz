import type { Member, Message, Room } from '@threadbuz/contracts';
import people from '../../../../prototype/people.png';
import sola from '../../../../prototype/sola.png';

/** Fictional people and copy from the supplied prototype. Development only: never seeded into production. */
export const solaUrl = sola;
export const WORKSPACE = { id: '0190f000-0000-7000-8000-000000000001', name: 'Northstar Studio' };
const id = (n: number) => `0190f000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const at = (minutes: number) => {
  const base = new Date();
  base.setHours(9, 0, 0, 0);
  return new Date(base.getTime() + minutes * 60_000).toISOString();
};

/** Cuts one portrait out of the 2x2 sprite. */
async function portrait(column: number, row: number): Promise<string> {
  const image = new Image();
  image.src = people;
  await image.decode();
  const size = 156;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const half = image.naturalWidth / 2;
  canvas.getContext('2d')!.drawImage(image, column * half, row * half, half, half, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.9);
}

export const PEOPLE = { maya: id(11), ayaan: id(12), zoe: id(13), leo: id(14), me: id(15) };

export async function members(): Promise<Member[]> {
  const make = (userId: string, displayName: string, title: string, role: Member['role'], avatar: string | null): Member => ({
    userId, displayName, title, role, status: 'active', joinedAt: at(-60_000), avatar, statusEmoji: null, statusText: null, statusUntil: null, timeZone: null,
  });
  const [maya, ayaan, zoe, leo] = await Promise.all([portrait(0, 0), portrait(1, 0), portrait(0, 1), portrait(1, 1)]);
  return [
    make(PEOPLE.maya, 'Maya Chen', 'Designer', 'member', maya!),
    make(PEOPLE.ayaan, 'Ayaan Malik', 'Account lead', 'admin', ayaan!),
    make(PEOPLE.zoe, 'Zoe Williams', 'Producer', 'member', zoe!),
    make(PEOPLE.leo, 'Leo Park', 'Copywriter', 'member', leo!),
    make(PEOPLE.me, 'Burhan Javed', 'Owner', 'owner', null),
  ];
}

const room = (n: number, name: string | null, extra: Partial<Room> = {}): Room => ({
  id: id(n), kind: name === null ? 'dm' : 'public', name, topic: '', isDefault: name === 'general', sharingEnabled: name !== null, archivedAt: null,
  createdAt: at(-60_000), memberCount: name === null ? 2 : 5, headSeq: '40', joined: true, peerId: null, lastReadSeq: '40',
  unread: 0, mentions: 0, muted: false, notify: 'all', starred: false, lastMessageAt: null, ...extra,
});

export const ROOM_SOLA = id(103);
export const rooms = (): Room[] => [
  room(101, 'announcements', { unread: 1 }),
  room(102, 'general'),
  room(103, 'sola-launch', { topic: '' }),
  room(104, 'design', { unread: 2, mentions: 2 }),
  room(105, 'marketing'),
  room(106, 'client-updates', { kind: 'private', memberCount: 1 }),
  room(107, 'random'),
  room(111, null, { peerId: PEOPLE.maya, lastMessageAt: at(11) }),
  room(112, null, { peerId: PEOPLE.ayaan, lastMessageAt: at(10) }),
  room(113, null, { peerId: PEOPLE.zoe, lastMessageAt: at(9) }),
  room(114, null, { peerId: PEOPLE.leo, lastMessageAt: at(8) }),
];

let seq = 0;
export function message(senderId: string, body: string, minutes: number, extra: Partial<Message> = {}): Message {
  seq++;
  return {
    id: id(1000 + seq), roomId: ROOM_SOLA, senderId, kind: 'user', clientMessageId: null, rootId: null, body, seq: String(seq), updatedSeq: String(seq),
    revision: 1, createdAt: at(minutes), editedAt: null, deletedAt: null, replyCount: 0, lastReplyAt: null, replierIds: [], reactions: [], files: [],
    mentions: [], pinned: false, saved: false, reviews: [], notice: null, ...extra,
  };
}
const react = (emoji: string, count: number, mine = false) => ({ emoji, count, mine, userIds: [] });

export const SOLA_FILE = id(900);
export function timeline(): { roots: Message[]; replies: Message[] } {
  const { maya, ayaan, zoe, leo, me } = PEOPLE;
  const hello = message(zoe, 'Good morning, team! ☀️ Can we get the final Sola assets ready for Friday?', 12, { reactions: [react('🙌', 3)], pinned: true });
  const hero = message(maya, 'Here’s the updated hero for the launch. I went a little bolder with the orange.', 18, {
    files: [{ id: SOLA_FILE, name: 'Sola — Launch hero.png', mime: 'image/png', bytes: 2_082_193, width: 1896, height: 830 }],
    reactions: [react('🔥', 5), react('🧡', 3)], replyCount: 2, lastReplyAt: at(23), replierIds: [ayaan, maya],
  });
  return {
    roots: [
      hello,
      hero,
      message(leo, 'That color really pops. I’d keep the copy short: **A little sunshine in every sip.**', 27, { reactions: [react('👍', 2)] }),
      message(ayaan, '@Burhan Javed can you review the creative before we send it to the client?', 35, { mentions: [{ userId: me, label: 'Burhan Javed' }] }),
    ],
    replies: [
      message(ayaan, 'Love the citrus slices. Can we use this for the landing page too?', 21, { rootId: hero.id }),
      message(maya, 'Definitely. I’ll export a wider crop for the site.', 23, { rootId: hero.id }),
    ],
  };
}
