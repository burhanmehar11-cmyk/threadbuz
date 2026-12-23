import { Id, Timestamp } from './common.ts';
import { z } from './zod.ts';

export const APP_SCOPES = ['write', 'read', 'command'] as const;
const Name = z.string().trim().min(1, 'Enter a name.').max(60);
const Rooms = z.array(Id).min(1, 'Choose at least one channel.').max(20);
const Address = z.url({ protocol: /^https?$/, error: 'Use an address that begins with https://.' }).max(500);
const Command = z.string().trim().toLowerCase().regex(/^\/?[a-z][a-z0-9-]{1,30}$/, 'Use 2 to 31 letters, digits or hyphens.').transform((word) => word.replace('/', ''));

export const AppInput = z
  .object({ name: Name, roomIds: Rooms, scopes: z.array(z.enum(APP_SCOPES)).min(1, 'Choose what the app may do.'), url: Address.nullable().default(null), command: Command.nullable().default(null), hint: z.string().trim().max(100).default('') })
  .superRefine((app, context) => {
    if (app.scopes.includes('command') && !app.command) context.addIssue({ code: 'custom', path: ['command'], message: 'Enter the word after the slash.' });
    if (!app.url && (app.scopes.includes('read') || app.scopes.includes('command'))) context.addIssue({ code: 'custom', path: ['url'], message: 'Enter the address of the app.' });
  });
export type AppInput = z.input<typeof AppInput>;

export const WorkflowTrigger = z.discriminatedUnion('on', [z.object({ on: z.literal('joined') }), z.object({ on: z.literal('message'), contains: z.string().trim().min(2, 'Enter at least two letters.').max(100) })]);
export const WorkflowStep = z.object({ do: z.enum(['post', 'task']), text: z.string().trim().min(1, 'Enter a text.').max(500) });
export type WorkflowStep = z.infer<typeof WorkflowStep>;
export const WorkflowInput = z.object({ name: Name, roomIds: Rooms, trigger: WorkflowTrigger, steps: z.array(WorkflowStep).min(1).max(5) });
export type WorkflowInput = z.input<typeof WorkflowInput>;

export const App = z.object({
  id: Id,
  kind: z.enum(['app', 'workflow']),
  name: z.string(),
  scopes: z.array(z.enum(APP_SCOPES)),
  command: z.string().nullable(),
  hint: z.string(),
  url: z.string().nullable(),
  trigger: WorkflowTrigger.nullable(),
  steps: z.array(WorkflowStep).nullable(),
  state: z.enum(['on', 'off']),
  failures: z.number().int(),
  roomIds: z.array(Id),
  createdBy: Id,
  createdAt: Timestamp,
  /** Until then, deliveries carry a signature with the earlier secret as well. */
  oldUntil: Timestamp.nullable(),
});
export type App = z.infer<typeof App>;
export const AppList = z.object({ apps: z.array(App) });
export type AppList = z.infer<typeof AppList>;
/** Shown once. Afterwards nobody can read them again, only replace them. */
export const AppKeys = z.object({ id: Id, token: z.string().optional(), secret: z.string().optional() });
export type AppKeys = z.infer<typeof AppKeys>;
export const AppChange = z.object({ state: z.enum(['on', 'off']) });
export const RotateInput = z.object({ what: z.enum(['token', 'secret']) });
export const AppDelivery = z.object({ id: Id, event: z.enum(['message', 'command', 'test', 'run']), state: z.enum(['waiting', 'done', 'failed', 'skipped']), attempts: z.number().int(), status: z.number().int().nullable(), problem: z.string().nullable(), createdAt: Timestamp });
export type AppDelivery = z.infer<typeof AppDelivery>;
export const AppDeliveries = z.object({ deliveries: z.array(AppDelivery) });
export type AppDeliveries = z.infer<typeof AppDeliveries>;

/** What everybody in a conversation can know about the apps in it. */
export const RoomApp = z.object({ id: Id, name: z.string(), kind: z.enum(['app', 'workflow']), reads: z.boolean(), writes: z.boolean(), command: z.string().nullable(), hint: z.string() });
export type RoomApp = z.infer<typeof RoomApp>;
export const RoomApps = z.object({ apps: z.array(RoomApp) });
export type RoomApps = z.infer<typeof RoomApps>;
export const CommandInput = z.object({ command: Command, text: z.string().max(2000).default('') });
export const CommandResult = z.object({ app: z.string() });
export type CommandResult = z.infer<typeof CommandResult>;

/** What an app sends us. The same `key` never posts twice. */
export const HookInput = z.object({ text: z.string().trim().min(1).max(10_000), room: Id.optional(), key: z.string().min(1).max(200).optional() });
export const HookResult = z.object({ messageId: Id });
