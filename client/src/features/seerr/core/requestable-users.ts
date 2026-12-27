import type { SeerrCoreBridge } from '../host-core';
import type { SeerrApiFacade } from './contract';
import { decodeRequestableUsers, isNumber, isRecord } from './decode';
import { isAbortError } from './runtime';

const LOG = '🪼 Jellyfin Enhanced: Seerr API:';

/** A list of Seerr's users, and whether Seerr has more of them than are in it. */
function userListOrNull(answer: unknown): { users: unknown[]; moreUsers: boolean } | null {
    if (!isRecord(answer) || !Array.isArray(answer.results)) return null;
    const total = isRecord(answer.pageInfo) ? answer.pageInfo.results : null;
    return { users: answer.results, moreUsers: isNumber(total) && total > answer.results.length };
}

/**
 * The Seerr users a request can be made for ("Request as"): administrators only, as the user list is theirs alone.
 * `read` keeps an answer unless what it is given finds nothing in it (null).
 */
export function createRequestableUsers(JE: SeerrCoreBridge, read: <T>(path: string, decode: (answer: unknown) => T) => Promise<T>) {
    return {
        /** The first thousand: the servers of a request window wait for them, and not for the others. */
        async first(): Promise<{ users: unknown[]; moreUsers?: boolean }> {
            if (!JE.helpers?.isAdmin?.()) return { users: [] };
            try {
                return await read('/user?take=1000', userListOrNull) ?? { users: [] };
            } catch (error) {
                if (isAbortError(error)) throw error;
                console.debug(`${LOG} Could not list Seerr users for "Request as":`, error);
                return { users: [] };
            }
        },
        all: async (): ReturnType<NonNullable<SeerrApiFacade['fetchRequestableUsers']>> => {
            let users: unknown[] = [], whole = false;
            try {
                await read('/user?take=100000', answer => {
                    const listed = userListOrNull(answer);
                    users = listed?.users ?? [];
                    whole = listed?.moreUsers === false;
                    return whole || null; // (One that broke off is not kept.)
                });
            } catch (error) {
                if (isAbortError(error)) throw error;
                console.warn(`${LOG} Could not list all Seerr users for "Request as":`, error);
            }
            return { users: decodeRequestableUsers(users), whole };
        }
    };
}
