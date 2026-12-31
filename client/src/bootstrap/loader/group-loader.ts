import { client, read, type LoaderClient } from '../../host/bootstrap-pages-host';
import { broughtIntoOldPage, resetBundleGlobals, takeBundle, takeGroupBundles, type DefinedBundle, type GroupPace } from '../../host/component-groups-host';
import {
    BUNDLE_IDLE_TIMEOUT_MS, filterComponentManifest, getComponentScriptList, runBundleModules, waitForIdle, type RunStep
} from './component-loader';
import type { FirstView } from './first-view';
import { isRecord } from './keys';
import { fetchScripts, loadScripts, scriptRan, serverAnswers } from './script-loader';
import { addressOf, getScriptVersion, isDevMode } from './script-tag';

// Component groups.
//
// js/component-groups.json assigns the manifest's modules to named groups; every module it does not
// list belongs to the implicit "core" group. The server serves any set of groups as one script
// (bundle.js?g=a,b). Only the groups a page needs are downloaded and run: "core" always, the others
// when their feature is enabled and their route, surface or trigger appears (group-rules.ts). A
// group's modules run in manifest order, after the groups it names in "after", and its stage-6
// initializers run right after them. A page of JE's own delivered behind a sidebar link is stood in for
// by a small entry group until it is opened (page-rules.ts, page-opener.ts). Dev mode, and any group whose bundle request fails, loads that
// group's files one by one instead: the same files in the same order.

export const CORE_GROUP = 'core';
const GROUP_ID_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
/** A group whose files could not all be fetched is asked for again after 5 s, doubling to a minute. */
const GROUP_RETRY_DELAY_MS = 5000;
const GROUP_RETRY_MAX_DELAY_MS = 60_000;
/** The page the user waits for: every 5 s, and every 30 s once that has been in vain for two minutes. */
const WAITED_RETRIES = 24;
const WAITED_RETRY_DELAY_MS = 30_000;

export interface ResolvedGroup {
    id: string; after: string[]; scripts: string[];
    /** It counts as loaded, but nothing of it ran: the server runs another build by now. */
    passedOver?: boolean;
}
/**
 * The resolved groups of this page load: `order` is the run order ("core" first), and `whole` is true
 * when no usable groups file was available and "core" is the entire manifest.
 */
export interface ComponentGroups { order: string[]; byId: Record<string, ResolvedGroup>; whole: boolean }

/**
 * Resolve the "groups" array of js/component-groups.json against the manifest, exactly as
 * Features/Platform/Services/ClientScriptBundle.cs does: ids are unique and well formed, every listed
 * module is in the manifest and in one group only, and "after" names earlier groups only (so the file
 * order is a valid run order). Null for anything else.
 */
export function resolveComponentGroups(scripts: readonly string[], rawGroups: unknown): ComponentGroups | null {
    if (!Array.isArray(rawGroups)) return null;
    const position = new Map(scripts.map((path, index) => [path, index]));
    const owner = new Set<string>();
    const order = [CORE_GROUP];
    const byId: Record<string, ResolvedGroup> = Object.create(null);
    byId[CORE_GROUP] = { id: CORE_GROUP, after: [], scripts: [] };
    for (const entry of rawGroups) {
        const id = isRecord(entry) && typeof entry.id === 'string' ? entry.id : '';
        if (!isRecord(entry) || !GROUP_ID_PATTERN.test(id) || byId[id]) return null;
        const after: string[] = [];
        if (entry.after !== undefined) {
            if (!Array.isArray(entry.after)) return null;
            for (const name of entry.after) {
                if (typeof name !== 'string' || name === id || !byId[name]) return null;
                if (name !== CORE_GROUP && !after.includes(name)) after.push(name);
            }
        }
        if (!Array.isArray(entry.modules) || entry.modules.length === 0) return null;
        const own: string[] = [];
        for (const module of entry.modules) {
            const path = typeof module === 'string' ? module.trim() : '';
            if (!position.has(path) || owner.has(path)) return null;
            owner.add(path);
            own.push(path);
        }
        own.sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0));
        byId[id] = { id, after, scripts: own };
        order.push(id);
    }
    byId[CORE_GROUP] = { id: CORE_GROUP, after: [], scripts: scripts.filter(path => !owner.has(path)) };
    return { order, byId, whole: false };
}

/** Every module as "core": one bundle, run whole. */
function wholeManifest(scripts: string[]): ComponentGroups {
    const byId: Record<string, ResolvedGroup> = Object.create(null);
    byId[CORE_GROUP] = { id: CORE_GROUP, after: [], scripts };
    return { order: [CORE_GROUP], byId, whole: true };
}

const isModuleList = (value: unknown): value is Array<() => void> =>
    Array.isArray(value) && value.length > 0 && value.every(entry => typeof entry === 'function');

/** "core" did not arrive whole and may still come. Nothing of it has run, so the whole batch may be asked for again. */
export const CORE_UNAVAILABLE = new Error('JE did not arrive');

export interface EnsureOptions {
    /**
     * 'boot' waits for idle time before requesting and runs the modules in idle time, or beside the `view` it is given; 'background' (a
     * page the user went to) requests at once but still runs the modules in idle time, so jellyfin-web
     * draws the new view first; 'now' (the default: something was asked for directly) requests at once
     * and runs without waiting for idle time.
     */
    pace?: GroupPace;
    /** Boot: the caller runs the groups' stage-6 initializers itself, and a failure is its to report. */
    boot?: boolean;
    /** Boot: the page's first view, which the modules must not hold up; none on a page that has none. */
    view?: FirstView | null;
    /**
     * Groups nothing is waiting for yet, loaded ahead of their first use (the More Info modal). The batch
     * runs beside the queue, does not nudge the page's observers, and stops waiting for idle time once a
     * 'now' call asks for one of its groups.
     */
    prefetch?: boolean;
    /**
     * One of JE's pages, which the user opens or is about to open. It waits for nothing it does not need: its code is
     * fetched ahead of the pictures the browser still has queued, and runs beside the queue as soon as the groups it
     * is after have run.
     */
    page?: boolean;
}

/** A prefetch or a page still loading: its run, and whether its modules still wait for idle time. */
interface Prefetch { readonly run: Promise<void>; readonly paced: { idle: boolean } }

/** What the loader asks of the rules and features around it (group-triggers.ts). */
export interface GroupLoaderHooks {
    /** The groups a group's rule loads along with it. */
    companions(id: string): readonly string[];
    /** Runs right after "core" in a split manifest, before every other group's modules (the Home tabs). */
    afterCore(): void;
    /** Groups loaded after boot have run: start their features. `prefetched`: nothing waits for them yet. */
    loaded(ids: string[], prefetched: boolean): void;
    /** Some groups of a batch could not be fetched, or not all of their files. */
    failed(): void;
    /** Whether the user is looking at the address of a group's page and waits for it: the pause before it is asked for again does not grow. */
    waitedFor(id: string): boolean;
    /** These have run. A page that is opened, or that somebody looks at, is drawn once it can show what it showed last. */
    pagesReady?(ids: readonly string[], opened?: boolean): unknown;
    /** The code of one of JE's pages is being asked for; returns what to call when it has arrived. */
    awaitsPage?(): (() => void) | undefined;
}

export type GroupLoader = ReturnType<typeof createGroupLoader>;

/** Group id -> what a bundle defined for it. `whole`, on "core" only: the answer was the whole bundle, whatever was asked for. */
type GroupBundles = Record<string, (DefinedBundle & { whole?: true }) | undefined>;
/** A bundle's place among what the browser still has to fetch. 'auto' is behind every picture, as for any script a script adds. */
type BundlePriority = 'low' | 'auto' | 'high';

/** All component-group state. plugin.js is one entry, so exactly one instance exists. */
export function createGroupLoader(hooks: GroupLoaderHooks) {
    let groups: ComponentGroups | null = null;
    /** Why the manifest could not be read, when the whole bundle is being loaded without it. */
    let manifestError: unknown = null;
    /** Group id -> 'loading' | 'ready'. A group that is absent has not been asked for. */
    const states: Record<string, 'loading' | 'ready'> = Object.create(null);
    /** Batches run one after another, in the order they were asked for. A prefetch and a page are the exception: they run beside this queue. */
    let queue: Promise<void> = Promise.resolve();
    /** Group id -> the prefetch or page loading it, until that has run. */
    const prefetches = new Map<string, Prefetch>();
    /**
     * Group id -> the run of the batch loading it (queued or beside the queue), its stage-6 initializers included,
     * until that has finished. A page, and a call that waits for one or for a prefetch, wait for these runs, not the queue.
     */
    const runs: Record<string, Promise<void>> = Object.create(null);
    /** Group id -> the request for its code made ahead of the batch that runs it (`prepare`), until that takes it. */
    const prepared = new Map<string, Promise<GroupBundles | null>>();
    /** Asks for what is only prefetched so far. */
    let takePrefetched: (() => void) | null = null;
    /** An answer was the whole bundle, whatever was asked for: asking ahead for more would only bring it again. */
    let wholeAnswered = false;
    /** Groups a page the user opened waits for: a batch holding one stops waiting for idle time, even if it began as a prefetch. */
    const urgent = new Set<string>();
    /**
     * Group id -> time (ms) before which a group whose load failed is not retried on a mere page
     * change, so an unreachable server is not asked again on every DOM change. The pause doubles with each
     * failure in a row.
     */
    const retryAfter: Record<string, number> = Object.create(null);
    const retryCount: Record<string, number> = Object.create(null);

    /**
     * Set the page's component groups from the bootstrap payload when it carries them, otherwise from the
     * embedded files. Without a usable groups file every module is "core" and the whole manifest loads as
     * one bundle, as it did before groups existed.
     */
    async function setGroups(bootstrap: { ComponentScripts?: unknown; ComponentGroups?: unknown } | null): Promise<void> {
        let scripts: string[] = [];
        try {
            scripts = await getComponentScriptList(bootstrap ? bootstrap.ComponentScripts : null);
        } catch (error) {
            // Dev mode loads file by file and cannot start without the list. The whole bundle can: only its
            // per-file fallback needs the list, and reports this error then.
            if (isDevMode()) throw error;
            manifestError = error;
        }
        let rawGroups: unknown = bootstrap ? bootstrap.ComponentGroups : null;
        if (!Array.isArray(rawGroups) && !bootstrap && scripts.length) {
            try {
                const file = await read(addressOf('component-groups.json'));
                rawGroups = isRecord(file) ? file.groups : null;
            } catch (error) {
                console.warn('🪼 Jellyfin Enhanced: Could not load the component-group file — loading every component script.', error);
            }
        }
        const resolved = scripts.length ? resolveComponentGroups(scripts, rawGroups) : null;
        if (!resolved && Array.isArray(rawGroups)) {
            console.warn('🪼 Jellyfin Enhanced: The component-group file is not usable — loading every component script.');
        }
        groups = resolved ?? wholeManifest(scripts);
    }

    /**
     * The given groups plus "core", everything they are (transitively) "after" and the groups their rules
     * load along with them, in run order. Unknown ids are dropped.
     */
    function withRequired(current: ComponentGroups, ids: readonly string[], companions = hooks.companions): string[] {
        const wanted = new Set([CORE_GROUP]);
        const add = (id: string): void => {
            const group = current.byId[id];
            if (!group || wanted.has(id)) return;
            wanted.add(id);
            group.after.forEach(add);
            companions(id).forEach(add);
        };
        ids.forEach(add);
        return current.order.filter(id => wanted.has(id));
    }

    /** The address of one script holding the given groups. */
    const bundleUrl = (api: LoaderClient, current: ComponentGroups, ids: readonly string[]): string =>
        api.getUrl(`/JellyfinEnhanced/bundle.js?${current.whole ? '' : `g=${ids.join(',')}&`}v=${getScriptVersion()}${import.meta.oldEngine ? '&old=1' : ''}`);

    /** Request that script and resolve with what it defined, or null when it defined nothing: it did not come, or something else came in its place. */
    async function fetchBundle(api: LoaderClient, current: ComponentGroups, ids: readonly string[], priority: BundlePriority): Promise<GroupBundles | null> {
        if (current.whole) resetBundleGlobals();
        const arrived = priority === 'high' ? hooks.awaitsPage?.() : undefined;
        let bundles: GroupBundles = {};
        const ran = await scriptRan(bundleUrl(api, current, ids), () => {
            const whole = takeBundle();
            bundles = current.whole ? { [CORE_GROUP]: whole } : takeGroupBundles(ids);
            // One copy of the script can stand for every address of it: the Jellyfin app for Samsung TVs that Apps2Samsung
            // installs carries the whole bundle, of the version JE had then, and a cache may ignore the query.
            if (!current.whole && ids.includes(CORE_GROUP) && !bundles[CORE_GROUP] && isModuleList(whole.modules)) {
                bundles[CORE_GROUP] = { ...whole, whole: true };
                wholeAnswered = true;
            }
            return ids.some(id => isModuleList(bundles[id]?.modules));
        }, script => { if (priority !== 'auto') script.setAttribute('fetchpriority', priority); });
        arrived?.();
        return ran ? bundles : null;
    }

    /**
     * Download the groups the first plan is expected to ask for, before the host has signed in when it leaves the browser
     * idle. The script only defines functions, so nothing of JE runs before a batch takes it. `rules` are the plan's own,
     * over the configuration it is made from; a second call asks only for what that one adds. Returns the planned groups,
     * null when there is nothing to plan with. Where the browser does not have them yet (`had`), they would share the connection
     * with Jellyfin's own code, which has to be there before anything can be drawn: then they are only prefetched, which the
     * browser does once nothing else waits, and asked for when they have come, or by the next call: at the same address, so they come once.
     */
    function prepare(api: LoaderClient, bootstrap: { ComponentScripts?: unknown; ComponentGroups?: unknown },
        rules: { needed(order: readonly string[]): string[]; companions(id: string): readonly string[] }, had = true): string[] | null {
        const current = resolveComponentGroups(filterComponentManifest(bootstrap.ComponentScripts) ?? [], bootstrap.ComponentGroups);
        if (!current || isDevMode()) return null;
        takePrefetched?.();
        const planned = withRequired(current, rules.needed(current.order), rules.companions);
        const ids = wholeAnswered ? [] : planned.filter(id => !prepared.has(id));
        if (!ids.length) return planned;
        const ask = (): void => {
            takePrefetched = null;
            const request = fetchBundle(api, current, ids, 'low');
            for (const id of ids) prepared.set(id, request);
        };
        if (had) { ask(); return planned; }
        takePrefetched = ask;
        document.head.append(Object.assign(document.createElement('link'), { rel: 'prefetch', as: 'script', href: bundleUrl(api, current, ids), onload: () => takePrefetched?.() }));
        return planned;
    }

    /** The given groups' modules, as far as they came; null in dev mode, which never requests bundles. */
    async function requestBundle(current: ComponentGroups, ids: readonly string[], priority: BundlePriority): Promise<GroupBundles | null> {
        if (isDevMode()) return null;
        const bundles: GroupBundles = {};
        for (const id of ids) {
            const request = prepared.get(id);
            prepared.delete(id);
            if (!current.whole) Object.assign(bundles, await request);
        }
        const missing = ids.filter(id => !bundles[id]);
        if (!missing.length || bundles[CORE_GROUP]?.whole) return bundles;
        // At boot jellyfin-web is about to draw its first view, so what was not asked for ahead is fetched and parsed
        // once it is idle, at low fetch priority.
        if (priority === 'low') await waitForIdle(BUNDLE_IDLE_TIMEOUT_MS);
        return { ...bundles, ...await fetchBundle(client(), current, missing, priority) };
    }

    /** Whether a bundle defined exactly the modules a group lists. */
    const isComplete = (current: ComponentGroups, group: ResolvedGroup, bundle: DefinedBundle | undefined): bundle is { modules: Array<() => void>; total: number } =>
        !!bundle && isModuleList(bundle.modules) && bundle.modules.length === bundle.total
        && (current.whole || bundle.total === group.scripts.length);

    /** A group's files for the per-file loader; in whole mode the manifest may still have to be reported missing. */
    function filesOf(current: ComponentGroups, group: ResolvedGroup): string[] {
        if (current.whole && !group.scripts.length) {
            throw manifestError ?? new Error('Could not load the component-script manifest: it is empty');
        }
        return group.scripts;
    }

    /** Files nothing answered for while the server was there. The second time they count as absent: a content blocker, say, keeps one out for good. */
    const missed = new Set<string>();
    /**
     * Of the files of groups about to load one by one, those that may still come: the groups they belong to are left for another
     * time. Half a group would run into errors, and nobody could tell what of it is there. A file counts as absent, and the rest runs
     * without it, only when the server says so or stays silent about it twice while it answers otherwise. For core, which the page
     * waits for, the second time is at once: the server may have come back between two of its files. Nothing is held back in dev
     * mode, where the file somebody is working on may be missing.
     * `replaced`: the server runs another build by now, so the files of this page's build will not come any more; it names those
     * that were answered with what renews the page.
     */
    async function askForFiles(current: ComponentGroups, ids: readonly string[]): Promise<{ toCome: Set<string>; replaced?: string[] }> {
        if (isDevMode()) return { toCome: new Set() };
        const names = ids.flatMap(id => current.byId[id]?.scripts ?? []);
        const fetched = broughtIntoOldPage() ? [] : await fetchScripts(names);
        const there = fetched.includes('here') && fetched.some(answer => answer === 'gone' || answer === 'silent') && await serverAnswers();
        if (there) for (const [index, name] of names.entries()) {
            if (fetched[index] !== 'silent' || !current.byId[CORE_GROUP]?.scripts.includes(name)) continue;
            missed.add(name);
            fetched.splice(index, 1, ...await fetchScripts([name]));
        }
        const replaced = names.filter((_, index) => fetched[index] === 'replaced');
        if (replaced.length || broughtIntoOldPage()) return { toCome: new Set(), replaced };
        const toCome = new Set(names.filter((name, index) => {
            const answer = fetched[index];
            if (answer === 'here') { missed.delete(name); return false; }
            if (answer === 'failed' || !there) return true;
            if (answer === 'gone') return false;
            const again = missed.has(name);
            missed.add(name);
            return !again;
        }));
        return { toCome };
    }

    /**
     * Run one batch of groups, in order: each group's modules from the bundle when the request defined
     * them, otherwise its files one by one (dev mode, a failed request, or a bundle that defined nothing
     * because of a syntax error: then only the broken file fails, as before bundles existed). An answer that is the
     * whole bundle runs as one, and the page goes on as if it had no groups: its modules need not be the manifest's,
     * so there is no telling which group each belongs to.
     */
    async function runBatch(current: ComponentGroups, ids: readonly string[], pending: Promise<GroupBundles | null>, idle: () => boolean, view: FirstView | null): Promise<void> {
        const bundles = await pending;
        const whole = !current.whole && (groups?.whole || bundles?.[CORE_GROUP]?.whole);
        if (whole) {
            for (const id of ids) if (id !== CORE_GROUP) delete states[id];
            if (groups?.whole) return; // An earlier batch has run everything.
            current = groups = wholeManifest([]);
            ids = [CORE_GROUP];
        }
        const defined = (id: string): Array<() => void> | null => {
            const group = current.byId[id];
            const bundle = bundles?.[id];
            return group && isComplete(current, group, bundle) ? bundle.modules : null;
        };
        if (!isDevMode() && !ids.every(id => defined(id))) {
            console.warn('🪼 Jellyfin Enhanced: Component bundle did not define its modules — loading every component script.');
        }
        /** Groups of this batch that did not run. */
        const left = new Set<string>();
        /** Whether what a group is after has run, in this batch or an earlier one. In dev mode a group runs whatever is missing. */
        const stands = (group: ResolvedGroup): boolean =>
            isDevMode() || group.after.every(id => (ids.includes(id) ? !left.has(id) : states[id] === 'ready'));
        /** Leave a group unasked-for, so that the next trigger tries again, instead of it staying missing until a reload. */
        const leave = (id: string): void => {
            left.add(id);
            delete states[id];
            const failures = retryCount[id] = (retryCount[id] ?? 0) + 1;
            // What the page waited for needs is asked for with it: its pause does not grow either.
            retryAfter[id] = Date.now() + (!ids.some(each => hooks.waitedFor(each)) ? Math.min(GROUP_RETRY_MAX_DELAY_MS, GROUP_RETRY_DELAY_MS * 2 ** (failures - 1))
                : failures <= WAITED_RETRIES ? GROUP_RETRY_DELAY_MS : WAITED_RETRY_DELAY_MS);
        };
        /** Count a group as loaded though nothing of it runs: the server runs another build by now. */
        const passOver = (id: string): void => {
            const group = current.byId[id];
            if (group) group.passedOver = true;
            states[id] = 'ready';
        };
        // Consecutive groups that load file by file go in as one ordered set of script tags, so their
        // downloads overlap as they always have.
        let fileGroups: ResolvedGroup[] = [];
        const flushFiles = async (): Promise<void> => {
            if (!fileGroups.length) return;
            const loading = fileGroups;
            fileGroups = [];
            const { toCome, replaced } = await askForFiles(current, loading.map(group => group.id));
            if (replaced) {
                // What is left of the old build does not make a group. It counts as loaded: only a new page helps, and that is on its way.
                await loadScripts(replaced);
                for (const { id } of loading) passOver(id);
                return;
            }
            const running: ResolvedGroup[] = [];
            for (const group of loading) {
                // Every other group needs core, which runs first: end the batch here, before anything of it has run.
                if (group.id === CORE_GROUP && group.scripts.some(name => toCome.has(name))) throw CORE_UNAVAILABLE;
                if (stands(group) && !group.scripts.some(name => toCome.has(name))) running.push(group);
                else leave(group.id);
            }
            if (!running.length) return;
            const results = await loadScripts(running.flatMap(group => group.scripts));
            const anyLoaded = results.some(Boolean); // Nothing at all: offline since?
            if (!anyLoaded && running[0]?.id === CORE_GROUP) throw CORE_UNAVAILABLE;
            for (const { id } of running) {
                if (anyLoaded) states[id] = 'ready';
                else leave(id);
            }
        };
        // Consecutive groups that came in the bundle run as ONE list of modules, paced as one run. Run group
        // by group, each run would begin with its own wait for idle time, and a boot of twenty groups would
        // spread its modules over a second or more: modules that start work as they load (Seerr's fetch and
        // draw) would then finish before stage 6 had started the features they consult (Hidden Content),
        // which follows the last module.
        let steps: RunStep[] = [];
        let bundleGroups: string[] = [];
        const flushBundles = async (): Promise<void> => {
            if (!bundleGroups.length) return;
            const running = bundleGroups;
            const list = steps;
            steps = [];
            bundleGroups = [];
            await runBundleModules(list, () => idle() && !ids.some(id => urgent.has(id)), view);
            for (const id of running) states[id] = 'ready';
        };
        for (const id of ids) {
            const group = current.byId[id];
            if (!group) continue;
            // JE's own Home tabs are registered between "core" and every other group's modules, so the tabs
            // keep one order (group-triggers.ts registerPageTabs).
            const needsTabs = id === CORE_GROUP && !current.whole;
            const modules = defined(id);
            if (modules) {
                await flushFiles();
                if (!stands(group)) { leave(id); continue; }
                // The browser may have kept this one of the old build, but not what it stands on.
                if (group.after.some(base => current.byId[base]?.passedOver)) { passOver(id); continue; }
                modules.forEach((run, index) => steps.push({ run, name: group.scripts[index] ?? '' }));
                bundleGroups.push(id);
                if (needsTabs) steps.push({ run: hooks.afterCore, name: 'plugin.js (Home tab registration)', loaderStep: true });
            } else {
                await flushBundles();
                fileGroups.push({ ...group, scripts: filesOf(current, group) });
                if (needsTabs) {
                    await flushFiles();
                    hooks.afterCore();
                }
            }
        }
        await flushBundles();
        await flushFiles();
    }

    /** The prefetches still loading some of these groups. */
    const prefetching = (ids: readonly string[]): Prefetch[] =>
        [...new Map(ids.flatMap(id => prefetches.get(id) ?? []).map(prefetch => [prefetch.run, prefetch])).values()];

    /** Start one batch: requested at once, run after the given runs. Rejects as its modules' load does. */
    function startBatch(current: ComponentGroups, missing: readonly string[], after: readonly (Promise<void> | undefined)[], paced: { idle: boolean },
        options: EnsureOptions): Promise<void> {
        for (const id of missing) states[id] = 'loading';
        const someoneWaits = options.page || (!paced.idle && !options.prefetch);
        const pending = requestBundle(current, missing, options.pace === 'boot' ? 'low' : someoneWaits ? 'high' : 'auto').catch(() => null);
        return Promise.all(after)
            .then(() => runBatch(current, missing, pending, () => paced.idle, options.view ?? null))
            .then(() => hooks.pagesReady?.(missing, options.page))
            .then(() => {
                if (options.boot) return;
                const loaded = missing.filter(id => states[id] === 'ready');
                for (const id of loaded) {
                    delete retryAfter[id];
                    delete retryCount[id];
                }
                if (loaded.length < missing.length) hooks.failed();
                if (loaded.length) hooks.loaded(loaded, !!options.prefetch);
            });
    }

    /**
     * Make sure the given groups (and everything they must load after) have run, loading whichever have
     * not been asked for yet as one request. The returned promise resolves once they, and every batch
     * asked for before them, have run. Only a boot batch can reject (boot reports it); a later one logs.
     * Groups run in the order they were asked for, so a dependency asked for earlier always runs first.
     * A prefetch and a page run beside that queue: a batch asked for after one waits for it only when it needs one of
     * its groups, and a call that needs a group one is loading resolves once the runs loading its
     * groups have finished, without waiting for later batches it does not need.
     */
    function ensure(ids: readonly string[], options: EnsureOptions = {}): Promise<void> {
        const current = groups;
        if (!current) return Promise.resolve();
        const wanted = withRequired(current, ids);
        const missing = wanted.filter(id => !states[id]);
        const waited = options.pace !== 'boot' && options.pace !== 'background';
        if (missing.length) {
            const paced = { idle: !waited };
            const beside = options.prefetch || options.page;
            const after = options.page ? wanted.map(id => runs[id]) : [queue, ...prefetching(wanted).map(prefetch => prefetch.run)];
            const batch = startBatch(current, missing, after, paced, options);
            const run = batch.catch((error: unknown) => {
                if (!options.boot) console.error('🪼 Jellyfin Enhanced: Failed to load component groups', missing, error);
                for (const id of missing) {
                    if (states[id] !== 'loading') continue;
                    if (error === CORE_UNAVAILABLE) delete states[id];
                    else states[id] = 'ready';
                }
            });
            for (const id of missing) {
                runs[id] = run;
                if (beside) prefetches.set(id, { run, paced });
            }
            if (!beside) queue = run;
            void run.then(() => {
                for (const id of missing) {
                    if (runs[id] !== run) continue;
                    delete runs[id];
                    prefetches.delete(id);
                }
            });
            if (options.boot) return batch;
        }
        const waitingFor = prefetching(wanted);
        if (!waitingFor.length && !options.page) return queue;
        // Asked for directly: someone is waiting, so the rest runs without idle-time waits.
        if (!options.prefetch && waited) for (const prefetch of waitingFor) prefetch.paced.idle = false;
        // Wait for the runs that load these groups (each waited for what it needed), not for the whole queue:
        // a batch asked for after the prefetch began, that these groups do not need, must not hold back the
        // call (a More Info click would otherwise open late, over a newer one).
        return Promise.all(wanted.map(id => runs[id])).then(() => undefined);
    }

    return {
        setGroups, prepare, ensure,
        groups: (): ComponentGroups | null => groups,
        state: (id: string): 'loading' | 'ready' | undefined => states[id],
        states: (): Record<string, 'loading' | 'ready'> => ({ ...states }),
        ready: (): string[] => Object.keys(states).filter(id => states[id] === 'ready'),
        /** When a group whose last load failed may be asked for again on a page change (0: at once). */
        retryAt: (id: string): number => retryAfter[id] ?? 0,
        /** The user has opened this group's page: earlier failures no longer hold it back. */
        askAgain(id: string): void {
            delete retryAfter[id];
            delete retryCount[id];
        },
        /** While a page the user opened waits for a group, its modules run without waiting for idle time. */
        setUrgent(id: string, waiting: boolean): void {
            if (waiting) urgent.add(id);
            else urgent.delete(id);
        },
        settled: (): Promise<void> => Promise.all([queue, ...[...prefetches.values()].map(prefetch => prefetch.run)]).then(() => undefined)
    };
}
