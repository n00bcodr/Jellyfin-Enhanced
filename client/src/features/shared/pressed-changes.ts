export interface PressedChange {
    /** The server has it. */
    agreed(): void;
    /** It did not happen. */
    drop(): void;
}

/**
 * Changes shown in the press (core/answer-first.ts) over a list that is read again now and then. Each stays until a list that was
 * asked for after the server had agreed: one that was already under way does not know of it, and would take it back for a moment.
 */
export function pressedChanges<T>() {
    let all: { change: T; agreed: boolean }[] = [];
    return {
        /** What was changed, in the order of the presses. */
        list: (): T[] => all.map(made => made.change),
        add(change: T): PressedChange {
            const made = { change, agreed: false };
            all.push(made);
            return { agreed() { made.agreed = true; }, drop() { all = all.filter(other => other !== made); } };
        },
        /** A list is asked for now. To be called when it is there: forgets what it knows, except what `stays`. */
        asking(): (stays?: (change: T) => boolean) => void {
            const known = new Set(all.filter(made => made.agreed));
            return (stays = () => false) => { all = all.filter(made => !known.has(made) || stays(made.change)); };
        },
        clear(): void { all = []; },
    };
}
