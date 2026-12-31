/**
 * downloads's public API (frontend.md §2.3): types only, no runtime code. Another feature imports these with
 * `import type … from '…/downloads/public-api'` (feature-boundaries rule 1); everything else in this folder is
 * private to downloads.
 * It names only what another feature imports today; add a type when one needs it.
 */
export type { PublicPage } from './types';
