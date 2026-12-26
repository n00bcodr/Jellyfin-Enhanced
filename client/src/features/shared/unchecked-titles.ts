/**
 * The entry a list's `errors` holds when rows are left out for a viewer with a parental limit only because they could not
 * be checked (ParentalTitleBatch.UncheckedError). It names no title, so the pages say it in a sentence of their own.
 */
export function isUncheckedTitles(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'titles_unchecked';
}
/** Plain text: escape it before it goes into HTML. */
export function uncheckedTitlesText(translate: ((key: string) => string) | undefined): string {
    return translate?.('titles_unchecked') || "Some titles are hidden because they couldn't be checked against your parental limits.";
}
