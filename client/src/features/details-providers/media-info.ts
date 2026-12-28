/** Details-page media-info chips: watch progress, file size, bitrate and audio languages. */
import { api, bridge, currentUserId, detailsContext, serverId } from './host';
import type { DetailsFeatures, MediaInfoBridge, MediaLanguage } from './host';
import { lookupItem } from './page';
import { decodeDetailsItem, field, isRecord, list, num, str, stringList } from './wire';
import type { DetailsItem, MediaStream } from './wire';
import { BITRATE_MODES, formatBitrate, formatSize, nextWatchProgressMode, progressIconSvg, resolveWatchProgressMode, watchProgressText } from './media-info-domain';
import type { BitrateMode, ItemStats, WatchProgress } from './media-info-domain';
import { navigateRoute, tagListRoute } from './links';
import { onUserData } from '../shared/user-data';
import { isPressKey } from '../../core/ui/held-key';

const JE = bridge<MediaInfoBridge>('Media info chips');
const ctx = detailsContext(JE);
const internal: DetailsFeatures = ctx.own.features ??= {};

const HOUR = 60 * 60 * 1000;
const WATCHPROGRESS_CACHE_TTL = HOUR;
const FILESIZE_CACHE_TTL = HOUR;
const LANGUAGE_CACHE_TTL = HOUR;
const ITEMSTATS_CACHE_TTL = HOUR;
interface CachedProgress extends WatchProgress { ts: number }
interface CachedSize { size: number | null; unavailable: boolean; ts: number }
interface Language { name: string; code: string }
interface CachedLanguages { languages: Language[]; unavailable: boolean; ts: number }
const watchProgressCache = new Map<string, CachedProgress>();
const fileSizeCache = new Map<string, CachedSize>();
const audioLanguageCache = new Map<string, CachedLanguages>();
/** The watch-progress and file-size chips of one page share a single /item-stats request. */
interface StatsEntry { promise: Promise<unknown>; ts: number }
const itemStatsRequests = new Map<string, StatsEntry>();

const epochNow = () => JE.session ? JE.session.getEpoch() : 0;
const isEpochCurrent = (epoch: number) => !JE.session || JE.session.isCurrent(epoch);

/** How to draw each watch-progress chip again: with the server's present numbers (`ask`), or as the settings are now (`show`). */
const progressChips = new WeakMap<Element, { ask(): void; show(): void }>();
/** The same for the chips whose look follows a setting of their own. */
const bitrateChips = new WeakMap<Element, () => void>();
const languageChips = new WeakMap<Element, () => void>();
/** Rises with every change of the watched state: an answer asked for before it is neither shown nor kept. */
let progressRevision = 0;

/**
 * Something was played or marked. One item's change moves the numbers of its season, series and every collection and
 * playlist it is in, so all progress is dropped; file sizes stay. A chip on the page shown is drawn again, one on a page
 * Jellyfin keeps hidden is removed, so that page asks when it is shown.
 */
function forgetWatchProgress(): void {
    progressRevision++;
    watchProgressCache.clear();
    itemStatsRequests.clear();
    for (const chip of document.querySelectorAll('.mediaInfoItem-watchProgress')) {
        const redraw = progressChips.get(chip);
        if (redraw && !chip.closest('.hide')) redraw.ask();
        else chip.remove();
    }
}

// Jellyfin tells its clients about a changed watched state (not about progress while playing).
let userData: { client: object; stop: unknown } | null = null;
function stopUserData(): void {
    const ending = userData;
    userData = null;
    if (typeof ending?.stop !== 'function') return;
    try { ending.stop(); } catch { /* the client is gone */ }
}
function watchUserData(): void {
    const client = api();
    if (!client.subscribe || userData?.client === client) return;
    stopUserData();
    try {
        userData = { client, stop: onUserData('progress', client, forgetWatchProgress) };
    } catch (error) {
        console.warn('🪼 Jellyfin Enhanced: no user data messages; watch progress is read again after the player closes:', error);
        userData = { client, stop: null };
    }
}
// Those messages need a WebSocket, which some proxies do not pass on: leaving the player counts too.
const inPlayer = () => /^#!?\/video/.test(window.location.hash);
let wasInPlayer = inPlayer();
JE.core?.navigation?.onNavigate(() => {
    const left = wasInPlayer && !inPlayer();
    wasInPlayer = inPlayer();
    if (left) forgetWatchProgress();
});

// Watch progress is per-user (and item metadata is fetched with the signed-in
// user's access): never carry it across a user switch.
JE.session?.onUserChange('details-media-info', () => {
    stopUserData();
    progressRevision++;
    watchProgressCache.clear();
    fileSizeCache.clear();
    audioLanguageCache.clear();
    itemStatsRequests.clear();
});

function decodeStats(value: unknown): ItemStats {
    return {
        size: num(field(value, 'size')) ?? 0,
        progress: num(field(value, 'progress')) ?? 0,
        totalPlaybackTicks: num(field(value, 'totalPlaybackTicks')) ?? 0,
        totalRuntimeTicks: num(field(value, 'totalRuntimeTicks')) ?? 0
    };
}

/**
 * Size and watch progress of an item (and its children) in one request,
 * shared by every caller asking for the same item and media source.
 * Rejects on a failed request.
 */
function fetchItemStats(itemId: string, mediaSourceId: string | null): Promise<unknown> {
    const key = `${itemId}|${mediaSourceId || ''}`;
    const now = Date.now();
    const existing = itemStatsRequests.get(key);
    if (existing && (now - existing.ts) < ITEMSTATS_CACHE_TTL) return existing.promise;

    const path = `/item-stats/${currentUserId()}/${itemId}${mediaSourceId ? `?mediaSourceId=${encodeURIComponent(mediaSourceId)}` : ''}`;
    // Through JE's request limiter, which keeps sockets free for jellyfin-web's own requests.
    const plugin = JE.core?.api?.plugin;
    const promise = plugin
        ? plugin(path, { skipRetry: true })
        : api().ajax({ type: 'GET', url: api().getUrl(`/JellyfinEnhanced${path}`), dataType: 'json' });
    const entry: StatsEntry = { promise, ts: now };
    itemStatsRequests.set(key, entry);
    // A failed request is not kept: the next visit may try again.
    promise.catch(() => {
        if (itemStatsRequests.get(key) === entry) itemStatsRequests.delete(key);
    });
    return promise;
}

const LOADING_HTML = `<span class="material-icons" aria-hidden="true" style="font-size: inherit; margin-right: 0.3em;">hourglass_empty</span> ...`;
const timeFormat = () => JE.currentSettings?.watchProgressTimeFormat || 'hours';

function persistWatchProgressMode(mode: string): void {
    const settings = JE.currentSettings ??= {};
    settings.watchProgressMode = mode;
    if (typeof JE.saveUserSettings === 'function') JE.saveUserSettings('settings.json', settings);
}

/** Makes `chip` a button for the pointer, the keyboard and Jellyfin's TV remote, which stops at `focusable`. A key held down is one press. */
function makeButton(chip: HTMLElement, press: () => void): void {
    chip.classList.add('focusable');
    chip.setAttribute('role', 'button');
    chip.tabIndex = 0;
    chip.style.cursor = 'pointer';
    chip.addEventListener('click', press);
    chip.addEventListener('keydown', event => {
        if (!isPressKey(event)) return;
        event.preventDefault();
        if (!event.repeat) press();
    });
}

/** Total watch progress (in %) of an item and its children. */
async function displayWatchProgress(itemId: string, container: HTMLElement, mediaSourceId: string | null = null): Promise<void> {
    watchUserData();
    // show itemMiscInfo if hidden like on season pages
    if (container.classList.contains('hide')) container.classList.remove('hide');

    const existing = container.querySelector<HTMLElement>('.mediaInfoItem-watchProgress');
    if (existing) {
        if (existing.dataset.itemId === itemId) {
            progressChips.get(existing)?.show();
            return;
        }
        existing.remove();
    }

    const now = Date.now();
    const cached = watchProgressCache.get(itemId);

    const placeholder = document.createElement('div');
    placeholder.className = 'mediaInfoItem mediaInfoItem-watchProgress';
    placeholder.dataset.itemId = itemId;
    placeholder.title = JE.t('watch_progress_tooltip');
    placeholder.style.display = 'flex';
    placeholder.style.verticalAlign = 'middle';
    placeholder.style.alignItems = 'center';

    // Cycles percentage → time → remaining on this chip (not another view's).
    makeButton(placeholder, () => {
        const watchProgress = watchProgressCache.get(itemId);
        if (!watchProgress) return;
        const div = placeholder.querySelector<HTMLElement>('.mediaInfoItem-watchProgress-value');
        if (!div) return;
        const newMode = nextWatchProgressMode(div.dataset.type || 'percentage');
        div.dataset.type = newMode;
        div.dataset.format = timeFormat();
        div.innerHTML = watchProgressText(watchProgress, newMode, timeFormat());
        persistWatchProgressMode(newMode);
    });
    placeholder.innerHTML = LOADING_HTML;
    // Insert first so subsequent observer runs dedupe against it.
    container.appendChild(placeholder);

    const valueElement = (watchProgress: WatchProgress) => {
        const valueDiv = document.createElement('div');
        valueDiv.className = 'mediaInfoItem-watchProgress-value';
        const mode = resolveWatchProgressMode(JE.currentSettings?.watchProgressMode);
        valueDiv.dataset.type = mode;
        valueDiv.dataset.format = timeFormat();
        valueDiv.innerHTML = watchProgressText(watchProgress, mode, timeFormat());
        return valueDiv;
    };
    let drawn: WatchProgress | null = null; // a chip that could not be drawn again keeps its last numbers
    const render = (watchProgress: WatchProgress) => {
        drawn = watchProgress;
        placeholder.innerHTML = progressIconSvg(watchProgress.progress);
        placeholder.appendChild(valueElement(watchProgress));
    };
    const renderUnavailable = () => { placeholder.innerHTML = `${progressIconSvg(0)}-`; };

    const useCached = !!(cached && (now - cached.ts) < WATCHPROGRESS_CACHE_TTL);
    const statsPromise = useCached ? null : fetchItemStats(itemId, mediaSourceId);
    // Handled below; keeps an early failure from being reported as unhandled.
    statsPromise?.catch(() => {});
    const performFetch = async (answer: Promise<unknown> | null, redrawn = false) => {
        if (cached && useCached && !redrawn) {
            // Known value: fill it in straight away, so a re-placed chip never flashes "...".
            render(cached);
            return;
        }
        // A response resolving after a user switch must not repopulate the reset cache.
        const requestEpoch = epochNow(), revision = progressRevision;
        try {
            const stats = decodeStats(await answer);
            const watchProgress: CachedProgress = {
                progress: stats.progress, totalPlaybackTicks: stats.totalPlaybackTicks, totalRuntimeTicks: stats.totalRuntimeTicks, ts: Date.now()
            };
            // After a change of the watched state the chip was drawn again, or its page asks when it is shown.
            if (!isEpochCurrent(requestEpoch) || revision !== progressRevision) return;
            render(watchProgress);
            watchProgressCache.set(itemId, watchProgress);
        } catch (error) {
            console.error('🪼 Jellyfin Enhanced: Error fetching watch progress for ID %s:', itemId, error);
            if (!isEpochCurrent(requestEpoch) || revision !== progressRevision || (redrawn && drawn)) return;
            // The placeholder stays so this page does not ask again; a failure is not cached, the next visit does.
            renderUnavailable();
        }
    };
    progressChips.set(placeholder, {
        ask() {
            const again = fetchItemStats(itemId, mediaSourceId);
            again.catch(() => {});
            void performFetch(again, true);
        },
        // Another way to show it was chosen in the panel, on another device or by the administrator.
        show() {
            const value = placeholder.querySelector<HTMLElement>('.mediaInfoItem-watchProgress-value');
            if (drawn && value && (value.dataset.type !== resolveWatchProgressMode(JE.currentSettings?.watchProgressMode)
                || value.dataset.format !== timeFormat())) value.replaceWith(valueElement(drawn));
        }
    });
    void performFetch(statsPromise);
}

const SAVE_ICON = `<span class="material-icons" aria-hidden="true" style="font-size: inherit; margin-right: 0.3em;">save</span>`;

/** Total file size of an item (for the selected media source) on its details page. */
async function displayItemSize(itemId: string, container: HTMLElement, mediaSourceId: string | null = null): Promise<void> {
    const requestEpoch = epochNow();
    const isCurrent = () => isEpochCurrent(requestEpoch);
    const cacheKey = `${itemId}|${mediaSourceId || ''}`;
    const existing = container.querySelector<HTMLElement>('.mediaInfoItem-fileSize');
    if (existing) {
        if (existing.dataset.itemId === itemId && existing.dataset.sourceId === (mediaSourceId || '')) return;
        existing.remove();
    }

    const now = Date.now();
    const cached = fileSizeCache.get(cacheKey);

    const placeholder = document.createElement('div');
    placeholder.className = 'mediaInfoItem mediaInfoItem-fileSize';
    placeholder.dataset.itemId = itemId;
    placeholder.dataset.sourceId = mediaSourceId || '';
    placeholder.title = JE.t('file_size_tooltip');
    placeholder.style.display = 'flex';
    placeholder.style.alignItems = 'center';
    placeholder.innerHTML = LOADING_HTML;
    container.appendChild(placeholder);

    const renderUnavailable = () => { placeholder.innerHTML = `${SAVE_ICON} -`; };
    const renderSize = (size: number) => {
        placeholder.style.verticalAlign = 'middle';
        placeholder.innerHTML = `${SAVE_ICON}${formatSize(size)}`;
    };

    const useCached = !!(cached && (now - cached.ts) < FILESIZE_CACHE_TTL);
    const statsPromise = useCached ? null : fetchItemStats(itemId, mediaSourceId);
    statsPromise?.catch(() => {});
    const performFetch = async () => {
        if (cached && useCached) {
            if (cached.unavailable || !cached.size) {
                renderUnavailable();
                return;
            }
            renderSize(cached.size);
            return;
        }
        try {
            const stats = decodeStats(await statsPromise);
            if (!isCurrent()) return;
            if (stats.size > 0) {
                renderSize(stats.size);
                fileSizeCache.set(cacheKey, { size: stats.size, unavailable: false, ts: now });
            } else {
                renderUnavailable();
                fileSizeCache.set(cacheKey, { size: null, unavailable: true, ts: now });
            }
        } catch (error) {
            if (!isCurrent()) return;
            console.error('🪼 Jellyfin Enhanced: Error fetching item size for ID %s:', itemId, error);
            renderUnavailable();
        }
    };
    void performFetch();
}

/**
 * The selected version's bitrate on a movie or episode page: the video stream's, with the whole file's on click
 * (upstream 948f478f). A value Jellyfin does not know is left out of the cycle; the choice is remembered.
 */
async function displayItemBitrate(itemId: string, container: HTMLElement, mediaSourceId: string | null = null): Promise<void> {
    const sourceKey = mediaSourceId || '';
    const existing = container.querySelector<HTMLElement>('.mediaInfoItem-bitrate');
    if (existing) {
        if (existing.dataset.itemId === itemId && existing.dataset.sourceId === sourceKey) {
            bitrateChips.get(existing)?.();
            return;
        }
        existing.remove();
    }

    const requestEpoch = epochNow();
    const chip = document.createElement('div');
    chip.className = 'mediaInfoItem mediaInfoItem-bitrate';
    chip.dataset.itemId = itemId;
    chip.dataset.sourceId = sourceKey;
    chip.style.display = 'flex';
    chip.style.alignItems = 'center';
    // Inserted first, so later observer runs are deduplicated.
    container.appendChild(chip);

    let item: DetailsItem | null = null;
    try {
        item = decodeDetailsItem(await lookupItem(JE.helpers, itemId, true));
    } catch (error) {
        console.error('🪼 Jellyfin Enhanced: Error fetching bitrate for ID %s:', itemId, error);
    }
    if (!isEpochCurrent(requestEpoch)) return;

    const sources = item?.MediaSources || [];
    const source = sources.find(s => s.Id === mediaSourceId) || sources[0];
    const values: Record<BitrateMode, string | null> = {
        video: formatBitrate(source?.MediaStreams?.find(s => s.Type === 'Video')?.BitRate),
        total: formatBitrate(source?.Bitrate),
    };
    const modes = (Object.keys(BITRATE_MODES) as BitrateMode[]).filter(mode => values[mode]);
    if (!modes.length) {
        chip.style.display = 'none';
        return;
    }

    const render = (mode: BitrateMode) => {
        const { icon, title } = BITRATE_MODES[mode];
        chip.dataset.type = mode;
        chip.title = JE.t(title);
        const glyph = document.createElement('span');
        glyph.className = 'material-icons';
        glyph.setAttribute('aria-hidden', 'true');
        glyph.style.cssText = 'font-size: inherit; margin-right: 0.3em;';
        glyph.textContent = icon;
        chip.replaceChildren(glyph, values[mode] ?? '');
    };
    const chosen = (): BitrateMode => modes.find(mode => mode === JE.currentSettings?.itemBitrateMode) ?? modes[0] ?? 'video';
    render(chosen());
    if (modes.length < 2) return;
    bitrateChips.set(chip, () => { if (chip.dataset.type !== chosen()) render(chosen()); });
    makeButton(chip, () => {
        const next = modes[(modes.indexOf(chip.dataset.type as BitrateMode) + 1) % modes.length] ?? 'video';
        render(next);
        const settings = JE.currentSettings ??= {};
        settings.itemBitrateMode = next;
        if (typeof JE.saveUserSettings === 'function') JE.saveUserSettings('settings.json', settings);
    });
}

// Flag resolution is shared with the Language Tags overlay (core media-language).
function mediaLanguage(): MediaLanguage {
    const language = JE.core?.mediaLanguage;
    if (!language) throw new Error('Jellyfin Enhanced media-language module unavailable');
    return language;
}

/** One item through Enhanced's region-aware tag-data projection, or null. */
async function fetchTagDataItem(userId: string | null, itemId: string, mediaSourceId: string | null = null): Promise<DetailsItem | null> {
    try {
        const client = api();
        const response = await client.ajax({
            type: 'POST',
            // Without the Series/Season quality summary, which these chips never read and which walks every
            // episode's media when the server tag cache holds no entry for the container (cache off or idle).
            url: client.getUrl(`/JellyfinEnhanced/tag-data/${userId}`, { qualitySummary: false, ...(mediaSourceId ? { mediaSourceId } : {}) }),
            data: JSON.stringify([itemId]),
            contentType: 'application/json',
            dataType: 'json'
        });
        return decodeDetailsItem(list(field(response, 'Items'))[0]);
    } catch {
        return null;
    }
}

/** The first episode of a series or season, for language detection. */
async function fetchFirstEpisodeForLanguage(userId: string | null, parentId: string, firstEpisodeId: string | null = null): Promise<DetailsItem | null> {
    // The parent /tag-data response normally identifies its first episode.
    if (firstEpisodeId) {
        const enriched = await fetchTagDataItem(userId, firstEpisodeId);
        if (enriched) return enriched;
    }
    // Native lookup is retained only as a compatibility fallback. A failed one rejects: unknown is not "no episode".
    const client = api();
    const response = await client.ajax({
        type: 'GET',
        url: client.getUrl('/Items', {
            ParentId: parentId, IncludeItemTypes: 'Episode', IsVirtualItem: false, Recursive: true,
            SortBy: 'PremiereDate', SortOrder: 'Ascending', Limit: 1, EnableTotalRecordCount: false, Fields: 'MediaStreams,MediaSources', userId: userId ?? ''
        }),
        dataType: 'json'
    });
    const episode = decodeDetailsItem(list(field(response, 'Items'))[0]);
    if (!episode?.Id) return episode;
    return await fetchTagDataItem(userId, episode.Id) || episode;
}

// Language code -> { baseTag, variantTag }
interface LanguageTagNames { baseTag: string | null; variantTag: string | null }
const languageTagNameCache = new Map<string, LanguageTagNames>();

/** Language code → the item's regional tag, else its base tag (links feature on only). */
async function loadLanguageTagMap(itemId: string, languages: Language[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const cfg = JE.pluginConfig;
    if (!cfg?.AudioLanguageTagSyncEnabled || !cfg.AudioLanguageTagShowAsLinks) return map;
    try {
        const codes = [...new Set(languages.map(language => language.code))];
        const unknown = codes.filter(code => !languageTagNameCache.has(code));
        const client = api();
        const [item, names] = await Promise.all([
            lookupItem(JE.helpers, itemId, false),
            unknown.length
                ? client.ajax({ type: 'GET', url: client.getUrl('/JellyfinEnhanced/audio-language-tags', { codes: unknown.join(',') }), dataType: 'json' })
                : Promise.resolve({})
        ]);
        if (isRecord(names)) {
            for (const [code, tags] of Object.entries(names)) {
                languageTagNameCache.set(code, {
                    baseTag: str(field(tags, 'baseTag')) ?? str(field(tags, 'BaseTag')) ?? null,
                    variantTag: str(field(tags, 'variantTag')) ?? str(field(tags, 'VariantTag')) ?? null
                });
            }
        }
        const itemTags = new Map((decodeDetailsItem(item)?.Tags ?? []).map(tag => [tag.toLowerCase(), tag]));
        for (const code of codes) {
            const tags = languageTagNameCache.get(code);
            if (!tags) continue;
            const found = [tags.variantTag, tags.baseTag]
                .filter((tag): tag is string => !!tag)
                .map(tag => itemTags.get(tag.toLowerCase()))
                .find((tag): tag is string => !!tag);
            if (found) map.set(code, found);
        }
    } catch {
        // Chips render as plain text without links
    }
    return map;
}

function createLanguageTagLink(tag: string): HTMLAnchorElement {
    const route = tagListRoute(tag, serverId());
    const link = document.createElement('a');
    link.className = 'audio-language-link';
    link.href = `#!/${route}`;
    link.title = tag;
    link.style.color = 'inherit';
    link.style.textDecoration = 'none';
    link.addEventListener('mouseenter', () => { link.style.textDecoration = 'underline'; });
    link.addEventListener('mouseleave', () => { link.style.textDecoration = 'none'; });
    link.addEventListener('click', event => {
        event.preventDefault();
        navigateRoute(route);
    });
    return link;
}

/** Distinct audio languages of the streams, in first-seen order. */
function collectLanguages(groups: (MediaStream[] | undefined)[]): Language[] {
    const languages = new Map<string, Language>();
    for (const streams of groups) {
        for (const stream of streams ?? []) {
            if (stream.Type !== 'Audio') continue;
            const code = stream.Language;
            if (!code || mediaLanguage().isLanguageless(code)) continue;
            let name: string;
            try {
                name = mediaLanguage().displayName(code);
            } catch {
                name = code.toUpperCase();
            }
            const language = { name, code };
            const key = JSON.stringify(language);
            if (!languages.has(key)) languages.set(key, language);
        }
    }
    return [...languages.values()];
}

/** Audio languages of an item (and its children) on its details page. */
async function displayAudioLanguages(itemId: string, container: HTMLElement, mediaSourceId: string | null = null): Promise<void> {
    const requestEpoch = epochNow();
    const isCurrent = () => isEpochCurrent(requestEpoch);
    const cacheKey = `${itemId}|${mediaSourceId || ''}`;
    if (container.classList.contains('hide')) container.classList.remove('hide');

    const existing = container.querySelector<HTMLElement>('.mediaInfoItem-audioLanguage');
    if (existing) {
        if (existing.dataset.itemId === itemId && existing.dataset.sourceId === (mediaSourceId || '')) return;
        existing.remove();
    }

    const placeholder = document.createElement('div');
    placeholder.className = 'mediaInfoItem mediaInfoItem-audioLanguage';
    placeholder.dataset.itemId = itemId;
    placeholder.dataset.sourceId = mediaSourceId || '';
    placeholder.title = JE.t('audio_language_tooltip');
    placeholder.style.display = 'flex';
    placeholder.style.verticalAlign = 'middle';
    placeholder.style.alignItems = 'center';
    placeholder.innerHTML = LOADING_HTML;
    container.appendChild(placeholder);

    const applyLangStyles = (el: HTMLElement) => {
        el.title = JE.t('audio_language_tooltip');
        el.style.display = 'flex';
        el.style.verticalAlign = 'middle';
        el.style.alignItems = 'center';
        el.style.flexDirection = 'row';
        el.style.justifyContent = 'center';
        el.style.flexWrap = 'wrap';
        el.style.textAlign = 'center';
        el.style.gap = '0.1em';
        try { el.style.setProperty('white-space', 'normal', 'important'); } catch { el.style.whiteSpace = 'normal'; }
    };
    const renderUnavailable = () => {
        applyLangStyles(placeholder);
        placeholder.innerHTML = `<span class="material-icons" aria-hidden="true" style="font-size: inherit; padding-right: 0.3em;">translate</span> -`;
    };
    const renderLanguages = (languages: Language[], tagMap: Map<string, string> = new Map()) => {
        placeholder.innerHTML = '';
        placeholder.style.display = 'flex';
        placeholder.style.alignItems = 'center';
        placeholder.style.gap = '0.5em';
        placeholder.title = JE.t('audio_language_tooltip');

        const icon = document.createElement('span');
        icon.className = 'material-icons';
        icon.setAttribute('aria-hidden', 'true');
        icon.style.fontSize = 'inherit';
        icon.style.flexShrink = '0';
        icon.textContent = 'translate';
        placeholder.appendChild(icon);

        const scrollContainer = document.createElement('div');
        scrollContainer.className = 'audio-languages-container';
        scrollContainer.style.display = 'flex';
        scrollContainer.style.flexWrap = 'nowrap';
        scrollContainer.style.gap = '0.1em';
        scrollContainer.style.alignItems = 'center';
        scrollContainer.style.overflowY = 'hidden';

        if (languages.length > 3) { // more than 3 languages: scrollable
            scrollContainer.style.overflowX = 'auto';
            scrollContainer.style.scrollBehavior = 'smooth';
            scrollContainer.style.whiteSpace = 'nowrap';
            scrollContainer.style.maxWidth = '20em';
            scrollContainer.style.paddingBottom = '2px';
            scrollContainer.style.touchAction = 'pan-x';
            scrollContainer.style.setProperty('-webkit-overflow-scrolling', 'touch');
            // Hide scrollbar
            scrollContainer.style.setProperty('scrollbar-width', 'none');
            scrollContainer.style.setProperty('-ms-overflow-style', 'none');
            scrollContainer.style.overflowY = 'hidden';
            scrollContainer.addEventListener('wheel', event => {
                if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
                    // (From right to left the line goes on to the left.)
                    scrollContainer.scrollLeft += document.documentElement.dir === 'rtl' ? -event.deltaY : event.deltaY;
                    event.preventDefault();
                }
            }, { passive: false });
            scrollContainer.style.setProperty('::-webkit-scrollbar', 'display: none');

            const indicator = document.createElement('span');
            indicator.className = 'scroll-indicator';
            indicator.style.display = 'inline-block';
            indicator.style.opacity = '0.7';
            indicator.style.fontSize = '0.9em';
            // Glyph is outside Jellyfin's web fonts; a direct generic family
            // avoids the body stack's CJK fallback walk (see icons.js).
            indicator.style.fontFamily = 'sans-serif';
            indicator.textContent = '⇆';
            placeholder.appendChild(indicator);
        }

        languages.forEach((language, index) => {
            const langSpan = document.createElement('span');
            langSpan.className = 'audio-language-item';
            langSpan.dataset.lang = language.code;
            langSpan.dataset.langName = language.name;
            langSpan.style.whiteSpace = 'nowrap';

            const countryCode = mediaLanguage().resolveFlag(language);
            if (countryCode) {
                const flag = document.createElement('img');
                flag.src = mediaLanguage().flagSrc(countryCode);
                flag.alt = ''; // The language's name stands beside it.
                flag.style.width = '18px';
                flag.style.marginRight = '0.3em';
                flag.style.borderRadius = '2px';
                // An unknown region subtag would 404 on the flag CDN.
                flag.onerror = () => flag.remove();
                langSpan.appendChild(flag);
            }

            const languageTag = tagMap.get(language.code);
            if (languageTag) {
                const link = createLanguageTagLink(languageTag);
                link.textContent = language.name;
                langSpan.appendChild(link);
            } else {
                langSpan.appendChild(document.createTextNode(language.name));
            }
            scrollContainer.appendChild(langSpan);

            if (index < languages.length - 1) {
                const separator = document.createElement('span');
                separator.style.padding = '0 0.25em'; // (No margin: on old TVs the gap of the row stands in its place, see old-styles.ts.)
                separator.textContent = ', ';
                separator.style.whiteSpace = 'nowrap';
                scrollContainer.appendChild(separator);
            }
        });
        placeholder.appendChild(scrollContainer);
    };

    /** The languages at once; the links to their tags take the names' place when they are known. */
    const showLanguages = async (languages: Language[]) => {
        renderLanguages(languages);
        const tagMap = await loadLanguageTagMap(itemId, languages);
        if (tagMap.size && isCurrent() && placeholder.isConnected) renderLanguages(languages, tagMap);
    };
    // The links come and go with their settings, the names stay as they are.
    languageChips.set(placeholder, () => {
        const languages = audioLanguageCache.get(cacheKey)?.languages;
        if (languages?.length) void loadLanguageTagMap(itemId, languages).then(tagMap => {
            if (isCurrent() && placeholder.isConnected) renderLanguages(languages, tagMap);
        });
    });
    const keep = (languages: Language[]) => {
        audioLanguageCache.set(cacheKey, { languages, unavailable: !languages.length, ts: Date.now() });
        if (!placeholder.isConnected) return;
        if (languages.length) void showLanguages(languages);
        else renderUnavailable();
    };
    const performFetch = async () => {
        const now = Date.now();
        const cached = audioLanguageCache.get(cacheKey);
        if (cached && (now - cached.ts) < LANGUAGE_CACHE_TTL) {
            if (cached.unavailable || cached.languages.length === 0) {
                renderUnavailable();
                return;
            }
            void showLanguages(cached.languages);
            return;
        }
        try {
            const ahead = field(await internal.knownAhead?.(itemId, 'languages'), mediaSourceId || '');
            if (!isCurrent()) return;
            if (ahead) {
                keep(collectLanguages([stringList(ahead).map(Language => ({ Type: 'Audio', Language }))]));
                return;
            }
            const userId = currentUserId();
            // Always prefer Enhanced's region-aware projection, including for a
            // selected version: native MediaStreams can reduce en-US to eng. The
            // native item stays only as a compatibility fallback.
            const item = await fetchTagDataItem(userId, itemId, mediaSourceId)
                || decodeDetailsItem(await lookupItem(JE.helpers, itemId, true, userId));
            if (!isCurrent()) return;
            if (!item) throw new TypeError(`Item ${itemId} is unavailable`);
            let sourceItem: DetailsItem = item;

            // Series/Season: the first episode carries the language info.
            if (item.Type === 'Series' || item.Type === 'Season') {
                const episode = item.Id ? await fetchFirstEpisodeForLanguage(userId, item.Id, item.FirstEpisodeId ?? null) : null;
                if (!isCurrent()) return;
                if (!episode) {
                    keep([]);
                    return;
                }
                sourceItem = episode;
            }

            // /tag-data exposes its trimmed streams directly on MediaStreams;
            // native items keep them inside each MediaSource.
            const mediaSources = sourceItem.MediaSources;
            const selectedSource = mediaSourceId && mediaSources
                ? mediaSources.find(source => source.Id === mediaSourceId)
                : undefined;
            // For a selected version /tag-data lists each MediaSource by Id only and puts
            // that version's streams on the top level.
            const languages = selectedSource
                ? collectLanguages([selectedSource.MediaStreams ?? sourceItem.MediaStreams])
                : collectLanguages([sourceItem.MediaStreams, ...(mediaSources ?? []).map(source => source.MediaStreams)]);

            keep(languages);
        } catch (error) {
            if (!isCurrent()) return;
            console.error('🪼 Jellyfin Enhanced: Error fetching audio languages for %s:', itemId, error);
            if (placeholder.isConnected) renderUnavailable();
        }
    };
    void performFetch();
}

/** The language chips' links as the settings are now. The tags' names may have changed with the prefix, which pages are not told. */
function refreshLanguageLinks(): void {
    languageTagNameCache.clear();
    for (const chip of document.querySelectorAll('.mediaInfoItem-audioLanguage')) languageChips.get(chip)?.();
}

// Shared with the details-page dispatcher (features-details-page.js).
internal.refreshLanguageLinks = refreshLanguageLinks;
internal.forgetLanguageNames = () => { audioLanguageCache.clear(); };
internal.displayWatchProgress = displayWatchProgress;
internal.displayItemSize = displayItemSize;
internal.displayItemBitrate = displayItemBitrate;
internal.displayAudioLanguages = displayAudioLanguages;
