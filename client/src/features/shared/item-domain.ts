/** Jellyfin item responses are extensible; validate the fields this facade consumes.
 * Feature consumers remain responsible for validating their own extra projections. */
export function decodeItem(value: unknown): Record<string, unknown> | null {
 if (value === null) return null;
 if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Jellyfin item response');
 if ('Id' in value && value.Id !== null && typeof value.Id !== 'string') throw new Error('Invalid Jellyfin item Id');
 return Object.fromEntries(Object.entries(value));
}
/** Whether a failed item request says that the item is not there for this user (404). Any other failure says nothing about it. */
export function isMissingItem(error: unknown): boolean {
 if (typeof error !== 'object' || error === null) return false;
 return 'status' in error && error.status === 404 || 'statusCode' in error && error.statusCode === 404
  || 'message' in error && typeof error.message === 'string' && /^404(?:\b|$)/.test(error.message);
}
