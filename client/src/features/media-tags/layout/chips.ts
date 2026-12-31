/** Chips with a box of their own (not the genre circle or a flag image). */
const BOX_CHIPS = ['.quality-overlay-label', '.rating-tag', '.age-rating-tag', '.status-tag', '.awards-tag', '.je-logo-chip', '.custom-tag', '.language-chip'];

/** Everything Flush paints flat against an edge: boxed chips and the genre circle (a flag image keeps its shape). */
export const FLUSH_BOXES = [...BOX_CHIPS, '.genre-tag'];

/** Whatever can stand in a group container, by its class: a chip, a flag, the link around one, "+N". */
export const CHIP_CLASSES = [...FLUSH_BOXES, '.language-flag', '.awards-link', '.language-link', '.je-tag-more'];

/**
 * The same in a :where(), so that a rule for all of them weighs what `> *` does, and gives way to the rules for one that
 * is fitted; written out, so that the browser looks each up by its class (tag-layout-styles.ts says why). A browser
 * before Chrome 88 drops a rule with a :where(): only where the weight matters.
 */
export const CHIPS = CHIP_CLASSES.map((name) => `:where(${name})`);
