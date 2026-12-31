import { bridge, moreInfoRegistry, SEERR_LOG, seerrDetailsContext, sibling, type MediaType, type ModalScope, type MoreInfoFacade, type MoreInfoModalElement, type TmdbId } from '../../host-details';
import { detailOf, isRecord, num, type JsonRecord } from '../domain/json';
import { clearPhantom4k, openingDetails, ownMediaInfo, parseMediaType, replaceDetails, tmdbIdOf } from '../domain/media';
import { MEDIA_ASKED, type AskedDetail } from '../../core/ask';
import { MEDIA, isRequestable } from '../../core/status';
import { createModalScope, isLive } from './scope';
import { FOCUSABLE, focusFirstAction, holdFocus, leaveFocus } from './focus';
import { dismissChildDialog } from './child-dialog';
import { showPhone } from './phone-qr';
import { qrcode } from './qr-code';
import { openTrailer } from './trailer-player';
import { pressOnce } from '../../../../core/ui/held-key';
import { isTvBackKey } from '../../../../core/ui/tv-back';
import type { LiveChange } from '../../../../core/live';
import { followTitleButton } from '../../../shared/open-title';

const JE = bridge();
const internal = moreInfoRegistry(JE);
const { state } = internal;
const logPrefix = `${SEERR_LOG} Jellyseerr More Info:`;
const moreInfoModal: MoreInfoFacade = JE.jellyseerrMoreInfo ?? (JE.jellyseerrMoreInfo = {});
const DIALOG_OPEN_CLASS = 'jellyseerr-modal-is-open';
const STUDIOS_TOGGLE = '.je-more-info-studios-toggle';
/** What scrolls in the window: all of it below the picture, and on a wide one that is no TV the facts on their own (more-info.css). */
const SCROLLERS = ['.modal-content', '.je-more-info-right-panel'] as const;
const EXIT_MS = 300;
/** Says that the title could not be loaded, and why when an error tells. */
const sayFailed = (error?: unknown): void => sibling(internal, 'showError')(JE.t?.('jellyseerr_modal_load_failed') ?? '', error);

let openGeneration = 0;
// Back (B on a TV controller) has to close the modal instead of leaving the page
// behind it, so an open modal owns one history entry that Back pops.
let historyEntryActive = false;
// Marks the history entry the modal pushed, so a dialog on top popping back to it is told apart from leaving it.
const HISTORY_KEY = 'jeMoreInfo';
let historyToken = '';
/** What the open modal shows, and how it was asked for; `html` is its body as it was built. */
let shown: { modal: MoreInfoModalElement; data: JsonRecord; mediaType: MediaType; html: string; guarded: boolean } | null = null;
/** Under Spoiler Guard, the server leaves things out of a title and of its ratings. */
const isGuarded = (data: JsonRecord): boolean => data.jeSpoilerGuard === true;
/** Moves on as the modal takes over what Seerr says after a change of the settings: an answer asked for before is older. */
let followed = 0;
// Gives focus back to what opened the modal.
let restoreFocus: (() => void) | null = null;

/** Whether an answer is a title. Anything else (a proxy's own JSON, a cut record) would open as "N/A" with a Request button. */
const isTitle = (value: unknown): value is JsonRecord => isRecord(value) && value.id != null;
const dialogOpen = (): boolean => document.body.classList.contains(DIALOG_OPEN_CLASS);
/** The key of an event; a TV shell can send one that is not a KeyboardEvent. */
const keyOf = (event: Event): unknown => ('key' in event ? event.key : undefined);

/** Asks for a title. `now` gives the answer as it is when it is drawn: with the movie requests that went through since it was asked for, of which Seerr did not know then. */
function askDetails(tmdbId: TmdbId, mediaType: MediaType): { answer: Promise<unknown>; now(answer: unknown): unknown } {
    const withRequests = mediaType === 'movie' ? JE.jellyseerrAPI?.requestsFromNow?.() : undefined;
    return { answer: sibling(internal, 'fetchMediaDetails')(tmdbId, mediaType), now: answer => (withRequests && isRecord(answer) ? withRequests([answer])[0] : answer) };
}

/**
 * Open the modal for a title. Each open supersedes the last; a stale answer is dropped. With `known` (the title as its
 * card has it) the window is there at once, on what the card shows, and its details fill it when they come.
 */
async function open(tmdbId: TmdbId, rawType: string, known?: unknown): Promise<void> {
    dismissChildDialog(null);
    // (Its first button is Request, and gets the focus on a TV.)
    pressOnce();
    const generation = ++openGeneration;
    // Opening another title while the modal is open keeps the original opener.
    if (!state.currentModal || state.currentModal._isClosing) restoreFocus = JE.core?.ui?.rememberFocus?.() ?? null;
    const mediaType = parseMediaType(rawType);
    if (!mediaType) {
        console.warn(`${logPrefix} Unknown media type ${rawType} for TMDB ID ${tmdbId}`);
        sayFailed();
        return;
    }
    let opening: MoreInfoModalElement | null = null;
    /** Says that the title could not be loaded, and takes back the window that opened for it. */
    const failed = (error?: unknown) => {
        if (opening && isLive(state, opening)) dismissModal();
        sayFailed(error);
    };
    try {
        const { answer, now } = askDetails(tmdbId, mediaType);
        // What this account may request says which buttons there are. Nothing waits for it: unknown, they are there.
        void JE.jellyseerrAPI?.checkUserStatus?.();
        // The streaming row follows the user's Seerr streaming region (read once per user).
        const region = JE.pluginConfig?.ElsewhereUseSeerrRegion && JE.pluginConfig.JellyseerrEnabled ? JE.jellyseerrAPI?.getStreamingRegion?.() : undefined;
        const seed = openingDetails(known, tmdbId, mediaType);
        if (seed) opening = showModal(seed, mediaType, true);
        const [read] = await Promise.all([answer, region]);
        if (generation !== openGeneration) return;
        const fresh = now(read);
        if (!isTitle(fresh)) {
            failed();
            return;
        }
        const data = seed ?? fresh;
        if (seed) replaceDetails(seed, fresh);
        const modal = showModal(data, mediaType, false, opening);

        backfillSeasons(data, mediaType);

        // Ratings arrive after the modal does and fill their own mounts.
        const guarded = isGuarded(data);
        sibling(internal, 'fetchRatings')(tmdbId, mediaType, data, modal._scope?.signal)
            .then(ratings => {
                // (Asked for before Spoiler Guard was switched, they are not what may be shown now.)
                if (!isLive(state, modal) || shown?.guarded !== guarded) return;
                if (String(modal.dataset.tmdbId) !== String(data.id) || modal.dataset.mediaType !== mediaType) return;
                sibling(internal, 'placeRatings')(modal, data, mediaType, ratings);
            })
            .catch(error => console.error(`${logPrefix} Failed to fetch ratings for TMDB ID ${tmdbId}:`, error));
    } catch (error) {
        if (generation !== openGeneration) return;
        console.error('Error opening more info modal:', error);
        failed(error);
    }
}

/** Seerr in TVDB mode sends seasons with no poster or date. */
function backfillSeasons(data: JsonRecord, mediaType: MediaType): void {
    if (mediaType === 'tv' && Array.isArray(data.seasons) && data.seasons.some(season => isRecord(season) && Number(season.episodeCount) > 0 && (!season.airDate || !season.posterPath))) {
        void sibling(internal, 'backfillSeasonMetadata')(tmdbIdOf(data), data);
    }
}

/** Re-read a title and redraw what can have changed since it was opened. */
async function refreshModalData(data: JsonRecord, mediaType: MediaType, modal: MoreInfoModalElement, button: HTMLButtonElement): Promise<void> {
    if (!isLive(state, modal)) return;
    const before = followed;
    const idle = () => {
        button.classList.remove('loading');
        button.disabled = false;
    };
    try {
        button.classList.add('loading');
        button.disabled = true;
        const { answer, now } = askDetails(tmdbIdOf(data), mediaType), fresh = now(await answer);
        if (!isLive(state, modal)) return;
        if (!isTitle(fresh)) {
            sayFailed();
            idle();
            return;
        }
        idle();
        if (before !== followed) return;
        replaceDetails(data, fresh);
        sibling(internal, 'renderActions')(data, mediaType, modal);
        if (mediaType === 'tv') void sibling(internal, 'enrichSeasonCardsWithJellyfinLinks')(data, modal, { refresh: true });
    } catch (error) {
        if (!isLive(state, modal)) return;
        console.error('Error refreshing modal data:', error);
        sayFailed(error);
        idle();
    }
}

function refreshAfterRequest(data: JsonRecord, mediaType: MediaType, modal: MoreInfoModalElement) {
    /** The details cannot be read: the copy that was requested is at least pending. */
    const markRequested = (is4k: boolean) => {
        const info = ownMediaInfo(data);
        const copy = is4k ? 'status4k' : 'status';
        if (isRequestable(num(info[copy]))) info[copy] = MEDIA.PENDING;
    };
    return async (event: Event): Promise<void> => {
        const detail = detailOf(event);
        if (!detail?.tmdbId || String(detail.tmdbId) !== String(data.id)) return;
        if (mediaType === 'movie' && (detail.mediaType !== 'movie' || (modal._scope?.requests ?? 0) > 0)) return;
        const unsure = detail.step === 'unsure';
        try {
            // The latest status and progress.
            const { answer, now } = askDetails(tmdbIdOf(data), mediaType), fresh = now(await answer);
            if (!isLive(state, modal)) return;
            if (isRecord(fresh) && fresh.mediaInfo) data.mediaInfo = fresh.mediaInfo;
            else if (!unsure) markRequested(detail.is4k === true);
        } catch {
            if (!isLive(state, modal) || unsure) return;
            markRequested(detail.is4k === true);
        }
        sibling(internal, 'renderActions')(data, mediaType, modal);
        if (mediaType === 'tv') void sibling(internal, 'enrichSeasonCardsWithJellyfinLinks')(data, modal);
    };
}

function wireButtons(modal: MoreInfoModalElement, data: JsonRecord, mediaType: MediaType): void {
    // On the TV layout a fact or rating link is a button that shows its page as a QR code, and a trailer one that plays here.
    modal.addEventListener('click', event => {
        const button = event.target instanceof Element ? event.target.closest<HTMLElement>('button[data-qr], button.trailer-item[data-video]') : null;
        if (!button) return;
        event.preventDefault();
        event.stopPropagation();
        if (button.dataset.qr !== undefined) showPhone(JE, internal, modal, button);
        else openTrailer(JE, internal, modal, button);
    });
    modal.addEventListener('click', event => {
        const studios = event.target instanceof Element ? event.target.closest<HTMLElement>(STUDIOS_TOGGLE) : null;
        if (!studios) return;
        pressOnce();
        sibling(internal, 'toggleStudios')(studios);
        // The studios open above the button, and a remote only sees where it stands.
        if (JE.core?.ui?.isTvLayout?.()) studios.scrollIntoView?.({ block: 'nearest' });
    });
    modal.addEventListener('click', event => {
        if (event.target === modal || (event.target instanceof Element && event.target.classList.contains('modal-overlay'))) dismissModal();
    });
    // The Jellyfin button and the links of the seasons, before they hear of the press. (The window closes as the address changes.)
    // The status is a plain link, which the browser follows by itself: of that one only the second click of a double click is taken.
    modal.addEventListener('click', event => {
        const link = event.target instanceof Element ? event.target.closest('a[href^="#!/details?"]') : null;
        if (link && (event.detail > 1 || link.matches('[is]'))) followTitleButton(event, link.getAttribute('href') ?? '');
    }, true);
    const silent = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
    };
    const refreshButton = modal.querySelector<HTMLButtonElement>('.modal-refresh');
    refreshButton?.addEventListener('click', event => {
        silent(event);
        void refreshModalData(data, mediaType, modal, refreshButton);
    });
    modal.querySelector('.modal-close')?.addEventListener('click', event => {
        silent(event);
        dismissModal();
    });
    // On the modal, so it works for a card that came with the details too.
    modal.addEventListener('click', event => {
        const collectionButton = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.je-collection-card-button') : null;
        if (!collectionButton) return;
        silent(event);
        if (!isLive(state, modal)) return;
        const id = parseInt(collectionButton.dataset.collectionId ?? '', 10);
        const name = collectionButton.dataset.collectionName;
        if (id && name) JE.jellyseerrUI?.showCollectionRequestModal?.(id, name);
    });
}

/** Document listeners belong to the modal and leave with it. */
function listen(scope: ModalScope, type: string, listener: (event: Event) => void, capture = false): void {
    document.addEventListener(type, listener, capture);
    scope.onDispose(() => document.removeEventListener(type, listener, capture));
}

/** The details of a modal that opened on its card's data, or new ones (`full`: drawn whole), take the place of what stood there; who had scrolled or pressed something there finds it as it was. */
function fillModal(modal: MoreInfoModalElement, full: HTMLElement, data: JsonRecord, mediaType: MediaType): MoreInfoModalElement {
    const poster = modal.querySelector<HTMLImageElement>('.header-poster img');
    const newPoster = full.querySelector<HTMLImageElement>('.header-poster img');
    // The same picture stays as it is: drawn again it would blink.
    if (poster && newPoster && poster.src === newPoster.src) newPoster.replaceWith(poster);
    const allStudios = modal.querySelector(`${STUDIOS_TOGGLE}[aria-expanded="true"]`) !== null;
    const giveBack = holdFocus(modal), opening = modal.hasAttribute('aria-busy');
    const places = SCROLLERS.map(part => modal.querySelector(part)?.scrollTop ?? 0);
    for (const part of ['.modal-backdrop', '.modal-content']) {
        const next = full.querySelector(part);
        if (next) modal.querySelector(part)?.replaceWith(next);
    }
    const studios = allStudios ? modal.querySelector<HTMLElement>(STUDIOS_TOGGLE) : null;
    if (studios) sibling(internal, 'toggleStudios')(studios);
    modal.removeAttribute('aria-busy');
    const refreshButton = modal.querySelector<HTMLButtonElement>('.modal-refresh');
    if (refreshButton) refreshButton.disabled = false;
    // (Another language since it opened.)
    for (const button of ['.modal-refresh', '.modal-close']) for (const name of ['aria-label', 'title']) {
        const words = full.querySelector(button)?.getAttribute(name);
        if (words) modal.querySelector(button)?.setAttribute(name, words);
    }
    nameModal(modal);
    drawState(modal, data, mediaType, giveBack);
    SCROLLERS.forEach((part, index) => {
        const box = places[index] ? modal.querySelector(part) : null;
        if (box) box.scrollTop = places[index] ?? 0;
    });
    if (giveBack()) return modal;
    // The remote waited on the window itself (showModal): there is a button for it now.
    if (opening && JE.core?.ui?.isTvLayout?.() && (document.activeElement === modal || !modal.contains(document.activeElement))) focusFirstAction(modal);
    else if (document.activeElement === document.body) leaveFocus(modal);
    return modal;
}

/** A screen reader says the title when the window takes the focus. */
function nameModal(modal: MoreInfoModalElement): void {
    const title = modal.querySelector('.title')?.textContent?.trim();
    if (title) modal.setAttribute('aria-label', title);
}

/** The title's actions and season links, from its details. (`giveBack`: as renderActions takes it.) */
function drawState(modal: MoreInfoModalElement, data: JsonRecord, mediaType: MediaType, giveBack?: () => boolean): void {
    sibling(internal, 'renderActions')(data, mediaType, modal, giveBack);
    if (mediaType === 'tv') void sibling(internal, 'enrichSeasonCardsWithJellyfinLinks')(data, modal);
}

/** `opening`: `data` is only what a card knows. `opened`: the modal that opened so, which the details now fill. */
function showModal(data: JsonRecord, mediaType: MediaType, opening = false, opened: MoreInfoModalElement | null = null): MoreInfoModalElement {
    const modal: MoreInfoModalElement = document.createElement('div');
    const html = sibling(internal, 'buildModalContent')(data, mediaType, opening);
    modal.innerHTML = html;
    shown = { modal: opened ?? modal, data, mediaType, html, guarded: isGuarded(data) };
    if (opened) return fillModal(opened, modal, data, mediaType);
    // Replace the current modal without cancelling this open.
    closeCurrentModal();

    const scope = createModalScope();
    modal._scope = scope;
    modal.className = 'je-more-info-modal';
    // Tag the modal so asynchronous updates apply only to their own title.
    modal.dataset.tmdbId = String(data.id ?? '');
    modal.dataset.mediaType = mediaType;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    // JE's keyboard shortcuts leave the keys pressed in here alone.
    modal.setAttribute('data-je-own-keys', '');
    // The window itself takes the focus as it opens: without that Tab walked on behind it. On TV its first action follows.
    modal.tabIndex = -1;
    nameModal(modal);
    wireButtons(modal, data, mediaType);

    document.body.appendChild(modal);
    state.currentModal = modal;
    if (!historyEntryActive) {
        historyToken = `${Date.now()}:${openGeneration}`;
        history.pushState({ [HISTORY_KEY]: historyToken }, '', location.href);
        historyEntryActive = true;
    }

    listen(scope, 'keydown', event => {
        // Back (Escape or a TV remote's) closes the modal; a dialog on top owns it, and pops its own history entry.
        if (!isTvBackKey(event) || dialogOpen()) return;
        // The same for Jellyfin's own (the quota alert), which has the focus.
        if (event.target instanceof Element && event.target.closest('.dialogContainer')) return;
        // Default-prevented, so Jellyfin skips it (on Home it would offer to exit the app).
        event.preventDefault();
        JE.core?.ui?.swallowTvBack?.();
        dismissModal();
    });
    // Capture phase, so Jellyfin's focus manager never sees the D-pad while the modal
    // is open; otherwise focus walks out to the page behind it.
    listen(scope, 'keydown', event => trapDirectionalFocus(event, modal), true);
    listen(scope, 'keydown', event => {
        if (!(event instanceof KeyboardEvent) || event.key !== 'Tab' || !isLive(state, modal) || dialogOpen()) return;
        // A QR code or trailer over it, or a dialog of Jellyfin's, has keys of its own.
        if (modal.querySelector('.je-phone, .je-tv-clip') || document.activeElement?.closest('.dialogContainer')) return;
        keepTabInside(event, modal);
    }, true);

    if (opening) {
        const media = JE.seerrStatus?.MEDIA;
        if (media) clearPhantom4k(data, media.AVAILABLE, media.UNKNOWN);
        sibling(internal, 'renderOpening')(data, modal);
        const refreshButton = modal.querySelector<HTMLButtonElement>('.modal-refresh');
        if (refreshButton) refreshButton.disabled = true;
        modal.setAttribute('aria-busy', 'true');
    } else drawState(modal, data, mediaType, holdFocus(modal)); // (Its first focus comes below.)

    const onRequested = refreshAfterRequest(data, mediaType, modal);
    listen(scope, mediaType === 'tv' ? 'jellyseerr-tv-requested' : 'jellyseerr-media-requested', event => { void onRequested(event); });
    listen(scope, MEDIA_ASKED, event => {
        const { step, status, is4k, ...title } = (event as CustomEvent<AskedDetail>).detail;
        if (title.tmdbId !== String(data.id) || title.mediaType !== mediaType || !isLive(state, modal)) return;
        if (step === 'unsure') { void onRequested(event); return; }
        if (mediaType === 'tv') {
            // (Once Seerr has it, `onRequested` reads which seasons are left.)
            if (step === 'asked') sibling(internal, 'showAsked')(data, mediaType, modal);
            if (step !== 'undone') return;
        }
        if (step === 'made' && status) ownMediaInfo(data)[is4k ? 'status4k' : 'status'] = status;
        sibling(internal, 'renderActions')(data, mediaType, modal);
    });

    // The next task, so the transition starts from the attached state.
    setTimeout(() => {
        if (isLive(state, modal)) modal.classList.add('active');
    }, 10);
    setTimeout(() => {
        if (!isLive(state, modal)) return;
        // On its card's data the window itself takes the remote: on Close, an OK still held down would shut it again.
        if (JE.core?.ui?.isTvLayout?.() && !modal.hasAttribute('aria-busy')) focusFirstAction(modal);
        else if (!modal.contains(document.activeElement) && !dialogOpen()) modal.focus({ preventScroll: true });
    }, 60);
    return modal;
}

/** Brings the open window up to date after a change of the settings: its title asked for again when Seerr's answers are others. */
async function follow(change: LiveChange): Promise<void> {
    const open = shown;
    if (!open || !isLive(state, open.modal)) return;
    const { modal, data, mediaType } = open;
    if (!JE.pluginConfig?.JellyseerrEnabled) {
        dismissChildDialog(null);
        dismissModal();
        return;
    }
    // Still on what its card shows: what was asked for may be the former answer.
    if (modal.hasAttribute('aria-busy')) return moreInfoModal.open?.(tmdbIdOf(data), mediaType, data);
    const region = JE.pluginConfig.ElsewhereUseSeerrRegion ? JE.jellyseerrAPI?.getStreamingRegion?.() : undefined;
    try {
        const { answer, now } = change.answers ? askDetails(tmdbIdOf(data), mediaType) : { answer: data, now: (title: unknown) => title };
        const [read] = await Promise.all([answer, region]), fresh = now(read);
        if (shown !== open || !isLive(state, modal)) return;
        // Nothing the viewer may see any more.
        if (!isTitle(fresh)) { dismissModal(); return; }
        if (fresh !== data) { replaceDetails(data, fresh); followed++; }
    } catch { return; } // (Seerr did not answer: what is shown stays, and Refresh asks again.)
    // Spoiler Guard was switched, here or elsewhere, or can hide something else now: the ratings are asked for separately, and may
    // not be shown any more or again; nor may a season's name of Jellyfin's. (Its button writes the change into `data` before this.)
    const guarded = isGuarded(data), switched = guarded !== open.guarded || (guarded && change.answers);
    if (switched) delete data.ratings;
    // (Without the ratings, which come after the rest.)
    const { ratings: _later, ...rest } = data;
    const html = sibling(internal, 'buildModalContent')(rest, mediaType);
    if (html === open.html && !switched) { drawState(modal, data, mediaType); return; }
    showModal(data, mediaType, false, modal);
    shown = { modal, data, mediaType, html, guarded };
    backfillSeasons(data, mediaType);
    if (!switched) return;
    const ratings = await sibling(internal, 'fetchRatings')(tmdbIdOf(data), mediaType, data, modal._scope?.signal).catch(() => null);
    if (shown?.data === data && isLive(state, modal) && shown.guarded === guarded) sibling(internal, 'placeRatings')(modal, data, mediaType, ratings);
}

/**
 * Close from a user action, and take back the entry open pushed. The window does not wait for that step to be heard: a page of
 * JE's at its own address keeps it to itself, and a link in the window may have put an entry on top.
 */
function dismissModal(): void {
    // A press beside a QR code or a trailer closes that.
    if (dismissChildDialog()) return;
    const entry = historyEntryActive;
    close(true);
    if (entry) history.back();
}

const DIRECTIONS: Readonly<Record<string, 'up' | 'down' | 'left' | 'right'>> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

const controlsOf = (modal: HTMLElement): HTMLElement[] =>
    Array.from(modal.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(element => element.getClientRects().length > 0);

/** Tab from the last control of the window goes to its first, and back: never to the page behind it. */
function keepTabInside(event: KeyboardEvent, modal: HTMLElement): void {
    const active = document.activeElement, items = controlsOf(modal), at = items.findIndex(item => item === active);
    const target = event.shiftKey ? at < 1 && items[items.length - 1] : (at === items.length - 1 || !modal.contains(active)) && items[0];
    if (!target) return;
    event.preventDefault();
    target.focus();
}

/** Keep D-pad and arrow navigation inside the modal. */
function trapDirectionalFocus(event: Event, modal: MoreInfoModalElement): void {
    const key = keyOf(event);
    const direction = typeof key === 'string' ? DIRECTIONS[key] : undefined;
    if (!direction || !isLive(state, modal)) return;
    // Another dialog (e.g. the season request modal) is on top and owns focus.
    if (dialogOpen()) return;
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;

    event.preventDefault();
    event.stopPropagation();

    const items = controlsOf(modal);
    if (!items.length) return;
    if (!active || active === modal || !modal.contains(active)) {
        items[0]?.focus();
        return;
    }
    const from = active.getBoundingClientRect();
    const fromX = from.left + from.width / 2;
    const fromY = from.top + from.height / 2;
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const element of items) {
        if (element === active) continue;
        const rect = element.getBoundingClientRect();
        const dx = rect.left + rect.width / 2 - fromX;
        const dy = rect.top + rect.height / 2 - fromY;
        const along = direction === 'up' ? -dy : direction === 'down' ? dy : direction === 'left' ? -dx : dx;
        if (along <= 1) continue;
        const across = direction === 'up' || direction === 'down' ? Math.abs(dx) : Math.abs(dy);
        const score = along + across * 2;
        if (score < bestScore) {
            bestScore = score;
            best = element;
        }
    }
    best?.focus();
}

function closeCurrentModal(): void {
    dismissChildDialog(null);
    const closing = state.currentModal;
    if (!closing || closing._isClosing) return;
    closing._isClosing = true;
    closing._scope?.dispose();
    closing.classList.remove('active');
    // A replacement can open during the exit animation; remove only this modal.
    setTimeout(() => {
        closing.remove();
        if (state.currentModal === closing) state.currentModal = null;
        // Work held back while the modal covered the page (the seamless-scroll fill) resumes on this.
        document.dispatchEvent(new CustomEvent('jellyseerr-more-info-closed'));
    }, EXIT_MS);
}

/** @param restore - false for closes the user did not ask for (navigation, an account change): focus stays put. */
function close(restore: boolean): void {
    openGeneration++;
    historyEntryActive = false;
    closeCurrentModal();
    if (restore) restoreFocus?.();
    restoreFocus = null;
}

moreInfoModal.open = open;
// Upstream's slot for its vendored encoder; tests/frontend/pages/pages-tv-qr-encoder.test.mjs reads it here.
internal.qrcode = qrcode;
moreInfoModal.close = () => close(true);

const onStep = (event: Event): void => {
    // Back closes a QR code or a trailer over the modal first; the modal takes its history entry back for the next Back.
    if (dismissChildDialog()) {
        if (historyEntryActive) history.pushState({ [HISTORY_KEY]: historyToken }, '', location.href);
        return;
    }
    if (!historyEntryActive) return;
    // A dialog stacked above the modal closes first and keeps this entry.
    if (dialogOpen()) return;
    // A closed dialog's own history.back() lands on this modal's entry: stay open.
    const landed: unknown = 'state' in event ? event.state : null;
    if (isRecord(landed) && landed[HISTORY_KEY] === historyToken) return;
    close(true);
};
window.addEventListener('popstate', onStep);
// (Over a page of JE's at its own address, which keeps the browser's own event to itself.)
JE.core?.lifecycle?.register('seerr-more-info').addListener(window, 'je:popstate', onStep);

// Request permissions and details belong to the active account: invalidate pending
// opens as soon as the identity changes, before any navigation arrives.
JE.session?.onUserChange?.('jellyseerr-more-info', () => close(false));

JE.live?.feature({
    name: 'seerr-more-info', answers: true, words: true, documents: ['elsewhere'],
    config: ['JellyseerrEnabled', 'JellyseerrEnable4KRequests', 'JellyseerrEnable4KTvRequests', 'JellyseerrShowQuotaInfo', 'ElsewhereUseSeerrRegion', 'DEFAULT_REGION', 'ColoredRatingsEnabled'],
    // Not under a dialog, a trailer or a QR code over it, nor while a request it sent is on its way.
    busy: () => !!JE.pluginConfig?.JellyseerrEnabled && !!state.currentModal
        && (dialogOpen() || !!seerrDetailsContext(JE).own.seerrAsked?.length || !!state.currentModal.querySelector('.je-phone, .je-tv-clip')),
    apply: change => { void follow(change); }
});

// Close on page navigation.
document.addEventListener('viewshow', () => close(false));

// Exposed for the Series page "Request More" button, so the check lives in one place.
if (internal.checkForUnrequestedSeasons) moreInfoModal.checkForUnrequestedSeasons = internal.checkForUnrequestedSeasons;
