/**
 * What other features may use of arr-progress (types only; feature-boundaries rule 1).
 *
 * A feature that makes a successful Sonarr or Radarr write for an item (Search, grab, add, monitor) announces it with a
 * `je-arr-touched` CustomEvent on `document`: the item's progress is then read again at once.
 */
export type { ArrTouchedDetail } from './touched';
export type { ArrProgressApi } from './types';
