import { askPage, type SeerrCoreHost } from '../../host-core';
import type { SeasonAnalysis, SeerrUiFacade } from '../contract';
import { isMediaItem } from '../decode';
import { analyzeSeasonStatuses, hasDownloads, showStatus } from '../display';
import { DISPLAY, MEDIA, getButtonConfig, resolve4kDisplayStatus, resolveDisplayStatus } from '../status';
import type { SeerrMediaItem } from '../types';
import { askAtOnce } from '../ask';
import { bindViewOrigin, isViewCurrent, firstInstall, groupInternals } from '../runtime';
import { ICONS } from './icon-markup';

const ARROW_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M12.53 16.28a.75.75 0 01-1.06 0l-7.5-7.5a.75.75 0 011.06-1.06L12 14.69l6.97-6.97a.75.75 0 111.06 1.06l-7.5 7.5z" clip-rule="evenodd" /></svg>';

/** Request-button configuration for movie, TV and collection cards. */
export function installButtons(host: SeerrCoreHost): void {
    const { JE, document } = host;
    if (!firstInstall(JE, 'ui-buttons')) return;
    const ui: Partial<SeerrUiFacade> = JE.jellyseerrUI ||= {};
    const internals = groupInternals(JE);
    const state = internals.state;
    const icons = () => internals.icons ?? ICONS;
    // The live submission handler of each button: a reconfigured button drops the old one,
    // so one click cannot submit twice or with stale media.
    const requestHandlers = new WeakMap<HTMLButtonElement, (event: MouseEvent) => void>();

    /** TV: older engines drop focus to <body> when the focused button is disabled, as it is from the press on; keep it on the card's poster. */
    function keepFocus(button: HTMLButtonElement): void {
        if (document.activeElement === button && JE.core?.ui?.isTvLayout?.()) {
            button.closest('.jellyseerr-card')?.querySelector<HTMLElement>('.jellyseerr-poster-image')?.focus();
        }
    }

    const may = (mediaType: string, is4k?: boolean): boolean => JE.jellyseerrAPI?.mayRequest?.(mediaType, is4k) !== false;
    /** What there is of the 4K copy already, or '' when it can be asked for. */
    function said4k(item: SeerrMediaItem): string {
        const display = resolve4kDisplayStatus(item.mediaInfo);
        if (display === DISPLAY.AVAILABLE) return 'jellyseerr_btn_available_4k';
        return display === DISPLAY.PENDING || display === DISPLAY.REQUESTED || display === DISPLAY.PROCESSING ? 'jellyseerr_btn_requested_4k' : '';
    }
    /** The 4K arrow: for who may ask for that copy, else only where it says what there is of it. */
    const showsArrow = (item: SeerrMediaItem): boolean => may(item.mediaType, true) || !!said4k(item);
    /** For who may not ask for the regular copy: one button for the 4K copy where they may ask for that (request-clicks.ts), else none. */
    function offer4kOnly(button: HTMLButtonElement, item: SeerrMediaItem, enabled: boolean | undefined): void {
        if (!enabled || !may(item.mediaType, true) || resolve4kDisplayStatus(item.mediaInfo) === DISPLAY.BLOCKED) { button.remove(); return; }
        const said = said4k(item), available = said === 'jellyseerr_btn_available_4k';
        button.dataset.action = 'request4k';
        button.innerHTML = `${said ? icons()[available ? 'available' : 'requested'] : icons().request}<span>${JE.t(said || 'jellyseerr_btn_request_4k')}</span>`;
        button.className = `jellyseerr-request-button jellyseerr-button-${available ? 'available' : said ? 'pending' : 'request'}`;
        button.disabled = !!said;
    }

    function configureRequestButton(button: HTMLButtonElement, value: unknown, isJellyseerrActive: boolean, jellyseerrUserFound: boolean): void {
        const previous = requestHandlers.get(button);
        if (previous) {
            button.removeEventListener('click', previous);
            requestHandlers.delete(button);
        }
        internals.clearDownloadProgressHover?.(button);
        delete button.dataset.action;
        if (!isJellyseerrActive) {
            button.innerHTML = `<span>${JE.t('jellyseerr_btn_offline')}</span>${icons().cloud_off}`;
            button.disabled = true;
            button.classList.add('jellyseerr-button-offline');
            return;
        }
        if (!jellyseerrUserFound) {
            button.innerHTML = `<span>${JE.t('jellyseerr_btn_user_not_found')}</span>${icons().person_off}`;
            button.disabled = true;
            button.classList.add('jellyseerr-button-no-user');
            return;
        }
        if (!isMediaItem(value)) {
            // Not a result this button can request: an error state, never a request.
            button.innerHTML = `<span>${JE.t('jellyseerr_btn_error')}</span>${icons().error}`;
            button.disabled = true;
            return;
        }
        const item = value;
        if (item.mediaType === 'collection') {
            configureCollectionButton(button, item);
        } else if (item.mediaType === 'tv') {
            button.dataset.searchResultItem = JSON.stringify(item);
            button.classList.add('jellyseerr-button-tv');
            if (item.mediaInfo) button.dataset.mediaInfo = JSON.stringify(item.mediaInfo);
            const analysis = item.mediaInfo?.seasons ? analyzeSeasonStatuses(item.mediaInfo.seasons, JE.t) : null;
            // (Some of it is there and nothing is left to ask for but the specials: "Request More".)
            const more = analysis?.overallStatus === MEDIA.DELETED && !!analysis.availableCount;
            configureTvShowButton(button, more ? MEDIA.DELETED : showStatus(item.mediaInfo, analysis), analysis, item);
        } else {
            configureMovieButton(button, item);
        }
    }

    function configureCollectionButton(button: HTMLButtonElement, item: SeerrMediaItem): void {
        if (!may('movie')) { button.remove(); return; }
        bindViewOrigin(host, button);
        button.dataset.searchResultItem = JSON.stringify(item);
        button.dataset.mediaType = 'collection';
        button.dataset.collectionId = String(item.id);
        button.innerHTML = `${icons().request}<span>${JE.t('jellyseerr_modal_request_collection')}</span>`;
        button.className = 'jellyseerr-request-button jellyseerr-button-request jellyseerr-button-collection';
        button.disabled = false;
    }

    /** The 4K arrow's state from the item's 4K status. */
    function decorateArrow(arrow: HTMLButtonElement, item: SeerrMediaItem): void {
        const display4k = resolve4kDisplayStatus(item.mediaInfo);
        if (display4k === DISPLAY.AVAILABLE) {
            arrow.disabled = true;
            arrow.classList.add('jellyseerr-split-arrow-disabled', 'jellyseerr-4k-available');
            arrow.title = JE.t('jellyseerr_btn_available_4k');
        } else if (display4k === DISPLAY.PENDING || display4k === DISPLAY.REQUESTED || display4k === DISPLAY.PROCESSING) {
            arrow.classList.add('jellyseerr-4k-pending');
            arrow.title = JE.t('jellyseerr_btn_requested_4k');
        } else {
            arrow.title = JE.t('jellyseerr_btn_request_4k');
        }
    }
    function arrowButton(item: SeerrMediaItem, group: HTMLElement): HTMLButtonElement {
        const arrow = document.createElement('button');
        bindViewOrigin(host, arrow);
        arrow.className = 'jellyseerr-split-arrow';
        arrow.innerHTML = ARROW_SVG;
        arrow.dataset.tmdbId = String(item.id);
        arrow.dataset.toggle4k = 'true';
        decorateArrow(arrow, item);
        arrow.addEventListener('click', event => {
            event.stopPropagation();
            if (!isViewCurrent(host, arrow)) return;
            if (state.active4KPopup && internals.fourKSources?.get(state.active4KPopup)?.group === group) internals.hide4KPopup?.();
            else internals.show4KPopup?.(group, item);
        });
        return arrow;
    }

    function configureTvShowButton(button: HTMLButtonElement, overallStatus: number | null | undefined, seasonAnalysis: SeasonAnalysis | null, item: SeerrMediaItem): void {
        bindViewOrigin(host, button);
        const mayRequest = may('tv'), says = overallStatus === MEDIA.PENDING || overallStatus === MEDIA.AVAILABLE || overallStatus === MEDIA.BLOCKED;
        if (!mayRequest && !says) { offer4kOnly(button, item, JE.pluginConfig?.JellyseerrEnable4KTvRequests); return; }
        const setButton = (text: string, icon: string, className: string, disabled = false, summary: string | null | undefined = seasonAnalysis?.statusSummary) => {
            button.innerHTML = `${icon || ''}<span>${text}</span>`;
            if (summary) button.innerHTML += `<div class="jellyseerr-season-summary">${summary}</div>`;
            button.disabled = disabled;
            button.className = `jellyseerr-request-button jellyseerr-button-tv ${className}`;
        };
        const total = seasonAnalysis?.total ?? 0;
        switch (overallStatus) {
            case MEDIA.PENDING: setButton(JE.t('jellyseerr_btn_pending'), icons().pending, 'jellyseerr-button-pending', !mayRequest); break;
            case MEDIA.PROCESSING: setButton(JE.t('jellyseerr_btn_request'), icons().request, 'jellyseerr-button-request'); break;
            case MEDIA.DELETED:
                setButton(JE.t((seasonAnalysis?.availableCount ?? 0) > 0 ? 'jellyseerr_btn_request_more' : 'jellyseerr_btn_request'), icons().request, 'jellyseerr-button-request');
                break;
            case MEDIA.PARTIALLY_AVAILABLE:
                setButton(JE.t('jellyseerr_btn_request_missing'), icons().request, 'jellyseerr-button-partially-available');
                if (hasDownloads(item)) internals.addDownloadProgressHover?.(button, item);
                break;
            case MEDIA.AVAILABLE:
                setButton(JE.t('jellyseerr_btn_available'), icons().available, 'jellyseerr-button-available', true,
                    total > 1 ? JE.t('jellyseerr_all_seasons', { count: total }) : null);
                break;
            case MEDIA.BLOCKED: setButton(JE.t('jellyseerr_btn_blocklisted'), icons().cancel, 'jellyseerr-button-blocklisted', true); break;
            default:
                setButton(JE.t('jellyseerr_btn_request'), icons().request, 'jellyseerr-button-request', false,
                    total > 1 ? JE.t('jellyseerr_seasons_available', { count: total }) : null);
        }
        if (JE.pluginConfig?.JellyseerrEnable4KTvRequests && showsArrow(item) && !button.closest('.jellyseerr-button-group')) {
            const group = document.createElement('div');
            group.className = 'jellyseerr-button-group';
            const main = button.cloneNode(true);
            if (!(main instanceof HTMLButtonElement)) return;
            bindViewOrigin(host, main);
            main.classList.add('jellyseerr-split-main');
            main.dataset.tmdbId = String(item.id);
            main.dataset.mediaType = 'tv';
            main.dataset.searchResultItem = JSON.stringify(item);
            group.appendChild(main);
            group.appendChild(arrowButton(item, group));
            button.replaceWith(group);
        }
    }

    /** One press on a card's button asks for the movie: its cards say so at once (core/ask.ts). */
    function movieRequestHandler(target: HTMLButtonElement, item: SeerrMediaItem, preventDefault: boolean): (event: MouseEvent) => void {
        JE.jellyseerrAPI?.readRequestDefaults?.('movie');
        return event => {
            if (preventDefault) event.preventDefault();
            event.stopPropagation();
            const api = JE.jellyseerrAPI;
            if (!api || !isViewCurrent(host, target)) return;
            const title = item.title || item.name || '';
            if (api.shouldShowAdvanced()) {
                void ui.showMovieRequestModal?.(item.id, title, item, false);
                return;
            }
            keepFocus(target);
            askAtOnce(askPage(host), {
                mediaType: 'movie', tmdbId: item.id, is4k: false, title,
                send: () => api.requestMedia(item.id, 'movie', {}, false, item),
                // The cached result itself records the request, so a rebuilt card shows it.
                done(status) { item.mediaInfo = { ...item.mediaInfo, status }; }
            });
        };
    }

    function configureMovieButton(button: HTMLButtonElement, item: SeerrMediaItem): void {
        bindViewOrigin(host, button);
        button.dataset.searchResultItem = JSON.stringify(item);
        button.dataset.tmdbId = String(item.id);
        button.dataset.mediaType = 'movie';
        const status = item.mediaInfo ? item.mediaInfo.status : 1;
        // A 4K download says nothing about a deleted non-4K copy.
        const downloads = status === MEDIA.DELETED ? (item.mediaInfo?.downloadStatus?.length ?? 0) > 0 : hasDownloads(item);
        const config = getButtonConfig(resolveDisplayStatus(status, downloads));
        if (!config.disabled && !may('movie')) { offer4kOnly(button, item, JE.pluginConfig?.JellyseerrEnable4KRequests); return; }
        if (JE.pluginConfig?.JellyseerrEnable4KRequests && showsArrow(item) && !button.closest('.jellyseerr-button-group')) {
            const group = document.createElement('div');
            group.className = 'jellyseerr-button-group';
            const main = document.createElement('button');
            bindViewOrigin(host, main);
            main.className = `jellyseerr-request-button jellyseerr-split-main ${config.cssClass}`;
            main.disabled = config.disabled;
            main.innerHTML = `${config.iconKey ? icons()[config.iconKey] : ''}<span>${JE.t(config.labelKey)}</span>${config.showSpinner ? '<span class="jellyseerr-button-spinner"></span>' : ''}`;
            main.dataset.tmdbId = String(item.id);
            main.dataset.mediaType = 'movie';
            main.dataset.searchResultItem = JSON.stringify(item);
            if (downloads && config.disabled) internals.addDownloadProgressHover?.(main, item);
            group.appendChild(main);
            group.appendChild(arrowButton(item, group));
            button.replaceWith(group);
            if (!config.disabled) {
                const handler = movieRequestHandler(main, item, false);
                requestHandlers.set(main, handler);
                main.addEventListener('click', handler);
            }
            return;
        }
        const icon = config.iconKey ? icons()[config.iconKey] : '';
        if (config.showSpinner) {
            button.innerHTML = `${icon}<span>${JE.t(config.labelKey)}</span><span class="jellyseerr-button-spinner"></span>`;
            button.disabled = true;
            button.className = `jellyseerr-request-button ${config.cssClass}`;
            if (downloads) internals.addDownloadProgressHover?.(button, item);
        } else {
            button.innerHTML = `${icon}<span>${JE.t(config.labelKey)}</span>`;
            button.disabled = config.disabled;
            button.className = `jellyseerr-request-button ${config.cssClass}`;
        }
        if (!button.disabled && !button.closest('.jellyseerr-button-group')) {
            const handler = movieRequestHandler(button, item, true);
            requestHandlers.set(button, handler);
            button.addEventListener('click', handler);
        }
    }

    ui.configureRequestButton = configureRequestButton;
    internals.configureRequestButton = configureRequestButton;
    internals.configureCollectionButton = configureCollectionButton;
    internals.configureTvShowButton = configureTvShowButton;
    internals.configureMovieButton = configureMovieButton;
}
