/** The settings document as the server gives it, read by the contract every page has loaded already. */

/** The settings-document validator published by the contracts entry (js/contracts/bootstrap.js). */
export interface SettingsDocumentContract {
    /** Throws unless the value is a generated RevisionedSettingsResponse for this caller authority. */
    parseSettingsDocument(value: unknown, isAdmin: boolean): ValidatedSettingsDocument;
}
/** The part of a validated RevisionedSettingsResponse that is read. */
export interface ValidatedSettingsDocument { Revision: string; Settings: object }
interface ContractHost { __JE_BOOTSTRAP_CONTRACT__?: { parseSettingsDocument?: unknown } }
/** The loaded validator, or undefined when the contracts entry has not run. */
export function settingsDocumentContract(): SettingsDocumentContract | undefined {
    const host: Window & ContractHost = window;
    const contract = host.__JE_BOOTSTRAP_CONTRACT__;
    const parse = contract?.parseSettingsDocument;
    if (!contract || typeof parse !== 'function') return undefined;
    return {
        parseSettingsDocument(value: unknown, isAdmin: boolean) {
            const result: unknown = Reflect.apply(parse, contract, [value, isAdmin]);
            if (!isRevisioned(result)) throw new TypeError('Settings validator returned an unexpected value');
            return result;
        }
    };
}
/** Exactly the fields read from the validator's result. */
function isRevisioned(value: unknown): value is ValidatedSettingsDocument {
    if (value === null || typeof value !== 'object') return false;
    const settings: unknown = Reflect.get(value, 'Settings');
    return typeof Reflect.get(value, 'Revision') === 'string' && settings !== null && typeof settings === 'object';
}
