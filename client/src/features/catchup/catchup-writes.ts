import { currentLease } from '../shared/wire';
import type { RequestOptions, SocialApi } from '../activity/public-api';
import type { CatchHost } from './host';
import { readEachPlayState, readLike, readMarkedDate, readServerTime, readVersionCount, readVersions, readVersionState, type PlayState } from './model';
import type { Item, Marked, Swipe } from './types';

/** Requests of one Rewind on their way at a time: JE's queue holds about a hundred and refuses what comes after. */
const AT_ONCE = 4;
/** Jellyfin marks a show one episode after the other, each saved by itself, and goes on when nobody waits any more. */
const LONG_MS = 2 * 60_000;
/** Such requests on their way at a time: core/api has four places, and the other two stay free for everything else. */
const LONG_AT_ONCE = 2;
/** How long to wait before looking again whether the server is still at it, and how many looks that find nothing new say it has ended. */
const LOOK_MS = 3000, STILL_LOOKS = 3;
/** Nobody watches anything to its end in the time in which the server marks: what has a date from then has it from the swipe, when that took no longer than this. */
const SOON_MS = 30_000;
/** Else (the page slept, or no answer came) the marks are known by that they follow each other: the longest they are apart. */
const NEXT_MS = 10_000;
/** How long a swipe waits for the time of the server, which is not worth more. */
const CLOCK_MS = 5000;
const pause = () => new Promise(resolve => { setTimeout(resolve, LOOK_MS); });
/** What a proxy answers when it stopped waiting, or lost the server on the way (520 to 527 are Cloudflare's). */
const byProxy = (status: unknown): boolean => typeof status === 'number' && ([408, 502, 503, 504].includes(status) || (status >= 520 && status <= 527));
/** The request may have arrived: no answer came, or none in time (MutationUncertainError of core/api/types.ts), or not the server's. */
const uncertain = (error: unknown): boolean => error instanceof Error && (error.name === 'MutationUncertainError' || ('status' in error && byProxy(error.status)));
const untouched = (p: PlayState): boolean => !p.Played && !p.PlayCount && !p.PlaybackPositionTicks && !p.LastPlayedDate;
/** Watched before the swipe and without a resume point: the swipe changed nothing about it. */
const unchanged = (p: PlayState): boolean => p.Played && p.PlayCount > 0 && !p.PlaybackPositionTicks && !!p.LastPlayedDate;
const sameDate = (a: string | undefined, b: string | undefined): boolean => a === b || Math.abs(Date.parse(a ?? '') - Date.parse(b ?? '')) < 1000;
const same = (a: PlayState, b: PlayState): boolean => a.Played === b.Played && a.PlayCount === b.PlayCount && a.PlaybackPositionTicks === b.PlaybackPositionTicks && sameDate(a.LastPlayedDate, b.LastPlayedDate);
/** What of a play state is written; Jellyfin leaves the rest as it is. */
type Part = Partial<Omit<PlayState, 'Id' | 'SeasonId' | 'version' | 'later'>>;
const whole = ({ Played, PlayCount, PlaybackPositionTicks, LastPlayedDate }: PlayState): Part => ({ Played, PlayCount, PlaybackPositionTicks, LastPlayedDate });
type Left = 'all' | 'nothing' | 'leave' | 'unknown' | 'unread' | Part;
/** A film with several versions: `states` holds each of them. */
const inVersions = (states: readonly PlayState[]): boolean => states.some(p => p.version);
const setTimes = (one: Marked, since = NaN, answered = NaN): void => { if (!Number.isNaN(since)) one.since = since; if (!Number.isNaN(answered)) one.answered = answered; };
/** Finds the last of the marks: the server makes them one right after the other, from the moment on that it is told to. */
function follow(one: Marked, now: ReadonlyMap<string, PlayState>): void {
    const { since = NaN, answered = NaN } = one;
    if (answered - since <= SOON_MS) { one.until = answered; return; }
    const given = (p: PlayState, there = now.get(p.Id)) => !p.LastPlayedDate && there?.Played && !there.PlaybackPositionTicks && there.LastPlayedDate ? [Date.parse(there.LastPlayedDate)] : [];
    const dates = one.states.flatMap(p => given(p)).sort((a, b) => a - b), within = (ms: number, date = NaN, last = NaN) => date >= last && date - last <= ms;
    if (one.until === undefined) {
        // It did not say its time, or was told later than it seemed: two that follow each other are marks, as nobody watches that fast.
        const first = dates.find(date => within(SOON_MS, date, since)) ?? dates.find((date, i) => within(NEXT_MS, dates[i + 1], date));
        if (first === undefined) return;
        one.since = one.until = first;
    }
    for (const date of dates) if (within(NEXT_MS, date, one.until)) one.until = date;
}
/** Whether the date a title has `now` is the one it had `before` the swipe, or got from it. */
function dated(now: PlayState, before: PlayState, { since = NaN, answered, until = since }: Marked): 'all' | 'leave' | 'unknown' {
    if (before.LastPlayedDate || !now.LastPlayedDate || before.version) return sameDate(now.LastPlayedDate, before.LastPlayedDate) ? 'all' : 'leave';
    const date = Date.parse(now.LastPlayedDate);
    return date >= since && date <= until ? 'all' : date > (until === answered ? until : until + LONG_MS) ? 'leave' : 'unknown';
}
/**
 * What Rewind does with a title of `one` that was `before` so and is `now` so. 'all': it is as the swipe left it, or was put back already; a part:
 * only that is still the swipe's; 'nothing' is; 'leave': it was watched to its end since; 'unknown': that cannot be told.
 *
 * Jellyfin 12.4 marks a title by clearing the resume point, counting at least one play, and giving it a date where there was none; another version of
 * a film gets neither count nor date. Played after that it stays marked. Its date changes once there is a new resume point, or its end is reached,
 * which clears that again. It counts one more, but not always.
 */
function judge(now: PlayState, before: PlayState, one: Marked): Left {
    if (same(now, before)) return 'all';
    const plays = now.PlayCount - (before.version ? before.PlayCount : Math.max(before.PlayCount, 1));
    // Somebody took the mark away by hand, which clears the count and the date too: the place that the swipe cleared comes back, unless there is a new one.
    if (!now.Played) return now.PlaybackPositionTicks || !before.PlaybackPositionTicks ? 'nothing' : untouched(now) ? { ...whole(before), Played: false } : { PlaybackPositionTicks: before.PlaybackPositionTicks };
    // Played more than once it can have been watched to its end, and begun again.
    if (now.PlaybackPositionTicks) return before.Played ? 'nothing' : plays > 1 ? 'unknown' : { Played: false };
    // Another version was played since, so that the date of this one is not to be had: there is only the count to go by.
    const left = now.later && !sameDate(now.later, before.later) ? plays > 0 ? 'unknown' : 'all' : dated(now, before, one);
    // Only opened: no other resume point came in the place of the one before.
    return left === 'all' && plays > 0 ? { Played: before.Played, PlaybackPositionTicks: before.PlaybackPositionTicks } : left;
}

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
    const listOf = (item: Item, id: string, fields = '') => jf(`/Items?userId=${userId()}&${item.Type === 'Series' ? `ParentId=${id}&Recursive=true` : `Ids=${id}`}${fields && `&Fields=${fields}`}&Filters=IsNotFolder&EnableImages=false`);
    /** The states of everything that is played in a film, a show or a season; undefined for what cannot be read. */
    async function readStates(item: Item, id: string): Promise<(PlayState | undefined)[]> {
        const film = item.Type !== 'Series', list = await listOf(item, id, film ? 'MediaSourceCount' : ''), states = readEachPlayState(list), [main] = states;
        if (!film || !main || readVersionCount(list) < 2) return states;
        const others = readVersions(await listOf(item, id, 'MediaSources')).filter(version => version !== id);
        const versions = await Promise.all(others.map(async version => readVersionState(version, await jf(`/UserItems/${version}/UserData?userId=${userId()}`))));
        // Jellyfin says the latest date of all of them for the first one, whose own is not to be had then.
        const later = versions.find(p => p.LastPlayedDate === main.LastPlayedDate)?.LastPlayedDate;
        return [later ? { ...main, LastPlayedDate: undefined, later } : main, ...versions];
    }
    const statesOf = async (item: Item, id: string) => (await readStates(item, id)).map(p => { if (!p) throw Error('No play state'); return p; });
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
    /** What a Rewind has begun to put back in two steps: nothing is there between them. */
    const cleared = new WeakSet<PlayState>();
    let places = LONG_AT_ONCE;
    const waiting: { readonly swipe: Swipe | undefined; readonly go: (hasPlace: boolean) => void }[] = [];
    /** Marks a film, or a whole show or season, for which every swipe and Rewind waits in one line. `goesOut` is asked when its turn has come. @returns The answer. */
    async function mark(method: 'POST' | 'DELETE', { id, states }: Marked, goesOut: () => boolean | Promise<boolean>, swipe?: Swipe): Promise<unknown> {
        if (states.length < 2 || inVersions(states)) return await goesOut() ? jf(played(id), { method }) : undefined;
        if (places) places--;
        else if (!await new Promise<boolean>(go => { waiting.push({ swipe, go }); })) return undefined;
        try { return await goesOut() ? await jf(played(id), { method, timeoutMs: LONG_MS }) : undefined; }
        finally { const next = waiting.shift(); if (next) next.go(true); else places++; }
    }
    /** Nobody waited for the server to the end: what is put back while it is still at the show, it would mark again behind that. @returns What is there then. */
    async function ended(item: Item, marked: readonly Marked[]): Promise<PlayState[]> {
        const check = samePerson();
        for (let before = -1, still = 0; ;) {
            const states = (await Promise.all(marked.map(({ id }) => statesOf(item, id)))).flat(), now = states.filter(p => p.Played).length;
            check();
            still = now === before ? still + 1 : 0;
            if (now === states.length || still === STILL_LOOKS) return states;
            before = now;
            await pause();
        }
    }
    /** The server's clock, by which it dates its marks: the earliest and the latest it can be, NaN when it did not say its time. */
    async function serverClock(): Promise<{ earliest: () => number; latest: () => number }> {
        const asked = Date.now(), time = await jf('/GetUtcTime', { timeoutMs: CLOCK_MS }).then(readServerTime).catch(() => NaN), told = Date.now();
        return { earliest: () => time + Date.now() - told, latest: () => time + Date.now() - asked };
    }

    // Marking a show or season watched marks every episode in it, and marking it unwatched again would also wipe the
    // episodes watched before the swipe. So the swipe first records each episode's (or the film's) play state.
    async function watch(swipe: Swipe): Promise<boolean> {
        const { item } = swipe, ids = swipe.opts?.seasons || [item.Id], check = samePerson();
        const [clock, ...marked] = await Promise.all([serverClock(), ...ids.map(async (id): Promise<Marked> => ({ id, states: await statesOf(item, id) }))]);
        check();
        if (swipe.cancelled) return true;
        swipe.prior = marked;
        const before = new Set(marked.flatMap(({ states }) => states).filter(p => p.Played).map(p => p.Id)), sent: Marked[] = [];
        // Taken back while it waited in the line: what has not gone out stays here, and Rewind has nothing to put back of it.
        const goesOut = (one: Marked) => { check(); if (!swipe.cancelled) { sent.push(one); setTimes(one, clock.earliest()); } return !swipe.cancelled; };
        const known = await write(() => all(marked.map(async one => {
            const answer = await mark('POST', one, () => goesOut(one), swipe);
            // It has the date of a film, but of a show nothing of the episodes.
            const date = answer && item.Type !== 'Series' ? readMarkedDate(answer) : NaN;
            if (Number.isNaN(date)) setTimes(one, one.since, clock.latest()); else setTimes(one, date, date);
        })).finally(() => { swipe.prior = sent.length ? sent : undefined; }), async () => {
            const now = await Promise.all(ids.map(id => statesOf(item, id)));
            if (now.every(states => states.length > 0 && states.every(p => p.Played))) return 'done';
            return now.flat().some(p => p.Played && !before.has(p.Id)) ? 'partly' : 'not';
        }, check, marked.some(({ states }) => states.length > 1));
        swipe.unsure = !known;
        return known;
    }
    /**
     * Puts back only what the swipe changed (an episode that was watched already, with no resume point, is left alone) and nobody has
     * changed since. Throws when something could not be read. @returns What was left alone, as it may have been watched since.
     */
    async function restore({ item }: Swipe, marked: readonly Marked[]): Promise<ReadonlySet<string>> {
        const check = samePerson(), alone = new Set<string>(), single: { readonly p: PlayState; readonly part?: Part }[] = [], seasons: Marked[] = []; let unread = false;
        const swiped = new Map(marked.flatMap(({ states }) => states.map(p => [p.Id, p])));
        /** Reads what is there now, right before it is written. @returns Whether one request puts back all of it; else `seasons` and `single` have what is put back. */
        async function look(one: Marked): Promise<boolean> {
            check();
            const read = await readStates(item, one.id), now = new Map(read.flatMap(p => p ? [[p.Id, p]] : []));
            check();
            follow(one, now);
            const film = inVersions(one.states), mine: typeof single = [];
            const left = one.states.filter(p => !unchanged(p)).map((p): [PlayState, Left] => {
                const there = now.get(p.Id);
                // A Rewind that did not finish has cleared it, and not yet put back what was there.
                return [p, !there ? 'unread' : cleared.has(p) && untouched(there) ? 'all' : judge(there, p, one)];
            });
            // Watched to its end in one version, a film is watched: Jellyfin itself marks the others then, and clears their places.
            const finished = film && left.some(([, its]) => its === 'leave');
            for (const [p, its] of left) {
                const what = finished ? 'leave' : its;
                if (what === 'all') mine.push({ p });
                else if (typeof what === 'object') mine.push({ p, part: what });
                else if (what !== 'nothing') {
                    alone.add(p.Id);
                    // Said once: a title that is gone for good must not be in the way of the swipes before it.
                    if (what === 'unread' && !one.told?.has(p.Id)) { unread = true; (one.told ??= new Set()).add(p.Id); }
                }
            }
            const before = new Set(one.states.map(p => p.Id)), every = mine.length === before.size && mine.every(({ part }) => !part);
            if (film) {
                // One request clears all its versions, so none is cleared by itself; then each gets back what it had.
                for (const { p, part } of mine) { if (every) cleared.add(p); if (!every || !untouched(p)) single.push({ p, part: part ?? whole(p) }); }
                return every;
            }
            // A season can list a special of another one, which goes with it when that is to be cleared too.
            const free = (p: PlayState, was = swiped.get(p.Id)) => untouched(p) || (was && untouched(was) && judge(p, was, one) === 'all');
            if (every && mine.every(({ p }) => untouched(p)) && read.every(p => p && (before.has(p.Id) || free(p)))) return true;
            // Else each season goes at once in which there was nothing before. None is cleared that has something to be put back, so this can break off anywhere.
            const clear = new Set(mine.filter(({ p, part }) => !part && untouched(p)).map(({ p }) => p)), inSeason = new Map<string, PlayState[]>(), rest = new Set(mine);
            if (one.id === item.Id) for (const p of one.states) if (p.SeasonId) { const season = inSeason.get(p.SeasonId); if (season) season.push(p); else inSeason.set(p.SeasonId, [p]); }
            for (const [id, states] of inSeason) if (inSeason.size > 1 && states.length > 1 && states.every(p => clear.has(p))) {
                seasons.push({ ...one, id, states, told: one.told ??= new Set() });
                for (const each of mine) if (each.p.SeasonId === id) rest.delete(each);
            }
            single.push(...rest);
            return false;
        }
        const putBack = async (one: Marked) => {
            // Only Jellyfin's unplayed call can clear a play date. Where nothing was known before, one is enough for all of it.
            if (!one.states.length || !(inVersions(one.states) || one.states.every(untouched))) { await look(one); return; }
            let sent = false;
            const gone = async () => { if (!sent) throw Error('Nothing was sent'); const left = new Set((await statesOf(item, one.id)).filter(p => !p.Played).map(p => p.Id)); return one.states.every(p => left.has(p.Id)) ? 'done' : 'partly'; };
            const known = await write(() => mark('DELETE', one, async () => sent = await look(one)), gone, check);
            if (!known) throw Error('No answer');
        };
        await inTurn(marked, putBack);
        await inTurn(seasons, putBack);
        await inTurn(single, async ({ p, part }) => {
            check();
            if (!part && !p.LastPlayedDate) { cleared.add(p); await jf(played(p.Id), { method: 'DELETE' }); }
            if (!part && untouched(p)) return;
            check();
            await jf(`/UserItems/${p.Id}/UserData?userId=${userId()}`, { method: 'POST', body: part ?? whole(p) });
        });
        if (unread) throw Error('Not everything could be read');
        return alone;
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
        /** Takes it back on the server. Nothing was changed there when `prior` is not known. @returns Whether something stays marked, as it may have been watched since. */
        async rewind(swipe: Swipe): Promise<boolean> {
            const { item, prior, unsure } = swipe;
            if (!prior) return false;
            if (Array.isArray(prior)) {
                if (unsure) await ended(item, prior);
                const alone = await restore(swipe, prior);
                if (!unsure) return alone.size > 0;
                // It was not at its end after all, and has marked some of them again.
                const played = new Set((await Promise.all(prior.map(({ id }) => statesOf(item, id)))).flat().filter(p => p.Played).map(p => p.Id));
                if (prior.some(({ states }) => states.some(p => !p.Played && played.has(p.Id) && !alone.has(p.Id)))) throw Error('Marked again');
                return alone.size > 0;
            }
            const id = item.SeriesId || item.Id, check = samePerson(), { likes } = await likeOf(id);
            check();
            // Rated anew since the swipe, or not at all any more.
            if (likes !== true && likes !== prior.likes) return false;
            // A title the user had liked, or disliked, gets that rating back.
            await (prior.likes === undefined ? jf(rating(id), { method: 'DELETE' }) : jf(`${rating(id)}&likes=${prior.likes}`, { method: 'POST' }));
            return false;
        }
    };
}
