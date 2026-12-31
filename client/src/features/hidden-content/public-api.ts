/**
 * hidden-content's public API (frontend.md §2.3): types only, no runtime code. Another feature imports these with
 * `import type … from '…/hidden-content/public-api'` (feature-boundaries rule 1); everything else in this folder is
 * private to hidden-content.
 * It names only what another feature imports today; add a type when one needs it.
 */
// Step C4: the facade media-tags' item menu and arr-search read (features-remove-home.ts publishes it as `JE.homeRemoval`).
export type { HomeRemovalFacade } from './host';
