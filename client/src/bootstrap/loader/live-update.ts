/** Puts what the server says now in place of what the page started with, and tells the features (docs/rewrite/live.md). */
import type { BootstrapResponse } from '../../contracts/generated';
import type { createLiveFeatures, LiveChange, LiveDocument } from '../../core/live';
import type { KeptAnswers } from './kept-answers';
import type { JsonRecord, LoaderNamespace, UserConfigView } from '../../host/bootstrap-pages-host';

const DOCUMENTS = ['shortcuts', 'bookmark', 'elsewhere', 'hiddenContent'] as const satisfies readonly LiveDocument[];
/** Where an answer has them. */
const SOURCES = { shortcuts: 'Shortcuts', bookmark: 'BookmarkSnapshot', elsewhere: 'Elsewhere', hiddenContent: 'HiddenContent' } as const;
type Stored = Partial<Record<LiveDocument, unknown>>;

/** What another language or other words can come from. */
export type WordsChange = Pick<LiveChange, 'config' | 'settings' | 'user'>;

export interface LiveUpdateDependencies {
    JE: LoaderNamespace;
    features: ReturnType<typeof createLiveFeatures>;
    /** Put the configuration parts of an answer in place, in the objects features already hold. */
    applyConfig(answer: BootstrapResponse): void;
    readDocuments(answer: BootstrapResponse): UserConfigView;
    /** Load the interface's words again if they changed; says whether they did. */
    updateWords(change: WordsChange): Promise<boolean>;
    /** Tabs, component groups and features that the new values need and the page does not have yet. */
    startNew(): Promise<void>;
    /** What Jellyfin itself keeps of the server's answers. */
    kept: Pick<KeptAnswers, 'started' | 'changed'>;
}

interface Held { config: JsonRecord; settings: JsonRecord; documents: JsonRecord; answers: string }

const text = (value: unknown): string => JSON.stringify(value) ?? 'undefined';
/** A list of thousands of hidden titles is looked through, not written out twice to be compared. */
function isSame(left: unknown, right: unknown): boolean {
    if (Object.is(left, right)) return true;
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
    const a = left as JsonRecord, b = right as JsonRecord, keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => key in b && isSame(a[key], b[key]));
}
function changedKeys(before: JsonRecord, now: JsonRecord): Set<string> {
    const changed = new Set<string>();
    for (const key of new Set([...Object.keys(before), ...Object.keys(now)])) if (key === 'hiddenContent' ? !isSame(before[key], now[key]) : text(before[key]) !== text(now[key])) changed.add(key);
    return changed;
}
/** Make `target` hold what `source` does: the object stays, because features hold it. */
function replaceContent(target: JsonRecord, source: JsonRecord): void {
    for (const key of Object.keys(target)) if (!(key in source)) delete target[key];
    Object.assign(target, source);
}

export function createLiveUpdate({ JE, features, applyConfig, readDocuments, updateWords, startNew, kept }: LiveUpdateDependencies) {
    let answers = '';
    /** The documents as the server last had them. */
    let stored: Stored = {};
    /** Those the last answer did not have. */
    let unread: ReadonlySet<LiveDocument> = new Set(DOCUMENTS);
    let left: Held | null = null;

    const settings = (): JsonRecord => JE.currentSettings ?? {};
    /** The documents as the page has them; those a feature keeps itself, as the server last had them. */
    const documentsHere = (): JsonRecord => ({ ...stored, ...Object.fromEntries(DOCUMENTS.filter(name => !features.owns(name)).map(name => [name, JE.userConfig?.[name]])) });
    const hold = (): Held => ({ config: { ...JE.pluginConfig }, settings: { ...settings() }, answers, documents: documentsHere() });

    function remember(answer: BootstrapResponse | null, documents: UserConfigView | null = JE.userConfig, read: readonly (typeof DOCUMENTS)[number][] = DOCUMENTS): void {
        answers = answer?.Live.Answers ?? '';
        stored = { ...stored, spoilerGuard: answer?.Prefetched?.SpoilerBlurSeries };
        unread = new Set(answer ? DOCUMENTS.filter(name => !answer.UserSettings[SOURCES[name]]) : DOCUMENTS);
        // Copies: features change the objects they are given. (Hidden Content makes new ones, and its list can be long.)
        for (const name of read) stored[name] = name === 'hiddenContent' ? documents?.[name] : structuredClone(documents?.[name]);
    }

    const announce = (before: Held, user: boolean): Promise<void> => tell({
        config: changedKeys(before.config, JE.pluginConfig), settings: changedKeys(before.settings, settings()), user, answers: before.answers !== answers, stored,
        documents: changedKeys(before.documents, documentsHere()) as Set<LiveDocument>
    });
    async function tell(change: Omit<LiveChange, 'words'>): Promise<void> {
        const { config, settings: changed, user } = change;
        if (!config.size && !changed.size && !change.documents.size && !change.answers && !user) return;
        const told = (words: boolean): LiveChange => ({ ...change, words });
        if (change.answers || config.size) JE.core.api?.manager.clearCache();
        // Privacy in this very task: nothing is painted between the new values and what they hide.
        features.announce(told(false), true);
        const words = await updateWords(change);
        await startNew();
        features.announce(told(words), false);
    }

    return {
        remember,
        /** Whether the page was given this document with the last answer. */
        has: (document: LiveDocument): boolean => !unread.has(document),
        /** A feature has stored its document itself. */
        wrote(document: LiveDocument, written: unknown): void { stored = { ...stored, [document]: written }; },
        /** The user leaves: what the next one's page is compared with. Before anything of theirs is taken away. */
        leaving(): void { left ??= hold(); },
        /** Settings somebody else put in place here: a save that met what another device saved. */
        changed: (settings: ReadonlySet<string>): Promise<void> => tell({ config: new Set(), settings, documents: new Set(), stored, answers: false, user: false }),
        /** After a switch: the new user's configuration and documents are in place. */
        async arrived(answer: BootstrapResponse | null): Promise<void> {
            const before = left ?? hold();
            left = null;
            remember(answer);
            if (answer) kept.started(answer);
            await announce(before, true);
        },
        /** Everything the answer holds, for the same user. */
        async take(answer: BootstrapResponse): Promise<void> {
            const before = hold();
            applyConfig(answer);
            const documents = readDocuments(answer);
            const mine = JE.userConfig;
            // One that the server could not read this time is not gone: the page keeps what it has of it.
            const read = DOCUMENTS.filter(name => answer.UserSettings[SOURCES[name]]), marked = mine.bookmarkRevision;
            for (const name of read) if (!features.owns(name)) mine[name] = documents[name];
            if (read.includes('bookmark') && !features.owns('bookmark')) {
                mine.bookmarkRevision = documents.bookmarkRevision ?? null;
                if (documents.bookmarkBinding) mine.bookmarkBinding = documents.bookmarkBinding;
            }
            remember(answer, documents, read);
            // Under what somebody is changing here right now: that is saved in a moment.
            const { settings, settingsRevision } = documents;
            JE.adoptSettings?.(settingsRevision ? { settings, settingsRevision } : undefined);
            // It adds to what is there: a shortcut that is gone has to go first.
            replaceContent(JE.state.activeShortcuts as JsonRecord, {});
            JE.initializeShortcuts();
            const told = announce(before, false);
            // The features for privacy have hidden what is on the page; now what Jellyfin would bring back.
            kept.changed(answer);
            // Another device saved bookmarks: whoever shows them draws them anew.
            if (mine.bookmarkRevision !== marked) document.dispatchEvent(new CustomEvent('je-bookmarks-updated', { detail: { reason: 'elsewhere' } }));
            await told;
        }
    };
}
