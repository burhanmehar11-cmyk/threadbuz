import { z } from './zod.ts';
import { Email, Id, Timestamp } from './common.ts';
import { LIMITS } from './limits.ts';
import { InviteToken } from './workspaces.ts';

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;
export const Password = z.string().min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`).max(PASSWORD_MAX, `Use up to ${PASSWORD_MAX} characters.`);
const CurrentPassword = z.string().min(1, 'Enter your password.').max(PASSWORD_MAX);

/** What a signed-out page may know about this server. */
export const PublicConfig = z.object({
  /** The one address this server answers. A page opened under another name has to move there. */
  origin: z.string(),
  google: z.boolean(),
  /** False when the server has no way to send confirmation mail. */
  email: z.boolean(),
  publicSignup: z.boolean(),
  /** Nobody has an account yet and the owner named in the settings can create the first one. */
  setup: z.boolean(),
});
export type PublicConfig = z.infer<typeof PublicConfig>;

/** All a public page may learn about its visitor. Which person or workspace it is stays inside the application. */
export const SiteSession = z.object({ signedIn: z.boolean(), workspace: z.boolean() });
export type SiteSession = z.infer<typeof SiteSession>;

export const SignInInput = z.object({ email: Email, password: CurrentPassword, remember: z.boolean().default(true) });
export const SignInResult = z.object({ next: z.enum(['done', 'two_factor']) });
export type SignInResult = z.infer<typeof SignInResult>;
export const SignUpInput = z.object({
  name: z.string().trim().min(1, 'Enter your name.').max(LIMITS.nameChars),
  email: Email,
  password: Password,
  inviteToken: InviteToken.optional(),
});
export const GoogleInput = z.object({ inviteToken: InviteToken.optional() });
export const GoogleResult = z.object({ url: z.url() });
export type GoogleResult = z.infer<typeof GoogleResult>;
export const EmailInput = z.object({ email: Email });
export const VerifyEmailInput = z.object({ token: z.string().min(20).max(2000) });
export const ResetPasswordInput = z.object({ token: z.string().min(10).max(200), password: Password });
export const ChangePasswordInput = z.object({ current: CurrentPassword, password: Password });

export const SessionInfo = z.object({
  id: Id,
  createdAt: Timestamp,
  lastActiveAt: Timestamp,
  userAgent: z.string().nullable(),
  current: z.boolean(),
});
export type SessionInfo = z.infer<typeof SessionInfo>;
export const SessionList = z.object({ sessions: z.array(SessionInfo), hasPassword: z.boolean(), google: z.boolean() });
export type SessionList = z.infer<typeof SessionList>;

/* Two-step sign-in with an authenticator app. */
export const PasswordInput = z.object({ password: CurrentPassword });
/** Accounts that only use Google have no password. A recent sign-in stands in for it. */
export const TwoStepStartInput = z.object({ password: z.string().max(128).optional() });
export const TwoStepInput = z.object({ code: z.string().trim().min(6, 'Enter the code.').max(20), recovery: z.boolean().default(false) });
export const TwoStepCodes = z.object({ codes: z.array(z.string()) });
export type TwoStepCodes = z.infer<typeof TwoStepCodes>;
export const TwoStepSetup = TwoStepCodes.extend({ uri: z.string(), secret: z.string() });
export type TwoStepSetup = z.infer<typeof TwoStepSetup>;
