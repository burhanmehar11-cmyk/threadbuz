/** The one fictional campaign behind every example. Nothing here comes from a workspace or reaches one. */
import art from '../art/sola.svg';
import alex from '../art/people/alex.webp?no-inline';
import ayaan from '../art/people/ayaan.webp?no-inline';
import leo from '../art/people/leo.webp?no-inline';
import maya from '../art/people/maya.webp?no-inline';
import noor from '../art/people/noor.webp?no-inline';
import zoe from '../art/people/zoe.webp?no-inline';

/** Sample people. The owner supplied the portraits. The names and everything they say are invented. */
export const PEOPLE = {
  maya: { name: 'Maya', face: maya },
  ayaan: { name: 'Ayaan', face: ayaan },
  zoe: { name: 'Zoe', face: zoe },
  noor: { name: 'Noor', face: noor },
  leo: { name: 'Leo', face: leo },
  /** The client. */
  alex: { name: 'Alex', face: alex },
} as const;
export type FaceKey = keyof typeof PEOPLE;
/** The three who write in the sample campaign. */
export type PersonKey = 'maya' | 'ayaan' | 'zoe';

export interface Note {
  from: PersonKey;
  text: string;
  /** Written for the team alone. */
  internal?: true;
}

export const WORKSPACE = 'Northstar Studio';
export const CHANNEL = 'sola-launch';
export const MAYA: Note = { from: 'maya', text: 'Here’s the new artwork. Can we confirm the launch day?' };
export const AYAAN: Note = { from: 'ayaan', text: 'Friday works. Please add the day to the caption.' };
export const ZOE: Note = { from: 'zoe', text: 'Leave the media budget in our internal brief.', internal: true };

export const ART = { src: art, width: 960, height: 540, alt: 'Orange artwork with the word Sola, a can of citrus soda and grapefruit slices' } as const;

export type Version = 1 | 2;
export const CAPTIONS: Record<Version, string> = {
  1: 'A little sunshine in every sip. Sola is almost here.',
  2: 'A little sunshine in every sip. Sola arrives Friday.',
};
export const FEEDBACK = 'Please mention Friday in the caption.';
export const REVIEWER = 'Alex · Sample reviewer';
/** A line may end with a dot between two parts, but never starts with one. */
export const DECIDED_AT = '18 Dec 2026\u00a0· 10:30 UTC\u00a0· Example';

/** Everything a reviewer gets. There is no field a private message could travel in. */
export interface ReviewItem {
  title: string;
  art: typeof ART;
  caption: string;
  version: Version;
}
export const reviewOf = (version: Version, caption = CAPTIONS[version]): ReviewItem => ({ title: 'Sola citrus launch', art: ART, caption, version });
