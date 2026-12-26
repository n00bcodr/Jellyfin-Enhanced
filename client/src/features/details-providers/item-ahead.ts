/**
 * An item's page, asked for ahead of its parts: one request for what JE knows about the item (item-page/{id}) and one for
 * the item itself, sent when the address changes to its page, or sooner, when the user points at a link to it. The parts
 * ask as if they were alone; core's API hands them the answer from here (manager.usePrepared), and what is not in it
 * goes to the part's own route: what the server says it does not know (an outside service has to be asked) as soon as the
 * page is opened, and not once it is drawn. Jellyfin's page takes the item from here too, instead of asking for it again.
 *
 * Kept: MAX_ITEMS items for LIFE_MS, enough from pointing at a link to its page, every answer for one taker, so whatever
 * is asked again is asked anew. Dropped when the user changes, when a guard changes, after playing something, and when
 * the user presses anything but a link (a card's watched or favourite button changes the item).
 */
import { api, bridge, currentUserId, detailsContext } from './host';
import type { DetailsApiClient, DetailsFeatures, ItemAheadBridge } from './host';
import { hashItemId, sessionLease, visibleDetailPage } from './page';
import { field, isRecord, str, stringList } from './wire';

const JE = bridge<ItemAheadBridge>('Item pages');
const internal: DetailsFeatures = detailsContext(JE).own.features ??= {};

const MAX_ITEMS = 4;
const LIFE_MS = 10_000;
/** At most this many items are asked for at once by pointing at links: the pointer can cross a row of cards. */
const MAX_POINTED = 2;
/** How long a pointer rests on a link before it counts. A finger that starts a scroll, or a focus moving on, does not. */
const REST_MS = { mouse: 90, touch: 60, focus: 200 };
/** How long after the first page's scripts those of the details page are fetched. */
const SETTLED_MS = 3000;
const LINK = 'a[href*="details?id="], .card[data-id], .listItem[data-id]';
const TYPES = ['Movie', 'Series', 'Season', 'Episode', 'Person', 'BoxSet'];
/** The requests item-page/{id} answers, by their path under /JellyfinEnhanced. */
const ANSWERED = /^\/(?:item-stats|awards|mdblist-ratings|(?:reviews|ddd|tmdb|jellyseerr)\/(?:movie|tv))\//;

/** `body` is the whole answer: the audio languages and the TMDB id of the series are read by the parts that need them (knownAhead). */
interface Known { answers: Map<string, unknown>; missing: string[]; body?: unknown }
const nothing = (): Known => ({ answers: new Map(), missing: [] });
interface Ahead { live(): boolean; known: Promise<Known>; item: Promise<unknown> | null }
const items = new Map<string, Ahead>();
let pointed = 0;

const isDetails = (hash: string) => /^#!?\/?details\b/i.test(hash);
const entryOf = (itemId: string | null): Ahead | null => {
    const entry = itemId ? items.get(itemId) : undefined;
    return entry?.live() ? entry : null;
};

async function askFor(itemId: string): Promise<Known> {
    const settings = (JE.initialized ? JE.currentSettings : JE.loadSettings?.()) ?? {}, config = JE.pluginConfig ?? {};
    const stats = !!(settings.showWatchProgress || settings.showFileSizes), audio = !!settings.showAudioLanguages;
    if (!stats && !audio && !config.ShowReviews && !config.ShowUserReviews && !config.ShowAwards && !config.MdblistRatingsEnabled
        && !config.DoesTheDogDieEnabled && !config.ElsewhereEnabled && !config.ShowReleaseDates) return nothing();
    const { manager, authHeaders } = JE.core.api;
    // Beside the request queue: the previous page's slow outside services may still fill it.
    const response = await manager.fetchWithRetry(api().getUrl(`/JellyfinEnhanced/item-page/${encodeURIComponent(itemId)}`, { stats, audio }),
        { headers: authHeaders() }, { ...manager.CONFIG.retry, maxAttempts: 1, timeoutBudgetMs: LIFE_MS });
    const body: unknown = await response.json(), answers = field(body, 'answers');
    return { answers: new Map(isRecord(answers) ? Object.entries(answers) : []), missing: stringList(field(body, 'missing')), body };
}

/** Asks for an item's page now; null when that has been done or nobody is signed in. */
export function prepare(itemId: string): Promise<unknown> | null {
    const userId = currentUserId();
    if (!userId || entryOf(itemId)) return null;
    items.delete(itemId);
    letJellyfinJoin(api());
    const mine = sessionLease(JE.session), until = Date.now() + LIFE_MS;
    // A failure is nobody's answer: each part then asks its own route, and Jellyfin asks for the item itself.
    const known = askFor(itemId).catch(nothing);
    // Not from the cache other features share: that can be from before its watched or favourite button was pressed.
    const item = JE.helpers.getItemCached(itemId, { userId, forceRefresh: true }).catch(() => null);
    // Seerr's parts of a season's or an episode's page go by its series.
    void item.then(value => {
        const seriesId = str(field(value, 'SeriesId'));
        if (seriesId && mine()) return JE.helpers.getItemCached(seriesId, { userId });
    }).catch(() => {});
    items.set(itemId, { live: () => Date.now() < until && mine(), known, item });
    for (const oldest of items.keys()) if (items.size > MAX_ITEMS) items.delete(oldest);
    return Promise.all([known, item]);
}

/** Asks the parts' routes for what the page will need and the server did not know, unless this browser does. What is known at home goes first. */
async function askMissing(itemId: string): Promise<void> {
    const entry = entryOf(itemId), known = await entry?.known;
    if (!entry || !known || entryOf(itemId) !== entry || hashItemId() !== itemId) return;
    const { plugin, manager } = JE.core.api;
    for (const address of known.missing.splice(0)) {
        // Kept by the parts under their address: "tmdb:/movie/1/reviews".
        if (manager.getCached(address.replace(/^\/(\w+)/, '$1:')) !== null) continue;
        const answer = plugin(address, { skipCache: true, priority: 'low' });
        answer.catch(() => {}); // the part that takes it says so
        known.answers.set(address, answer);
    }
}

/** The answer for one of the parts of the page shown; undefined when its own route has to give it. */
async function take(itemId: string, entry: Ahead, path: string): Promise<unknown> {
    const { answers } = await entry.known;
    if (items.get(itemId) !== entry) return undefined;
    const answer = answers.get(path);
    answers.delete(path);
    return answer;
}
JE.core.api.manager.usePrepared(url => {
    const root = api().getUrl('/JellyfinEnhanced');
    const path = url.startsWith(root) ? url.slice(root.length) : '';
    const itemId = hashItemId(), entry = ANSWERED.test(path) ? entryOf(itemId) : null;
    return itemId && entry ? take(itemId, entry, path) : null;
});
internal.knownAhead = async (itemId, name) => {
    const entry = entryOf(itemId), known = await entry?.known;
    return items.get(itemId) === entry ? field(known?.body, name) ?? null : null;
};

/**
 * Jellyfin keeps room for its header above the page. Coming from a page with a second row in it (a library's tabs), it
 * gives that row's room up a moment after the page is shown, and the page moves up by it. Its item used to come later than
 * that; one that is here already waits for it, so that nobody sees the page move.
 */
const HEADER_FRAMES = 6;
/** Off once a page stayed lower than the header for good, as a theme can have it: there is nothing to wait for. */
let headerGivesRoom = true;
async function headerSettled(): Promise<void> {
    const header = document.querySelector('header'), page = visibleDetailPage();
    if (!headerGivesRoom || !header || !page || document.hidden) return;
    const isLow = () => page.getBoundingClientRect().top + window.scrollY > header.offsetHeight + 1;
    for (let frame = 0; frame < HEADER_FRAMES && isLow(); frame++) await new Promise(resolve => { requestAnimationFrame(resolve); });
    if (isLow()) headerGivesRoom = false;
}

let joined: DetailsApiClient | null = null;
/** Jellyfin's page asks for its item when it is shown: it gets the one already asked for, once, and only for that page. */
function letJellyfinJoin(client: DetailsApiClient): void {
    if (joined === client) return;
    joined = client;
    const ask = client.getItem;
    client.getItem = async function (userId, itemId) {
        const entry = itemId === hashItemId() && userId === currentUserId() ? entryOf(itemId) : null;
        const item = entry?.item;
        if (entry && item) {
            entry.item = null;
            const [value] = await Promise.all([item, headerSettled()]);
            if (value && items.get(itemId) === entry) return structuredClone(value);
        }
        return ask.call(client, userId, itemId);
    };
}

let resting: ReturnType<typeof setTimeout> | undefined;
let restingOn: Element | null = null;
function leave(): void {
    clearTimeout(resting);
    restingOn = null;
}
function linkOf(event: Event): HTMLElement | null {
    return event.target instanceof Element ? event.target.closest<HTMLElement>(LINK) : null;
}
function rest(event: Event, ms: number): void {
    const link = linkOf(event);
    // A press does not wait.
    if (ms && link && link === restingOn) return;
    leave();
    const { id, type } = link?.dataset ?? {};
    const itemId = id ? (TYPES.includes(type ?? '') ? id : null) : hashItemId(link?.getAttribute('href') ?? '');
    if (!link || !itemId) return;
    restingOn = link;
    resting = setTimeout(() => {
        loadDetailsScripts();
        if (pointed >= MAX_POINTED) return;
        const asked = prepare(itemId);
        if (!asked) return;
        pointed++;
        void asked.finally(() => { pointed--; });
    }, ms);
}

let scriptsAsked = false;
/** The scripts of the details page, which load with the first one: fetched while the browser is idle. */
function loadDetailsScripts(): void {
    const loader = JE.loader;
    if (scriptsAsked || !loader) return;
    scriptsAsked = true;
    void loader.ensure(loader.needed('#/details'), { pace: 'background', prefetch: true }).catch(() => { scriptsAsked = false; });
}

const forget = () => items.clear();
let inPlayer = false;
function arrive(): void {
    leave();
    const { hash } = window.location, wasInPlayer = inPlayer;
    inPlayer = /^#!?\/?video\b/i.test(hash);
    if (wasInPlayer) forget();
    const itemId = isDetails(hash) ? hashItemId(hash) : null;
    if (!itemId) return;
    void prepare(itemId);
    void askMissing(itemId);
}

const lifecycle = JE.core.lifecycle.register('item-ahead');
if (!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData) {
    const isMouse = (event: Event) => (event as PointerEvent).pointerType === 'mouse';
    lifecycle.addListener(document, 'pointerover', event => { if (isMouse(event)) rest(event, REST_MS.mouse); }, { passive: true });
    lifecycle.addListener(document, 'pointerdown', event => { rest(event, isMouse(event) ? 0 : REST_MS.touch); }, { passive: true });
    lifecycle.addListener(document, 'pointercancel', leave, { passive: true });
    lifecycle.addListener(document, 'focusin', event => { rest(event, REST_MS.focus); }, { passive: true });
}
lifecycle.addListener(document, 'click', event => {
    const pressed = event.target instanceof Element ? event.target.closest('button, a, [data-action]') : null;
    if (pressed && !pressed.matches('a[href*="details?id="], [data-action="link"], #randomItemButton')) forget();
}, { capture: true, passive: true });
lifecycle.addListener(window, 'je:spoiler-state-changed', forget);
lifecycle.addListener(window, 'je:spoiler-watched-changed', forget);
JE.session?.onUserChange('item-ahead', forget);
// Before the parts ask again: what was asked for before the change is no answer to them.
JE.live?.feature({ name: 'item-ahead', answers: true, first: true, apply: forget });
JE.core.navigation.onNavigate(arrive);
arrive();
// A finger gives no warning: the scripts come once the first page has settled.
void JE.loader?.settled().then(() => { setTimeout(loadDetailsScripts, SETTLED_MS); });
