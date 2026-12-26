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
