import { askPage, type SeerrCoreHost } from '../../host-core';
import { liveFeature } from '../../../shared/live-feature';
import { MEDIA_ASKED, askAtOnce, isAsked, isWaiting, type AskedDetail } from '../ask';
import type { ChosenAdvancedOptions, SeerrUiFacade } from '../contract';
import type { AdvancedPreset } from '../types';
import { decodeCollectionParts, isRecord, isString, type CollectionPart } from '../decode';
import { DISPLAY, MEDIA, getButtonConfig, isRequestable, resolveDisplayStatus, type DisplayStatus } from '../status';
import { LOG_UI, RequestNotSentError, captureOrigin, classifyFailure, dialogTurn, errorBody, firstInstall, groupInternals, requestErrorText, translated } from '../runtime';
import { autoApproveNotice, chosenServer, readAdvancedOptions } from '../advanced-options';
import { escapeHtml } from '../../../../core/ui/escape-html';
import { tmdbImage } from '../../../../core/tmdb-image';

/** The status classes of a movie that a collection request leaves out. */
const ROW_CLASSES: Readonly<Partial<Record<DisplayStatus, string>>> = {
    [DISPLAY.AVAILABLE]: 'available',
    [DISPLAY.AVAILABLE_UPDATING]: 'available',
    [DISPLAY.PARTIAL]: 'partially-available',
    [DISPLAY.PROCESSING]: 'processing',
    [DISPLAY.REQUESTED]: 'pending',
    [DISPLAY.PENDING]: 'pending',
    [DISPLAY.BLOCKED]: 'blocked'
};

/** The advanced movie request modal and the collection request modal. */
export function installRequestModals(host: SeerrCoreHost): void {
    const { JE } = host;
    if (!firstInstall(JE, 'ui-request-modals')) return;
    const ui: Partial<SeerrUiFacade> = JE.jellyseerrUI ||= {};
    const internals = groupInternals(JE);
    const posterNotFound = () => JE.cdn?.url?.('ibb', 'fdbkXQdP/jellyseerr-poster-not-found.png') ?? '';
    const showUser = () => !!JE.jellyseerrAPI?.canSetRequestUser?.();

    function addQuotaChip(modalElement: HTMLElement, mediaType: 'movie' | 'tv'): void {
        const body = modalElement.querySelector('.jellyseerr-modal-body');
        if (body instanceof HTMLElement) void internals.showQuotaLine?.(body, mediaType, () => true);
    }

    // The movie dialog on the page: a second press lands before the first one covers the button.
    let openMovie: string | null = null;
    /** What was chosen for a movie, or a collection, that Seerr then did not take: its dialog opens with that again. */
    const refused = new Map<string, AdvancedPreset & { films?: readonly number[] }>();
    JE.session?.onUserChange?.('seerr-refused-movie', () => { refused.clear(); });
    /** Where no options are offered a press asks for a movie at once, without a window that would show whose request it is. */
    function onAsked(event: Event): void {
        const { mediaType, tmdbId, is4k, step } = (event as CustomEvent<AskedDetail>).detail, movie = `${tmdbId}:${is4k}`;
        const former = refused.get(movie)?.requestedFor;
        if (step !== 'asked' || mediaType !== 'movie' || !former || JE.jellyseerrAPI?.shouldShowAdvanced() !== false) return;
        refused.delete(movie);
        JE.jellyseerrModal?.sayOwnRequest?.(former.name);
    }
    liveFeature(JE, {
        name: 'seerr-refused-movies', config: ['JellyseerrEnabled'],
        enabled: () => JE.pluginConfig?.JellyseerrEnabled !== false,
        start(undo) {
            document.addEventListener(MEDIA_ASKED, onAsked);
            undo(() => { document.removeEventListener(MEDIA_ASKED, onAsked); });
        }
    })();

    async function showMovieRequestModal(tmdbId: number | string, title: string, searchResultItem: unknown, is4k = false): Promise<void> {
        const modal = JE.jellyseerrModal;
        const api = JE.jellyseerrAPI;
        if (!modal || !api) return;
        const movie = `${tmdbId}:${is4k}`;
        if (openMovie === movie) return;
        // The account the options were loaded for is the one that may submit them.
        const origin = captureOrigin(host);
        const backdropPath = isRecord(searchResultItem) && isString(searchResultItem.backdropPath) ? searchResultItem.backdropPath : null;
        dialogTurn(JE); // A dialog still loading does not open above this one.
        const { modalElement, show } = modal.create({
            title: JE.t('jellyseerr_modal_title_movie'),
            subtitle: title,
            bodyHtml: autoApproveNotice(JE, escapeHtml, 'movie', is4k) + modal.createAdvancedOptionsHTML('movie', { showUser: showUser() }),
            backdropPath,
            onClose: () => { if (openMovie === movie) openMovie = null; },
            onSave: (modalEl, _button, closeFn) => {
                const settings = readAdvancedOptions(modalEl, 'movie');
                if (!settings) {
                    JE.toast?.(JE.t('jellyseerr_modal_toast_options_missing'), 3000);
                    return;
                }
                const former = { ...settings, server: chosenServer(modalEl, 'movie') };
                closeFn();
                if (!origin.current()) return;
                refused.delete(movie);
                askAtOnce(askPage(host), {
                    mediaType: 'movie', tmdbId, is4k, title,
                    send: () => api.requestMedia(tmdbId, 'movie', settings, is4k, searchResultItem),
                    settled(made) { if (!made) refused.set(movie, former); }
                });
            }
        });
        openMovie = movie;
        show();
        addQuotaChip(modalElement, 'movie');
        const data = await api.fetchAdvancedRequestData('movie').catch((error: unknown) => {
            console.error(`${LOG_UI} Failed to load advanced options:`, error);
            if (origin.current()) JE.toast?.(JE.t('jellyseerr_err_load_server_options'), 3000, { failed: true });
            return null;
        });
        if (origin.current()) modal.populateAdvancedOptions(modalElement, data, 'movie', is4k, refused.get(movie) ?? null);
    }

    /**
     * They are sent one at a time: Seerr counts the quota with each, and a second one on its way would slip past it. The
     * first shows as requested at once, the others say that they are being requested until their turn comes: a page that is
     * closed takes with it what was not sent. (A browser asks before that, a phone does not.) What is left when the quota is
     * used up is taken back; one toast tells of all.
     */
    function askForCollection(parts: readonly CollectionPart[], selected: readonly number[], settings: ChosenAdvancedOptions, notTaken: () => void): void {
        const origin = captureOrigin(host), page = askPage(host), api = JE.jellyseerrAPI;
        if (!api) return;
        // Override rules judge each movie by its own genres and language.
        const partById = new Map(parts.map(part => [part.id, part]));
        let last: Promise<unknown> = Promise.resolve(), left = selected.length;
        let made = 0, failures = 0, uncertain = 0, quotaHit: unknown = null, reason = '';
        let unsent = selected.length;
        const stay = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', stay);
        const tellAll = async () => {
            let text = JE.t('jellyseerr_toast_collection_requested_count', { success: made, count: selected.length });
            if (failures > 0) text += ' ' + JE.t('jellyseerr_toast_collection_failed_count', { count: failures });
            if (reason) text += ' ' + escapeHtml(reason);
            if (uncertain > 0) {
                text += ' ' + translated(JE, 'jellyseerr_toast_collection_uncertain_count', `${uncertain} with unknown status (check Seerr before requesting again)`, { count: uncertain });
            }
            JE.toast?.(text, 4000, { failed: failures + uncertain > 0 });
            if (quotaHit) await ui.showQuotaErrorDialog?.(quotaHit, 'movie');
        };
        if (selected.length > 1) JE.toast?.(JE.t('jellyseerr_toast_collection_requesting', { count: selected.length }), 4000);
        for (const id of selected) {
            // (For who was chosen here: the choice of its own window is over, unless this one is not taken either.)
            const film = `${id}:false`, former = settings.requestedFor && refused.get(film);
            if (former) refused.delete(film);
            const part = partById.get(id), turn = last.catch(() => undefined);
            const answer = last = turn.then(() => {
                if (--unsent === 0) window.removeEventListener('beforeunload', stay);
                // The quota is used up, or somebody else is signed in: the rest is not sent.
                if (quotaHit || !origin.current()) throw new RequestNotSentError('identity-changed', 'Not sent');
                return api.requestMedia(id, 'movie', settings, false, part);
            });
            // (Its film can be on its way from a card already: this one is counted all the same.)
            answer.then(() => { made++; }, error => {
                if (former && origin.current()) refused.set(film, former);
                if (quotaHit || !origin.current()) return;
                notTaken();
                // Once the quota is hit every remaining request fails too.
                if (ui.isQuotaError?.(error)) { quotaHit = error; return; }
                if (classifyFailure(error, true) === 'uncertain') uncertain++;
                else failures++;
                if (['request_as_unknown', 'folder_unknown'].includes(String(errorBody(error).code))) reason = requestErrorText(JE, error);
                console.error(`Failed to request movie ${id}:`, error);
            }).then(() => { if (--left === 0 && origin.current()) void tellAll(); }).catch(() => undefined);
            askAtOnce(page, { mediaType: 'movie', tmdbId: id, is4k: false, title: part?.title ?? '', turn: id === selected[0] ? undefined : turn, send: () => answer, failed() {} });
        }
    }

    /** Requests the chosen movies of a TMDB collection. */
    async function showCollectionRequestModal(collectionId: number | string, collectionName: string): Promise<void> {
        const modal = JE.jellyseerrModal;
        const api = JE.jellyseerrAPI;
        if (!modal || !api) return;
        const collection = `collection:${collectionId}`;
        const origin = captureOrigin(host);
        const myTurn = dialogTurn(JE);
        const label = (key: string, fallback: string) => JE.t(key) || fallback;
        // Who may not request films sees what is in the collection, and nothing to choose or to send.
        const mayRequest = api.mayRequest?.('movie') !== false;
        const dialogTitle = mayRequest ? label('jellyseerr_modal_request_collection', 'Request Collection') : label('jellyseerr_card_badge_collection', 'Collection');
        const buttonText = label('jellyseerr_modal_request_selected_movies', 'Request Selected Movies');
        // (A language that does not have the word for films yet keeps the one for seasons, which it has.)
        const notRequested = label(JE.translationsFromEnglish?.has('jellyseerr_movie_status_not_requested') ? 'jellyseerr_season_status_not_requested' : 'jellyseerr_movie_status_not_requested', 'Not Requested');
        // On the page with the press; the movies take its place when Seerr has answered.
        let closed = false;
        const standIn = modal.create({
            title: dialogTitle, subtitle: collectionName, bodyHtml: '', buttonText, loading: true, onSave: mayRequest ? () => {} : undefined, onClose: () => { closed = true; }
        });
        standIn.show();
        const showAdvanced = mayRequest && api.shouldShowAdvanced();
        // Asked for together with the movies. A failure is handled where the options are filled in.
        const advancedData = showAdvanced ? api.fetchAdvancedRequestData('movie') : null;
        advancedData?.catch(() => undefined);
        const withRequests = api.requestsFromNow?.();
        let details: unknown;
        try {
            details = await api.fetchCollectionDetails(collectionId);
        } catch {
            details = null;
        }
        if (closed || !myTurn() || !origin.current()) { standIn.close?.(); return; }
        // null is a failed lookup; a collection without movies is a different message.
        if (!isRecord(details)) {
            standIn.close?.();
            JE.toast?.(JE.t('jellyseerr_toast_collection_fetch_failed'), 4000, { failed: true });
            return;
        }
        const read = decodeCollectionParts(details), parts = withRequests?.(read) ?? read;
        if (parts.length === 0) {
            standIn.close?.();
            JE.toast?.(JE.t('jellyseerr_toast_no_movies_in_collection'), 4000);
            return;
        }
        const { own } = askPage(host);
        const stateOf = (movie: CollectionPart) => {
            const hasActiveDownloads = (movie.mediaInfo?.downloadStatus?.length ?? 0) > 0;
            // (One that was just asked for from its card is not asked for twice.)
            const status = isAsked(own, 'movie', movie.id, false) ? MEDIA.PROCESSING : movie.mediaInfo?.status;
            return { status, hasActiveDownloads, requestable: isRequestable(status, hasActiveDownloads) };
        };
        // (Once none of them can be requested any more, the window opens as if it were the first time, and not with nothing ticked.)
        const before = refused.get(collection)?.films, films = parts.some(movie => before?.includes(movie.id) && stateOf(movie).requestable) ? before : undefined;
        const rows = parts.map(movie => {
            const { status, hasActiveDownloads, requestable } = stateOf(movie);
            const display = resolveDisplayStatus(status, hasActiveDownloads);
            const statusClass = requestable ? 'not-requested' : ROW_CLASSES[display] ?? 'not-requested';
            const statusText = requestable ? notRequested
                : isWaiting(own, 'movie', movie.id, false) ? label('jellyseerr_btn_requesting', 'Requesting') : JE.t(getButtonConfig(display).labelKey);
            // (A calendar day: its own year, whatever the viewer's timezone.)
            const year = movie.releaseDate ? Number(String(movie.releaseDate).slice(0, 4)) : NaN;
            const poster = tmdbImage('w92', movie.posterPath) || posterNotFound();
            return `
                <div class="jellyseerr-collection-movie-row${mayRequest ? '' : ' focusable" tabindex="0" style="grid-template-columns: 46px 1fr auto'}">
                    ${mayRequest ? `<input type="checkbox"
                           class="jellyseerr-collection-checkbox"
                           id="movie-${escapeHtml(movie.id)}"
                           data-tmdb-id="${escapeHtml(movie.id)}"
                           ${!requestable ? 'disabled' : !films || films.includes(movie.id) ? 'checked' : ''}>` : ''}
                    <img referrerpolicy="no-referrer" src="${escapeHtml(poster)}" alt="${escapeHtml(movie.title ?? '')}" class="jellyseerr-collection-movie-poster">
                    <label class="jellyseerr-collection-movie-details" for="movie-${escapeHtml(movie.id)}">
                        <span class="title">${escapeHtml(movie.title ?? '')}</span>
                        <span class="year">${escapeHtml(Number.isNaN(year) ? '' : year)}</span>
                    </label>
                    <div class="jellyseerr-season-status jellyseerr-season-status-${escapeHtml(statusClass)}">${escapeHtml(statusText)}</div>
                </div>
            `;
        }).join('');
        const bodyHtml = `
            ${mayRequest ? autoApproveNotice(JE, escapeHtml, 'movie', false) : ''}
            <div class="jellyseerr-collection-list" style="max-height: 600px; overflow-y: auto;">
                ${mayRequest ? `<div class="jellyseerr-collection-header-row">
                    <input type="checkbox" class="jellyseerr-collection-checkbox" id="jellyseerr-select-all-movies">
                    <label class="jellyseerr-collection-header-label" for="jellyseerr-select-all-movies">${label('jellyseerr_select_all_movies', 'Select All')}</label>
                    <div></div>
                    <div></div>
                </div>` : ''}
                ${rows}
            </div>
            ${showAdvanced ? modal.createAdvancedOptionsHTML('movie', { showUser: showUser() }) : ''}
        `;
        const backdrop = isString(details.backdrop_path) && details.backdrop_path ? details.backdrop_path
            : isString(details.backdropPath) ? details.backdropPath : null;
        const instance = modal.create({
            title: dialogTitle,
            subtitle: collectionName,
            bodyHtml,
            backdropPath: backdrop,
            buttonText,
            onClose: () => { closed = true; },
            onSave: !mayRequest ? undefined : (modalEl, _button, closeFn) => {
                if (!origin.current()) { closeFn(); return; }
                const chosen = readAdvancedOptions(modalEl, 'movie');
                if (!chosen) {
                    JE.toast?.(label('jellyseerr_modal_toast_options_missing', 'Please select all options'), 3000);
                    return;
                }
                // One request per distinct movie, in list order.
                const selected = [...new Set(Array.from(modalEl.querySelectorAll<HTMLInputElement>('.jellyseerr-collection-movie-row .jellyseerr-collection-checkbox:checked:not(:disabled)'))
                    .map(checkbox => parseInt(checkbox.dataset.tmdbId || '', 10)).filter(id => Number.isInteger(id) && id > 0))];
                if (selected.length === 0) {
                    JE.toast?.(label('jellyseerr_modal_toast_select_movie', 'Please select at least one movie'), 3000);
                    return;
                }
                const former = { ...chosen, server: chosenServer(modalEl, 'movie'), films: selected };
                closeFn();
                refused.delete(collection);
                askForCollection(parts, selected, chosen, () => { refused.set(collection, former); });
            }
        });
        instance.show(standIn);
        const former = refused.get(collection)?.requestedFor;
        if (!showAdvanced && former) modal.sayOwnRequest?.(former.name);
        // The movies can be chosen while the server options load.
        const options = advancedData?.catch((error: unknown) => {
            console.error('Failed to load advanced options:', error);
            if (!closed && origin.current()) JE.toast?.(JE.t('jellyseerr_err_load_server_options'), 3000, { failed: true });
            return null;
        }).then(data => {
            if (origin.current()) modal.populateAdvancedOptions(instance.modalElement, data, 'movie', false, refused.get(collection) ?? null);
        });
        const selectAll = instance.modalElement.querySelector('#jellyseerr-select-all-movies');
        const list = instance.modalElement.querySelector('.jellyseerr-collection-list');
        if (!(selectAll instanceof HTMLInputElement) || !list) return;
        const rowBoxes = (checked: boolean) => list.querySelectorAll<HTMLInputElement>(`.jellyseerr-collection-movie-row .jellyseerr-collection-checkbox:not(:disabled)${checked ? ':checked' : ''}`);
        const updateSelectAllState = () => {
            const all = rowBoxes(false).length;
            const checked = rowBoxes(true).length;
            selectAll.checked = checked > 0 && checked === all;
            selectAll.indeterminate = checked > 0 && checked < all;
        };
        selectAll.addEventListener('change', () => { for (const box of rowBoxes(false)) box.checked = selectAll.checked; });
        list.addEventListener('change', event => {
            const target = event.target;
            if (target instanceof HTMLElement && target.classList.contains('jellyseerr-collection-checkbox') && target.id !== 'jellyseerr-select-all-movies') updateSelectAllState();
        });
        updateSelectAllState();
        await options;
    }

    ui.showMovieRequestModal = showMovieRequestModal;
    ui.showCollectionRequestModal = showCollectionRequestModal;
}
