import { asObject, isObject, type JsonObject } from './config';
import type { RequestFailure } from './http';

/**
 * POST jellyseerr/import-users: the answer may be the object itself, the same object as JSON text,
 * or either wrapped in `data`. Text that is not JSON reads as empty.
 */
export function importPayload(response: unknown): JsonObject {
    let payload = response;
    if (typeof payload === 'string') {
        try {
            payload = JSON.parse(payload);
        } catch {
            payload = {};
        }
    }
    const body = asObject(payload);
    return isObject(body.data) ? body.data : body;
}

/**
 * Whether the request ended without an answer of Jellyfin itself: the connection broke, or a proxy in front of it gave up (408, 502
 * to 504, Cloudflare's 520 to 527). The server goes on with the import then. A proxy can answer with JSON too; only Jellyfin lists
 * what went wrong at each address.
 */
export function answerLost({ status, body }: RequestFailure): boolean {
    if (!status) return !body;
    return !Array.isArray(body?.errors) && (status === 408 || (status >= 502 && status <= 504) || (status >= 520 && status <= 527));
}
