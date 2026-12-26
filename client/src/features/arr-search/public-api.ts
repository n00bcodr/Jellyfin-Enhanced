/**
 * arr-search's public API (frontend.md §2.3): types only, no runtime code. Another feature imports these with
 * `import type … from '…/arr-search/public-api'` (feature-boundaries rule 1); everything else in this folder is
 * private to arr-search.
 */
export type { ArrSearchFacade } from './menu/facade';
