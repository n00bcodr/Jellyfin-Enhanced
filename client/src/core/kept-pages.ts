/**
 * What JE's own pages showed last, kept in this browser between two page loads (docs/rewrite/live.md). A page that opens
 * draws it in its first frame and is corrected by the answer it asks for at the same time. It comes with the pages; whose it
 * is, and deleting it once that is over, is the loader's (bootstrap/loader/kept-note.ts), which every page load has. Where the
 * browser keeps nothing (a private window), pages wait as they do on a first visit.
 */
import { KEEP_MS, PAGES, type KeptPages, type KnownAnswers, type Live } from './live';

/** Characters of one answer and of all of them. A longer one is not kept. */
const MOST_OF_ONE = 300_000, MOST_OF_ALL = 1_200_000;
const MOST = 40;
/** A list that is read again and again is not written each time. */
const WRITE_MS = 30_000;
/** A page does not wait longer than this for the browser's store. (Its frame is up meanwhile, and a busy phone needs its time.) */
const PATIENCE_MS = 1000;

/** Seerr tells an administrator the servers' own addresses and folders and people's e-mail addresses: none of it is written down. */
const INTERNAL = /^(?:path|\w*folder|\w*token|apiKey|profileName|settings|executionError|requestsError)$/i, ADDRESS = /:\/\/|\S@\S+\.\S/, PICTURE = /^(?:poster|backdrop)Url$/;
const writable = (key: string, value: unknown): unknown =>
    INTERNAL.test(key) || (typeof value === 'string' && (PICTURE.test(key) ? !value.startsWith('https://') : ADDRESS.test(value))) ? undefined : value;

interface Entry { question: string; owner: string; at: number; text: string }
const isEntry = (value: unknown): value is Entry => typeof value === 'object' && value !== null
    && typeof (value as Entry).question === 'string' && typeof (value as Entry).owner === 'string' && typeof (value as Entry).at === 'number' && typeof (value as Entry).text === 'string';

/** The note: whose the store is, when it was last written, and which answers are to be forgotten. */
function noted(): { whose: string; forgotten: string[] } {
    try {
        const [whose = '', , ...forgotten] = localStorage.getItem(PAGES)?.split('\n') ?? [];
        return { whose, forgotten };
    } catch { return { whose: '', forgotten: [] }; }
}

/** What is kept for `kept.owner`. Once another one has taken the place of `kept` it neither shows nor keeps anything. */
function createKnown(live: Live, { owner }: KeptPages): KnownAnswers {
    /** By question, the oldest first. */
    const entries = new Map<string, Entry>();
    const unwritten = new Set<string>();
    /** What the store has. */
    const written = new Set<string>();
    /** Moves when answers under way are not to be kept any more. */
    let turn = 0;
    /** What the store has of these is not to be shown: forgotten while it was being read. */
    const stale: string[] = [];
    /** Another tab has emptied the store, there is no room for the note, or the browser has no store at all: nothing is put back. */
    let over = !owner || !window.indexedDB;
    let opened = false;
    let timer: ReturnType<typeof setTimeout> | undefined, database: Promise<IDBDatabase> | undefined, ready: Promise<void> | undefined;
    const counts = (): boolean => !over && live.kept.known === known;

    /** Runs over the store, after everything asked of it before. A browser that refuses keeps nothing. */
    const use = (mode: IDBTransactionMode, work: (store: IDBObjectStore) => void): Promise<void> => (database ??= new Promise<IDBDatabase>((resolve, reject) => {
        const request = window.indexedDB.open(PAGES, 1);
        request.onupgradeneeded = () => { request.result.createObjectStore('answers', { keyPath: 'question' }); };
        request.onsuccess = () => {
            // Whoever deletes it is not kept waiting by this page.
            request.result.onversionchange = () => { database = undefined; request.result.close(); };
            resolve(request.result);
        };
        request.onerror = () => { reject(request.error!); };
    })).then(db => new Promise<void>((resolve, reject) => {
        const transaction = db.transaction('answers', mode);
        work(transaction.objectStore('answers'));
        transaction.oncomplete = () => { resolve(); };
        transaction.onabort = () => { reject(transaction.error!); };
    })).catch((error: unknown) => {
        database = undefined;
        console.debug('🪼 Jellyfin Enhanced: This browser does not keep what pages showed:', error);
    });
    /** Writes the note, which comes first: whatever is in the store has one, or nobody would delete it. */
    function note(forgotten: readonly string[] = []): void {
        try { localStorage.setItem(PAGES, [owner, Date.now(), ...forgotten].join('\n')); } catch { over = true; }
    }
    const startingWith = (beginning: string): IDBKeyRange => window.IDBKeyRange.bound(beginning, `${beginning}\uffff`);
    /** Another tab has asked for these to be forgotten, or this one while the store was being read. */
    function heed(forgotten: readonly string[]): void {
        for (const beginning of forgotten) for (const question of [...entries.keys()]) if (question.startsWith(beginning)) {
            entries.delete(question);
            unwritten.add(question);
        }
    }

    function write(): void {
        clearTimeout(timer);
        timer = undefined;
        if (!unwritten.size || !counts()) return;
        const { whose, forgotten } = noted();
        if (whose !== owner) over = true;
        else { heed(forgotten); note(); }
        if (over) { entries.clear(); return; }
        const questions = [...unwritten], held = questions.map(question => entries.get(question));
        unwritten.clear();
        void use('readwrite', store => {
            questions.forEach((question, index) => {
                const entry = held[index];
                if (entry) store.put(entry); else store.delete(question);
            });
        });
        questions.forEach((question, index) => { if (held[index]) written.add(question); else written.delete(question); });
    }
    /** An answer that is new to the store is written soon, one that replaces another with the next ones. */
    function plan(): void {
        const soon = [...unwritten].some(question => !written.has(question));
        if (timer !== undefined && !soon) return;
        clearTimeout(timer);
        timer = setTimeout(write, soon ? 500 : WRITE_MS);
    }
    function keep(question: string, value: unknown): void {
        const text = JSON.stringify(value, writable), before = entries.get(question);
        entries.delete(question);
        if (text.length <= MOST_OF_ONE) entries.set(question, { question, owner, at: Date.now(), text });
        let size = [...entries.values()].reduce((sum, entry) => sum + entry.text.length, 0);
        for (const [oldest, entry] of entries) {
            if (entries.size <= MOST && size <= MOST_OF_ALL) break;
            entries.delete(oldest);
            unwritten.add(oldest);
            size -= entry.text.length;
        }
        // That it was said again is only written when the page is left.
        unwritten.add(question);
        if (before?.text !== text) plan();
    }

    /** What the browser has joins what this page load kept meanwhile. */
    function join(found: readonly unknown[]): void {
        const isKept = (entry: unknown): entry is Entry => isEntry(entry) && entry.owner === owner && entry.at <= Date.now() && Date.now() - entry.at < KEEP_MS;
        const newer = [...entries.values()];
        entries.clear();
        for (const entry of found.filter(isKept).sort((a, b) => a.at - b.at)) entries.set(entry.question, entry);
        heed(stale);
        for (const entry of newer) { entries.delete(entry.question); entries.set(entry.question, entry); }
        // Too old, or left behind by another tab: deleted with the next write.
        for (const value of found) if (isEntry(value)) { written.add(value.question); if (!entries.has(value.question)) unwritten.add(value.question); }
        if (unwritten.size) plan();
    }
    /** The first who asks has the browser read, or the first quiet moment does: see the end. */
    function open(): void {
        if (opened || !counts()) return;
        opened = true;
        document.addEventListener('visibilitychange', left);
        const { whose, forgotten } = noted();
        note(whose === owner ? forgotten : []);
        if (over) return;
        // What has no note, or another's, is nobody's: a tab was closed while it wrote.
        if (whose !== owner) { window.indexedDB.deleteDatabase(PAGES); return; }
        const reading = use(forgotten.length ? 'readwrite' : 'readonly', store => {
            for (const beginning of forgotten) store.delete(startingWith(beginning));
            const all = store.getAll();
            all.onsuccess = () => { if (counts()) join(all.result); };
        }).then(() => {
            // Only now, or a tab that is closed meanwhile would leave them to be shown.
            const now = noted();
            if (forgotten.length && counts() && now.whose === owner) note(now.forgotten.filter(beginning => !forgotten.includes(beginning)));
        });
        ready = Promise.race([reading, new Promise<void>(resolve => { setTimeout(resolve, PATIENCE_MS); })]).then(() => { ready = undefined; });
    }

    /** The page is left, or may be: a page that is out of sight holds the store open for nobody. */
    function left(): void {
        if (live.kept.known !== known) document.removeEventListener('visibilitychange', left);
        if (document.visibilityState !== 'hidden') return;
        write();
        void database?.then(db => { db.close(); }).catch(() => { /* it did not open */ });
        database = undefined;
    }

    const known: KnownAnswers = {
        get ready() { open(); return ready; },
        last(question, within = KEEP_MS) {
            open();
            const entry = counts() ? entries.get(question) : undefined;
            if (!entry || Date.now() - entry.at >= Math.min(within, KEEP_MS)) return undefined;
            return { value: JSON.parse(entry.text) as unknown, at: entry.at };
        },
        asks(question) {
            open();
            const asked = turn;
            return value => { if (asked === turn && counts()) keep(question, value); };
        },
        forget(beginning) {
            turn++;
            stale.push(beginning);
            for (const question of [...entries.keys(), ...written]) if (question.startsWith(beginning)) { entries.delete(question); written.delete(question); }
            if (!counts() || noted().whose !== owner) return;
            void use('readwrite', store => { store.delete(startingWith(beginning)); });
        }
    };
    // Plugin Pages has the code of pages in every page load, long before one is opened: by then this is read, too, where there is something.
    if (noted().whose === owner) (window.requestIdleCallback ?? setTimeout)(open);
    return known;
}

/**
 * What pages showed last, for the user of now: asked for each time, because another store takes the place of this one with the
 * user, their rights or a setting. The code of each page that keeps something calls it as it loads, too: the loader has the
 * page drawn once the browser has been read (`ready`).
 */
export function keptPages(live: Live | undefined): KnownAnswers | undefined {
    return live && (live.kept.known ??= createKnown(live, live.kept));
}
