/**
 * jellyfin-web keeps what the server answered: queries for a day, drawn at once and asked again after a minute at the
 * earliest, and the views that Back brings again. After a title was hidden or guarded, let through again, or a rule changed,
 * these would show it as it was. So what is concerned is asked for again as soon as this page learns of it, and as a
 * page starts, before its first card (docs/rewrite/live.md).
 */
import type { BootstrapResponse } from '../../contracts/generated';
import { queryClient, sayRefreshNeeded, type QueryClient, type KeptQuery } from '../../host/jellyfin-pages-host';
import type { LoaderNamespace } from '../../host/bootstrap-pages-host';
import { isRecord, plainId } from './keys';
import { keptFor } from './kept-note';
import { createOpenPages } from './open-pages';
import { after } from './page-update';

/** What an answer can hold besides titles. */
const NOT_TITLES: ReadonlySet<unknown> = new Set(['CollectionFolder', 'UserView', 'Genre', 'MusicGenre', 'Studio', 'Person', 'Year']);

/** Whether an answer holds titles, or is a list that could have held some. */
function holdsTitles(value: unknown, depth = 0): boolean {
    if (Array.isArray(value)) return value.length ? depth < 6 && value.some(each => holdsTitles(each, depth + 1)) : depth === 0;
    if (!isRecord(value)) return false;
    if (typeof value.Id === 'string' && typeof value.Type === 'string') return !NOT_TITLES.has(value.Type);
    if (Array.isArray(value.Items) && !value.Items.length) return true;
    return depth < 6 && Object.values(value).some(each => typeof each === 'object' && holdsTitles(each, depth + 1));
}

/** A short digest: the text itself would be written to the browser's store with every answer. */
function mixed(text: string): [high: number, low: number] {
    let high = 0xdeadbeef, low = 0x41c6ce57;
    for (let index = 0; index < text.length; index++) {
        const code = text.charCodeAt(index);
        high = Math.imul(high ^ code, 2654435761);
        low = Math.imul(low ^ code, 1597334677);
    }
    return [high, low];
}
const written = (high: number, low: number): string => `${(high >>> 0).toString(36)}.${(low >>> 0).toString(36)}`;

/** The server names fields `ItemId`, the page `itemId`. */
const fieldOf = (from: Record<string, unknown>, name: string): unknown => from[name] ?? from[name.charAt(0).toLowerCase() + name.slice(1)];
/**
 * The hidden list, as the server has it or as the page does; '' when it holds nothing. It can hold thousands, and this runs
 * at each page start and each hide: the titles are added up in any order, so none is sorted or written out.
 */
function hiddenOf(list: unknown, switches: string): string {
    const items = isRecord(list) ? Object.entries(fieldOf(list, 'Items') ?? {}) : [];
    if (!isRecord(list) || !items.length) return '';
    let [high, low] = mixed(switches + JSON.stringify(Object.entries(fieldOf(list, 'Settings') ?? {}).map(([name, value]) => name.toLowerCase() + String(value)).sort()));
    for (const [key, item] of items) {
        const [one, two] = isRecord(item) ? mixed(`${plainId(key)} ${plainId(fieldOf(item, 'ItemId'))} ${String(fieldOf(item, 'HideScope') ?? '')}`) : [0, 0];
        high = high + one | 0;
        low = low + two | 0;
    }
    return written(high, low);
}

interface Rules { start: string | undefined; account: string | undefined; guarded: string; hidden: string; switches: string }
/** Everything that decides which titles this user's answers hold and what they say of them. */
function rulesOf({ Live, PublicConfig, Prefetched, UserSettings }: BootstrapResponse): Rules {
    const counts = Live.Answers.split('.'), guard = Prefetched?.SpoilerBlurSeries;
    const guards = guard && [guard.Series, guard.Movies, guard.Collections].some(list => Object.keys(list ?? {}).length > 0);
    // Not every user is told each of the guard's settings: the count of all saves stands for those.
    const guarded = guards ? written(...mixed(JSON.stringify([guard, counts.slice(0, 2), Object.entries(PublicConfig).filter(([name]) => name.startsWith('Spoiler')).sort()]))) : '';
    const switches = `${PublicConfig.HiddenContentEnabled} ${PublicConfig.RemoveContinueWatchingEnabled || UserSettings.Settings?.RemoveContinueWatchingEnabled} `;
    // A digest of the account's rights (its libraries, its age limit), which a restart does not change.
    return { start: counts[0], account: counts[counts.length - 1], guarded, hidden: hiddenOf(UserSettings.HiddenContent, switches), switches };
}
const titlesOf = ({ guarded, hidden }: Rules): string => (guarded || hidden ? `${guarded}-${hidden}` : '');
const textOf = (rules: Rules): string => [rules.start, rules.account, titlesOf(rules)].join('|');
/** Nothing was hidden or guarded then and the account may see what it saw: only the server started again and counts anew. */
const onlyRestarted = (before: unknown, { account }: Rules): boolean => typeof before === 'string' && before.endsWith(`|${account ?? ''}|`);

export function createKeptAnswers(JE: LoaderNamespace) {
    /** Kept answers can still come from the browser's store this long after the page has its configuration. */
    const STORE_MS = 10_000;
    const pages = createOpenPages(JE);
    /** What the answers of this page are from. */
    let from: Rules | null = null;
    let user = '';
    /** Answers on the page that still hold a title hidden here since: asked for again once nothing shows them. */
    const onPage = new Set<KeptQuery>();
    let stopWatching: (() => void) | null = null;

    const isKept = (query: KeptQuery): boolean => holdsTitles(query.state.data);
    /** Forgets those nothing shows. Not one that is being renewed: that would end the request too, and the row that waits for it stay empty. */
    const forget = (client: QueryClient): void => { client.removeQueries({ predicate: query => !query.isActive() && query.state.fetchStatus === 'idle' && isKept(query) }); };
    /**
     * Those on the page stay until their new answer is there. A request under way is given up for a new one, as its answer may be the old one and nothing
     * on the page may hide what is too much in it. Whoever began it gets the new answer, but only once, and whoever joined it gets none (query-core
     * 5.91.2): a row that waits has to ask again too (`pages.askAgain`).
     */
    function drop(client: QueryClient): void {
        forget(client);
        void client.refetchQueries({ predicate: isKept });
        forgetOnPage();
    }
    function forgetOnPage(): void {
        onPage.clear();
        stopWatching?.();
        stopWatching = null;
    }
    /** The rules are noted down with the last of them: a page that is closed before starts without these answers. */
    function askOnceLeft(client: QueryClient, noteRules: () => void): void {
        forget(client);
        void client.refetchQueries({ predicate: query => !query.isActive() && isKept(query) });
        for (const query of client.getQueryCache().getAll()) if (query.isActive() && isKept(query)) onPage.add(query);
        const look = (): void => {
            for (const query of [...onPage]) {
                if (query.isActive()) continue;
                onPage.delete(query);
                void client.refetchQueries({ predicate: each => each === query });
            }
            if (onPage.size) return;
            forgetOnPage();
            noteRules();
        };
        stopWatching?.();
        stopWatching = client.getQueryCache().subscribe(() => { attempt(look); });
        look();
    }
    /** Under way since before the change, so the answer may be the old one. (With an older answer there: `drop`.) */
    function askUnderWayAgain(client: QueryClient): void {
        for (const query of client.getQueryCache().getAll()) {
            if (query.state.fetchStatus !== 'fetching' || query.state.data !== undefined) continue;
            const again = (): void => { if (isKept(query)) void client.refetchQueries({ predicate: each => each === query }); };
            query.promise?.then(again, () => undefined);
        }
    }
    /** The rules are kept among the answers themselves: they come, go and are stored together. */
    const place = (user: string): readonly unknown[] => ['User', user, 'JellyfinEnhanced', 'rules'];

    function attempt(what: () => void): void {
        try { what(); }
        catch (error) { console.warn('🪼 Jellyfin Enhanced: Jellyfin could not be asked again for what it keeps:', error); }
    }

    return {
        /**
         * Jellyfin has signed in and may draw now. Nothing to do once the server has said which rules count. Until then: where these answers were kept with something
         * hidden or guarded, there may be more of it by now: Jellyfin asks the server instead, which leaves it out. What it asks for already it does not draw from here.
         */
        awaited(userId: string): void {
            if (user !== userId) attempt(() => {
                const client = queryClient(), rules = client?.getQueryData(place(userId));
                if (client && typeof rules === 'string' && !rules.endsWith('|')) forget(client);
            });
        },
        /** This page starts, or another user is there, with this answer. */
        started(answer: BootstrapResponse): void {
            keptFor(JE.live!, answer.Live.Kept);
            attempt(() => {
                const client = queryClient();
                from = rulesOf(answer);
                user = answer.UserId;
                forgetOnPage();
                if (!client) return;
                const before = client.getQueryData(place(answer.UserId)), now = textOf(from);
                client.setQueryData(place(answer.UserId), now);
                if (before === now || (!titlesOf(from) && (before === undefined || onlyRestarted(before, from)))) return;
                drop(client);
                if (before !== undefined) return;
                // Jellyfin may not have read its store yet. What comes from there is older than this page, and comes all at once.
                let due = false;
                const stop = client.getQueryCache().subscribe(({ type, query }) => {
                    const at = (query?.state as { dataUpdatedAt?: number } | undefined)?.dataUpdatedAt;
                    if (due || type !== 'added' || !query || !at || at >= performance.timeOrigin || !isKept(query)) return;
                    due = true;
                    after(0, () => { due = false; attempt(() => { drop(client); }); });
                });
                after(STORE_MS, stop);
            });
        },
        /** The server's newer answer for the same user, once the features for privacy have it. */
        changed(answer: BootstrapResponse): void {
            attempt(() => {
                const before = from, now = from = rulesOf(answer), client = queryClient();
                if (before && textOf(before) === textOf(now)) return;
                client?.setQueryData(place(answer.UserId), textOf(now));
                // A server that only started again counts anew.
                if (before && before.start !== now.start && before.account === now.account && titlesOf(before) === titlesOf(now)) return;
                if (client) {
                    drop(client);
                    askUnderWayAgain(client);
                } else sayRefreshNeeded();
                pages.askAgain();
            });
        },
        /**
         * A save made here has stored this hidden list, and the page shows it. When that only hides more, every card of it is
         * off the page already: lists and rows are asked for again after somebody has left them, and nothing is drawn now.
         */
        hidden(list: unknown, onlyHides: boolean): void {
            keptFor(JE.live!);
            attempt(() => {
                const before = from, client = queryClient();
                if (!before) return;
                const now = from = { ...before, hidden: hiddenOf(list, before.switches) };
                if (textOf(before) === textOf(now)) return;
                if (!client) sayRefreshNeeded();
                else {
                    const noteRules = (): void => { client.setQueryData(place(user), textOf(now)); };
                    if (onlyHides) askOnceLeft(client, noteRules);
                    else {
                        noteRules();
                        drop(client);
                    }
                    askUnderWayAgain(client);
                }
                pages.askAgain(onlyHides);
            });
        },
        /** Somebody goes on to another page. */
        left: pages.left,
        redrawDetails: pages.redrawDetails
    };
}
export type KeptAnswers = ReturnType<typeof createKeptAnswers>;
