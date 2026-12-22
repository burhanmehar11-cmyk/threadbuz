import { z } from './zod.ts';

/**
 * `preview` offers the demo only, `pilot` adds signing in, and `public` can also offer signing up. Chosen when the
 * pages are built.
 */
export const SiteMode = z.enum(['preview', 'pilot', 'public']);
export type SiteMode = z.infer<typeof SiteMode>;

/** What a web build contains. Written next to it for the server and the hosting setup, and never served. */
export const SiteManifest = z.object({
  origin: z.string(),
  mode: SiteMode,
  /** Made for one machine. It can contain drafts and proposed prices. */
  review: z.boolean(),
  signin: z.boolean(),
  signup: z.boolean(),
  /** Public address to file. `index` says whether search engines may list it. */
  pages: z.record(z.string(), z.object({ file: z.string(), index: z.boolean() })),
});
export type SiteManifest = z.infer<typeof SiteManifest>;
