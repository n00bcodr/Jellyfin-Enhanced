import { spoilerHost } from './host';
import { own } from './ownership';
import { MADE_FOR_GUARD } from './ids-logic';
import { decodeWatched } from './wire';
import { askCurrent, followChanges } from './late-answers';
import { onUserData } from '../shared/user-data';
const { JE, internal, ApiClient, host } = spoilerHost();
// Not tied to the page: whoever leaves the player, or a page right after a press, comes Back to the page it is about and shall
// find its texts and its picture clear there. A change of user ends it.
const owner = own(JE, 'watched', false);
const playedRoute = /\/(?:Users\/[a-f0-9-]+\/PlayedItems|UserPlayedItems)\/([a-f0-9-]+)/i;
const stoppedRoute = /\/Sessions\/Playing\/Stopped(?:\?|$)/i;
/** Jellyfin gathers its messages for half a second. */
const MESSAGE_MS = 1500;
let uninstall: (() => void) | null = null;
let waiting: (() => void) | null = null;
/** Which pictures that is about: null is all of them, as nobody says which episodes of a season are guarded again. */
let pictures: Set<string> | null = new Set();

/** What was last said of a title, by user and id: a message that says it once more is no change. */
const watched = new Map<string, boolean>();
/** Titles marked on this page, until the message about that press has come or would have: of several tabs Jellyfin tells one. */
const presses = new Map<string, () => void>();
function toldOf(key: string) {
    presses.get(key)?.();
    return presses.delete(key);
}
const keyOf = (id: string) => `${ApiClient.getCurrentUserId() ?? ''}:${id}`;
/**
 * The server hides less of a guarded title once it is watched, and all of it again when that is taken back: details pages that
 * name such a title are drawn again. Jellyfin asks for its other lists itself.
 */
function follow(changed: ReadonlySet<string>) {
    if (!changed.size || !internal.hasAnyState()) return;
    // What was kept of a title (its release date) is as it was before.
    window.dispatchEvent(new CustomEvent('je:spoiler-watched-changed'));
    const draw = (pages: readonly Element[]) => { if (pages.length) JE.live?.redrawDetails(view => pages.includes(view)); };
    const idsOn = (view: Element) => [...view.querySelectorAll<HTMLElement>('[data-id]')].map(({ dataset }) => internal.normalizeId(dataset.id));
    const concerned: Element[] = [];
    for (const view of document.querySelectorAll('#itemDetailPage')) {
        const ids = idsOn(view), film = internal.normalizeId(view.querySelector<HTMLElement>('.btnPlaystate[data-type="Movie"]')?.dataset.id);
        if (!ids.some(id => changed.has(id))) continue;
        // An episode's page names its show and a collection's page itself, but a film's page not the collections that hold it.
        if (ids.some(id => internal.isEnabledFor(id) || internal.isMovieEnabledFor(id) || internal.isCollectionEnabledFor(id))) concerned.push(view);
        else if (changed.has(film)) internal.isMovieInScope(film).then(guarded => { if (guarded) draw([view]); }, () => undefined);
    }
    draw(concerned);
}
/** Titles whose player was closed, until a message says whether they are watched now. */
const stopped = new Map<string, () => void>();
/**
 * Some proxies pass no messages on, and of several tabs Jellyfin tells one: closing the player counts by itself when nothing
 * was heard. The server has kept what it was told by then.
 */
function playerClosed(body: unknown) {
    let id = '';
    try { id = internal.normalizeId((JSON.parse(String(body)) as { ItemId?: unknown } | null)?.ItemId); } catch { /* not Jellyfin's report */ }
    if (!id) return;
    stopped.get(id)?.();
    stopped.set(id, owner.later(() => { stopped.delete(id); watched.delete(keyOf(id)); follow(new Set([id])); }, MESSAGE_MS));
}
/** Watched to its end, or marked on another device. Of a title nothing was said of yet, nobody knows what it was before. */
function heard(message: unknown) {
    const titles = decodeWatched(message);
    // The message about a press here names the season, too, which is as unwatched as it was.
    const repeats = titles.filter(({ id }) => toldOf(keyOf(id))).length > 0;
    follow(new Set(titles.filter(({ id, played }) => {
        stopped.get(id)?.();
        stopped.delete(id);
        const before = watched.get(keyOf(id)) ?? (repeats ? false : undefined);
        watched.set(keyOf(id), played);
        return before !== played;
    }).map(({ id }) => id)));
}
let listening: { client: unknown; stop: unknown } | null = null;
function silence() {
    const ending = listening;
    listening = null;
    if (typeof ending?.stop === 'function') ending.stop();
}
/** Once per client: signing in to another server brings a new one. */
function listen() {
    const client = host.ApiClient;
    if (listening?.client === client) return;
    silence();
    listening = { client, stop: null };
    try { listening.stop = client && onUserData('guard', client, heard); }
    catch (error) {
        console.warn('🪼 Jellyfin Enhanced [SpoilerGuard]: no messages about watched titles; one marked elsewhere shows once its page is opened again:', error);
    }
}

function pressed(method: string, url: string) {
    const id = internal.normalizeId(playedRoute.exec(url)?.[1]);
    if (!id || (method !== 'POST' && method !== 'DELETE')) return false;
    if (internal.isStateLoaded() && internal.isLoadOk() && !internal.hasAnyState()) return false;
    const key = keyOf(id);
    watched.set(key, method === 'POST');
    toldOf(key);
    presses.set(key, owner.later(() => presses.delete(key), MESSAGE_MS));
    follow(new Set([id]));
    return true;
}
function loadAnew() {
    const items = pictures;
    pictures = new Set();
    // Watched: what the guard had covered gets clear, and nothing has to go before the clear picture is there.
    if (items) internal.refreshSpoilerableImages((id, tag) => items.has(id) || !tag || tag.startsWith(MADE_FOR_GUARD), () => true);
    else internal.refreshSpoilerableImages();
}
/** What to do once a request of the page was answered; undefined for one that says nothing of a watched title. */
function answered(method: string, url: string, body: unknown): (() => void) | undefined {
    const press = playedRoute.test(url);
    if (!press && !stoppedRoute.test(url)) return undefined;
    const token = owner.lease();
    return () => {
        if (!token.current()) return;
        if (!press) playerClosed(body);
        else if (pressed(method, url)) {
            // Several at once (a season marked watched) load the pictures once.
            waiting?.();
            if (method === 'DELETE') pictures = null;
            else pictures?.add(internal.normalizeId(playedRoute.exec(url)?.[1]));
            waiting = owner.later(loadAnew, 200);
        }
    };
}
internal.installWatchedRefresh = () => {
    listen();
    if (uninstall) return uninstall;
    // Another plugin that wrapped these after JE keeps calling them when they are taken out: they only pass on then.
    let installed = true;
    const stopFollowing = followChanges();
    const originalFetch = window.fetch;
    const wrappedFetch: typeof fetch = function(this: Window, input, init) {
        if (!installed) return originalFetch.call(this, input, init);
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const method = String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
        const then = answered(method, url, init?.body);
        const promise = askCurrent(method, url, () => originalFetch.call(this, input, init));
        if (then) void promise.then(response => { if (response.ok) then(); }).catch(() => {});
        return promise;
    };
    if (typeof originalFetch === 'function') window.fetch = wrappedFetch;
    const requests = new WeakMap<XMLHttpRequest, { method: string; url: string }>();
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    const open: typeof XMLHttpRequest.prototype.open = function(this: XMLHttpRequest, method: string, url: string | URL, async: boolean = true, username?: string | null, password?: string | null) {
        if (installed) requests.set(this, { method: method.toUpperCase(), url: String(url) });
        originalOpen.call(this, method, url, async, username, password);
    };
    const send: typeof XMLHttpRequest.prototype.send = function(this: XMLHttpRequest, body) {
        const request = installed ? requests.get(this) : undefined;
        const then = request && answered(request.method, request.url, body);
        if (then) {
            const xhr = this;
            const completed = () => {
                release();
                if (xhr.status >= 200 && xhr.status < 300) then();
            };
            const release = owner.track(() => xhr.removeEventListener('loadend', completed));
            xhr.addEventListener('loadend', completed, { once: true });
        }
        originalSend.call(this, body);
    };
    XMLHttpRequest.prototype.open = open;
    XMLHttpRequest.prototype.send = send;
    // Hooks persist across navigation and identity changes; only their pending work is cancelled.
    const undo = uninstall = () => {
        if (uninstall !== undo) return;
        uninstall = null;
        installed = false;
        stopFollowing();
        silence();
        owner.reset();
        if (window.fetch === wrappedFetch) window.fetch = originalFetch;
        if (XMLHttpRequest.prototype.open === open) XMLHttpRequest.prototype.open = originalOpen;
        if (XMLHttpRequest.prototype.send === send) XMLHttpRequest.prototype.send = originalSend;
    };
    JE.core?.lifecycle?.register('spoiler-guard-watched-installation').onTeardown(undo);
    return undo;
};
