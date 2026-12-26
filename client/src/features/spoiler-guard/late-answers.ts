/**
 * Jellyfin's pages draw a title and its lists whichever answer comes, also one that was asked for before the guard changed and
 * comes when nothing covers the page any more. Such an answer is not handed on: it is asked for again.
 */
import { own } from './ownership';
import { spoilerHost } from './host';
const { JE, internal, host } = spoilerHost();
const owner = own(JE, 'late-answers', false);
/** Jellyfin's own answers that name titles, not JE's, whose readers follow the guard themselves. */
const titlesRoute = /^(?!.*\/(?:JellyfinEnhanced|Images|PlaybackInfo|UserData|Rating)\b)[^?]*\/(?:(?:Items|Shows|Movies|UserItems|Search)(?:[/?]|$)|Videos\/[^/?]+\/AdditionalParts)/i;
/** What a page asked for before the guard's code was there has come by then, or does not come. */
const LOADING_MS = 120_000;
/**
 * In an address that is asked for again: how often the guard had changed by then. An answer keeps its address, and so does
 * every copy that a script of somebody else reads of it: neither is taken for an old one. Jellyfin passes over what it does not know.
 */
const MARK = /([?&])jeGuard=(\d+)(?:&|$)/;

/** How often the guard has changed. */
let changes = 0;
const session = () => JE.session?.getEpoch() ?? 0;
/** The session in which something is guarded or was. For whoever guards nothing, no answer is an old one. */
let guardedIn: number | null = null;
function matters(asked: number): boolean {
    const now = session();
    if (internal.everGuarded()) guardedIn = now;
    return asked === now && guardedIn === now;
}

/** Answers that came through `ask`. */
const seen = new WeakSet<object>();
/** Sends a request of the page; hands on an answer about titles only if the guard has not changed since it was asked for. */
export async function askCurrent(method: string, url: string, ask: () => Promise<Response>): Promise<Response> {
    const asked = session(), titles = method === 'GET' && titlesRoute.test(url);
    for (;;) {
        const before = changes, response = await ask();
        if (!titles || before === changes || !response.ok || !matters(asked)) {
            seen.add(response);
            return response;
        }
        void response.body?.cancel().catch(() => {});
    }
}

/**
 * A page that is opened by its address can have asked before the guard's code was there. Those answers are known when
 * Jellyfin reads them: they did not come through `askCurrent`.
 */
function askUnseenAgain(ms: number): void {
    if (typeof Response !== 'function') return;
    const original = Response.prototype.json, asked = session();
    let on = true;
    const json: typeof original = async function(this: Response): Promise<unknown> {
        const value: unknown = await original.call(this), client = host.ApiClient, { url } = this;
        const old = on && !seen.has(this) && titlesRoute.test(url) && Number(MARK.exec(url)?.[2] ?? -1) !== changes && matters(asked);
        if (!old || !client?.getJSON || !url.startsWith(`${client.serverAddress?.() ?? ''}/`)) return value;
        const address = url.replace(MARK, '$1').replace(/[?&]$/, '');
        return client.getJSON(`${address}${address.includes('?') ? '&' : '?'}jeGuard=${changes}`);
    };
    Response.prototype.json = json;
    owner.later(owner.track(() => {
        on = false;
        if (Response.prototype.json === json) Response.prototype.json = original;
    }), ms);
}

/** Counts the changes from here on; returns what ends that, which is a change as well: nothing is guarded any more. */
export function followChanges(): () => void {
    const start = performance.now();
    let looking = false;
    const changed = (): void => {
        changes++;
        matters(session());
        const left = start + LOADING_MS - performance.now();
        if (looking || left <= 0) return;
        looking = true;
        askUnseenAgain(left);
    };
    window.addEventListener('je:spoiler-state-changed', changed);
    return () => {
        window.removeEventListener('je:spoiler-state-changed', changed);
        changes++;
        matters(session());
        owner.reset();
    };
}
