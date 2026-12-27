/**
 * A press answers at once: its result is on screen before the server hears of it, and goes away again when it did not happen.
 *
 *     answerFirst(JE).press({
 *         key: `watched:${id}`,
 *         state: true,
 *         show() { paint(true); return () => { paint(false); }; },
 *         send: () => JE.core.api.plugin(`/watched/${id}`, { method: 'POST', skipRetry: true }),
 *         failed: () => 'Not marked as watched.'   // from en.json
 *     });
 *
 * What may only be seen once the server has agreed (a guard or a hidden title going OFF) is drawn by `done`, not by `show`.
 * What cannot be undone asks its question before the press comes here. All scripts of the page share one copy, so two places
 * that change the same thing, a card and a dialog, wait for each other.
 */
import { escapeHtml } from './ui/escape-html';

/** A state that is compared with `===`. */
export type State = string | number | boolean | null;

export interface Press<T = unknown> {
    /** The one thing it changes, the same for everybody who changes it ('request:12'). Its presses are sent one after the other. */
    readonly key: string;
    /**
     * The state it gives, for what has one at a time (on or off, a number of stars). Of several quick presses only the last is
     * sent. Left out, each one is (a comment).
     */
    readonly state?: State;
    /** It is saved with what this user has chosen: signing out waits for it, and says so when it did not happen. */
    readonly own?: boolean;
    /**
     * Shows the result, now, and returns what takes it back. The page can have been drawn anew by then: change what the page is
     * drawn from and draw it, or look the element up again. `unconfirmed` says the new state in here already.
     */
    show(): () => void;
    /** Rejects when the server refused or did not answer; the caller's request has the time limit. */
    send(): Promise<T>;
    /** The server has it: forget what was read before. The person may have gone on: `unconfirmed` says what is on screen by now. */
    done?(answer: T): void;
    /**
     * It did not happen, and the screen says so already. Returns one plain sentence for the person (plain text), or null when it
     * was said another way; an empty one when nothing is lost, as a later press brings it along. When nobody knows whether it
     * happened, the sentence says that, and the truth is read again from here.
     */
    failed(error: unknown): string | null;
}

export interface AnswerFirst {
    press<T>(press: Press<T>): void;
    /**
     * The state on screen that the server has not confirmed; undefined when there is none. A list that is read meanwhile does not
     * know of it yet: put this over what it says.
     */
    unconfirmed(key: string): State | undefined;
    /** Whether something is still on its way, or a failure is being told: the page must not reload itself now. */
    busy(): boolean;
}

/**
 * `JE.stillSaving`: something of the user's own is being saved from now on, until what this returns is called, with the error if
 * it was given up. Signing out waits for all of it together, 5 seconds at most (features/settings/save.ts). `callOff` is called
 * when it waits no longer: what was not sent by then must not be sent any more. A press says it with `own`.
 */
export type StillSaving = (callOff?: () => void) => (error?: object) => void;

/** What this needs of `window.JellyfinEnhanced`. */
export interface AnswerFirstHost {
    stillSaving?: StillSaving | undefined;
    core?: object | undefined;
    session?: { checkNow?(reason: string): void; onUserChange?(name: string, callback: () => void): unknown } | undefined;
    toast?(html: string, duration?: number, options?: { failed?: boolean }): unknown;
}

/** How long a failure is shown: whoever pressed has gone on, and is not looking at this any more. */
const FAILURE_MS = 6000;

interface Entry { readonly press: Press; takeBack: () => void }

export function createAnswerFirst(
    say: (text: string) => void, report: (error: unknown) => void, stillSaving: (callOff: () => void) => ReturnType<StillSaving> | undefined = () => undefined
) {
    /** The presses on each thing, the first of which is being sent. */
    const lines = new Map<string, Entry[]>();
    /** Until when the last failure is read. */
    let told = 0;

    /** What a feature does with the outcome must not keep the presses behind it from being sent. */
    function attempt(step: () => void): void {
        try { step(); }
        catch (error) { report(error); }
    }
    const givesState = ({ press }: Entry): boolean => press.state !== undefined;
    /** Takes back `later` and what was shown before it, last thing first. */
    function both({ takeBack: later }: Entry, { takeBack: earlier }: Entry): () => void {
        return () => { attempt(later); attempt(earlier); };
    }

    /** Another user, or none: nothing of the one before is sent, shown or said any more. */
    function forget(): void { lines.clear(); told = 0; }

    async function send(key: string, line: Entry[]): Promise<void> {
        // The line is no longer the key's once somebody else is signed in: what is left of it is not their business.
        while (lines.get(key) === line) {
            const [entry] = line;
            if (!entry) { lines.delete(key); return; }
            const { press } = entry, saved = press.own ? stillSaving(forget) : undefined;
            try {
                const answer = await press.send();
                if (lines.get(key) !== line) return;
                line.shift();
                attempt(() => { press.done?.(answer); });
                saved?.();
            } catch (error) {
                if (lines.get(key) !== line) return;
                line.shift();
                const next = givesState(entry) && line.find(givesState);
                // The person wants something else by now. Should that fail too, the state before both comes back.
                if (next) { next.takeBack = both(next, entry); saved?.(); continue; }
                told = Date.now() + FAILURE_MS;
                attempt(entry.takeBack);
                attempt(() => {
                    const text = press.failed(error);
                    if (text !== '') saved?.(Object(error));
                    if (text) say(text);
                });
                saved?.();
            }
        }
    }

    return {
        press<T>(press: Press<T>): void {
            const running = lines.get(press.key), line = running ?? [];
            const before = line.filter(givesState).pop();
            // Pressed again: what it asks for is on screen and on its way.
            if (before && before.press.state === press.state) return;
            const entry: Entry = { press: press as Press, takeBack() { /* nothing is shown yet */ } };
            // In the line before it is drawn: what `show` draws with may ask `unconfirmed`.
            line.push(entry);
            lines.set(press.key, line);
            try { entry.takeBack = press.show(); }
            catch (error) {
                line.pop();
                if (!running) lines.delete(press.key);
                throw error;
            }
            // The last one was not sent yet: this one takes its place.
            if (givesState(entry) && before && before !== line[0] && before === line[line.length - 2]) {
                line.splice(-2, 1);
                entry.takeBack = both(entry, before);
                const sent = line.slice(0, -1).filter(givesState).pop();
                // Back to what is being sent already.
                if (sent && sent.press.state === press.state) { line.pop(); sent.takeBack = both(entry, sent); }
            }
            if (!running) void send(press.key, line);
        },
        unconfirmed: (key: string): State | undefined => lines.get(key)?.filter(givesState).pop()?.press.state,
        busy: (): boolean => lines.size > 0 || Date.now() < told,
        forget
    };
}

/** The page's own, made when somebody presses for the first time. */
export function answerFirst(JE: AnswerFirstHost): AnswerFirst {
    const core: { answerFirst?: AnswerFirst } = JE.core ??= {};
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
        text => { JE.toast?.(escapeHtml(text), FAILURE_MS, { failed: true }); },
        error => { console.error('🪼 Jellyfin Enhanced: after a press:', error); },
        callOff => JE.stillSaving?.(callOff)
    );
    JE.session?.onUserChange?.('answer-first', forget);
    return core.answerFirst = {
        ...rest,
        press(what) {
            // Somebody else can be signed in without a word of it: found out by the request, this press would be forgotten with theirs.
            JE.session?.checkNow?.('answer-first');
            press(what);
        }
    };
}
