import { currentLease } from '../shared/wire';
import type { RequestOptions, SocialApi } from '../activity/public-api';
import type { CatchHost } from './host';
import { readLike, readPlayStates, type PlayState } from './model';
import type { Item, Marked, Swipe } from './types';

/** Requests of one Rewind on their way at a time: JE's queue holds about a hundred and refuses what comes after. */
const AT_ONCE = 4;
/** Jellyfin marks a show one episode after the other, each saved by itself, and goes on when nobody waits any more. */
const LONG_MS = 2 * 60_000;
/** Such requests on their way at a time: core/api has four places, and the other two stay free for everything else. */
const LONG_AT_ONCE = 2;
/** How long to wait before looking again whether the server is still at it, and how many looks that find nothing new say it has ended. */
const LOOK_MS = 3000, STILL_LOOKS = 3;
const pause = () => new Promise(resolve => { setTimeout(resolve, LOOK_MS); });
/** What a proxy answers when it stopped waiting, or lost the server on the way (520 to 527 are Cloudflare's). */
const byProxy = (status: unknown): boolean => typeof status === 'number' && ([408, 502, 503, 504].includes(status) || (status >= 520 && status <= 527));
/** The request may have arrived: no answer came, or none in time (MutationUncertainError of core/api/types.ts), or not the server's. */
const uncertain = (error: unknown): boolean => error instanceof Error && (error.name === 'MutationUncertainError' || ('status' in error && byProxy(error.status)));
const untouched = (p: PlayState): boolean => !p.Played && !p.PlayCount && !p.PlaybackPositionTicks && !p.LastPlayedDate;
/** Watched before the swipe and without a resume point: the swipe changed nothing about it. */
const unchanged = (p: PlayState): boolean => p.Played && p.PlayCount > 0 && !p.PlaybackPositionTicks && !!p.LastPlayedDate;

async function all(work: readonly Promise<unknown>[]): Promise<void> {
    const failed = (await Promise.allSettled(work)).find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
}
/** `step` for each one, a few at a time; none is begun after a failure. */
async function inTurn<T>(items: readonly T[], step: (item: T) => Promise<unknown>): Promise<void> {
    const rest = items.values(); let failed = false;
    await all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
        for (const item of rest) {
            if (failed) return;
            try { await step(item); } catch (error) { failed = true; throw error; }
        }
    }));
}

/** What a swipe and its Rewind change on the server. */
export function createWrites(JE: CatchHost, api: () => SocialApi, jf: (path: string, options?: RequestOptions) => Promise<unknown>) {
    const userId = () => api().getCurrentUserId();
    const played = (id: string) => `/UserPlayedItems/${id}?userId=${userId()}`;
    const rating = (id: string) => `/UserItems/${id}/Rating?userId=${userId()}`;
    /** Throws once somebody else is signed in. */
    const samePerson = () => { const same = currentLease(JE.session, api); return () => { if (!same()) throw Error('The account changed'); }; };
    /** Everything that is played in a film, a show or a season. */
    const statesOf = async (item: Item, id: string) => readPlayStates(await jf(`/Items?userId=${userId()}&${item.Type === 'Series' ? `ParentId=${id}&Recursive=true` : `Ids=${id}`}&Filters=IsNotFolder&EnableImages=false`));
    const likeOf = async (id: string) => readLike(await jf(`/Items?userId=${userId()}&Ids=${id}&EnableImages=false`), id);
    type Outcome = 'done' | 'partly' | 'not';
    /** After a write that failed: what of it happened all the same. Undefined when the server does not say. */
    const happened = async (ask: () => Promise<Outcome>): Promise<Outcome | undefined> => { try { return await ask(); } catch { return undefined; } };
    /**
     * Sends a write and says whether it is known to have happened. Throws when it did not. `many`: of a whole show, which
     * the server can still be at when nobody waits for it any more.
     */
    async function write(work: () => Promise<unknown>, ask: () => Promise<Outcome>, check: () => void, many = false): Promise<boolean> {
        try { await work(); return true; }
        catch (error) {
            check();
            let there = await happened(ask);
            // One title takes a moment, but a busy server can be late: what is not there yet can still come.
            if (there === 'not' && uncertain(error)) { await pause(); check(); there = await happened(ask); }
            if (there === 'done') return true;
            if (there === 'partly' || (uncertain(error) && (many || there === undefined))) return false;
            throw error;
        }
    }
    let places = LONG_AT_ONCE;
    const waiting: { readonly swipe: Swipe | undefined; readonly go: (hasPlace: boolean) => void }[] = [];
    /** Marks a film, or a whole show or season, for which every swipe and Rewind waits in one line. `goesOut` is asked when its turn has come. */
    async function mark(method: 'POST' | 'DELETE', { id, states }: Marked, goesOut: () => boolean, swipe?: Swipe): Promise<void> {
        if (states.length < 2) { if (goesOut()) await jf(played(id), { method }); return; }
        if (places) places--;
        else if (!await new Promise<boolean>(go => { waiting.push({ swipe, go }); })) return;
        try { if (goesOut()) await jf(played(id), { method, timeoutMs: LONG_MS }); }
        finally { const next = waiting.shift(); if (next) next.go(true); else places++; }
    }
    /** Nobody waited for the server to the end: what is put back while it is still at the show, it would mark again behind that. */
    async function ended(item: Item, marked: readonly Marked[]): Promise<void> {
        const check = samePerson();
        for (let before = -1, still = 0; still < STILL_LOOKS;) {
            const states = (await Promise.all(marked.map(({ id }) => statesOf(item, id)))).flat(), now = states.filter(p => p.Played).length;
            check();
            if (now === states.length) return;
            still = now === before ? still + 1 : 0;
            before = now;
            if (still < STILL_LOOKS) await pause();
        }
    }

    // Marking a show or season watched marks every episode in it, and marking it unwatched again would also wipe the
    // episodes watched before the swipe. So the swipe first records each episode's (or the film's) play state.
    async function watch(swipe: Swipe): Promise<boolean> {
        const { item } = swipe, ids = swipe.opts?.seasons || [item.Id], check = samePerson();
        const marked: Marked[] = await Promise.all(ids.map(async id => ({ id, states: await statesOf(item, id) })));
        check();
        if (swipe.cancelled) return true;
        swipe.prior = marked;
        const before = new Set(marked.flatMap(({ states }) => states).filter(p => p.Played).map(p => p.Id)), sent: Marked[] = [];
        // Taken back while it waited in the line: what has not gone out stays here, and Rewind has nothing to put back of it.
        const goesOut = (one: Marked) => { check(); if (!swipe.cancelled) sent.push(one); return !swipe.cancelled; };
        const known = await write(() => all(marked.map(one => mark('POST', one, () => goesOut(one), swipe))).finally(() => { swipe.prior = sent.length ? sent : undefined; }), async () => {
            const now = await Promise.all(ids.map(id => statesOf(item, id)));
            if (now.every(states => states.length > 0 && states.every(p => p.Played))) return 'done';
            return now.flat().some(p => p.Played && !before.has(p.Id)) ? 'partly' : 'not';
        }, check, marked.some(({ states }) => states.length > 1));
        swipe.unsure = !known;
        return known;
    }
    /** Puts back only what the swipe changed: an episode that was watched already, with no resume point, is left alone. */
    async function restore(item: Item, marked: readonly Marked[]): Promise<void> {
        const check = samePerson(), whole = marked.filter(({ states }) => states.length > 0 && states.every(untouched));
        // Only Jellyfin's unplayed call can clear a play date. Where nothing was known before, one is enough for all of it.
        await inTurn(whole, async one => {
            check();
            const cleared = async () => { const left = new Set((await statesOf(item, one.id)).filter(p => !p.Played).map(p => p.Id)); return one.states.every(p => left.has(p.Id)) ? 'done' : 'partly'; };
            const known = await write(() => mark('DELETE', one, () => { check(); return true; }), cleared, check);
            if (!known) throw Error('No answer');
        });
        await inTurn(marked.filter(one => !whole.includes(one)).flatMap(({ states }) => states).filter(p => !unchanged(p)), async p => {
            check();
            if (!p.LastPlayedDate) await jf(played(p.Id), { method: 'DELETE' });
            if (untouched(p)) return;
            check();
            await jf(`/UserItems/${p.Id}/UserData?userId=${userId()}`, { method: 'POST', body: { Played: p.Played, PlayCount: p.PlayCount, PlaybackPositionTicks: p.PlaybackPositionTicks, LastPlayedDate: p.LastPlayedDate } });
        });
    }
    async function like(swipe: Swipe): Promise<boolean> {
        const id = swipe.item.SeriesId || swipe.item.Id, check = samePerson(), prior = await likeOf(id);
        check();
        if (swipe.cancelled) return true;
        swipe.prior = prior;
        return write(() => jf(`${rating(id)}&likes=true`, { method: 'POST' }), async () => (await likeOf(id)).likes === true ? 'done' : 'not', check);
    }

    return {
        /** Sends a swipe. One that was taken back meanwhile changes nothing. @returns Whether the server is known to have it. */
        send: (swipe: Swipe): Promise<boolean> => swipe.dir === 'right' ? watch(swipe) : like(swipe),
        /** A swipe that was taken back: what of it still waits in the line leaves it, and is not sent. */
        withdraw(swipe: Swipe): void {
            for (const one of waiting.filter(each => each.swipe === swipe)) { waiting.splice(waiting.indexOf(one), 1); one.go(false); }
        },
        /** Takes it back on the server. Nothing was changed there when `prior` is not known. */
        async rewind({ item, prior, unsure }: Swipe): Promise<void> {
            if (!prior) return;
            if (Array.isArray(prior)) {
                if (!unsure) return restore(item, prior);
                await ended(item, prior);
                await restore(item, prior);
                // It was not at its end after all, and has marked some of them again.
                const played = new Set((await Promise.all(prior.map(({ id }) => statesOf(item, id)))).flat().filter(p => p.Played).map(p => p.Id));
                if (prior.some(({ states }) => states.some(p => !p.Played && played.has(p.Id)))) throw Error('Marked again');
                return;
            }
            const id = item.SeriesId || item.Id;
            // A title the user had liked, or disliked, gets that rating back.
            await (prior.likes === undefined ? jf(rating(id), { method: 'DELETE' }) : jf(`${rating(id)}&likes=${prior.likes}`, { method: 'POST' }));
        }
    };
}
