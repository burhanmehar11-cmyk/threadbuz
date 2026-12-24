import { z } from './zod.ts';
import { Email, Id, SearchText, Timestamp } from './common.ts';
import { LOCATOR } from './paths.ts';

export const REVIEW_LIMITS = { clientChars: 80, titleChars: 120, captionChars: 4000, feedbackChars: 2000 } as const;

/**
 * Where a version stands. `expired` also covers one whose time ran out a moment ago, whether or not anything wrote it
 * down yet.
 */
export const ReviewState = z.enum(['draft', 'pending', 'approved', 'changes_requested', 'withdrawn', 'superseded', 'expired']);
export type ReviewState = z.infer<typeof ReviewState>;
export const Outcome = z.enum(['approved', 'changes_requested']);
export type Outcome = z.infer<typeof Outcome>;

/** Shown on the message a request came from. A version in preparation shows only while nothing was sent yet. */
export const ReviewBadge = z.object({
  deliverableId: Id,
  versionId: Id,
  ordinal: z.number().int(),
  title: z.string(),
  state: ReviewState,
});
export type ReviewBadge = z.infer<typeof ReviewBadge>;

/** What the shell shows about reviews wherever one is. */
export const ReviewStatus = z.object({
  /** False on a server without a way to send mail: a client could never prove their mailbox. */
  ready: z.boolean(),
  /** How many wait for this person. */
  action: z.number().int(),
});
export type ReviewStatus = z.infer<typeof ReviewStatus>;

/** What a line in a thread reports that nobody typed there. */
export const DecisionNotice = z.object({
  deliverableId: Id,
  versionId: Id,
  ordinal: z.number().int(),
  title: z.string(),
  outcome: Outcome,
  feedback: z.string(),
});
export type DecisionNotice = z.infer<typeof DecisionNotice>;

/* What people type. Characters that show nothing are taken out before anyone approves the text. */
const HIDDEN = /[\p{Cc}\p{Cs}]/gu;
export const cleanLine = (max: number, empty: string) =>
  z
    .string()
    .max(1000)
    .transform((text) => text.normalize('NFC').replace(/[\s\p{Zl}\p{Zp}]+/gu, ' ').replace(HIDDEN, '').trim())
    .pipe(z.string().min(1, empty).max(max, `Use up to ${max} characters.`));
export const cleanText = (max: number) =>
  z
    .string()
    .transform((value) => value.replace(/\r\n?/g, '\n').replace(HIDDEN, (letter) => (letter === '\n' || letter === '\t' ? letter : '')).trim())
    .pipe(z.string().max(max, `Use up to ${max} characters.`));

export const ClientName = cleanLine(REVIEW_LIMITS.clientChars, 'Name the client.');
const Title = cleanLine(REVIEW_LIMITS.titleChars, 'Add a title.');
const Caption = cleanText(REVIEW_LIMITS.captionChars);
/** A calendar day in the workspace's time zone. */
export const Day = z.iso.date();

/** One client of the workspace. Each active one counts as an active project of the plan. */
export const Project = z.object({ id: Id, label: z.string(), archivedAt: Timestamp.nullable(), reviews: z.number().int(),
  /** There is a page for them that this person can see. */
  page: z.boolean().optional() });
export type Project = z.infer<typeof Project>;
export const ProjectList = z.object({ projects: z.array(Project), active: z.number().int(), limit: z.number().int() });
export type ProjectList = z.infer<typeof ProjectList>;
export const UpdateProjectInput = z.object({ label: ClientName.optional(), archived: z.boolean().optional() });
export type UpdateProjectInput = z.input<typeof UpdateProjectInput>;

/** One picture of the same conversation: one that was sent there, or an own upload. */
const Picture = z.object({ fileId: Id }).nullable();
const content = { title: Title, caption: Caption, reviewerEmail: Email };
const isSomething = (value: { caption: string; image: unknown }) => Boolean(value.caption || value.image);
const NOTHING = { message: 'Add a caption or a picture.', path: ['caption'] };

/** All that somebody fills in, for the browser to check before it goes to where it belongs. */
export const ReviewForm = z.object({ client: ClientName, ...content, image: z.union([z.literal('keep'), Picture]), dueOn: Day.nullable() }).refine(isSomething, NOTHING);
export type ReviewForm = z.output<typeof ReviewForm>;

export const CreateReviewInput = z
  .object({
    /** Chosen by the browser. Repeating a request whose answer was lost finds what it created. */
    requestId: Id,
    messageId: Id,
    client: ClientName,
    ...content,
    image: Picture,
    dueOn: Day.nullable().default(null),
  })
  .refine(isSomething, NOTHING);
export type CreateReviewInput = z.input<typeof CreateReviewInput>;

export const SaveDraftInput = z
  .object({
    /** The state of the draft that was edited. A mismatch means somebody else saved first. */
    revision: z.number().int().positive(),
    ...content,
    image: z.union([z.literal('keep'), Picture]),
  })
  .refine(isSomething, NOTHING);
export type SaveDraftInput = z.input<typeof SaveDraftInput>;

/** Names the mailbox and the state that were on screen, so nothing goes out that nobody looked at. */
export const SendReviewInput = z.object({ key: Id, revision: z.number().int().positive(), reviewerEmail: Email });
export type SendReviewInput = z.input<typeof SendReviewInput>;

/** What only the team sees. Anything left out stays as it is. */
export const UpdateReviewInput = z.object({
  client: ClientName.optional(),
  /** Who follows it up. */
  ownerId: Id.optional(),
  dueOn: Day.nullable().optional(),
  /** Nobody has to follow it up any more. Preparing another version opens it again. */
  closed: z.boolean().optional(),
});
export type UpdateReviewInput = z.input<typeof UpdateReviewInput>;

export const ReviewImage = z.object({ mime: z.string(), bytes: z.number().int(), width: z.number().int(), height: z.number().int() });
export type ReviewImage = z.infer<typeof ReviewImage>;
export const ReviewVersion = z.object({
  id: Id,
  ordinal: z.number().int(),
  state: ReviewState,
  revision: z.number().int(),
  title: z.string(),
  caption: z.string(),
  image: ReviewImage.nullable(),
  reviewerEmail: z.string(),
  authorId: Id,
  createdAt: Timestamp,
  sentBy: Id.nullable(),
  sentAt: Timestamp.nullable(),
  expiresAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  remindedAt: Timestamp.nullable(),
  /** Whether the letter with the link has left the server. Null once that is long ago, or was never tried. */
  letter: z.enum(['queued', 'sent', 'failed']).nullable(),
  decision: z.object({ outcome: Outcome, feedback: z.string(), email: z.string(), decidedAt: Timestamp }).nullable(),
});
export type ReviewVersion = z.infer<typeof ReviewVersion>;
/** One piece of work with all its versions, the newest first. */
export const Deliverable = z.object({
  id: Id,
  roomId: Id,
  messageId: Id,
  /** The message that started the thread, if the source is a reply. */
  rootId: Id.nullable(),
  project: z.object({ id: Id, label: z.string(), archived: z.boolean() }),
  ownerId: Id,
  createdBy: Id,
  dueOn: Day.nullable(),
  overdue: z.boolean(),
  closedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  versions: z.array(ReviewVersion).min(1),
});
export type Deliverable = z.infer<typeof Deliverable>;

export const ReviewView = z.enum(['all', 'action', 'waiting', 'overdue', 'approved', 'withdrawn']);
export type ReviewView = z.infer<typeof ReviewView>;
export const ReviewQuery = z.object({
  /** Words of the title, the caption, the client or an answer. */
  q: SearchText.optional(),
  view: ReviewView.default('all'),
  project: Id.optional(),
  room: Id.optional(),
  before: Id.optional(),
  limit: z.coerce.number().int().min(1).max(60).default(30),
});
/** One line of the queue. Everything but `drafting` describes the version that was sent last, or the draft if none was. */
export const ReviewSummary = ReviewBadge.extend({
  roomId: Id,
  messageId: Id,
  rootId: Id.nullable(),
  client: z.string(),
  ownerId: Id,
  reviewerEmail: z.string(),
  dueOn: Day.nullable(),
  overdue: z.boolean(),
  sentAt: Timestamp.nullable(),
  expiresAt: Timestamp.nullable(),
  remindedAt: Timestamp.nullable(),
  updatedAt: Timestamp,
  closed: z.boolean(),
  /** The next version is being prepared. */
  drafting: z.boolean(),
  image: z.boolean(),
});
export type ReviewSummary = z.infer<typeof ReviewSummary>;
/** Latest activity first. `next` continues the list. */
export const ReviewPage = z.object({ reviews: z.array(ReviewSummary), counts: z.record(ReviewView, z.number().int()), next: Id.nullable() });
export type ReviewPage = z.infer<typeof ReviewPage>;

/**
 * The record of one decision, for the client's files as much as for the team's: what was decided on, by which mailbox
 * and when. Nothing internal is in it. It is not a signature and proves nobody's identity.
 */
export const Receipt = z.object({
  workspace: z.string(),
  title: z.string(),
  ordinal: z.number().int(),
  caption: z.string(),
  image: ReviewImage.extend({ sha256: z.string() }).nullable(),
  sentAt: Timestamp,
  reviewer: z.string(),
  outcome: Outcome,
  feedback: z.string(),
  decidedAt: Timestamp,
  /** Of the title, the caption and the picture's own checksum, one below the other. */
  sha256: z.string(),
});
export type Receipt = z.infer<typeof Receipt>;

/* The client's side */

/** Opens nothing by itself: the mailbox the link was sent to has to prove itself as well. */
export const Locator = z.string().regex(LOCATOR);
export const CodeInput = z.object({
  code: z
    .string()
    .max(40)
    .transform((typed) => typed.replace(/[\s-]+/g, ''))
    .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6 digits from the message.')),
});
export type CodeInput = z.input<typeof CodeInput>;
/**
 * What a link leads to. Only the first three show the work. `renewed` means a newer link to the same version was sent,
 * `superseded` that a newer version was.
 */
export const LinkState = z.enum(['pending', 'approved', 'changes_requested', 'superseded', 'withdrawn', 'expired', 'renewed', 'unavailable']);
export type LinkState = z.infer<typeof LinkState>;
export const PublicReview = z.object({
  state: LinkState,
  /** The reader's own mailbox. */
  email: z.string(),
  /** A later version was sent to the same mailbox. */
  newer: z.boolean(),
  review: z
    .object({
      version: Id,
      ordinal: z.number().int(),
      workspace: z.string(),
      title: z.string(),
      caption: z.string(),
      image: ReviewImage.nullable(),
      sentAt: Timestamp,
      expiresAt: Timestamp,
      sha256: z.string(),
      decision: z.object({ feedback: z.string(), decidedAt: Timestamp }).nullable(),
    })
    .nullable(),
});
export type PublicReview = z.infer<typeof PublicReview>;

export const DecisionInput = z
  .object({
    /** The same key again returns the recorded decision instead of making another. */
    key: Id,
    version: Id,
    outcome: Outcome,
    feedback: cleanText(REVIEW_LIMITS.feedbackChars).default(''),
  })
  .refine((value) => value.outcome === 'approved' || value.feedback, { message: 'Add a comment explaining the change.', path: ['feedback'] });
export type DecisionInput = z.input<typeof DecisionInput>;
