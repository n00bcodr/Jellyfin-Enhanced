import type { MaintainerrItemState } from './maintainerr-item-menu';

/** How long an answer counts: after that the tool may have run, or somebody else may have marked the item. */
const KEPT_MS = 60_000;
const KEPT_AT_MOST = 50;

/**
 * What the removal tool has on the items a menu was asked for: each is asked for once, on the way to its ⋮ button, so that
 * the menu has the answer in its first frame. `source` names where the answers come from; another one drops them all.
 */
export function createRemovalStates(ask: (itemId: string) => Promise<MaintainerrItemState | null>, source: () => string) {
    const kept = new Map<string, { at: number; state: Promise<MaintainerrItemState | null> }>();
    let from = '';
    return {
        read(itemId: string): Promise<MaintainerrItemState | null> {
            if (source() !== from) { kept.clear(); from = source(); }
            const known = kept.get(itemId);
            if (known && Date.now() - known.at < KEPT_MS) return known.state;
            if (kept.size >= KEPT_AT_MOST) kept.clear();
            const entry = { at: Date.now(), state: ask(itemId) };
            kept.set(itemId, entry);
            // A failure is told once and asked again by the next press.
            entry.state.catch(() => { if (kept.get(itemId) === entry) kept.delete(itemId); });
            return entry.state;
        },
        /** What an action's answer says about the item now; null: not known, so it is asked again. */
        put(itemId: string, state: MaintainerrItemState | null): void {
            if (state?.Supported) kept.set(itemId, { at: Date.now(), state: Promise.resolve(state) });
            else kept.delete(itemId);
        },
        forget(): void { kept.clear(); },
    };
}
