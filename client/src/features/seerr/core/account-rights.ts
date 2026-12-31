import type { AutoApprove, UserStatus } from './types';

const ASK_AGAIN_MS = 5 * 60 * 1000;

/** The one of the four answers that is about films or series, in 4K or not. */
export function forKind(answers: AutoApprove | null | undefined, mediaType: string, is4k?: boolean): boolean | undefined {
    const tv = mediaType === 'tv';
    return is4k ? (tv ? answers?.tv4k : answers?.movie4k) : (tv ? answers?.tv : answers?.movie);
}

const refused = (status: UserStatus | null): string => Object.entries(status?.canRequest ?? {}).filter(([, may]) => may === false).map(([kind]) => kind).sort().join();

/**
 * What the signed-in person may do in Seerr, by the last answer that was Seerr's own: neither a save nor a Seerr that is away
 * takes the options' window, and who was chosen in it, from a request, or brings back a button that Seerr would refuse.
 */
export function createAccountRights() {
    let last: UserStatus | null = null, askedAt = 0;
    /** The account is linked, and with Seerr away the server could not say what it may do. */
    let untold = false;
    return {
        /** Whether something is refused by now that was not, or the other way round: buttons that are on the page say something else then. */
        learn(status: UserStatus): boolean {
            // (Without an address or a key, too, nobody was asked what this account may do.)
            if (status.reason === 'unreachable' || status.reason === 'disabled') return false;
            askedAt = Date.now();
            untold = status.active && status.userFound && !status.canRequest;
            if (untold && last?.canRequest) return false;
            const before = refused(last);
            last = status;
            return refused(last) !== before;
        },
        forget(): void { last = null; },
        mayChooseOptions: () => last?.canRequestAdvanced === true,
        /** False only when that is known. */
        mayRequest: (mediaType: string, is4k?: boolean) => forKind(last?.canRequest, mediaType, is4k) !== false,
        /** From time to time, while something is refused, or not known: a right that is given in Seerr then brings its button to an app that stays open. */
        toAskAgain(): boolean {
            if (Date.now() - askedAt < ASK_AGAIN_MS || !(untold || refused(last))) return false;
            askedAt = Date.now();
            return true;
        }
    };
}
