/**
 * Details-page dispatcher: places the chips, the Hide button and Spoiler
 * Guard's button when the page is drawn, and gates the features by item type.
 */
import { bridge, currentUserId, api, detailsContext } from './host';
import type { DetailsFeatures, DetailsPageBridge, HiddenContentFacade, HiddenItemData } from './host';
import { detailsLease, hashItemId, lookupDetailsItem, lookupItem, visibleDetailPage } from './page';
import { isDrawn, onDetailsDrawn, onDetailsRedrawn } from '../shared/details-drawn';
import { decodeDetailsItem } from './wire';
import type { DetailsItem } from './wire';
import { createCustomElement } from '../shared/dom';

const JE = bridge<DetailsPageBridge>('Details page features');
const ctx = detailsContext(JE);
// `JE.internals ??= {}` at load, as before; media-tags' people tags are its `peopleTags` facade (ctx.peer, step C4).
void ctx.own.features;
const features = (): DetailsFeatures => ctx.own.features ??= {};

// Cache the last item id and type to avoid repeated lookups.
let lastDetailsItemId: string | null = null;
let lastDetailsLease: ReturnType<typeof detailsLease> | null = null;
let lastDetailsItemType: string | null = null;
/** The show of an episode or a season. */
let lastDetailsSeriesId: string | null = null;
// A single-version item's only media source: the id Jellyfin's `.selectSource`
// will hold once it fills it, used as the chips' source until it has.
let lastDetailsDefaultSourceId: string | null = null;
// The ids of all the item's versions: each is a library item of its own.
let lastDetailsVersionIds: readonly string[] = [];
// The pending item lookup, keyed by item so navigating away while it is pending
// neither blocks the new item's lookup nor lets the old answer land in its state.
let itemTypeFetch: { itemId: string; current(): boolean } | null = null;

// Types that support file size and watch progress
const FEATURES_SUPPORTED_TYPES: readonly string[] = ['Episode', 'Season', 'Series', 'Movie', 'BoxSet', 'Playlist'];
// Types that support audio languages (excludes BoxSet and Playlist)
const AUDIO_LANGUAGES_SUPPORTED_TYPES: readonly string[] = ['Episode', 'Season', 'Series', 'Movie'];
// Types with a file of their own to read a bitrate from
const BITRATE_SUPPORTED_TYPES: readonly string[] = ['Episode', 'Movie'];
// Types that support hiding
const HIDE_SUPPORTED_TYPES: readonly string[] = ['Movie', 'Series', 'Episode', 'Season'];
/** The chips in the row under the title, in their order. */
const CHIPS = ['watchProgress', 'fileSize', 'bitrate', 'audioLanguage', 'releaseDate'] as const;
const ANY_CHIP = CHIPS.map(name => `.mediaInfoItem-${name}`).join();

function label(key: string, fallback: string): string {
    const value = JE.t(key);
    return value !== key ? value : fallback;
}
function singleSourceId(item: DetailsItem | null): string | null {
    const sources = item?.MediaSources;
    return sources?.length === 1 ? (sources[0]?.Id || null) : null;
}

/** Brings the last placed Hide button in line with the hidden list, however that changed: its toast's Undo, another page's Unhide. */
let syncHideButton: (() => void) | null = null;
/** Follows the hidden list and its settings for the page shown; ends with the next page, or the user. */
let hiddenContentChanges: AbortController | null = null;
function followHiddenContent(): void {
    hiddenContentChanges?.abort();
    hiddenContentChanges = new AbortController();
    syncHideButton = null;
    window.addEventListener('je-hidden-content-changed', () => {
        syncHideButton?.();
        runItemDetails();
    }, { signal: hiddenContentChanges.signal });
}

/** Whether the item's page has a Hide button, as the user's Hidden Content settings are now. */
function offersHide(hidden: HiddenContentFacade | undefined, itemType: string | null): hidden is HiddenContentFacade {
    const settings = hidden?.getSettings();
    if (!settings?.enabled || !settings.showHideButtons) return false;
    if (itemType === 'Person') return !!settings.showButtonCast;
    return settings.showButtonDetails !== false && !!itemType && HIDE_SUPPORTED_TYPES.includes(itemType);
}

/**
 * A "Hide" button in the item's action buttons (Movies, Series, Episodes,
 * Seasons and, when enabled, People). Episodes offer hiding the whole show, and
 * an episode or a season is hidden as well when its show (`showId`) is.
 */
function addHideContentButton(hidden: HiddenContentFacade, itemId: string, showId: string | null, visiblePage: Element, itemType: string | null): void {
    if (visiblePage.querySelector('.je-detail-hide-btn')) {
        // Jellyfin shows a page it kept again: the list may have changed on the page in between.
        syncHideButton?.();
        return;
    }

    let buttonContainer: Element | null = null;
    for (const selector of ['.detailButtons', '.itemActionsBottom', '.mainDetailButtons', '.detailButtonsContainer']) {
        buttonContainer = visiblePage.querySelector(selector);
        if (buttonContainer) break;
    }
    if (!buttonContainer) return;

    const buttonLease = detailsLease(JE.session, itemId, visiblePage);
    const button = createCustomElement('button', 'emby-button');
    button.classList.add('button-flat', 'detailButton', 'emby-button', 'je-detail-hide-btn');
    button.type = 'button';

    const hideLabel = label('hidden_content_hide_button', 'Hide');
    const hiddenLabel = label('hidden_content_already_hidden', 'Hidden');
    const unhideLabel = label('hidden_content_unhide', 'Unhide');

    const content = document.createElement('div');
    content.className = 'detailButton-content';
    button.appendChild(content);

    const renderContent = (text: string, iconName: string) => {
        content.replaceChildren();
        const icon = document.createElement('span');
        icon.className = 'material-icons detailButton-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = iconName || 'visibility';
        content.appendChild(icon);
        if (text) {
            const textSpan = document.createElement('span');
            textSpan.className = 'detailButton-icon-text';
            textSpan.textContent = text;
            content.appendChild(textSpan);
        }
    };

    let hiddenAs: string | null = null;
    /** `hiddenId`: what was hidden, this item or (from an episode) its whole show. */
    const setHiddenState = (hiddenId: string) => {
        hiddenAs = hiddenId;
        button.classList.add('je-already-hidden');
        button.setAttribute('aria-label', hiddenLabel);
        button.title = hiddenLabel;
        renderContent('', 'visibility_off');
        button.onmouseenter = () => { button.title = unhideLabel; };
        button.onmouseleave = () => { button.title = hiddenLabel; };
        button.onclick = event => {
            event.preventDefault();
            event.stopPropagation();
            if (!buttonLease.current()) return;
            hidden.unhideTitle({ itemId: hiddenId });
            showState();
        };
    };

    const setHideState = () => {
        hiddenAs = null;
        button.classList.remove('je-already-hidden');
        button.setAttribute('aria-label', hideLabel);
        button.title = hideLabel;
        renderContent('', 'visibility');
        button.onmouseenter = null;
        button.onmouseleave = null;
        button.onclick = async event => {
            event.preventDefault();
            event.stopPropagation();
            if (!buttonLease.current()) return;
            const clickLease = detailsLease(JE.session, itemId, visiblePage);
            // On the page of a season or an episode the first heading is that of its show.
            const nameEl = visiblePage.querySelector('.itemName') ?? visiblePage.querySelector('h1, h2, [class*="itemName"]');
            let itemName = nameEl?.textContent?.trim() ?? '';

            // Full item data for TMDb ID and episode/series metadata
            let tmdbId = '', seriesId = '', seriesName = '';
            let seasonNumber: number | null = null, episodeNumber: number | null = null;
            try {
                const item = await lookupDetailsItem(JE.helpers, itemId, true);
                itemName = item?.Name || itemName;
                tmdbId = item?.ProviderIds.Tmdb || '';
                seriesId = item?.SeriesId || '';
                seriesName = item?.SeriesName || '';
                seasonNumber = item?.ParentIndexNumber ?? null;
                episodeNumber = item?.IndexNumber ?? null;
            } catch (err) {
                console.warn('🪼 Jellyfin Enhanced: Could not fetch item metadata for hide button', err);
            }

            if (!clickLease.current()) return;
            const baseItemData: HiddenItemData = {
                itemId, name: itemName, type: itemType ?? '', tmdbId, seriesId, seriesName, seasonNumber, episodeNumber
            };
            if (itemType === 'Episode' && seriesId) {
                // Episode on a detail page: choose between the episode and the whole show.
                hidden.confirmAndHide(baseItemData, () => { if (clickLease.current()) setHiddenState(itemId); }, {
                    showEpisodeChoice: true,
                    onChooseShow: async () => {
                        if (!clickLease.current()) return;
                        let seriesTmdbId = '';
                        try {
                            const series = decodeDetailsItem(await api().getItem(currentUserId(), seriesId));
                            seriesTmdbId = series?.ProviderIds.Tmdb || '';
                        } catch (err) {
                            console.warn('🪼 Jellyfin Enhanced: Could not fetch series metadata for hide-show action', err);
                        }
                        if (!clickLease.current()) return;
                        hidden.hideItem({ itemId: seriesId, name: seriesName || itemName, type: 'Series', tmdbId: seriesTmdbId, posterPath: '' });
                        setHiddenState(seriesId);
                    }
                });
            } else {
                // Season (with series metadata), Movie or Series: standard hide.
                hidden.confirmAndHide(baseItemData, () => { if (clickLease.current()) setHiddenState(itemId); });
            }
        };
    };

    /** What the list says of the item now: hidden itself, else with its show. */
    const nowHiddenAs = () => [itemId, showId].find(id => id && hidden.isHidden(id)) ?? null;
    const showState = () => {
        const now = nowHiddenAs();
        if (now) setHiddenState(now);
        else setHideState();
    };
    showState();
    syncHideButton = () => {
        if (button.isConnected && buttonLease.current() && nowHiddenAs() !== hiddenAs) showState();
    };

    // Before "Report issue" or the room kept for it, which can be there first, and Jellyfin's overflow menu (three-dots).
    buttonContainer.insertBefore(button, buttonContainer.querySelector('.je-report-room, .jellyseerr-report-issue-icon, .jellyseerr-report-unavailable-icon, .btnMoreCommands'));
}

/** A chip that was switched on later is placed behind the others: it goes where a page opened now would have it. */
function putChipsInOrder(row: HTMLElement): void {
    const chips = [...row.querySelectorAll<HTMLElement>(ANY_CHIP)];
    const place = (chip: Element) => CHIPS.findIndex(name => chip.classList.contains(`mediaInfoItem-${name}`));
    const ordered = [...chips].sort((a, b) => place(a) - place(b));
    if (ordered.every((chip, index) => chip === chips[index])) return;
    const behind = chips[chips.length - 1]?.nextSibling ?? null;
    ordered.forEach(chip => { row.insertBefore(chip, behind); });
}

/**
 * Makes the visible item's page what the settings say, once Jellyfin has drawn it. Idempotent: every feature skips an
 * item it has already placed, and what is switched off goes.
 */
function runItemDetails(): void {
    const visiblePage = visibleDetailPage();
    // Jellyfin's drawing of the page would wipe what was placed before it.
    if (!visiblePage || !isDrawn(visiblePage)) return;
    const container = visiblePage.querySelector<HTMLElement>('.itemMiscInfo.itemMiscInfo-primary');
    if (!container) return;

    try {
        const itemId = hashItemId();
        if (!itemId) return;

        if (lastDetailsItemId !== itemId || !lastDetailsLease?.current()) {
            visiblePage.querySelectorAll('.je-detail-hide-btn').forEach(button => button.remove());
            lastDetailsLease = detailsLease(JE.session, itemId, visiblePage);
            lastDetailsItemId = itemId;
            lastDetailsItemType = null;
            lastDetailsSeriesId = null;
            lastDetailsDefaultSourceId = null;
            followHiddenContent();
        }

        // Fetch the item type once per item to decide applicability
        if (!lastDetailsItemType) {
            if (itemTypeFetch?.itemId !== itemId || !itemTypeFetch.current()) {
                const lease = detailsLease(JE.session, itemId, visiblePage);
                const lookup = { itemId, current: lease.current };
                itemTypeFetch = lookup;
                lookupItem(JE.helpers, itemId, true)
                    .then(raw => {
                        if (itemTypeFetch === lookup) itemTypeFetch = null;
                        // The page moved on to another item: not its type or source.
                        if (lastDetailsItemId !== itemId || !lease.current()) return;
                        const item = decodeDetailsItem(raw);
                        // Missing/cancelled metadata is unknown, not a reason to recursively retry.
                        if (!item?.Type) return;
                        lastDetailsItemType = item?.Type || null;
                        lastDetailsSeriesId = item.SeriesId || null;
                        lastDetailsDefaultSourceId = singleSourceId(item);
                        lastDetailsVersionIds = (item.MediaSources ?? []).flatMap(source => source.Id ?? []);
                        askForPeople(itemId, raw, visiblePage);
                        runItemDetails();
                    })
                    .catch(() => { if (itemTypeFetch === lookup) itemTypeFetch = null; });
            }
            return;
        }
        const itemType = lastDetailsItemType;

        // Hide button on detail pages (including Person pages)
        const hiddenContent = ctx.peer('hiddenContent');
        if (offersHide(hiddenContent, itemType)) addHideContentButton(hiddenContent, itemId, lastDetailsSeriesId, visiblePage, itemType);
        else visiblePage.querySelectorAll('.je-detail-hide-btn').forEach(button => { button.remove(); });

        // Spoiler Guard supports Series, Movie and BoxSet detail pages. Kept
        // before the media-info gate so it stays available when other detail
        // enhancements are off.
        const spoilerBlur = ctx.peer('spoilerBlur');
        const addSpoilerButton = spoilerBlur?.addSpoilerBlurButton;
        if ((itemType === 'Series' || itemType === 'Movie' || itemType === 'BoxSet') && typeof addSpoilerButton === 'function') {
            addSpoilerButton.call(spoilerBlur, itemId, visiblePage, itemType, lastDetailsVersionIds);
        }

        if (!FEATURES_SUPPORTED_TYPES.includes(itemType)) return;

        // For a single-version item an empty select will hold its only
        // source, so use that id now (one request instead of two).
        const sourceSelect = visiblePage.querySelector<HTMLSelectElement>('.selectSource');
        const selectedSourceId = sourceSelect?.value
            || (sourceSelect && sourceSelect.options.length === 0 ? lastDetailsDefaultSourceId : null);
        const settings = JE.currentSettings ?? {}, config = JE.pluginConfig ?? {};
        const chips = features();
        const has = (types: readonly string[]) => types.includes(itemType);
        const wanted: Record<(typeof CHIPS)[number], (() => unknown) | false | undefined> = {
            watchProgress: settings.showWatchProgress && (() => chips.displayWatchProgress?.(itemId, container, selectedSourceId)),
            fileSize: settings.showFileSizes && (() => chips.displayItemSize?.(itemId, container, selectedSourceId)),
            bitrate: settings.showItemBitrate && has(BITRATE_SUPPORTED_TYPES) && (() => chips.displayItemBitrate?.(itemId, container, selectedSourceId)),
            audioLanguage: settings.showAudioLanguages && has(AUDIO_LANGUAGES_SUPPORTED_TYPES) && (() => chips.displayAudioLanguages?.(itemId, container, selectedSourceId)),
            releaseDate: config.ShowReleaseDates && config.TmdbEnabled && has(AUDIO_LANGUAGES_SUPPORTED_TYPES) && (() => chips.displayReleaseDate?.(itemId, container))
        };
        for (const name of CHIPS) {
            const show = wanted[name];
            if (show) show();
            else container.querySelectorAll(`.mediaInfoItem-${name}`).forEach(chip => { chip.remove(); });
        }
        putChipsInOrder(container);
    } catch (e) {
        console.warn('🪼 Jellyfin Enhanced: Error in item details handler', e);
    }
}

// Whose cast people tags ask about ahead of the tags' own pass over the cards; dropped when the page is left.
let peopleOf: string | null = null;
function leavePeople(): void {
    if (peopleOf) ctx.peer('peopleTags')?.leave?.(peopleOf);
    peopleOf = null;
}
function askForPeople(itemId: string, item: unknown, page: Element): void {
    if (peopleOf === itemId || !JE.currentSettings?.peopleTagsEnabled) return;
    leavePeople();
    peopleOf = itemId;
    ctx.peer('peopleTags')?.prefetch?.(itemId, item, page, JE.session ? JE.session.getEpoch() : 0);
}
JE.core.navigation.onNavigate(() => {
    if (hashItemId() !== peopleOf) leavePeople();
});
JE.session?.onUserChange('details-page', () => {
    hiddenContentChanges?.abort();
    leavePeople();
    lastDetailsItemId = null;
    lastDetailsLease = null;
    lastDetailsItemType = null;
    lastDetailsSeriesId = null;
    lastDetailsDefaultSourceId = null;
    itemTypeFetch = null;
    document.querySelectorAll('.je-detail-hide-btn').forEach(button => button.remove());
});

onDetailsDrawn(JE.helpers, runItemDetails);
// Jellyfin redraws parts of the page in place (another version is chosen, the item was refreshed): placed again once it is quiet.
const placeAgain = JE.helpers.debounce(runItemDetails, 100);
onDetailsRedrawn(JE.helpers, 'item-details-info', () => placeAgain());

// The user's part of it is in the settings, so another device, the panel here and an administrator's default all end in this pass.
JE.live?.feature({
    name: 'details-page',
    config: ['ShowReleaseDates', 'DEFAULT_REGION', 'ElsewhereUseSeerrRegion', 'JellyseerrEnabled', 'HiddenContentEnabled', 'AudioLanguageTagShowAsLinks', 'AudioLanguageTagSyncEnabled'],
    settings: ['showWatchProgress', 'watchProgressMode', 'watchProgressTimeFormat', 'showFileSizes', 'showItemBitrate', 'itemBitrateMode', 'showAudioLanguages'],
    answers: true, words: true,
    apply(change) {
        const chips = features(), { config, answers } = change;
        if (change.words) {
            chips.forgetLanguageNames?.();
            document.querySelectorAll(`${ANY_CHIP}, .je-detail-hide-btn`).forEach(part => { part.remove(); });
        }
        if (answers || config.has('AudioLanguageTagShowAsLinks') || config.has('AudioLanguageTagSyncEnabled')) chips.refreshLanguageLinks?.();
        if (answers || config.has('DEFAULT_REGION') || config.has('ElsewhereUseSeerrRegion') || config.has('JellyseerrEnabled')) chips.refreshReleaseDates?.();
        runItemDetails();
    }
});
