/**
 * What has passed its own milestone's tests. The pages describe a sample campaign until the real thing works, so these
 * change in the same commit that records the evidence in docs/progress.md, never through a setting.
 */
export interface Released {
  /** Real client reviews: M3 and M5. Until then the pages only talk about the example. */
  reviews: boolean;
  /** Searching the messages and decisions of a workspace: M4. */
  search: boolean;
  /** Exporting a workspace, its scope, format, permissions and expiry: M5. */
  exports: boolean;
  /** Plan limits as described on the pricing page: M7. */
  entitlements: boolean;
  /** Privacy notice and terms with a named operator, after review: M8. */
  policies: boolean;
}
export const RELEASED: Released = { reviews: false, search: false, exports: false, entitlements: false, policies: false };
