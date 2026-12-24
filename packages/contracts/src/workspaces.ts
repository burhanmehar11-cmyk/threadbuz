import { z } from './zod.ts';
import { Email, Id, MemberStatus, OneEmoji, Role, Timestamp } from './common.ts';
import { LIMITS } from './limits.ts';

/** 32 random bytes. Only its digest is stored. */
export const InviteToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

const DisplayName = z.string().trim().min(1, 'Enter a name.').max(LIMITS.nameChars);
const WorkspaceName = z.string().trim().min(1, 'Enter a workspace name.').max(LIMITS.nameChars);
export const TimeZone = z
  .string()
  .max(64)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, 'Choose a valid time zone.');

export const WorkspaceSummary = z.object({
  id: Id,
  name: z.string(),
  slug: z.string(),
  role: Role,
  status: z.enum(['active', 'read_only']),
});
export type WorkspaceSummary = z.infer<typeof WorkspaceSummary>;

export const Me = z.object({
  user: z.object({
    id: Id,
    email: z.string(),
    name: z.string(),
    emailVerified: z.boolean(),
    mfaEnabled: z.boolean(),
  }),
  workspaces: z.array(WorkspaceSummary),
  canCreateWorkspace: z.boolean(),
  /** Runs this server, so there is a page about it. */
  operator: z.boolean().optional(),
});
export type Me = z.infer<typeof Me>;

export const CreateWorkspaceInput = z.object({
  name: WorkspaceName,
  displayName: DisplayName,
  timezone: TimeZone.default('UTC'),
  channelName: z.string().max(200).optional(),
  inviteToken: InviteToken.optional(),
});
export type CreateWorkspaceInput = z.input<typeof CreateWorkspaceInput>;
export const CreateWorkspaceResult = z.object({ workspaceId: Id, roomId: Id });
export type CreateWorkspaceResult = z.infer<typeof CreateWorkspaceResult>;

export const Member = z.object({
  userId: Id,
  displayName: z.string(),
  title: z.string(),
  role: Role,
  status: MemberStatus,
  joinedAt: Timestamp,
  avatar: z.string().nullable(),
  statusEmoji: z.string().nullable(),
  statusText: z.string().nullable(),
  /** When the status ends by itself. */
  statusUntil: Timestamp.nullable(),
  timeZone: z.string().nullable(),
  /** The company of a guest. Missing or null for the workspace's own people. */
  company: z.string().nullable().optional(),
  /** When the access of a guest ends by itself. */
  guestUntil: Timestamp.nullable().optional(),
});
export type Member = z.infer<typeof Member>;

/** Member management view. Email and sharing permission are visible to owners and admins only. */
export const ManagedMember = Member.extend({ email: z.string(), canShare: z.boolean(), mfaEnabled: z.boolean() });
export type ManagedMember = z.infer<typeof ManagedMember>;

export const UpdateMemberInput = z
  .object({
    role: Role.optional(),
    status: z.enum(['active', 'suspended']).optional(),
    canShare: z.boolean().optional(),
    /** Guests only. Null for no end. */
    guestUntil: Timestamp.nullable().optional(),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), 'Nothing to change.');
export type UpdateMemberInput = z.infer<typeof UpdateMemberInput>;

export const UpdateProfileInput = z.object({
  displayName: DisplayName.optional(),
  title: z.string().trim().max(80).optional(),
  timeZone: TimeZone.nullable().optional(),
  /** Null takes the status away. */
  status: z.object({ emoji: OneEmoji, text: z.string().trim().max(100), until: Timestamp.nullable() }).nullable().optional(),
});
export type UpdateProfileInput = z.infer<typeof UpdateProfileInput>;
/** A picture that the browser has already made small, as base64. */
export const AvatarInput = z.object({ image: z.string().min(20).max(80_000).regex(/^[A-Za-z0-9+/]+=*$/) });
export const UpdateWorkspaceInput = z.object({
  name: WorkspaceName.optional(),
  timezone: TimeZone.optional(),
  sharingEnabled: z.boolean().optional(),
  measuresShared: z.boolean().optional(),
  callsEnabled: z.boolean().optional(),
  assistEnabled: z.boolean().optional(),
});

export const InviteInput = z.object({
  emails: z.array(Email).min(1).max(20),
  role: z.enum(['admin', 'member']).default('member'),
  /** Makes them guests: people of another company who see the chosen channels and nothing else. */
  guest: z
    .object({
      company: z.string().trim().min(1, 'Enter the name of their company.').max(80),
      roomIds: z.array(Id).min(1, 'Choose at least one channel.').max(20),
      until: Timestamp.nullable().default(null),
    })
    .optional(),
}).refine((value) => !value.guest || value.role === 'member', 'A guest can’t be an admin.');
export const CompanyInput = z.object({ company: z.string().trim().min(1).max(80) });
export type InviteInput = z.input<typeof InviteInput>;
export const Invite = z.object({
  id: Id,
  email: z.string(),
  role: z.enum(['admin', 'member']),
  state: z.enum(['open', 'expired']),
  expiresAt: Timestamp,
  createdAt: Timestamp,
  inviterName: z.string(),
  company: z.string().nullable().optional(),
});
export type Invite = z.infer<typeof Invite>;
export const InviteResult = z.object({
  results: z.array(
    z.object({
      email: z.string(),
      /** `link` means this server sends no mail and the inviter passes the address on themselves. */
      outcome: z.enum(['sent', 'link', 'already_member']),
      link: z.string().optional(),
    }),
  ),
});
export type InviteResult = z.infer<typeof InviteResult>;

export const InvitePeek = z.object({
  kind: z.enum(['member', 'owner']),
  state: z.enum(['open', 'used', 'revoked', 'expired', 'unavailable']),
  workspaceName: z.string().nullable(),
  role: Role,
  email: z.string(),
  hasAccount: z.boolean(),
  /** What a guest is about to get. */
  guest: z.object({ company: z.string(), rooms: z.array(z.string()), until: Timestamp.nullable() }).nullable().optional(),
});
export type InvitePeek = z.infer<typeof InvitePeek>;
export const AcceptInviteInput = z.object({ token: InviteToken, displayName: DisplayName });
export const AcceptInviteResult = z.object({ workspaceId: Id });
export type AcceptInviteResult = z.infer<typeof AcceptInviteResult>;
