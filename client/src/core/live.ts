/**
 * How features take over a change while their page is open (docs/rewrite/live.md). The loader learns that something
 * changed, puts the new configuration, settings and documents in place, and then tells the features concerned.
 */

/** A user's documents besides the settings. */
export type LiveDocument = 'shortcuts' | 'bookmark' | 'elsewhere' | 'hiddenContent' | 'spoilerGuard';

/** What is different now, as far as the feature declared it. The new values are already in JE.pluginConfig and JE.currentSettings. */
export interface LiveChange {
    /** Names of JE.pluginConfig whose value changed. */
    readonly config: ReadonlySet<string>;
    /** Names of JE.currentSettings whose value changed, by the user or by an administrator's default they follow. */
    readonly settings: ReadonlySet<string>;
    readonly documents: ReadonlySet<LiveDocument>;
    /**
     * The documents as the server has them. One that a feature declares is that feature's to take over, under what the user
     * changed here and is not saved yet; any other is in JE.userConfig already.
     */
    readonly stored: Readonly<Partial<Record<LiveDocument, unknown>>>;
    /** A setting pages are not told changed: what the server answered before may be different now. */
    readonly answers: boolean;
    /** The interface's words changed (another language, or new translations). */
    readonly words: boolean;
    /** Another user is signed in here. */
    readonly user: boolean;
}

export interface LiveFeature {
    /** Unique; declaring it again replaces it. */
    readonly name: string;
    /** The settings it follows, by name; `Calendar*` stands for every name that begins so. */
    readonly config?: readonly string[];
    readonly settings?: readonly string[];
    readonly documents?: readonly LiveDocument[];
    /** It shows something the server worked out: see LiveChange.answers. */
    readonly answers?: boolean;
    readonly words?: boolean;
    /** Privacy: before every other feature, in the same task in which the new values are put in place. */
    readonly first?: boolean;
    /** Whether somebody is in the middle of what `apply` would take away. It then waits (createLiveFeatures `retry`). */
    busy?(change: LiveChange): boolean;
    /** Make the open page what a fresh one would be. Runs only for changes that concern the feature. */
    apply(change: LiveChange): void;
}

/**
 * Takes what undoes one thing a feature set up: a function, or a handle with `disconnect` or `teardown` (anything else is
 * ignored, so what a helper returned can be passed on as it is). They run in reverse order as the feature stops.
 */
export type Undo = (undo: unknown) => void;

export interface SwitchedFeature extends Omit<LiveFeature, 'apply'> {
    enabled(): boolean;
    /**
     * Set the feature up. Everything that outlives this call goes to `undo`: observers, listeners, timers, what is on the
     * page. It may return how what is shown is brought up to date while the feature stays on, without being taken away
     * first; a feature that returns nothing stops and starts.
     */
    start(undo: Undo): ((change: LiveChange) => void) | void;
}

/** What a page showed for a question before, and when the server said it. */
export interface LastAnswer { readonly value: unknown; readonly at: number }
/**
 * What pages showed last, kept in the browser between two page loads: for the first frame, until the answer asked for at
 * the same time is there. Only whole answers go in: never one that is older than now itself, or lacks what a service did
 * not say. Questions begin with the page's name.
 */
export interface KnownAnswers {
    /** The answer kept for this question, for the same user under the same rules. `within`: how old it may be, in ms. */
    last(question: string, within?: number): LastAnswer | undefined;
    /** Called as the question is asked: returns what keeps its answer, unless the user or the rules changed meanwhile. */
    asks(question: string): (value: unknown) => void;
    /** What the user did made the answers wrong whose question begins like this, or the server refused one. */
    forget(beginning: string): void;
    /** Has the browser read; undefined once that is done and `last` knows. The loader waits for it before a page is drawn (group-triggers.ts). */
    readonly ready: Promise<void> | undefined;
}
/** As long as the server shows an answer of before (SharedReads.ShownNextDay). */
export const KEEP_MS = 36 * 3_600_000;
/** The browser's store of them, and by the same name the note in localStorage that says there is one: whose it is, when it was last written, and what is to be forgotten of it, a line each. */
export const PAGES = 'JE_pages';
/** Whose answers count now. Another one takes its place when the user, their rights or a setting change (bootstrap/loader/kept-note.ts). */
export interface KeptPages {
    /** The server's mark of the user and of what decides what they may see (`Live.Kept`); empty: nothing is shown early and nothing is kept. */
    readonly owner: string;
    /** What the server said before this (ms) does not outlast a failure: the user may see something else since. */
    readonly since: number;
    /** What there is, once one of the pages has asked for it (`keptPages`, kept-pages.ts). */
    known?: KnownAnswers;
}

export interface OwnSave {
    readonly document: LiveDocument;
    readonly written: unknown;
    /** What the answer to the save carried in X-JE-Live; null when it cannot be read. */
    readonly stamp: string | null;
    /** It takes titles away and brings none back: the page has hidden their cards, so nothing on it has to be drawn again. */
    readonly onlyHides: boolean;
}

/** `JE.live`, as features see it. */
export interface Live {
    /** Declare a feature; returns what takes it back. */
    feature(feature: LiveFeature): () => void;
    /** Declare one that starts and stops (features/shared/live-feature.ts); returns its start. */
    switched(feature: SwitchedFeature): () => void;
    /** Wrap every save of the user's own data: what the server says meanwhile is older than what is here. */
    wrote<T>(save: Promise<T>): Promise<T>;
    /**
     * Whether the server still has this document as the page was last given it. Asks for a few bytes; false when that cannot
     * be said. For a save that writes a whole document and would else have to read it first.
     */
    unchanged(document: LiveDocument): Promise<boolean>;
    /** The stamp of what the page shows, for a save after `unchanged` was true. (On a page that started without one the server refuses it.) */
    stamp(): string | null;
    /**
     * A save has written this document, as the page shows it already. Call it before the promise given to `wrote` settles.
     * When it was the only change since, the page asks for nothing because of it.
     */
    saved(save: OwnSave): void;
    /**
     * The same for the user's settings, with the stamp the answer to the save carried: whether the server has them now as
     * they were sent and nothing else changed. Else the page fetches them; the stamp of a save that the server put right
     * is one further on.
     */
    savedSettings(stamp: string | null): boolean;
    /**
     * These settings of the user have another value now, put in place outside the loader: tell the features that follow them.
     * Resolves when they have been told; with `displayLanguage`, that is once the words of the language are there.
     */
    changed(settings: ReadonlySet<string>): Promise<void>;
    /** The stamp an answer of the plugin carried. */
    seen(stamp: string | null): void;
    /**
     * Have the open details page of Jellyfin ask for its item and draw it again, in place. For the feature that knows this
     * title to be concerned; everything else that Jellyfin keeps is asked for again without a word (kept-answers.ts).
     * `concerned`: only these of the details pages, the ones Back can bring again among them, each once it is shown.
     */
    redrawDetails(concerned?: (page: HTMLElement) => boolean): void;
    kept: KeptPages;
}

/** The user changes what decides which titles pages may name: nothing of before is shown until the server has said what counts now. */
export function doubtKept(live: Live | undefined): void {
    if (live) live.kept = { owner: '', since: Infinity };
}
/** What the user did made answers of pages wrong that may not have been opened yet: noted for the first that is. */
export function forgetKept(live: Live | undefined, beginning: string): void {
    if (live?.kept.known) { live.kept.known.forget(beginning); return; }
    try {
        const note = localStorage.getItem(PAGES);
        if (note && !note.split('\n').includes(beginning, 2)) localStorage.setItem(PAGES, `${note}\n${beginning}`);
    } catch { /* what cannot be noted is corrected as the page opens */ }
}

const listed = (wanted: readonly string[] | undefined, changed: ReadonlySet<string>): ReadonlySet<string> => new Set(wanted
    && [...changed].filter(key => wanted.some(name => name.endsWith('*') ? key.startsWith(name.slice(0, -1)) : key === name)));

/** The part of a change that concerns a feature; null when nothing does. */
export function concerning(feature: LiveFeature, change: LiveChange): LiveChange | null {
    const config = listed(feature.config, change.config), settings = listed(feature.settings, change.settings);
    const documents = listed(feature.documents, change.documents) as ReadonlySet<LiveDocument>;
    const answers = !!feature.answers && change.answers, words = !!feature.words && change.words;
    return config.size || settings.size || documents.size || answers || words ? { ...change, config, settings, documents, answers, words } : null;
}

const both = <T>(left: ReadonlySet<T>, right: ReadonlySet<T>): ReadonlySet<T> => new Set([...left, ...right]);
const together = (a: LiveChange, b: LiveChange): LiveChange => ({
    config: both(a.config, b.config), settings: both(a.settings, b.settings), documents: both(a.documents, b.documents), stored: { ...a.stored, ...b.stored },
    answers: a.answers || b.answers, words: a.words || b.words, user: a.user || b.user
});

export function createLiveFeatures(report: (name: string, error: unknown) => void) {
    const features = new Map<string, LiveFeature & { on?(): boolean }>();
    const waiting = new Map<string, LiveChange>();
    /** Declared or started since the latest change was put in place: they began with its values. */
    let begun = new Set<string>();

    function tell(feature: LiveFeature, change: LiveChange): void {
        const earlier = waiting.get(feature.name);
        const all = earlier ? together(earlier, change) : change;
        try {
            if (feature.busy?.(all)) { waiting.set(feature.name, all); return; }
            waiting.delete(feature.name);
            feature.apply(all);
        } catch (error) { report(feature.name, error); }
    }

    function declare(feature: LiveFeature & { on?(): boolean }): () => void {
        features.set(feature.name, feature);
        begun.add(feature.name);
        return () => {
            if (features.get(feature.name) !== feature) return;
            features.delete(feature.name);
            waiting.delete(feature.name);
        };
    }

    function undoOne(undo: unknown): void {
        if (typeof undo === 'function') { undo(); return; }
        if (!undo || typeof undo !== 'object') return;
        if ('disconnect' in undo && typeof undo.disconnect === 'function') undo.disconnect();
        else if ('teardown' in undo && typeof undo.teardown === 'function') undo.teardown();
    }

    return {
        feature: declare,
        switched(feature: SwitchedFeature): () => void {
            let running: unknown[] | null = null;
            let refresh: ((change: LiveChange) => void) | void;
            const stop = (): void => {
                const undo = running?.reverse() ?? [];
                running = null;
                refresh = undefined;
                for (const each of undo) {
                    try { undoOne(each); }
                    catch (error) { report(feature.name, error); }
                }
            };
            const start = (): void => {
                if (running || !feature.enabled()) return;
                begun.add(feature.name);
                const mine: unknown[] = running = [];
                try { refresh = feature.start(undo => { mine.push(undo); }); }
                catch (error) { stop(); throw error; }
            };
            declare({
                ...feature,
                on: () => running !== null,
                apply(change) {
                    if (running && refresh && feature.enabled()) { refresh(change); return; }
                    stop();
                    start();
                }
            });
            return start;
        },
        /** Whether a feature takes this document over itself. One that is off does not: it starts with what is in JE.userConfig. */
        owns: (document: LiveDocument): boolean => [...features.values()].some(feature => feature.documents?.includes(document) && feature.on?.() !== false),
        /**
         * Tell the features concerned: those for privacy (`first`) or the others, each in the order they were declared. What
         * the change itself brought to the page in between (a group it needs, a feature it switched on) has nothing to take over.
         */
        announce(change: LiveChange, first: boolean): void {
            if (first) begun = new Set();
            for (const feature of [...features.values()]) {
                const part = !!feature.first === first && (change.words || !begun.has(feature.name)) ? concerning(feature, change) : null;
                if (part) tell(feature, part);
            }
        },
        /** Ask those that were busy again. */
        retry(): void {
            for (const [name, change] of [...waiting]) {
                const feature = features.get(name);
                if (feature) tell(feature, change);
            }
        },
        waiting: (): number => waiting.size
    };
}
