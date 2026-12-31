/**
 * What jellyfin-web 12 keeps of the server's answers, and what draws them. Nothing here is an interface Jellyfin promises:
 * each part is looked for when it is needed, and where one is missing the page stays as it would be without JE.
 */
import { isRecord } from '../bootstrap/loader/keys';

/** A query of TanStack Query, which jellyfin-web asks the server with. It keeps answers for a day, over a restart too (IndexedDB). */
export interface KeptQuery {
    readonly queryKey: readonly unknown[];
    readonly state: { readonly data?: unknown; readonly status?: string; readonly fetchStatus?: string };
    /** The request under way. */
    readonly promise?: Promise<unknown>;
    /** Whether something on the page shows it. */
    isActive(): boolean;
    /** Puts these parts of its state in place and says that it changed. */
    setState?(change: object): void;
}
type Pick = { predicate(query: KeptQuery): boolean };
export interface QueryClient {
    getQueryCache(): { getAll(): KeptQuery[]; find?(which: { queryKey: readonly unknown[] }): KeptQuery | undefined; subscribe(listener: (event: { type?: string; query?: KeptQuery }) => void): () => void };
    getQueryData(key: readonly unknown[]): unknown;
    setQueryData(key: readonly unknown[], data: unknown): unknown;
    removeQueries(which: Pick): void;
    refetchQueries(which: Pick): Promise<unknown>;
}

const isClient = (value: unknown): value is QueryClient => isRecord(value)
    && ['getQueryCache', 'getQueryData', 'setQueryData', 'removeQueries', 'refetchQueries'].every(name => typeof value[name] === 'function');

interface Fiber { memoizedProps?: { client?: unknown } | null; child?: Fiber | null }
/** jellyfin-web's one client: the first providers of its React tree are given it. */
export function queryClient(): QueryClient | null {
    const root = document.getElementById('reactRoot') as (HTMLElement & Record<string, Fiber | null | undefined>) | null;
    const key = root && Object.keys(root).find(name => name.startsWith('__reactContainer$'));
    let fiber = key ? root[key] : null;
    for (let steps = 0; fiber && steps < 30; fiber = fiber.child, steps++) {
        const client = fiber.memoizedProps?.client;
        if (isClient(client)) return client;
    }
    return null;
}

/** Jellyfin's own word for "ask for this user's items again"; its lists on the page follow it. */
export function sayRefreshNeeded(): void {
    (window as Window & { Events?: { trigger?(target: object, name: string): void } }).Events?.trigger?.(document, 'REFRESH_NEEDED');
}

/** jellyfin-web's client, as its `UserSettings` saves with it: all settings of one user in one object. */
export interface SettingsClient { updateDisplayPreferences?(this: SettingsClient, id: string, settings: unknown, userId: string, client: string, ...rest: unknown[]): unknown }
const storing = new WeakSet<SettingsClient>();
/**
 * jellyfin-web writes a setting somebody changes into the object it was handed last. That is the answer it keeps, or, once the server was
 * asked again, one beside it; and it tells nobody. So a reload brought the old setting back, and the next one saved then sent that to the
 * server. With each save the kept answer of the same user, name and app becomes what is sent, as old as it was, and Jellyfin copies it
 * into the browser's store. Not while that answer is on its way or did not come: Jellyfin may still hold the settings of the user before.
 */
export function storeSavedSettings(api: SettingsClient | undefined): void {
    const save = api?.updateDisplayPreferences;
    if (!api || !save || storing.has(api)) return;
    storing.add(api);
    api.updateDisplayPreferences = function(id, settings, userId, client, ...rest) {
        let kept: KeptQuery | undefined;
        try {
            kept = queryClient()?.getQueryCache().find?.({ queryKey: ['User', userId, 'DisplayPreferences', id, client] });
            if (kept?.state.data && kept.state.status === 'success' && kept.state.fetchStatus === 'idle') kept.setState?.({ data: settings });
        } catch (error) { console.warn('🪼 Jellyfin Enhanced: a reload may bring back what this Jellyfin setting was before:', error); }
        const saved = save.call(this, id, settings, userId, client, ...rest);
        // Refused, or it did not arrive: the next page asks the server what it has.
        Promise.resolve(saved).catch(() => { kept?.setState?.({ isInvalidated: true }); });
        return saved;
    };
}

/** A row or list of Jellyfin's older pages (`emby-itemscontainer`): it asks and draws by itself. */
export interface ItemRow extends HTMLElement {
    fetchData: () => Promise<unknown>;
    refreshItems(): Promise<unknown>;
    paused?: boolean;
    /** To ask as soon as it is shown again. */
    needsRefresh?: boolean;
    /**
     * What Jellyfin does once a row is drawn. Only its list of films in the old layout has it (`movies.js`): it ends what `fetchData` began there (the loading
     * circle, and a mark that holds back the buttons for the next and the previous page), and takes the page to its top.
     */
    afterRefresh?(answer: unknown): void;
}
export const itemRows = (): ItemRow[] => [...document.querySelectorAll<HTMLElement & Partial<ItemRow>>('.itemsContainer')]
    .filter((row): row is ItemRow => typeof row.fetchData === 'function' && typeof row.refreshItems === 'function');

type DrawingRow = HTMLElement & { fetchData?: unknown; getItemsHtml?: unknown };
/** The rows still without anything in them, and whether the server has answered them. */
const answers = new WeakMap<DrawingRow, { came: boolean }>();
/**
 * Watch the rows of the page for their answers, from when they are there: Home draws its rows one by one, each when its answer has come. One with
 * nothing in it changes nothing on the page, so `onAnswer` is told of each. To be called whenever something was added.
 */
export function watchRows(pages: Element, onAnswer: () => void): void {
    for (const row of pages.querySelectorAll<DrawingRow>('.itemsContainer')) {
        const draw = row.getItemsHtml;
        if (row.childElementCount || answers.has(row) || typeof row.fetchData !== 'function' || typeof draw !== 'function') continue;
        const answer = { came: false };
        answers.set(row, answer);
        // Jellyfin has the row's answer made into its cards by this, also one without any.
        row.getItemsHtml = (...items: unknown[]): unknown => {
            row.getItemsHtml = draw;
            answer.came = true;
            onAnswer();
            return Reflect.apply(draw, row, items);
        };
    }
}

/** Whether a watched row on the screen, or above one that is, still waits for the server's answer. To be called in a frame, before that is drawn. */
export function awaitsRows(pages: Element): boolean {
    for (const row of pages.querySelectorAll<DrawingRow>('.itemsContainer')) {
        if (!row.childElementCount) {
            if (answers.get(row)?.came === false) return true;
            continue;
        }
        const { bottom, height } = row.getBoundingClientRect();
        if (height > 0 && bottom >= innerHeight) break; // The rows after it are below the screen.
    }
    return false;
}

/** Has a row draw an answer it would have asked for itself, also while its page is not shown. */
export function drawRow(row: ItemRow, answer: unknown): Promise<unknown> {
    const { fetchData, paused } = row;
    row.fetchData = () => Promise.resolve(answer);
    row.paused = false;
    try { return row.refreshItems(); }
    finally { row.fetchData = fetchData; if (paused !== undefined) row.paused = paused; }
}

/** The details pages Jellyfin keeps: the one shown, and those that Back can bring again as they were. */
export const detailsViews = (shown: boolean): HTMLElement[] =>
    [...document.querySelectorAll<HTMLElement>('#itemDetailPage')].filter(view => view.classList.contains('hide') !== shown);

/** Sends a view the events of a fresh show: its controller asks for the item again and draws it. They do not bubble: no theme music, no router. */
export function showFresh(view: HTMLElement): void {
    const params = Object.fromEntries(new URLSearchParams(window.location.hash.split('?')[1] ?? ''));
    const detail = { type: view.getAttribute('data-type'), isRestored: false, params };
    for (const type of ['viewbeforehide', 'viewshow']) view.dispatchEvent(new CustomEvent(type, { detail }));
}
