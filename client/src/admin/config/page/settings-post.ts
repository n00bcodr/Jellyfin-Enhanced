import type { AdminApiClient } from '../../../host/admin-config-host';
import { isObject, text, type JsonValue } from '../domain/config';
import { requestFailureWithBody } from '../domain/http';

/** How POST admin/settings answered. Anything else it can do (no answer, a server error) is a rejection. */
export type SettingsAnswer =
    /** Stored; the server may have normalised a value, and sends a credential back blank. */
    | { kind: 'saved'; values: Readonly<Record<string, JsonValue>> }
    /** Nothing was written: these settings no longer hold the value they were expected to, but the one here. */
    | { kind: 'conflict'; values: Readonly<Record<string, JsonValue>> }
    /** Nothing was written: the server does not accept a value. */
    | { kind: 'refused'; reason: string };

/** Save some settings, each only over the value `expected` names for it (a setting without one is written as it is). */
export async function postSettings(client: AdminApiClient, changes: Readonly<Record<string, JsonValue>>, expected: Readonly<Record<string, JsonValue>> = {}): Promise<SettingsAnswer> {
    let answer: unknown;
    try {
        answer = await client.ajax({
            type: 'POST',
            url: client.getUrl('/JellyfinEnhanced/admin/settings'),
            contentType: 'application/json',
            dataType: 'json',
            data: JSON.stringify({ Changes: changes, Expected: expected }),
        });
    } catch (error) {
        const failure = await requestFailureWithBody(error);
        if (failure.status === 400) return { kind: 'refused', reason: text(failure.body?.error) || 'the server refused it' };
        const conflicts = failure.body?.conflicts;
        if (failure.status === 409 && isObject(conflicts)) {
            const values = Object.fromEntries(Object.entries(conflicts).filter(([name]) => name in expected));
            if (Object.keys(values).length) return { kind: 'conflict', values };
        }
        throw error;
    }
    const values = isObject(answer) ? answer.values : undefined;
    return { kind: 'saved', values: isObject(values) ? values : {} };
}
