import type { LoaderNamespace } from '../../host/bootstrap-pages-host';
import type { ComponentGroupLoader } from '../../host/component-groups-host';
import { runBesideView } from './component-loader';
import { FEATURE_INITIALIZERS, featureStarts, readExport } from './features';
import type { FirstView } from './first-view';
import { CORE_GROUP, createGroupLoader } from './group-loader';
import { createGroupRules } from './group-rules';
import { isRecord } from './keys';
import { createPageOpener } from './page-opener';
import { visible } from './page-update';
import { createPageWait } from './page-wait';
import { showHomeTab } from './plugin-menus';
import { currentRoute } from './route';
import { FEATURE_PAGES, markerSelector, namesTab, type FeaturePage, type TabPlaceholders } from './page-rules';

/** The first <video> event that says playback is starting; none of them bubbles, so they are captured. */
const VIDEO_EVENTS = ['loadstart', 'play', 'playing'] as const;

export type ComponentGroupsRuntime = ReturnType<typeof createComponentGroups>;

/**
 * The component groups of this page load: what is loaded (group-loader.ts), what is needed
 * (group-rules.ts), and what makes the loader ask again. Publishes `JE.loader`. `pluginPagesInstalled()`
 * says whether the Plugin Pages plugin is there (config-loader.ts): null while the boot could not tell.
 */
export function createComponentGroups(JE: LoaderNamespace, pluginPagesInstalled: () => boolean | null) {
    const rules = createGroupRules(JE, pluginPagesInstalled);
    /** A JE.currentSettings object -> the groups whose stage-6 initializers ran with it (settings are replaced on a user switch). */
    const startedWith = new WeakMap<object, Set<string>>();
    /** The initializers that have run (features.ts). */
    const ran = new Set<string>();
    /** The Home tabs of pages registered here, by the tab's id. */
    const tabs = new Set<string>();
    let retryTimer = 0;
    let retryDueAt = 0;
    let firstView: FirstView | null = null;
    /** From the first module of a boot beside the first view until its last feature has started: frames come in between. */
    let starting: Promise<void> | null = null, allStarted = (): void => {};

    const loader = createGroupLoader({
        companions: id => rules.companions(id),
        afterCore: registerPageTabs,
        loaded(ids, prefetched) {
            for (const start of takeFeatureStarts(ids)) start();
            wait.update();
            if (!prefetched) nudgeObservers();
        },
        failed() {
            wait.update();
            scheduleRetry();
        },
        waitedFor: id => wait.group() === id,
        pagesReady: (ids, opened) => ids.some(id => opened || rules.pages.lookedAt(id, currentRoute())) && JE.live?.kept.known?.ready,
        awaitsPage: () => JE.core.api?.pageAwaits?.()
    });
    const opener = createPageOpener(JE, loader, id => neededGroups().includes(id));
    const wait = createPageWait(JE, loader, rules.pages.opensAtAddress);
    const isGroup = (id: string): boolean => !!loader.groups()?.byId[id];
    /** The groups the current page, config and user need right now. */
    const neededGroups = (placeholders?: TabPlaceholders | null, address?: string): string[] => rules.needed(loader.groups()?.order ?? [], placeholders, address);

    /** Stage 6 for groups whose modules have just run: what to call, now or in slices. */
    function takeFeatureStarts(ids: readonly string[]): Array<() => void> {
        const settings = JE.currentSettings;
        if (settings) {
            const started = startedWith.get(settings) ?? new Set<string>();
            for (const id of ids) started.add(id);
            startedWith.set(settings, started);
        }
        return featureStarts(JE, ids, isGroup, ran);
    }

    /**
     * Stage 6 for every group loaded so far, beside the page's first view, or at once and in one go without one. Groups loaded later run
     * their own entries right after their modules.
     */
    async function startLoadedFeatures(view: FirstView | null): Promise<void> {
        const starts = takeFeatureStarts(loader.ready());
        if (!view) { allStarted(); for (const start of starts) start(); return; }
        firstView = view;
        await runBesideView(starts, view).finally(allStarted);
        // What they have added is laid out here, not in the next frame: that places the tags and lays the page out again, and a press would wait for all of it.
        document.body.getBoundingClientRect();
    }

    /**
     * Register JE's own Home tabs for the pages delivered that way, in FEATURE_PAGES order, right after
     * "core" has run: a tab has to be in the tab strip from the first Home render, while its page loads
     * only when the tab is shown. Each page's custom-tab module registers the same tab when it loads;
     * the registry keeps the first registration of an id.
     */
    function registerPageTabs(): void {
        const config = JE.pluginConfig || {};
        if (typeof JE.nativeTabs?.register !== 'function') return;
        for (const page of FEATURE_PAGES) {
            const [id, titleKey, fallbackTitle, icon] = page.tab;
            if (!config[page.flag] || !config[`${page.delivery}UseNativeTab`]) {
                if (tabs.delete(id)) closeTab(id, page);
                // Home opened by a link to it from before: nothing is shown, or soon another tab that has its number now.
                else if (namesTab(page, currentRoute()) && !document.querySelector('.tabContent.is-active')) showHomeTab();
                continue;
            }
            tabs.add(id);
            const title = titleKey ? (JE.t(titleKey) || fallbackTitle) : fallbackTitle;
            JE.nativeTabs.register(id, title ?? '', panel => {
                const marker = document.createElement('div');
                marker.className = page.marker;
                panel.appendChild(marker);
            }, icon, opened => { opener.prefetch(page.group, opened); });
        }
    }

    /** Take a tab away; whoever is looking at it is shown Jellyfin's own Home tab, as a new page would. */
    function closeTab(id: string, page: FeaturePage): void {
        if (rules.pages.hasActivePlaceholder(page)) showHomeTab();
        JE.nativeTabs?.unregister?.(id);
    }

    /**
     * Give the features of groups that loaded after the page was drawn the DOM change they wait for.
     * Many features start their work from the shared body observer and, started at boot, are woken by
     * the page still filling in; started later, on a page that has already settled, nothing would wake
     * them until the user did something. An empty hidden element added to the body and removed again is
     * that wake-up, and changes nothing else.
     */
    function nudgeObservers(): void {
        if (!document.body) return;
        const marker = document.createElement('span');
        marker.hidden = true;
        document.body.appendChild(marker);
        marker.remove();
    }

    /**
     * Load whatever the current page, config and user need and do not have yet. Called on every
     * navigation, when a Home tab or a video appears and after a user switch; cheap when nothing is
     * missing. `placeholders`: the Home tab watcher's markers (see page-rules.ts).
     */
    function loadNeeded(placeholders?: TabPlaceholders | null): Promise<void> {
        const now = Date.now();
        // A group whose files could not be fetched is asked for again after a pause, not on every
        // page change in between (scheduleRetry).
        const due = neededGroups(placeholders).filter(id => loader.state(id) || loader.retryAt(id) <= now);
        // The page of JE's own somebody looks at now is asked for first, and its modules do not wait for idle time.
        for (const id of due) if (!loader.state(id) && rules.pages.lookedAt(id, currentRoute(), placeholders)) opener.prefetch(id, true);
        // The rest is paced like boot: the modules of a page the user has just gone to run in the gaps jellyfin-web
        // leaves while it draws that page.
        const loading = loader.ensure(due, { pace: 'background' });
        scheduleRetry(placeholders);
        return loading;
    }

    /**
     * Arrange for the groups whose last load failed entirely to be asked for again when their pause is
     * over, without waiting for another trigger. The retry asks only for what the page still needs; if
     * that fails too, the batch schedules the next one, with a longer pause. Nobody looks at a hidden browser tab:
     * there it waits until somebody does.
     */
    function scheduleRetry(placeholders?: TabPlaceholders | null): void {
        const now = Date.now();
        // Only groups the page still needs and that are not being loaded right now.
        const waiting = neededGroups(placeholders).filter(id => !loader.state(id) && loader.retryAt(id) > now).map(id => loader.retryAt(id));
        if (!waiting.length) return;
        const dueAt = Math.min(...waiting);
        if (retryTimer && retryDueAt <= dueAt) return;
        window.clearTimeout(retryTimer);
        retryDueAt = dueAt;
        retryTimer = window.setTimeout(() => {
            retryTimer = 0;
            if (visible()) void loadNeeded();
            else document.addEventListener('visibilitychange', () => { void loadNeeded(); }, { once: true });
        }, dueAt - now + 50);
    }

    /**
     * Give every `exports` function of a group that is not loaded a stand-in that loads the group and
     * then makes the same call, so a caller anywhere (a shortcut, a header button, another feature) needs
     * no knowledge of groups. The group's module replaces the stand-in when it runs. A stand-in returns a
     * promise for the real call's result, so it only suits calls whose result the caller does not use at
     * once.
     */
    function installLazyExports(): void {
        for (const [id, rule] of Object.entries(rules.FEATURE_GROUPS)) {
            if (!rule.exports || !isGroup(id) || loader.state(id)) continue;
            for (const path of rule.exports) {
                const loads = [id, ...(rule.exportGroups?.[path] ?? [])];
                // A dotted export sits on a namespace its module creates; until then an empty one holds the
                // stand-in (the module replaces it).
                const parts = path.split('.');
                const name = parts.pop() ?? '';
                let owner: object = JE;
                for (const part of parts) {
                    let next: unknown = Reflect.get(owner, part);
                    if (next === undefined || next === null) Reflect.set(owner, part, next = {});
                    if (!isRecord(next) && typeof next !== 'function') break;
                    owner = next;
                }
                if (Reflect.get(owner, name) !== undefined) continue;
                const standIn = Object.assign(function (...args: unknown[]): Promise<unknown> {
                    return loader.ensure(loads).then(() => {
                        const real = readExport(JE, path);
                        if (typeof real.value === 'function' && real.value !== standIn) return Reflect.apply(real.value, real.owner, args);
                        console.error(`🪼 Jellyfin Enhanced: '${path}' is not available (component group '${id}' did not load).`);
                        return undefined;
                    });
                }, { jeLazyGroup: id });
                Reflect.set(owner, name, standIn);
            }
        }
    }

    /** Load a page when a Home tab holding its placeholder becomes the active one. */
    function watchPlaceholders(): void {
        const observe = JE.helpers?.observeTabContainers;
        if (typeof observe !== 'function') return;
        const config = JE.pluginConfig || {};
        const selectorOf = (pages: readonly FeaturePage[]): string => pages.map(markerSelector).join(', ');
        const allAskedFor = (pages: readonly FeaturePage[]): boolean => pages.every(page => loader.state(page.group));

        const tabbed = FEATURE_PAGES.filter(page => isGroup(page.group) && config[page.flag] && rules.pages.isTabbedPage(page));
        if (tabbed.length) {
            // The watcher hands over the markers it has just queried, so the rules of the pass it starts need
            // not query each page's again.
            const watcher = observe('je-component-groups', selectorOf(tabbed), matches => {
                if (allAskedFor(tabbed)) watcher?.teardown();
                else void loadNeeded(matches ? { pages: tabbed, elements: matches } : null);
            }, { passMatches: true });
        }

        // A page delivered standalone that renders into its placeholder whatever the delivery (the Bookmarks
        // library, in a Custom Tabs tab made by hand without its Custom Tabs setting) watched such placeholders
        // from boot: it loads when one becomes active.
        const anywhere = FEATURE_PAGES.filter(page => isGroup(page.group) && page.anyPlaceholder && rules.pages.isEntryDelivered(page));
        if (anywhere.length) {
            const watcher = observe('je-component-groups-placeholders', selectorOf(anywhere), () => {
                if (allAskedFor(anywhere)) watcher?.teardown();
                else if (anywhere.some(page => !loader.state(page.group) && rules.pages.hasActivePlaceholder(page))) void loadNeeded();
            });
        }
    }

    /**
     * Start loading groups on demand once the boot groups' features have started, and load at once
     * whatever the page needs beyond them:
     *  - on every navigation (JE's own deduplicated navigation hook, which fires as soon as the address
     *    changes, before the new view is shown);
     *  - when a Home tab holding the placeholder of a page that is not loaded becomes the active one (tab
     *    switches do not always change the address);
     *  - when a <video> starts loading or playing (playback can begin before the address changes to the
     *    video page);
     *  - when a switched-in user's data has loaded (done by its own caller).
     * Resolves when the groups needed right now have loaded.
     */
    function watchTriggers(): Promise<void> {
        const onNavigate = JE.core.navigation?.onNavigate;
        const navigated = (): void => {
            opener.moved();
            const opened = wait.group();
            if (opened) loader.askAgain(opened);
            void loadNeeded();
            wait.update();
        };
        if (typeof onNavigate === 'function') onNavigate(navigated);
        else window.addEventListener('hashchange', navigated);
        opener.moved(); // Where the user is by now: the start may have led on from a sign-in.
        wait.update(true);

        watchPlaceholders();

        if (isGroup('player') && !loader.state('player')) {
            const onVideo = (event: Event): void => {
                if (!(event.target instanceof Node) || event.target.nodeName !== 'VIDEO') return;
                rules.sawVideo();
                for (const type of VIDEO_EVENTS) document.removeEventListener(type, onVideo, true);
                void loadNeeded();
            };
            for (const type of VIDEO_EVENTS) document.addEventListener(type, onVideo, true);
        }

        return loadNeeded(); // What the resolved settings and the current address add.
    }

    /**
     * `ensure(ids, { pace, prefetch })` loads groups (resolves when they have run and their features are
     * initialized; the options as in group-loader.ts `ensure`, 'now' unless given: a caller whose work can wait
     * for the page asks with 'boot'), `state()` reports each group asked for so far ('loading' or 'ready'),
     * `needed(address)` lists what the current page, or the one at that address, needs, `settled()` resolves when nothing is loading,
     * `openPage(id, resolveShow)` opens a page that loads on demand and `prefetch(id)` starts loading one the
     * user is about to open (page-opener.ts), `firstView()` is there for a feature that draws on Jellyfin's posters
     * (first-view.ts): what to wait for before it does, null once they are on the screen, `starting()` for one that shows what
     * several features add: resolves when those of the boot have started, null once they have, and `catalog()` describes the rules as data (tests check them
     * against the groups file).
     */
    const api: ComponentGroupLoader = {
        ensure: (ids, options) => loader.ensure([ids].flat(), options),
        state: () => loader.states(),
        needed: address => neededGroups(null, address),
        settled: () => loader.settled(),
        openPage: async (id, resolveShow) => {
            const shown = await opener.openPage(id, resolveShow);
            // The address is that of the page before again, and the waiting view has the name of the one pressed.
            if (shown === false) wait.update();
            return shown;
        },
        prefetch: opener.prefetch,
        firstView: () => (firstView?.shown() === false ? firstView.whenShown : null),
        starting: () => starting,
        catalog: () => ({ groups: rules.FEATURE_GROUPS, initializers: FEATURE_INITIALIZERS, pages: FEATURE_PAGES })
    };
    JE.loader = api;

    return {
        setGroups: loader.setGroups, prepare: loader.prepare,
        /**
         * Stage 3: the groups this page needs, run beside its first view. Rejects when nothing can be loaded. What the address has
         * added since they were `planned` and downloaded follows once they have started (watchTriggers): Hidden Content and
         * Spoiler Guard never wait for a second download.
         */
        loadBootGroups(planned: readonly string[] | null, view: FirstView | null): Promise<void> {
            if (view) starting ??= new Promise(resolve => { allStarted = () => { starting = null; resolve(); }; });
            wait.update(); // The settings are there: a page of JE's at the address is one that is still to come.
            return loader.ensure(neededGroups().filter(id => !planned || planned.includes(id)), { pace: 'boot', boot: true, view });
        },
        startLoadedFeatures,
        installLazyExports, watchTriggers, loadNeeded: (): Promise<void> => loadNeeded(),
        /**
         * The configuration or the settings changed while the page is open: its Home tabs, the groups it needs now, and the
         * features of loaded groups that are on for the first time. What has run already is told by itself (live.ts).
         */
        async takeOver(): Promise<void> {
            // What the boot has still to start goes by the new answer at its turn: begun here too, it would run twice.
            if (starting) await starting;
            registerPageTabs();
            watchPlaceholders();
            installLazyExports();
            await loadNeeded();
            // The page that is waited for may be switched off now: nothing loads then, so nothing else says it.
            wait.update();
            for (const start of featureStarts(JE, loader.ready(), isGroup, ran, true)) start();
        },
        forgetBookmarkPlan: rules.pages.forgetBookmarkPlan,
        /** Whether a group's stage 6 last ran with exactly these settings (it has only just started for this user). */
        startedWith: (id: string, settings: object | undefined): boolean => !!settings && isGroup(id) && id !== CORE_GROUP && !!startedWith.get(settings)?.has(id)
    };
}
