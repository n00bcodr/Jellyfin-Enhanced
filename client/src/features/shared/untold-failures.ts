/**
 * The entry a list's `errors` holds for a viewer who is no administrator when something could not be read (FailureReasons.Untold):
 * it names no program and no reason, so the pages say it in a sentence of their own.
 */
export function isUntoldFailure(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'sources_unavailable';
}
