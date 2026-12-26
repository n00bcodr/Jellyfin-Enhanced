/** The stamp the server gives an open page to compare (Shared/Live/LiveState.cs): build, configuration, own data. */
export interface Stamp { readonly build: string; readonly config: string; readonly user: string }

export function readStamp(value: unknown): Stamp | null {
    const parts = typeof value === 'string' ? value.split(',') : [];
    const [build, config, user] = parts;
    return parts.length === 3 && build && config && user ? { build, config, user } : null;
}

export const stampText = ({ build, config, user }: Stamp): string => `${build},${config},${user}`;

/** Whether exactly one change lies between the two parts. */
export function isNext(part: string, than: string): boolean {
    const [start, count] = part.split('.'), [shownStart, shownCount] = than.split('.');
    return start === shownStart && Number(count) === Number(shownCount) + 1;
}

/**
 * Whether one part says there is something newer than the other. Both are `start.count`; the counts of one server start
 * can be ordered, so what arrives late is told from what is new. Another start is always newer: a stamp from before a
 * restart cannot be asked for after it.
 */
export function isNewer(part: string, than: string): boolean {
    const [start, count] = part.split('.'), [shownStart, shownCount] = than.split('.');
    return start !== shownStart || Number(count) > Number(shownCount);
}
