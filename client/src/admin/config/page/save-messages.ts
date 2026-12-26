/** What the page says when something could not be saved or applied. */
export const OFFLINE = 'Not saved: the server could not be reached or failed. It is tried again with your next change.';

export const PARTLY_OFFLINE = 'Some changes were not saved: the server could not be reached or failed. They are tried again with your next change.';

export const NOT_APPLIED = 'Not applied: the server could not be reached or failed.';

export const PARTLY_APPLIED = 'Not everything was applied: the server could not be reached or failed.';

export const UNREADABLE = 'Not saved: who is signed in could not be read. Reload the page, then make the change again.';

/** Why instances that have something missing or wrong were not applied; empty when there are none. */
export const notApplied = (reasons: readonly string[]): string => (reasons.length
    ? 'Not applied: ' + reasons.join('; ') + '. Correct it, or remove the instance with its Remove button, then apply again.'
    : '');

/** Messages one after the other; empty ones are left out. */
export const together = (...messages: readonly string[]): string => messages.filter(Boolean).join(' ');
