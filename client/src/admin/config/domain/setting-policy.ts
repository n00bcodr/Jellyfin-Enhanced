/** A credential, or a stored list that carries one: its value never leaves its own box. */
const SECRET = /(ApiKey|API_KEY|Token|Password|Secret|Instances)$/;

/** Everything else that does harm the moment a half-finished or accidental change to it is saved. */
const HELD = /^(Maintenance|Analytics|JellyseerrAllowedTagExclusionPatterns$|JellyseerrAutoImportUsers$|JellyseerrImportBlockedUsers$)|(Urls?|UrlMappings|PathMappings)$/;

/** Addresses of pictures, which break nothing while they are being typed. */
const PICTURE = /ImageUrls?$/;

/** Whether a setting's value is a credential: shown nowhere but in its own control. */
export function isSecretSetting(name: string): boolean {
    return SECRET.test(name);
}

/** Whether a changed setting waits for Apply instead of being saved at once. Applied changes are not undoable. */
export function waitsForApply(name: string): boolean {
    return isSecretSetting(name) || (HELD.test(name) && !PICTURE.test(name));
}

/** What a setting belongs to, the first word of its name: an address and the key for it are of one service. */
export function serviceOf(name: string): string {
    return /^(?:[A-Z][a-z]+|[A-Z]+)/.exec(name)?.[0] ?? name;
}

/** Numbers and names that say something only together with the Seerr they were chosen in. */
export const AUTO_MOVIE_CHOICE = {
    choice: ['AutoMovieRequestCustomServerId', 'AutoMovieRequestCustomProfileId', 'AutoMovieRequestCustomRootFolder'],
    madeIn: 'AutoMovieRequestCustomSeerr',
} as const;

const ofChoice = (name: string): boolean => name === AUTO_MOVIE_CHOICE.madeIn || AUTO_MOVIE_CHOICE.choice.some(each => each === name);

/**
 * These changed settings, and with a choice for automatic requests always where it was made, also when that is the same
 * as before: the server compares it with what it holds, which another tab may have replaced with one of another Seerr.
 */
export function withMadeIn(names: readonly string[]): readonly string[] {
    return names.some(ofChoice) && !names.includes(AUTO_MOVIE_CHOICE.madeIn) ? [...names, AUTO_MOVIE_CHOICE.madeIn] : names;
}

/** These changed settings, and with another server for automatic requests, or one of another Seerr, the profile and folder: they belong to it. */
export function withWhatBelongs(names: readonly string[]): readonly string[] {
    return names.includes('AutoMovieRequestCustomServerId') || names.includes(AUTO_MOVIE_CHOICE.madeIn) ? [...names, ...AUTO_MOVIE_CHOICE.choice] : names;
}

/** What is not saved when the administrator keeps the values of these settings from elsewhere: a choice is kept as a whole. */
export function keptTogether(kept: readonly string[], names: readonly string[]): readonly string[] {
    return kept.some(ofChoice) ? [...new Set([...kept, ...names.filter(ofChoice)])] : kept;
}
