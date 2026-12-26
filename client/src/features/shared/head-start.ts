/** How long an answer asked for ahead of time counts as just read. */
const FRESH_MS = 10_000;

/** A read a page may start before it is opened. */
export interface HeadStart<T> {
    /** The user is about to open the page: ask now. Asks once however often the pointer passes. */
    start(): void;
    /** The page opens: the answer already under way for this user, or a new read. It is handed out once. */
    take(): Promise<T>;
}

/** @param lease Taken when the read starts; says later whether the same user is still signed in. */
export function headStart<T>(lease: () => () => boolean, read: () => Promise<T>): HeadStart<T> {
    let ahead: { answer: Promise<T>; at: number; current: () => boolean } | null = null;
    /** What is under way may name what the Spoiler Guard hides from now on. One listener, there from a start until the next change. */
    let listening = false;
    const guardChanged = (): void => { listening = false; ahead = null; };
    const usable = (): Promise<T> | null => ahead && ahead.current() && Date.now() - ahead.at < FRESH_MS ? ahead.answer : null;
    return {
        start() {
            if (usable()) return;
            const mine = { answer: read(), at: Date.now(), current: lease() };
            ahead = mine;
            if (!listening) window.addEventListener('je:spoiler-state-changed', guardChanged, { once: true });
            listening = true;
            // A failed read is not handed to the page: it asks again and shows what it gets.
            mine.answer.catch(() => { if (ahead === mine) ahead = null; });
        },
        take() {
            const answer = usable();
            ahead = null;
            return answer ?? read();
        },
    };
}
