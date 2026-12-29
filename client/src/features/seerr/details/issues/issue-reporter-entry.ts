import { apiClient, bridge, identityLease, SEERR_LOG, translator, type MediaType, type SeerrDetailsBridge, type TmdbId } from '../../host-details';
import { filled, idText, num, record, records, str, type JsonRecord } from '../domain/json';
import { backdropSource, isResolved, isSeasonOrEpisode, isSpecial, itemYear, matchFromImdbSearch, matchFromTitleSearch, seriesIdOf, tmdbIdFromExternalUrls } from './issue-model';
import { detailButtonContent, reportFormHtml, type IssueType } from './report-markup';
import { loadExistingIssues } from './issue-list';
import { INDICATOR_STYLE, markOpenIssues, openIssueCount, readOpenIssues, titleKey } from './open-issues';
import { buildTvControls, namesFromNow, selectedNumber } from './report-form';
import { answerFirst } from '../../../../core/answer-first';
import { mayHaveGoneThrough, seerrHasChanged } from '../../../shared/seerr-failure';
import { asRoom, isDrawn, onDetailsDrawn, visibleDetailPage } from '../../../shared/details-drawn';
import { createCustomElement } from '../../../shared/dom';
import { liveFeature } from '../../../shared/live-feature';
import type { LiveChange, Undo } from '../../../../core/live';
import { escapeHtml } from '../../../../core/ui/escape-html';

const JE = bridge();
const logPrefix = `${SEERR_LOG} Issue Reporter:`;
const t = translator(JE);
const label = (key: string, fallback = ''): string => escapeHtml(t(key, fallback));
const toast = (message: string, duration: number, failed = false): void => JE.toast?.(message, duration, { failed });
/** Whoever sent a report has gone on, and is not looking at this any more. */
const FAILURE_MS = 6000;
const BUTTON_CONTAINERS = ['.detailButtons', '.itemActionsBottom', '[class*="ActionButtons"]', '.mainDetailButtons', '.detailButtonsContainer', '[class*="primaryActions"]', '.topBarSecondaryMenus + *'];
const BUTTONS = '.jellyseerr-report-issue-icon, .jellyseerr-report-unavailable-icon';
/** Why a title cannot be reported, by the text that says so. */
const UNAVAILABLE_REASONS: Readonly<Record<string, string>> = {
    'no-tmdb': 'jellyseerr_report_unavailable_toast',
    'no-jellyseerr': 'jellyseerr_not_available',
    'no-both': 'jellyseerr_not_available',
    'no-permissions': 'jellyseerr_err_no_issue_permission',
};

export type ReportAvailability = 'available' | 'no-tmdb' | 'no-jellyseerr' | 'no-both';

const STATUS_RETRY_MS = 60_000;
/** Whether Seerr is there, and when that was asked. Kept for a minute, the user's own; a report that fails says so itself. */
let asked: { at: number; active: Promise<boolean> } | null = null;
function seerrActive(prefetched?: unknown): Promise<boolean> {
    if (!asked || Date.now() - asked.at >= STATUS_RETRY_MS) {
        const client = apiClient();
        const reply = Promise.resolve(prefetched || client.ajax({ type: 'GET', url: client.getUrl('/JellyfinEnhanced/jellyseerr/status'), dataType: 'json' }));
        const mine = { at: Date.now(), active: reply.then(status => record(status)?.active === true) };
        asked = mine;
        mine.active.catch(() => { if (asked === mine) asked = null; });
    }
    return asked.active;
}

/** Report dialogs open now; each belongs to the account that opened it. */
const openReports = new Set<() => void>();
JE.session?.onUserChange?.('issue-reporter', () => {
    asked = null;
    refused.clear();
    for (const close of [...openReports]) close();
    // What a page kept in the background says about issues is the former user's.
    document.querySelectorAll(BUTTONS).forEach(button => { button.remove(); });
});

/** Seerr's four core issue types: video, audio, subtitles, other. */
function issueTypes(): IssueType[] {
    const icon = (name: keyof NonNullable<SeerrDetailsBridge['IconName']>): string => {
        const key = JE.IconName?.[name];
        return key ? JE.icon?.(key) ?? '' : '';
    };
    return [
        { value: '1', label: label('jellyseerr_report_issue_type_video'), icon: icon('VIDEO') },
        { value: '2', label: label('jellyseerr_report_issue_type_audio'), icon: icon('AUDIO') },
        { value: '3', label: label('jellyseerr_report_issue_type_subtitles'), icon: icon('SUBTITLES') },
        { value: '4', label: label('jellyseerr_report_issue_type_other'), icon: icon('QUESTION') },
    ];
}

function fetchItem(id: string, userId: string): Promise<unknown> {
    return JE.helpers?.getItemCached ? JE.helpers.getItemCached(id, { userId }) : apiClient().getItem(userId, id);
}

/**
 * The item Seerr knows the media by: it tracks TV by the series' TMDB id, while a Season
 * or Episode carries its own TMDB id, so those resolve to their series.
 */
async function getTmdbSourceItem(item: JsonRecord | null): Promise<JsonRecord | null> {
    if (!item || !isSeasonOrEpisode(item)) return item;
    const seriesId = seriesIdOf(item);
    const userId = apiClient().getCurrentUserId();
    if (!seriesId || !userId) return null;
    try {
        return record(await fetchItem(seriesId, userId));
    } catch (error) {
        console.debug(`${logPrefix} Could not load series ${seriesId} for ${str(item.Name)}:`, error);
        return null;
    }
}

function tmdbOf(item: JsonRecord | null): string | null {
    return idText(record(item?.ProviderIds)?.Tmdb);
}

/** Whether reporting can work; on error, assume so and let the report itself fail. */
async function checkReportingAvailability(item: unknown): Promise<ReportAvailability> {
    try {
        const active = await seerrActive();
        const hasTmdb = !!tmdbOf(await getTmdbSourceItem(record(item)));
        if (!hasTmdb) return active ? 'no-tmdb' : 'no-both';
        return active ? 'available' : 'no-jellyseerr';
    } catch (error) {
        console.debug(`${logPrefix} Error checking reporting availability:`, error);
        return 'available';
    }
}

/** What was written in a report that Seerr did not take. `unsure`: nobody knows whether it did. */
interface Written { readonly issueType: string; readonly message: string; readonly season: number; readonly episode: number; readonly unsure?: boolean }
/** By title and by the page it was written on: the episodes of a series are all reported by the series' title. */
const refused = new Map<string, Written[]>();

function keep(place: string, written: Written): void { refused.set(place, [...refused.get(place) ?? [], written]); }
function forget(place: string, written: Written): void {
    const left = (refused.get(place) ?? []).filter(other => other !== written);
    if (left.length) refused.set(place, left);
    else refused.delete(place);
}
/** Whether Seerr has a report after all. */
const isReport = (issue: JsonRecord, { issueType, message, season, episode }: Written): boolean =>
    !isResolved(issue.status) && String(issue.issueType) === issueType && (filled(issue.message) ?? str(records(issue.comments)[0]?.message) ?? '').trim() === message.trim()
    && (num(issue.problemSeason) ?? 0) === season && (num(issue.problemEpisode) ?? 0) === episode;

/** Says why a report was not made. When nobody knows whether it was, it says that and answers false. */
function reportFailed(error: unknown): boolean {
    const failure = record(error);
    const status = failure?.status;
    const text = (filled(failure?.message) ?? String(error ?? '')).toLowerCase();
    const sure = failure?.name === 'SeerrRequestNotSent' || !mayHaveGoneThrough(error);
    if (!sure) toast(t('requests_action_outcome_unknown'), FAILURE_MS, true);
    else if (seerrHasChanged(error)) toast(t('seerr_changed'), FAILURE_MS, true);
    else if (status === 403) toast(t('jellyseerr_err_no_issue_permission'), FAILURE_MS, true);
    else if (text.includes('jellyseerr') || text.includes('unavailable') || status === 503 || status === 0) toast(t('jellyseerr_not_available', 'Seerr is not available'), FAILURE_MS, true);
    else toast(t('jellyseerr_report_issue_error'), FAILURE_MS, true);
    return sure;
}

/** Opens the report dialog for a title. `item` presets the selectors on a TV page. */
function showReportModal(tmdbId: TmdbId, itemName: string, mediaType: MediaType, backdropUrl: string | null = null, rawItem: unknown = null): void {
    const modalApi = JE.jellyseerrModal;
    const api = JE.jellyseerrAPI;
    if (!modalApi || !api) return;
    const item = record(rawItem), place = `${titleKey(tmdbId, mediaType)}:${idText(item?.Id) ?? ''}`;
    const before = refused.get(place)?.[0] ?? null;
    const sameAccount = identityLease(JE);
    let closed = false;
    const open = () => !closed && sameAccount();
    // Stops the report even from a dialog factory that offers no close.
    const leave = () => {
        closed = true;
        openReports.delete(leave);
        handle.close?.();
    };

    const handle = modalApi.create({
        title: t('jellyseerr_report_issue_title'),
        subtitle: itemName,
        bodyHtml: reportFormHtml(issueTypes(), {
            type: label('jellyseerr_report_issue_type_label'), message: label('jellyseerr_report_issue_message'),
            placeholder: label('jellyseerr_report_issue_message_placeholder'), existing: label('jellyseerr_existing_issues'), loading: label('jellyseerr_loading_issues'),
        }),
        backdropUrl,
        buttonText: t('jellyseerr_report_issue_submit'),
        onClose() {
            closed = true;
            openReports.delete(leave);
        },
        onSave(modal, _button, closeModal) {
            if (!open()) return;
            const issueType = modal.querySelector<HTMLInputElement>('input[name="issue-type"]:checked')?.value;
            if (!issueType) {
                toast(t('jellyseerr_report_issue_type_required', 'Choose an issue type'), 3000);
                return;
            }
            const message = modal.querySelector<HTMLTextAreaElement>('#issue-message')?.value ?? '';
            const written: Written = { issueType, message, season: selectedNumber(modal, '#issue-season'), episode: selectedNumber(modal, '#issue-episode') };
            closeModal();
            if (before) forget(place, before);
            sendReport(tmdbId, itemName, mediaType, written, place, sameAccount);
        },
    });
    openReports.add(leave);
    handle.show();

    const modal = handle.modalElement, message = modal.querySelector<HTMLTextAreaElement>('#issue-message');
    const type = before && modal.querySelector<HTMLInputElement>(`input[name="issue-type"][value="${before.issueType}"]`);
    if (type) type.checked = true;
    if (before && message) message.value = before.message;
    if (mediaType === 'tv') buildTvControls(modal, item, open, before);
    void loadExistingIssues(modal, tmdbId, mediaType, open, sameAccount, openIssueCount(tmdbId, mediaType), issue => {
        if (!before?.unsure || !isReport(issue, before)) return;
        // It is in the list: it is not left in the form to be sent once more.
        forget(place, before);
        if (type?.checked && message?.value === before.message) {
            type.checked = false;
            message.value = '';
        }
    });
}

let reports = 0;
/** The dialog has gone with the press. The title's page counts the issue at once; "reported" is said when Seerr has it. */
function sendReport(tmdbId: TmdbId, itemName: string, mediaType: MediaType, written: Written, place: string, sameAccount: () => boolean): void {
    const { issueType, message, season, episode } = written;
    const count = openIssueCount(tmdbId, mediaType), change = `report:${++reports}`;
    answerFirst(JE).press({
        key: `seerr-report:${titleKey(tmdbId, mediaType)}`,
        show() {
            count(change, 1);
            return () => { count(change, 0, 0); };
        },
        async send() {
            const result = await JE.jellyseerrAPI?.reportIssue(tmdbId, mediaType, issueType, message, season, episode);
            if (!result) throw new Error('No response from API');
        },
        done() {
            if (!sameAccount()) return;
            count(change, 0, 1);
            toast(t('jellyseerr_report_issue_success'), 3000);
            console.log(`${logPrefix} Issue successfully reported for ${itemName}`);
        },
        failed(error) {
            if (!sameAccount()) return null;
            console.error(`${logPrefix} Error reporting issue:`, error);
            keep(place, { ...written, unsure: !reportFailed(error) });
            return null;
        }
    });
}

function createReportButton(container: Element | null, tmdbId: TmdbId, itemName: string, mediaType: MediaType, backdropUrl: string | null = null, item: unknown = null): HTMLButtonElement | null {
    if (!container) {
        console.warn(`${logPrefix} Container not found for report button`);
        return null;
    }
    const button = createCustomElement('button', 'emby-button');
    button.classList.add('button-flat', 'detailButton', 'emby-button', 'jellyseerr-report-issue-icon');
    button.type = 'button';
    button.dataset.issuesOf = titleKey(tmdbId, mediaType);
    const title = t('jellyseerr_report_issue_button');
    button.setAttribute('aria-label', title);
    button.title = title;
    button.innerHTML = detailButtonContent('', ' warning');
    const about = record(item), named = namesFromNow();
    button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        // Until the page has its new button (renewButtons, which waits for Seerr) this one may know a title that is hidden by now.
        if (about && isSeasonOrEpisode(about) && !named()) showReportModal(tmdbId, str(about.SeriesName) ?? '', mediaType, backdropUrl, { ...about, Name: null });
        else showReportModal(tmdbId, itemName, mediaType, backdropUrl, item);
    });
    return button;
}

/**
 * The button shown when reporting is unavailable. It is marked disabled rather than
 * being `disabled`: a disabled button fires no click, and the click explains why.
 */
function createUnavailableButton(container: Element | null, _itemName: string, _mediaType: string, reason = 'unavailable'): HTMLButtonElement | null {
    if (!container) return null;
    const why = t(UNAVAILABLE_REASONS[reason] ?? 'jellyseerr_report_unavailable_toast');
    const button = createCustomElement('button', 'emby-button');
    button.classList.add('button-flat', 'detailButton', 'emby-button', 'jellyseerr-report-unavailable-icon');
    button.type = 'button';
    button.setAttribute('aria-label', why);
    button.title = why;
    button.setAttribute('aria-disabled', 'true');
    button.style.opacity = '0.5';
    button.style.cursor = 'not-allowed';
    button.innerHTML = detailButtonContent('warning_off');
    button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        toast(why, 4000);
    });
    return button;
}

/** Finds a TMDB id from what else the item carries: external links, then a Seerr search. */
async function getTmdbIdFallback(itemName: string, mediaType: MediaType, rawItem: unknown): Promise<string | null> {
    try {
        const item = record(rawItem);
        if (!item) return null;
        console.debug(`${logPrefix} Attempting fallback TMDB lookup for ${itemName}`);
        const fromLinks = tmdbIdFromExternalUrls(item.ExternalUrls);
        if (fromLinks) return fromLinks;
        const search = JE.jellyseerrAPI?.search;
        if (typeof search !== 'function') return null;
        try {
            const imdbId = filled(record(item.ProviderIds)?.Imdb);
            if (imdbId) {
                console.debug(`${logPrefix} Trying Jellyseerr search by IMDB ID: ${imdbId}`);
                const match = matchFromImdbSearch(records(record(await search.call(JE.jellyseerrAPI, imdbId))?.results), mediaType);
                if (match) {
                    console.log(`${logPrefix} Found TMDB ID via Jellyseerr search (IMDB): ${match}`);
                    return match;
                }
            }
            const year = itemYear(item);
            const name = str(item.Name) ?? '';
            const query = `${name}${year ? ` ${year}` : ''}`;
            console.debug(`${logPrefix} Trying Jellyseerr search by title: "${query}"`);
            const match = matchFromTitleSearch(records(record(await search.call(JE.jellyseerrAPI, query))?.results), mediaType, name, year);
            if (match) console.log(`${logPrefix} Found TMDB ID via Jellyseerr search (title): ${match}`);
            return match;
        } catch (error) {
            console.debug(`${logPrefix} Jellyseerr search fallback failed:`, error);
            return null;
        }
    } catch (error) {
        console.debug(`${logPrefix} Fallback lookup failed:`, error);
        return null;
    }
}

/** Marks a button on the page when the title has open issues, with a count. */
async function applyIssueIndicator(button: HTMLElement, tmdbId: TmdbId, mediaType: MediaType): Promise<void> {
    const issues = await readOpenIssues(tmdbId, mediaType);
    if (button.isConnected) markOpenIssues(button, issues);
}

function findButtonContainer(page: Element): Element | null {
    for (const selector of BUTTON_CONTAINERS) {
        const found = page.querySelector(selector);
        if (found) return found;
    }
    const buttons = page.querySelectorAll('button');
    return buttons[buttons.length - 1]?.parentElement ?? null;
}

/** Puts the button on the page, where the former one is if there is one. */
function placeButton(container: Element, button: HTMLElement, former?: HTMLElement | null): void {
    if (former) {
        const focused = document.activeElement === former;
        former.replaceWith(button);
        if (focused) button.focus();
        return;
    }
    // Behind "Hide", which goes before this one when it comes later (details-page.ts). Spoiler Guard keeps its button next to "More".
    const next = container.querySelector('.je-spoiler-blur-btn, .btnMoreCommands');
    if (next) container.insertBefore(button, next);
    else container.appendChild(button);
}

function itemIdFromHash(): string | null {
    return new URLSearchParams(window.location.hash.split('?')[1]).get('id');
}

const buttonOf = (page: Element): HTMLElement | null => page.querySelector<HTMLElement>(BUTTONS);
/** Moves on when the settings do: what was worked out by the former ones is not put on a page. */
let generation = 0;

function backdropUrlOf(item: JsonRecord): string | null {
    const source = backdropSource(item);
    return source ? apiClient().getUrl(`Items/${source.itemId}/Images/Backdrop`, { tag: source.tag, quality: 40 }) : null;
}

/** An unseen button, for the other buttons to keep their places while it is not yet known whether this title can be reported. */
function holdButtonPlace(page: Element): HTMLElement | null {
    const container = findButtonContainer(page);
    if (!container) return null;
    const room = createCustomElement('button', 'emby-button');
    room.classList.add('je-report-room', 'button-flat', 'detailButton', 'emby-button');
    room.innerHTML = detailButtonContent('warning');
    placeButton(container, asRoom(room));
    return room;
}

/** The checks behind one report button, for one page and one item. With `renew` the button there is replaced. */
async function addButton(page: Element, itemId: string, userId: string, renew: boolean): Promise<boolean> {
    const sameAccount = identityLease(JE), mine = generation;
    // The page can have moved on, or another run can have finished, at every await.
    const stillWanted = () => mine === generation && sameAccount() && page.isConnected && !page.classList.contains('hide') && itemIdFromHash() === itemId
        && (renew || !buttonOf(page));

    const item = record(await fetchItem(itemId, userId));
    if (!item) {
        console.debug(`${logPrefix} Could not fetch item data`);
        return false;
    }
    if (!stillWanted()) return false;

    // Gate on type first: a MusicVideo, Book or BoxSet can never be reported, so a status
    // round trip or a disabled button would be noise for a permanent limitation.
    const isTvLike = item.Type === 'Series' || item.Type === 'Season' || item.Type === 'Episode';
    if (!isTvLike && item.Type !== 'Movie') {
        console.debug(`${logPrefix} Skipping ${str(item.Name)}: unsupported item type (${str(item.Type)}) — not a Movie/Series/Season/Episode`);
        return false;
    }
    if (isSpecial(item)) {
        console.debug(`${logPrefix} Skipping ${str(item.Name)}: special (season 0)`);
        return false;
    }
    const room = buttonOf(page) ? null : holdButtonPlace(page);
    try {
        return await addCheckedButton(page, item, isTvLike ? 'tv' : 'movie', stillWanted);
    } finally {
        room?.remove();
    }
}

async function addCheckedButton(page: Element, item: JsonRecord, mediaType: MediaType, stillWanted: () => boolean): Promise<boolean> {
    const availability = await checkReportingAvailability(item);
    if (!stillWanted()) return false;
    // An item with no TMDB id is a permanent state, not a transient one: skip it silently
    // rather than clutter the page with a button that always says the same thing.
    if (availability === 'no-tmdb' || availability === 'no-both') {
        console.debug(`${logPrefix} Skipping ${str(item.Name)}: no TMDB ID available, nothing to report against`);
        return false;
    }
    if (availability !== 'available') {
        console.debug(`${logPrefix} Reporting not available: ${availability}`);
        const container = findButtonContainer(page);
        const unavailable = createUnavailableButton(container, '', '', availability);
        if (!container || !unavailable) return false;
        placeButton(container, unavailable, buttonOf(page));
        console.log(`${logPrefix} Added unavailable report button (${availability})`);
        return true;
    }

    // Season and Episode report against their series: the issue carries the numbers.
    const tmdbItem = await getTmdbSourceItem(item);
    if (!stillWanted()) return false;
    let tmdbId = tmdbOf(tmdbItem);
    console.debug(`${logPrefix} Checking item: ${str(item.Name)} (type=${str(item.Type)}, mediaType=${mediaType}, TMDB: ${tmdbId})`);
    if (!tmdbId) {
        tmdbId = tmdbItem ? await issueReporter.getTmdbIdFallback(str(tmdbItem.Name) ?? '', mediaType, tmdbItem) : null;
        if (!tmdbId) {
            console.debug(`${logPrefix} No TMDB ID could be resolved for ${str(item.Name)} (fallback also failed), skipping button`);
            return false;
        }
        console.log(`${logPrefix} Found TMDB ID via fallback: ${tmdbId}`);
        if (!stillWanted()) return false;
    }

    const container = findButtonContainer(page);
    if (!container) {
        console.debug(`${logPrefix} Could not find button container for ${str(item.Name)}`);
        return false;
    }
    const name = str(item.Name) ?? '';
    const button = createReportButton(container, tmdbId, name, mediaType, backdropUrlOf(item), item);
    if (!button) return false;
    if (buttonOf(page)) {
        // The one there keeps its count until the new one has its own.
        markOpenIssues(button, await readOpenIssues(tmdbId, mediaType));
        if (!stillWanted()) return false;
        placeButton(container, button, buttonOf(page));
        return true;
    }
    placeButton(container, button);
    console.log(`${logPrefix} ✓ Report issue button added to ${name} (${mediaType}, TMDB: ${tmdbId})`);
    void applyIssueIndicator(button, tmdbId, mediaType);
    return true;
}

/** Runs in flight, by page: viewshow and the startup check can ask for the same button. */
const running = new WeakMap<Element, { itemId: string; run: Promise<boolean> }>();

const enabled = (): boolean => !!JE.pluginConfig?.JellyseerrEnabled && !!JE.pluginConfig.JellyseerrShowReportButton;

/** Adds the report button to the shown details page, once. */
async function tryAddButton(renew = false): Promise<boolean> {
    const page = document.querySelector('#itemDetailPage:not(.hide)');
    if (!page) return false;
    if (!enabled()) {
        console.debug(`${logPrefix} Jellyseerr integration or report button disabled, skipping`);
        return false;
    }
    if (!renew && buttonOf(page)) {
        console.debug(`${logPrefix} Report button already exists`);
        return true;
    }
    try {
        const itemId = itemIdFromHash();
        if (!itemId) {
            console.debug(`${logPrefix} No item ID in URL`);
            return false;
        }
        const userId = apiClient().getCurrentUserId();
        if (!userId) {
            console.debug(`${logPrefix} No user ID found`);
            return false;
        }
        const active = running.get(page);
        if (active?.itemId === itemId) return await active.run;
        const run = addButton(page, itemId, userId, renew).finally(() => {
            if (running.get(page)?.run === run) running.delete(page);
        });
        running.set(page, { itemId, run });
        return await run;
    } catch (error) {
        console.warn(`${logPrefix} Error adding button:`, error);
        return false;
    }
}

/** The buttons as the settings, and Seerr, are now. The one on the page stays until the new one is known. */
async function renewButtons(): Promise<void> {
    const mine = ++generation;
    document.querySelectorAll(BUTTONS).forEach(button => { if (button.closest('#itemDetailPage.hide')) button.remove(); });
    if (!JE.pluginConfig?.JellyseerrShowIssueIndicator) document.getElementById(INDICATOR_STYLE)?.remove();
    const page = visibleDetailPage();
    if (!page || !isDrawn(page)) return;
    running.delete(page);
    if (!await tryAddButton(true) && mine === generation) buttonOf(page)?.remove();
}

/** Starts the reporter once Seerr answers as active. */
function start(undo: Undo): (change: LiveChange) => void {
    let stopped = false;
    let watching = false;
    let lastStatusCheck = 0;

    const watch = (): void => {
        watching = true;
        document.removeEventListener('viewshow', retryOnView);
        if (!JE.core?.navigation) return;
        // Asked as soon as an item's page is on its way, so that the button comes with the page.
        undo(JE.core.navigation.onNavigate(() => { if (itemIdFromHash()) seerrActive().catch(() => {}); }));
        undo(onDetailsDrawn(JE.core.navigation, () => { void issueReporter.tryAddButton(); }));
        console.log(`${logPrefix} ✓ Initialized issue reporter`);
    };
    const check = async (prefetched?: unknown): Promise<void> => {
        lastStatusCheck = Date.now();
        let active = false;
        try {
            active = await seerrActive(prefetched);
            if (!active) console.debug(`${logPrefix} Jellyseerr status check returned inactive, asking again on a later page view`);
        } catch (error) {
            console.warn(`${logPrefix} Failed to verify Jellyseerr status, asking again on a later page view:`, error);
        }
        if (active && !stopped && !watching) watch();
    };
    /** Seerr down or silent at start-up is not final: a page view a minute later asks again. */
    const retryOnView = (): void => { if (Date.now() - lastStatusCheck >= STATUS_RETRY_MS) void check(); };

    undo(() => {
        stopped = true;
        generation++;
        document.removeEventListener('viewshow', retryOnView);
        document.querySelectorAll(BUTTONS).forEach(button => { button.remove(); });
        document.getElementById(INDICATOR_STYLE)?.remove();
    });
    JE.jellyseerrUI?.addMainStyles?.();
    document.addEventListener('viewshow', retryOnView);
    console.log(`${logPrefix} Initializing... (verifying Jellyseerr status)`);
    // The page-load bootstrap carries the cached probe (same body as the endpoint), once.
    void check(JE.takePrefetched?.('SeerrStatus'));

    return change => {
        if (change.answers) asked = null;
        if (watching) void renewButtons();
        else if (change.answers) void check();
    };
}

const initialize = liveFeature(JE, {
    name: 'seerr-report-button', answers: true, words: true,
    config: ['JellyseerrEnabled', 'JellyseerrShowReportButton', 'JellyseerrShowIssueIndicator'],
    // A report being written keeps its dialog and its text.
    busy: () => openReports.size > 0,
    enabled, start,
});

const issueReporter = {
    checkReportingAvailability, showReportModal, createReportButton, createUnavailableButton, getTmdbIdFallback,
    applyIssueIndicator, tryAddButton, initialize,
};
JE.jellyseerrIssueReporter = issueReporter;
