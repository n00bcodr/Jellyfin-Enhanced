/** "Jellyfin Elsewhere": streaming providers for a title, per region, on its details page. */
import { api, bridge } from './host';
import type { ElsewhereBridge } from './host';
import type { ElsewhereSettings } from '../../contracts/generated';
import type { LiveChange, Undo } from '../../core/live';
import { answerFirst } from '../../core/answer-first';
import { liveFeature } from '../shared/live-feature';
import { sessionLease, hashItemId, lookupDetailsItem, visibleDetailPage } from './page';
import { asRoom, onDetailsDrawn, onDetailsRedrawn } from '../shared/details-drawn';
import { errorBody } from '../shared/seerr-failure';
import { readSaved, saveOnStored } from '../shared/saved-answer';
import { externalLink, pathSegment, safeHref } from './links';
import { brandingIcon, resolveBrandingIconUrl } from './elsewhere-branding';
import { controlButton, createServiceBadge, element, INK, showPanel } from './elsewhere-elements';
import { createElsewhereForm, isElsewhereDocument, said } from './elsewhere-form';
import type { ElsewhereChoice } from './elsewhere-form';
import { searchResults } from './elsewhere-search';
import { field, int, list, str, text } from './wire';
import {
    FALLBACK_PROVIDERS, FALLBACK_REGIONS, applyProviderFilters, askOnce, decodeWatchProviders, groupSeasonsByProviders,
    isDefaultSeasonOrder, mapWithLimit, parseProviderList, parseProviders, parseRegions,
    readUserElsewhere, regionOf, seasonLabel, seerrWatchProviders, streamingErrorText
} from './elsewhere-domain';
import type { Kept, ProviderFilters, SeasonEntry, StreamingService, WatchProviders } from './elsewhere-domain';
import { focusWindow, holdFocus } from '../shared/modal-focus';

const JE = bridge<ElsewhereBridge>('Jellyfin Elsewhere');
const LOG = '🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere:';

interface SeasonContext { kind: 'series' | 'season'; seriesId: string; tmdbId: string; seasonNumber: number | null }
/** A panel on a page: what it is about, and what it is drawn from. `ofSeason`: it is there only because seasons have providers of their own. */
interface Panel {
    readonly tmdbId: string; readonly mediaType: string; readonly itemId: string | null; readonly ofSeason: boolean;
    data?: WatchProviders | undefined;
    /** Something is shown already: it stays until what takes its place is complete. Says whether that is for the person and the choices of now. */
    drawn?: () => boolean;
    /** The seasons Jellyfin has, asked for once per visit. */
    seasonNumbers?: Promise<number[]> | undefined;
}
interface SeasonView { servicesOverride?: StreamingService[]; link?: string | undefined; groups?: { label: string; services: StreamingService[] }[] }

const MODAL_ID = 'streaming-settings-modal';

/** What the administrator chose. */
function readAdmin() {
    const config = JE.pluginConfig, tmdb = !!config.TmdbEnabled, seerr = !!config.JellyseerrEnabled;
    const filters: ProviderFilters = { defaults: parseProviderList(config.DEFAULT_PROVIDERS), ignore: parseProviderList(config.IGNORE_PROVIDERS) };
    return {
        region: config.DEFAULT_REGION || 'US',
        filters,
        brandingText: config.ElsewhereCustomBrandingText || '',
        brandingIconUploaded: !!config.ElsewhereCustomBrandingIconVersion,
        brandingImageUrl: resolveBrandingIconUrl(config.ElsewhereCustomBrandingImageUrl, config.ElsewhereCustomBrandingIconVersion),
        // Without a TMDB key, provider data comes from Seerr's movie/tv detail
        // (its watchProviders field). Seerr has no per-season providers.
        askSeerr: !tmdb && seerr,
        seasonProviders: tmdb && config.ElsewhereSeasonProviders !== false,
        // The country is the user's Seerr "Streaming Region" instead of their own Elsewhere country or the Default
        // Region. Until Seerr names one (or when it cannot be read) the saved/default country stays.
        followSeerrRegion: !!config.ElsewhereUseSeerrRegion && seerr
    };
}

function initializeElsewhereScript(undo: Undo): (change: LiveChange) => void {
    let admin = readAdmin();
    let seerrRegion: string | null = null;
    let regionRequest = 0;
    /** True once Seerr's streaming region is the one in effect. */
    const followingSeerrRegion = () => admin.followSeerrRegion && seerrRegion !== null;
    const effectiveRegion = (saved: string) => (admin.followSeerrRegion && seerrRegion) || saved;

    let userRegion = admin.region;
    let userRegions: string[] = [];
    let userServices: string[] = [];
    let availableRegions: Record<string, string> = {};
    let availableProviders: string[] = [];
    let userSeasonProviders = true;
    let settingsGeneration = 0;
    let formRequest = 0;
    let stopped = false;
    /** Choices that are on their way to the server, over the ones it has. The last one goes on top of those before it. */
    const unsaved = new Set<ElsewhereChoice>();
    const unsavedLast = () => [...unsaved].pop() ?? null;
    /** Choices it did not take: the form starts with them the next time. */
    let refused: ElsewhereChoice | null = null;
    let saves = 0;
    const filterServices = (services: StreamingService[] | undefined) =>
        applyProviderFilters(services, admin.filters);
    /** The country's name: from the list, or as the browser has it in English until that is here. */
    const regionName = (code: string): string => {
        const listed = [availableRegions, FALLBACK_REGIONS].find(names => Object.prototype.hasOwnProperty.call(names, code))?.[code];
        if (listed) return listed;
        try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code; } catch { return code; } // an old TV has none
    };

    console.log('🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere starting...');

    const catalog = (file: string) => fetch(JE.cdn.url('elsewhere-res', file))
        .then(response => response.ok ? response.text() : Promise.reject(new Error(`HTTP ${response.status}`)));
    function loadRegionsAndProviders(): void {
        const takeNames = (names: Record<string, string>) => {
            const before = regionName(userRegion);
            availableRegions = names;
            if (stopped || regionName(userRegion) === before) return;
            // What is still on its way takes the name from here.
            document.querySelectorAll<HTMLElement>('.streaming-lookup-container').forEach(container => {
                const about = panels.get(container);
                if (about?.drawn) void fillPanel(container, about);
            });
        };
        catalog('providers.txt').then(body => { availableProviders = parseProviders(body); })
            .catch(() => { availableProviders = [...FALLBACK_PROVIDERS]; });
        catalog('regions.txt').then(body => { takeNames(parseRegions(body)); }).catch(() => { takeNames({ ...FALLBACK_REGIONS }); });
    }

    let releaseFocus: (() => void) | null = null;
    function closeSettingsForm(): void {
        const modal = document.getElementById(MODAL_ID);
        if (modal instanceof HTMLElement) { modal.style.display = 'none'; modal.replaceChildren(); }
        releaseFocus?.();
        releaseFocus = null;
    }
    function settingsModal(): HTMLDivElement {
        const existing = document.getElementById(MODAL_ID);
        if (existing instanceof HTMLDivElement) return existing;
        const modal = document.createElement('div');
        modal.id = MODAL_ID;
        modal.style.cssText = `
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0,0,0,0.85);
                display: none;
                z-index: 10000;
                align-items: center;
                justify-content: center;
            `;
        // Close on backdrop click
        modal.onclick = event => {
            if (event.target === modal) closeSettingsForm();
        };
        document.body.appendChild(modal);
        return modal;
    }

    /** The settings as the server has them now, and their stamp, for a save that is made from them. */
    async function readStored(): Promise<{ settings: object; stamp: string | null }> {
        const client = api(), user = client.getCurrentUserId();
        if (!user) throw new Error('Nobody is signed in');
        const { body, stamp } = await readSaved(await client.ajax({ type: 'GET', url: client.getUrl(`/JellyfinEnhanced/user-settings/${user}/elsewhere.json?_=${Date.now()}`) }));
        if (!isElsewhereDocument(body)) throw new Error('Invalid Elsewhere settings document');
        return { settings: body, stamp };
    }
    const savedRegion = () => text(field(JE.userConfig.elsewhere, 'Region')) ?? '';
    /** What the server has stored: the page follows where it is something else. */
    function adopt(document: object | null | undefined): void {
        const before = savedRegion();
        JE.userConfig.elsewhere = document as Partial<ElsewhereSettings> | null;
        followChoices();
        if (savedRegion() !== before) window.dispatchEvent(new CustomEvent('je:elsewhere-region-changed'));
    }
    /** The choices did not come with the page's start: asked for once, or the title would go on saying the administrator's country. */
    function askIfMissing(): void {
        const missing = () => !Object.keys(JE.userConfig.elsewhere ?? {}).length;
        if (!missing()) return;
        const sameSession = sessionLease(JE.session);
        readStored().then(({ settings }) => { if (!stopped && sameSession() && missing()) adopt(settings); },
            error => { console.warn(`${LOG} The choices could not be loaded:`, error); });
    }
    /**
     * Saves over what the server has, never over what was only known here: a page that could not read somebody's settings has
     * stand-ins for them. What another tab or device chose since stays, also in the same list. The panels show the choices from the press on.
     */
    function save(chosen: ElsewhereChoice, read: ReturnType<typeof readStored>, readAfter: number): void {
        const sameSession = sessionLease(JE.session);
        answerFirst(JE).press<ElsewhereSettings>({
            key: 'elsewhere',
            own: true,
            show() {
                refused = null;
                unsaved.add(chosen);
                followChoices();
                return () => { unsaved.delete(chosen); followChoices(); };
            },
            send: () => saveOnStored(async refusals => {
                // What was read when the form opened will do where the server can say that it is older than what is stored now.
                const early = readAfter === saves && !refusals ? await read.catch(() => null) : null;
                const { settings: stored, stamp } = early?.stamp ? early : await readStored();
                if (!sameSession()) throw new Error('Another user has signed in');
                const document = chosen.on(stored);
                await JE.saveUserSettings('elsewhere.json', document, { throwOnError: true, isCurrent: sameSession, madeFrom: stamp });
                return document;
            }),
            done(document) { chosen.saved = true; saves++; refused = null; unsaved.delete(chosen); adopt(document); },
            failed() {
                // Chosen again since, in a form that began with these: that is sent next.
                if (unsaved.size) return '';
                refused = chosen;
                return said(JE.t, 'elsewhere_settings_save_failed', 'Could not save your choices. Try again.');
            }
        });
    }
    /** Opens with what is known here, and asks what the server has: that is what is saved over. */
    function openSettings(): void {
        const modal = settingsModal();
        const request = ++formRequest;
        const sameSession = sessionLease(JE.session);
        const current = () => request === formRequest && sameSession() && modal.isConnected && modal.style.display !== 'none';
        modal.style.display = 'flex';
        modal.setAttribute('aria-label', JE.t('elsewhere_settings_title'));
        // (Choices that are saved draw the panel with its button anew.)
        releaseFocus ??= holdFocus(JE, modal, closeSettingsForm, () => document.querySelector('#itemDetailPage:not(.hide) .elsewhere-settings-button'));
        const read = readStored(), readAfter = saves;
        let form: ReturnType<typeof createElsewhereForm> | null = null;
        const show = (stored: object) => {
            form = createElsewhereForm(JE, {
                document: stored, earlier: unsavedLast() ?? refused, adminRegion: admin.region, seerrRegion: followingSeerrRegion() ? seerrRegion : null,
                regions: availableRegions, providers: availableProviders, regionName, seasons: admin.seasonProviders,
                save(chosen) {
                    if (!current()) return;
                    closeSettingsForm();
                    save(chosen, read, readAfter);
                },
                cancel() { refused = null; closeSettingsForm(); }
            });
            modal.replaceChildren(form.content);
            focusWindow(JE, modal);
        };
        const known = JE.userConfig.elsewhere;
        if (isElsewhereDocument(known) && Object.keys(known).length) show(known);
        else modal.replaceChildren(element('p', 'color: #fff;', said(JE.t, 'elsewhere_settings_loading', 'Loading your settings…')));
        read.then(({ settings: stored }) => {
            if (!current()) return;
            // What was read before a save here had ended may not know of it.
            const now = readAfter === saves ? stored : JE.userConfig.elsewhere ?? stored;
            adopt(now);
            if (form) form.stored(now);
            else show(now);
        }).catch(() => {
            // Save asks again, and says so when there is no answer then either.
            if (!current() || form) return;
            const message = element('div', 'padding: 24px; background: #181818; color: #fff;', said(JE.t, 'elsewhere_settings_load_failed', 'Your settings could not be loaded. No changes were saved.'));
            const retry = element('button', '', said(JE.t, 'elsewhere_settings_retry', 'Retry'));
            retry.type = 'button'; retry.onclick = openSettings;
            const cancel = element('button', '', JE.t('elsewhere_settings_cancel'));
            cancel.type = 'button'; cancel.onclick = () => { closeSettingsForm(); formRequest++; };
            message.append(retry, cancel); modal.replaceChildren(message);
            focusWindow(JE, modal);
        });
    }

    /** What is on its way is not shown any more; with `known`, what was answered before is asked again. */
    function forgetAnswers(known: boolean): void {
        settingsGeneration++;
        seasonFallbackInFlight.clear();
        if (!known) return;
        seasonProvidersCache.clear();
        tmdbSeasonNumbersCache.clear();
    }
    function invalidateProviderPanels(): void {
        forgetAnswers(true);
        document.querySelectorAll('.streaming-lookup-container').forEach(panel => panel.remove());
    }
    const panels = new WeakMap<Element, Panel>();
    /**
     * The panels as they are now by the settings. What they say stays until the new answer is there; a hidden page gets its
     * panel when it is shown. `asked`: the answers can be others by now, not only what is chosen from them.
     */
    function refillPanels(asked = false): void {
        forgetAnswers(asked);
        const page = visibleDetailPage(), itemId = hashItemId();
        document.querySelectorAll<HTMLElement>('.streaming-lookup-container').forEach(container => {
            const about = panels.get(container);
            if (!about || !page?.contains(container) || about.itemId !== itemId || (about.ofSeason && !(admin.seasonProviders && userSeasonProviders))) { container.remove(); return; }
            if (asked) about.data = about.seasonNumbers = undefined;
            void fillPanel(container, about);
        });
        addStreamingLookup();
    }
    const choices = () => readUserElsewhere(unsavedLast()?.on(JE.userConfig.elsewhere ?? {}) ?? JE.userConfig.elsewhere, admin.region);
    const inEffect = () => JSON.stringify([userRegion, userRegions, userServices, userSeasonProviders]);
    function readSettings(): void {
        const settings = choices();
        userRegion = effectiveRegion(settings.region);
        userRegions = settings.regions;
        userServices = settings.services;
        userSeasonProviders = settings.seasonProviders;
    }
    /** Draws the panels anew where the choices are others now. */
    function followChoices(): void {
        const before = inEffect();
        readSettings();
        if (inEffect() !== before) refillPanels();
    }
    function loadSettings(): void {
        readSettings();
        formRequest++;
        closeSettingsForm();
        refillPanels();
    }
    /** Reads the user's Seerr streaming region; the panels change only when the country does. */
    function refreshSeerrRegion(): void {
        if (!admin.followSeerrRegion) return;
        const request = ++regionRequest;
        const sameSession = sessionLease(JE.session);
        JE.core.api.fetch(api().getUrl('/JellyfinEnhanced/jellyseerr/streaming-region'), { givesWay: true })
            .then(data => str(field(data, 'region')) ?? null, () => null)
            .then(region => {
                if (request !== regionRequest || !sameSession()) return;
                seerrRegion = region !== null && /^[A-Z]{2}$/.test(region) ? region : null;
                if (effectiveRegion(choices().region) !== userRegion) loadSettings();
            });
    }
    const userLoaded = () => {
        loadSettings();
        askIfMissing();
        refreshSeerrRegion();
    };
    document.addEventListener('je:user-data-loaded', userLoaded);
    undo(() => { document.removeEventListener('je:user-data-loaded', userLoaded); });
    undo(JE.session?.onUserChange('elsewhere', () => {
        seerrRegion = null;
        regionRequest++;
        unsaved.clear();
        refused = null;
        userRegion = admin.region;
        userRegions = [];
        userServices = [];
        userSeasonProviders = true;
        formRequest++;
        closeSettingsForm();
        invalidateProviderPanels();
    }));

    // Kept in the core response cache (30 minutes, dropped on a user switch;
    // the same key the Seerr TMDB helper uses): a revisit costs no request.
    /** Neither an error nor data: this user has none to get. */
    function askStreamingData(tmdbId: string, mediaType: string): Promise<[error: string | null, data: WatchProviders | null]> {
        if (admin.askSeerr) {
            const seerrUrl = api().getUrl(`/JellyfinEnhanced/jellyseerr/${mediaType}/${pathSegment(tmdbId)}`);
            return JE.core.api.fetch(seerrUrl, { cacheKey: `jellyseerr:/${mediaType}/${tmdbId}` }).then(detail => [null, seerrWatchProviders(detail)], (error: unknown) => {
                const { code, message } = errorBody(error);
                // Without a Seerr account of their own there is nothing Seerr could tell this user, now or on a retry.
                const noAccount = code === 'unlinked' || code === 'blocked';
                return [noAccount ? null : message ?? JE.t('elsewhere_error_seerr'), null];
            });
        }
        const path = `/${mediaType}/${pathSegment(tmdbId)}/watch/providers`;
        return JE.core.api.fetch(api().getUrl(`/JellyfinEnhanced/tmdb${path}`), { cacheKey: `tmdb:${path}` })
            .then(data => [null, decodeWatchProviders(data)], (error: unknown) => [streamingErrorText(error, key => JE.t(key), JE.helpers?.isAdmin?.() === true), null]);
    }

    // Per-season providers. Only for the default (aired) season order: TMDB's
    // season numbers would not line up with an alternate Jellyfin order.
    const SEASON_FETCH_CONCURRENCY = 4;
    const seasonProvidersCache = new Map<string, Kept<WatchProviders>>();
    const tmdbSeasonNumbersCache = new Map<string, Kept<Set<number>>>();

    function fetchSeasonProviders(tmdbId: string, seasonNumber: number): Promise<WatchProviders | null> {
        return askOnce(seasonProvidersCache, `${tmdbId}:${seasonNumber}`, () =>
            JE.core.api.fetch(api().getUrl(`/JellyfinEnhanced/tmdb/tv/${pathSegment(tmdbId)}/season/${seasonNumber}/watch/providers`)).then(decodeWatchProviders));
    }
    function fetchTmdbSeasonNumbers(tmdbId: string): Promise<Set<number> | null> {
        return askOnce(tmdbSeasonNumbersCache, tmdbId, async () => {
            const seasons = field(await JE.core.api.fetch(api().getUrl(`/JellyfinEnhanced/tmdb/tv/${pathSegment(tmdbId)}`)), 'seasons');
            return Array.isArray(seasons) ? new Set(seasons.map(season => int(field(season, 'season_number'))).filter((n): n is number => n !== undefined)) : null;
        });
    }
    async function fetchJellyfinSeasonNumbers(seriesId: string): Promise<number[]> {
        const client = api();
        const url = client.getUrl(`Shows/${seriesId}/Seasons`, { userId: client.getCurrentUserId() ?? '' });
        const result = await JE.core.api.fetch(url);
        return list(field(result, 'Items'))
            .map(season => field(season, 'IndexNumber'))
            .filter((number): number is number => Number.isInteger(number))
            .sort((a, b) => a - b);
    }

    /** The item last seen to be no season. It stays none, so an open page that changes does not ask Jellyfin for it again. */
    let noSeason: string | null = null;
    /** `itemId` is the item the panel was mounted for: by the time its answer arrives, the address can name the show or another season. */
    async function resolveSeasonContext(itemId: string | null, expectedTmdbId?: string): Promise<SeasonContext | null> {
        if (!admin.seasonProviders || !userSeasonProviders || !itemId) return null;
        const sameSession = sessionLease(JE.session);
        const item = await lookupDetailsItem(JE.helpers, itemId, false);
        if (!item || !sameSession()) return null;
        if (item.Type !== 'Season') noSeason = itemId;
        let series;
        let seasonNumber: number | null = null;
        if (item.Type === 'Series') {
            series = item;
        } else if (item.Type === 'Season' && item.SeriesId && Number.isInteger(item.IndexNumber)) {
            series = await lookupDetailsItem(JE.helpers, item.SeriesId, false);
            seasonNumber = item.IndexNumber ?? null;
        } else {
            return null;
        }
        if (!series || !series.Id || !isDefaultSeasonOrder(series.DisplayOrder)) return null;
        const tmdbId = series.ProviderIds.Tmdb;
        if (!tmdbId || (expectedTmdbId && tmdbId !== expectedTmdbId)) return null;
        return { kind: seasonNumber === null ? 'series' : 'season', seriesId: series.Id, tmdbId, seasonNumber };
    }

    /** TMDB's and Jellyfin's lists of the seasons, which do not wait for each other or for what is known about the show. */
    function listSeasons(ctx: SeasonContext, about: Panel): Promise<[Set<number> | null, number[]]> {
        const here = ctx.kind === 'season' && ctx.seasonNumber !== null ? [ctx.seasonNumber] : about.seasonNumbers ??= fetchJellyfinSeasonNumbers(ctx.seriesId).catch((error: unknown) => {
            about.seasonNumbers = undefined;
            throw error;
        });
        return Promise.all([fetchTmdbSeasonNumbers(ctx.tmdbId), here]);
    }
    /** Asks about nothing more once `current` says no: another user has signed in, or the settings have changed. */
    async function buildSeasonView(ctx: SeasonContext, lists: ReturnType<typeof listSeasons>, seriesData: WatchProviders, current: () => boolean): Promise<SeasonView | null> {
        const seriesServices = filterServices(regionOf(seriesData, userRegion)?.flatrate);
        const [tmdbSeasons, seasonNumbers] = await lists;
        if (!current()) return null;
        if (seasonNumbers.length === 0) return null;

        const entries = await mapWithLimit(seasonNumbers, SEASON_FETCH_CONCURRENCY, async (number): Promise<SeasonEntry | null> => {
            if (!current()) return null;
            const data = !tmdbSeasons || tmdbSeasons.has(number) ? await fetchSeasonProviders(ctx.tmdbId, number) : null;
            const own = regionOf(data, userRegion);
            // What the season is on counts, also when the filters leave none of it: the series can be on more than this season is.
            if (own?.flatrate?.length) return { number, services: filterServices(own.flatrate), link: own.link };
            return number === 0 ? null : { number, services: seriesServices, link: undefined };
        });
        const seasons = entries.filter((entry): entry is SeasonEntry => !!entry && (entry.number !== 0 || entry.services.length > 0 || ctx.kind === 'season'));
        const [first] = seasons;
        if (!first) return null;
        if (ctx.kind === 'season') return { servicesOverride: first.services, link: first.link };
        const groups = groupSeasonsByProviders(seasons);
        return groups ? { groups: groups.map(group => ({ label: seasonLabel(group.numbers, JE.t), services: group.services })) } : { servicesOverride: first.services };
    }

    // The default region's results (auto-loaded). userRegion is the effective
    // region: the user's override if set, else the admin's DEFAULT_REGION.
    function processDefaultRegionData(data: WatchProviders, tmdbId: string, mediaType: string, seasonView: SeasonView = {}): HTMLDivElement {
        const regionData = regionOf(data, userRegion);
        const container = element('div', `
                margin: 10px 0;
                padding: 12px;
                background: rgba(0, 0, 0, 0.2);
                border-radius: 8px;
                border: 1px solid rgba(255, 255, 255, 0.1);
                backdrop-filter: blur(10px);
                position: relative;
            `);
        const header = element('div', `
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 10px;
            `);

        const hasServices = !!regionData?.flatrate && regionData.flatrate.length > 0;
        let filteredServices = hasServices ? filterServices(regionData?.flatrate) : [];
        if (seasonView.servicesOverride) filteredServices = seasonView.servicesOverride;
        const seasonGroups = seasonView.groups || null;
        const linkUrl = seasonView.link || regionData?.link || '';
        const hasFilteredServices = !!seasonGroups || filteredServices.length > 0;
        const brandedEmpty = !hasFilteredServices && !!admin.brandingText;

        // Clickable title linking to JustWatch
        const title = externalLink(JE.helpers, (hasFilteredServices && linkUrl) ? linkUrl : '#', { title: 'JustWatch' });
        if (hasFilteredServices) {
            title.textContent = JE.t('elsewhere_panel_available_in', { region: regionName(userRegion) });
        } else if (admin.brandingText) {
            // Custom branding when nothing is available and branding is configured
            title.textContent = admin.brandingText;
            title.classList.add('elsewhere-custom-branding');
            title.style.cursor = 'default';
            if (admin.brandingImageUrl) title.appendChild(brandingIcon(admin.brandingImageUrl, admin.brandingIconUploaded));
        } else {
            title.textContent = JE.t('elsewhere_panel_not_available_in', { region: regionName(userRegion) });
        }
        title.style.cssText = `
                font-weight: 600;
                font-size: 14px;
                text-decoration: none;
                cursor: pointer;
                color: ${INK};
                flex: 1;
                text-align: left;
                display: flex;
                align-items: flex-end;
            `;
        // The cssText above replaces every inline style, so centre the custom branding icon against the message after it.
        if (title.querySelector('.elsewhere-custom-branding-icon')) {
            title.style.alignItems = 'center';
            title.style.gap = '8px';
        }
        if (hasFilteredServices && linkUrl) {
            title.classList.add('elsewhere-link-reset');
            title.href = safeHref(linkUrl);
            title.style.padding = '0';
            title.style.margin = '0';
        } else if (brandedEmpty) {
            title.style.cursor = 'default';
        }

        const controls = element('div', `
                display: flex;
                gap: 8px;
                align-items: center;
            `);
        const searchButton = controlButton('elsewhere-search-button', 'search', JE.t('discovery_filter_search'), `
                display: flex; align-items: center; gap: 6px; background: rgba(255, 255, 255, 0.1); color: ${INK};
                border: 1px solid rgba(255, 255, 255, 0.2); padding: 6px 12px; border-radius: 4px; font-size: 12px; font-weight: 500; cursor: pointer;
                transition: all 500ms ease; opacity: ${brandedEmpty ? '0' : '1'};
            `);
        searchButton.appendChild(document.createTextNode(''));
        const settingsButton = controlButton('elsewhere-settings-button', 'settings', JE.t('elsewhere_settings_title'), `
                display: flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, 0.1); color: ${INK};
                border: 1px solid rgba(255, 255, 255, 0.2); padding: 6px; border-radius: 4px; cursor: pointer; transition: all 500ms ease;
                width: 28px; height: 28px; opacity: ${brandedEmpty ? '0' : '1'};
            `);
        settingsButton.onclick = () => openSettings();
        controls.append(searchButton, settingsButton);
        header.append(title, controls);
        container.appendChild(header);

        // When custom branding replaces the panel, the buttons show while the pointer or the focus is in it.
        if (brandedEmpty) {
            let hasPointer = false, hasFocus = false;
            const show = () => { searchButton.style.opacity = settingsButton.style.opacity = hasPointer || hasFocus ? '1' : '0'; };
            container.onmouseenter = () => { hasPointer = true; show(); };
            container.onmouseleave = () => { hasPointer = false; show(); };
            container.addEventListener('focusin', () => { hasFocus = true; show(); });
            container.addEventListener('focusout', () => { hasFocus = false; show(); });
        }

        if (hasServices || hasFilteredServices) {
            if (seasonGroups) {
                for (const group of seasonGroups) {
                    container.appendChild(element('div', 'font-size: 12px; font-weight: 600; color: #aaa; margin: 4px 0 2px;', group.label));
                    const groupServices = element('div', 'display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px;');
                    for (const service of group.services) groupServices.appendChild(createServiceBadge(service));
                    container.appendChild(groupServices);
                }
            } else if (hasFilteredServices) {
                const servicesContainer = element('div', 'display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 12px;');
                for (const service of filteredServices) servicesContainer.appendChild(createServiceBadge(service));
                container.appendChild(servicesContainer);
            } else if (admin.filters.defaults.length > 0) {
                // Services exist but all were filtered out by the provider preferences
                container.appendChild(element('div', 'color: #999; font-size: 13px; margin-bottom: 12px;', JE.t('elsewhere_panel_no_configured_services')));
            }
        }

        // Manual multi-region search results
        const resultContainer = document.createElement('div');
        resultContainer.id = 'streaming-result-container';
        container.appendChild(resultContainer);

        // The answer the panel is drawn from has every country.
        searchButton.onclick = () => {
            const regions = !followingSeerrRegion() && userRegions.length > 0 ? userRegions : [userRegion];
            resultContainer.replaceChildren(...searchResults({ helpers: JE.helpers, t: JE.t, regionName }, data, regions, userServices));
        };
        return container;
    }

    /** Fills the panel with what is known, or else asks for it. What it says stays until then. */
    async function fillPanel(container: HTMLElement, about: Panel): Promise<void> {
        const { tmdbId, mediaType } = about;
        const sameSession = sessionLease(JE.session);
        const generation = settingsGeneration;
        const current = () => sameSession() && generation === settingsGeneration && container.isConnected;
        const seasons = mediaType === 'tv' && admin.seasonProviders && userSeasonProviders
            ? resolveSeasonContext(about.itemId, tmdbId).then(ctx => ctx && current() ? { ctx, lists: listSeasons(ctx, about) } : null) : null;
        // They are looked at after the answer about the show: what fails until then is no news to the console.
        seasons?.then(known => known?.lists).catch(() => {});
        const [error, data] = about.data ? [null, about.data] : await askStreamingData(tmdbId, mediaType);
        if (!current()) return;
        if (!error && !data) {
            // Emptied, not removed: a page without the panel is asked about again whenever Jellyfin redraws it.
            container.replaceChildren();
            container.style.display = 'none';
            return;
        }
        if (error || !data) {
            showPanel(container, element('div', 'font-size: 13px; margin-top: 8px; color: #ff6b6b;', JE.t('elsewhere_panel_error', { error: error ?? '' })));
            return;
        }
        about.data = data;
        const draw = (view: SeasonView = {}) => {
            about.drawn = current;
            showPanel(container, processDefaultRegionData(data, tmdbId, mediaType, view));
        };
        const ofShow = filterServices(regionOf(data, userRegion)?.flatrate);
        let view: SeasonView | null = null, isShown = false;
        try {
            const known = await seasons;
            if (!current()) return;
            if (known) {
                const asked = buildSeasonView(known.ctx, known.lists, data, current);
                // Seasons are asked about one by one. Until they have answered, a show's page says what the show as a whole is on.
                if (known.ctx.kind === 'series' && !about.drawn && ofShow.length && await isLaterThanAFrame(asked)) {
                    if (!current()) return;
                    draw();
                    isShown = true;
                }
                view = await asked;
            }
        } catch (e) {
            console.warn(`${LOG} Per-season providers unavailable, using series providers.`, e);
        }
        if (!current() || (isShown && (!view || isTheSame(view, ofShow)))) return;
        const found = about.drawn?.() ? container.querySelector('#streaming-result-container') : null, held = found?.contains(document.activeElement) ? document.activeElement : null;
        draw(view ?? {});
        // Somebody has searched other countries meanwhile.
        if (found?.childElementCount) container.querySelector('#streaming-result-container')?.replaceWith(found);
        if (held instanceof HTMLElement) held.focus({ preventScroll: true });
    }
    /** Whether the seasons have nothing else to say than what the show is on. */
    const isTheSame = (view: SeasonView, services: readonly StreamingService[]): boolean => !view.groups
        && JSON.stringify(view.servicesOverride?.map(service => service.provider_id)) === JSON.stringify(services.map(service => service.provider_id));
    /** Whether it takes longer than until the browser draws the page next: what is known already is shown in one go. */
    async function isLaterThanAFrame(answer: Promise<unknown>): Promise<boolean> {
        let isThere = false;
        const settled = answer.then(() => { isThere = true; }, () => { isThere = true; });
        await Promise.race([settled, new Promise(resolve => { requestAnimationFrame(resolve); })]);
        return !isThere;
    }

    function mountStreamingLookup(section: Element, tmdbId: string, mediaType: string, ofSeason = false): void {
        const container = element('div', 'margin: 16px 0;');
        container.className = 'streaming-lookup-container';
        const about: Panel = { tmdbId, mediaType, itemId: hashItemId(), ofSeason };
        panels.set(container, about);
        // The answer can take its time: until then the panel's place is one that names three services with short names. So it
        // is as high as a row of them under any theme, and where theirs would need a second row, on a phone, it has one.
        const unnamed = { provider_name: '\u00a0'.repeat(12), logo_path: '' };
        const place = asRoom(processDefaultRegionData({ results: {} }, tmdbId, mediaType, { link: '#', servicesOverride: [unnamed, unnamed, unnamed] }));
        for (const logo of place.querySelectorAll('img')) logo.onerror = null; // It has no picture, and keeps the room of one.
        container.appendChild(place);
        // Insert after external links or at the end
        const externalLinks = section.querySelector('.itemExternalLinks');
        if (externalLinks?.parentNode) externalLinks.parentNode.insertBefore(container, externalLinks.nextSibling);
        else section.appendChild(container);
        void fillPanel(container, about);
    }

    /**
     * Season pages may lack a TMDB link: derive the series' TMDB id from the
     * item. Scoped to the visible detail page, so a hidden cached view (which
     * Jellyfin keeps in the DOM) neither blocks it nor receives its panel.
     */
    const seasonFallbackInFlight = new Set<string>();
    function mountSeasonPageFallback(section: Element): void {
        if (!admin.seasonProviders || !userSeasonProviders) return;
        const page: ParentNode = section.closest('#itemDetailPage') ?? document;
        if (page !== document && page !== visibleDetailPage()) return;
        if (page.querySelector('.streaming-lookup-container')) return;
        if (section !== page.querySelector('.detailSectionContent')) return;
        const itemId = hashItemId();
        if (!itemId || itemId === noSeason || seasonFallbackInFlight.has(itemId)) return;
        seasonFallbackInFlight.add(itemId);
        const sameSession = sessionLease(JE.session);
        const generation = settingsGeneration;
        resolveSeasonContext(itemId)
            .then(ctx => {
                if (!sameSession() || generation !== settingsGeneration || !ctx || ctx.kind !== 'season') return;
                if (!section.isConnected || hashItemId() !== itemId || page.querySelector('.streaming-lookup-container')) return;
                mountStreamingLookup(section, ctx.tmdbId, 'tv', true);
            })
            .catch(() => { /* not a season page / item unavailable */ })
            .finally(() => seasonFallbackInFlight.delete(itemId));
    }

    function addStreamingLookup(): void {
        document.querySelectorAll('.detailSectionContent').forEach(section => {
            const page = section.closest('#itemDetailPage');
            if (page && page !== visibleDetailPage()) return;
            if (section.querySelector('.streaming-lookup-container')) return;
            // The TMDB link gives the id and media type
            const tmdbLink = section.querySelector<HTMLAnchorElement>('a[href*="themoviedb.org"]');
            if (!tmdbLink) {
                mountSeasonPageFallback(section);
                return;
            }
            const match = tmdbLink.href.match(/themoviedb\.org\/(movie|tv)\/(\d+)/);
            if (!match?.[1] || !match[2]) return;
            mountStreamingLookup(section, match[2], match[1]);
        });
    }

    // --- Initialization ---
    readSettings();
    askIfMissing();
    loadRegionsAndProviders();
    refreshSeerrRegion();
    const idle = (callback: () => void, timeout: number) =>
        (typeof requestIdleCallback === 'undefined' ? setTimeout(callback, timeout) : requestIdleCallback(callback, { timeout }));
    // The hidden modal exists from start-up; its form is rendered when opened.
    idle(() => { if (!stopped) settingsModal(); }, 2000);

    let processingElsewhere = false;
    // Jellyfin can draw the page's links again in place.
    undo(onDetailsRedrawn(JE.helpers, 'elsewhere', () => {
        if (processingElsewhere) return;
        processingElsewhere = true;
        idle(() => {
            processingElsewhere = false;
            if (!stopped) addStreamingLookup();
        }, 500);
    }));
    undo(onDetailsDrawn(JE.helpers, addStreamingLookup));
    undo(() => {
        stopped = true;
        regionRequest++;
        formRequest++;
        invalidateProviderPanels();
        closeSettingsForm();
        document.getElementById(MODAL_ID)?.remove();
    });

    console.log('🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere loaded!');

    return change => {
        const { config, documents, stored } = change;
        admin = readAdmin();
        if (!admin.followSeerrRegion) { seerrRegion = null; regionRequest++; }
        // Of a user who has just signed in everything is in place, and `je:user-data-loaded` has been here.
        if (documents.has('elsewhere') && !change.user) adopt(stored.elsewhere as object | null);
        if (!config.size && !change.answers && !change.words) return;
        readSettings();
        refillPanels(config.size > 0 || change.answers);
        if (change.answers || config.has('ElsewhereUseSeerrRegion') || config.has('JellyseerrEnabled')) refreshSeerrRegion();
    };
}

/** For when the server has a TMDB key, or else the Seerr integration (whose title detail has the same data). */
JE.initializeElsewhereScript = liveFeature(JE, {
    name: 'elsewhere',
    config: ['Elsewhere*', 'DEFAULT_REGION', 'DEFAULT_PROVIDERS', 'IGNORE_PROVIDERS', 'JellyseerrEnabled'],
    documents: ['elsewhere'], answers: true, words: true,
    enabled: () => !!JE.pluginConfig.ElsewhereEnabled && !!(JE.pluginConfig.TmdbEnabled || JE.pluginConfig.JellyseerrEnabled),
    // The choices being made in the form are not saved yet.
    busy: () => { const form = document.getElementById(MODAL_ID); return !!form?.childElementCount && form.style.display !== 'none'; },
    start: initializeElsewhereScript
});
