/**
 * activity's public API (frontend.md §2.3): types only, no runtime code. Another feature imports these with
 * `import type … from '…/activity/public-api'` (feature-boundaries rule 1); everything else in this folder is
 * private to activity.
 * It names only what another feature imports today; add a type when one needs it.
 */
export type { RequestOptions, SocialApi, SocialSession } from './host';
