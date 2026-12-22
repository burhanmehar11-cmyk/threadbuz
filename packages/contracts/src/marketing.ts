import { z } from './zod.ts';

/**
 * Counting on the public pages. Every value is one of a fixed list, so an event has no room for an address, a name or
 * anything a visitor typed.
 */
export const RouteKey = z.enum([
  'home', 'demo', 'pricing', 'features', 'team_chat', 'threads', 'client_approvals', 'search', 'compare', 'slack', 'pumble',
  'microsoft_teams', 'planable', 'resources', 'approval_checklist', 'export', 'blog', 'request_client_approval',
  'name_creative_versions', 'organize_client_channels', 'contact', 'privacy', 'terms', 'status', 'missing',
]);
export type RouteKey = z.infer<typeof RouteKey>;
/** Where a marketing action can lead: a public page, a part of the home page or a door of the application. */
export const Destination = z.enum([...RouteKey.options, 'how_it_works', 'sign_in', 'start', 'open']);
export type Destination = z.infer<typeof Destination>;
export const Placement = z.enum(['header', 'hero', 'example', 'feature', 'pricing', 'article', 'comparison', 'footer']);
export type Placement = z.infer<typeof Placement>;
export const SourceGroup = z.enum(['home', 'feature', 'pricing', 'article', 'comparison', 'direct']);
export type SourceGroup = z.infer<typeof SourceGroup>;

/** What a browser may report. Unknown fields are refused rather than dropped. */
export const BrowserEvent = z.discriminatedUnion('name', [
  z.strictObject({ name: z.literal('marketing_view'), route: RouteKey }),
  z.strictObject({ name: z.literal('cta_click'), route: RouteKey, placement: Placement, destination: Destination }),
  z.strictObject({ name: z.literal('demo_start'), source: SourceGroup }),
  z.strictObject({ name: z.literal('demo_revision'), source: SourceGroup }),
  z.strictObject({ name: z.literal('demo_complete'), branch: z.enum(['direct', 'revised']) }),
  z.strictObject({ name: z.literal('plan_estimate'), result: z.enum(['studio', 'agency', 'none']) }),
  z.strictObject({ name: z.literal('checklist_complete'), checklist: z.enum(['client_approval']) }),
]);
export type BrowserEvent = z.infer<typeof BrowserEvent>;

/** Real outcomes. The server counts them after its own transaction, so a page has no way to claim one. */
export const ServerEvent = z.discriminatedUnion('name', [
  z.strictObject({ name: z.literal('workspace_created') }),
  z.strictObject({ name: z.literal('first_client_decision') }),
]);
export type ServerEvent = z.infer<typeof ServerEvent>;
/** Larger than any valid event. */
export const EVENT_MAX_BYTES = 300;
