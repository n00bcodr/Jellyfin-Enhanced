/**
 * Tag hosts something was left to do for while they were off the page (their view was dropped, or their row
 * is being moved), held weakly so a dropped view is still collected: whoever left it asks here whether one
 * of them is back, without looking at every card.
 * @param isWaiting - Whether a host still has it to do.
 */
export function createReturningCards(isWaiting: (host: HTMLElement) => boolean) {
    const refs = typeof WeakRef === 'function' ? new Set<WeakRef<HTMLElement>>() : null;
    const noted = new WeakSet<HTMLElement>();

    /** Remember a host that is off the page. */
    function note(host: HTMLElement): void {
        if (!refs || noted.has(host)) return;
        refs.add(new WeakRef(host));
        noted.add(host);
    }

    /**
     * Whether a host that still waits is back on the page.
     * @returns Null when that cannot be told (no WeakRef).
     */
    function anyBack(): boolean | null {
        if (!refs) return null;
        for (const ref of refs) {
            const host = ref.deref();
            // Collected, or seen to since: nothing left to do for it.
            if (!host || !isWaiting(host)) {
                refs.delete(ref);
                if (host) noted.delete(host);
                continue;
            }
            if (host.isConnected) return true;
        }
        return false;
    }

    return { note, anyBack };
}
