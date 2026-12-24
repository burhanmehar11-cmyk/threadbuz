/** Plain values, apart from the schemas, so a page that needs only these doesn't load the library behind the schemas. */

export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export const LIMITS = {
  messageChars: 4000,
  topicChars: 250,
  nameChars: 80,
  pageDefault: 50,
  pageMax: 100,
  eventsPage: 200,
  filesPerMessage: 10,
  /** Width times height. */
  picturePixels: 20_000_000,
  /** Different ones on one message. */
  reactionsPerMessage: 20,
  pinsPerRoom: 100,
  inviteDays: 7,
} as const;
