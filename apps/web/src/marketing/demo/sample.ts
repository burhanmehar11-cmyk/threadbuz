/** The one fictional campaign behind every example. Nothing here comes from a workspace or reaches one. */
import art from '../art/sola.svg';

export interface Person {
  name: string;
  initials: string;
  tint: number;
}
export const PEOPLE = {
  maya: { name: 'Maya', initials: 'M', tint: 1 },
  ayaan: { name: 'Ayaan', initials: 'A', tint: 2 },
  zoe: { name: 'Zoe', initials: 'Z', tint: 3 },
} as const satisfies Record<string, Person>;
export type PersonKey = keyof typeof PEOPLE;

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
export const DECIDED_AT = '18 Dec 2026 · 10:30 UTC · Example';

/** Everything a reviewer gets. There is no field a private message could travel in. */
export interface ReviewItem {
  title: string;
  art: typeof ART;
  caption: string;
  version: Version;
}
export const reviewOf = (version: Version, caption = CAPTIONS[version]): ReviewItem => ({ title: 'Sola citrus launch', art: ART, caption, version });
