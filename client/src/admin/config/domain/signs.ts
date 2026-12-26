/**
 * Arrows, ticks, triangles and emoji (with the invisible characters that belong to an emoji). Jellyfin's first web font has
 * none of them, and for the first one on a page that names no other font the browser looks through every font of Jellyfin's
 * list before it draws anything: seconds on a computer with many fonts (features/shared/icons.ts). So each names a font of
 * its own, in a span of the class `je-sign` (admin/autosave.css).
 */
const SIGNS = /([\u2190-\u21ff\u2300-\u23ff\u25a0-\u27bf\u2b00-\u2bff\u{1f000}-\u{1faff}][\u2190-\u21ff\u2300-\u23ff\u25a0-\u27bf\u2b00-\u2bff\u{1f000}-\u{1faff}\u200d\ufe0f\u{e0020}-\u{e007f}]*)/u;

/** The signs of a text and what is between them: the signs are the odd parts. */
export const splitSigns = (text: string): string[] => text.split(SIGNS);
