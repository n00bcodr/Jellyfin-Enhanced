import { askPage, type SeerrCoreHost } from '../host-core';
import { liveFeature } from '../../shared/live-feature';
import { askAtOnce } from './ask';
import { parseItemAttribute } from './decode';
import { groupInternals, isViewCurrent } from './runtime';
import type { SeerrMediaItem } from './types';

/**
 * The request buttons that have no handler of their own (TV, collections), the 4K popup's, and what closes the popups:
 * for every Seerr card of the page, whether search shows Seerr's titles or not.
 */
export function installRequestClicks(host: SeerrCoreHost): void {
    const { JE, document } = host;
    const internals = groupInternals(JE);
    const ui = () => JE.jellyseerrUI ?? {};

    /** Closes the 4K popup through the shared helper, so the arrow's toggle forgets it too. Given a popup, only that one. */
    const closeFourKPopup = (popup?: Element | null): void => {
        if (internals.hide4KPopup && (!popup || internals.state.active4KPopup === popup)) internals.hide4KPopup();
        else (popup ?? document.querySelector('.jellyseerr-4k-popup'))?.remove();
    };
    const titleFor = (card: Element | null, item: SeerrMediaItem | null, fallback: string): string =>
        card?.querySelector('.cardText-first bdi')?.textContent || item?.name || item?.title || item?.originalName || item?.originalTitle || fallback;
    /** A movie asked for with one press (core/ask.ts). */
    const askForMovie = (item: SeerrMediaItem | null, tmdbId: string, title: string, is4k: boolean): void => {
        askAtOnce(askPage(host), {
            mediaType: 'movie', tmdbId, is4k, title: item?.title || item?.name || title,
            send: () => JE.jellyseerrAPI?.requestMedia(tmdbId, 'movie', {}, is4k, item) ?? Promise.reject(new Error('Seerr is not there')),
            done(status) {
                // A 4K popup that is opened again for this item shows it as requested.
                if (item) item.mediaInfo = { ...item.mediaInfo, [is4k ? 'status4k' : 'status']: status };
                if (is4k) JE.toast?.(JE.t('jellyseerr_toast_4k_requested'), 3000);
            }
        });
    };
    function onPopupItem(item: HTMLButtonElement, pressed: EventTarget | null): void {
        const api = JE.jellyseerrAPI;
        if (!api || !isViewCurrent(host, item)) return;
        const action = item.dataset.action;
        const tmdbId = item.dataset.tmdbId;
        const mediaType = String(item.dataset.mediaType || 'movie').toLowerCase();
        if (action !== 'request4k' || !tmdbId) return;
        const popup = item.closest('.jellyseerr-4k-popup');
        // The item the popup was opened for; the button's JSON in the card only as a fallback.
        const source = popup ? internals.fourKSources?.get(popup) : undefined;
        const card = source?.card ?? (pressed instanceof Element ? pressed.closest('.jellyseerr-card') : null);
        const resultItem = source?.item ?? parseItemAttribute(card?.querySelector<HTMLElement>('.jellyseerr-request-button')?.dataset.searchResultItem);
        const title = titleFor(card, resultItem, mediaType === 'tv' ? 'this show' : 'this movie');
        closeFourKPopup(popup);
        if (mediaType === 'tv') void ui().showSeasonSelectionModal?.(tmdbId, 'tv', title, resultItem, true);
        else if (api.shouldShowAdvanced()) void ui().showMovieRequestModal?.(tmdbId, title, resultItem, true);
        else askForMovie(resultItem, tmdbId, title, true);
    }
    function onRequestButton(button: HTMLButtonElement): void {
        const api = JE.jellyseerrAPI;
        if (!api || !isViewCurrent(host, button)) return;
        // (The one button of who may ask for 4K only.)
        if (button.dataset.action === 'request4k') { onPopupItem(button, button); return; }
        const mediaType = button.dataset.mediaType;
        const tmdbId = button.dataset.tmdbId;
        const collectionId = button.dataset.collectionId;
        const resultItem = parseItemAttribute(button.dataset.searchResultItem);
        const card = button.closest('.jellyseerr-card');
        const title = titleFor(card, resultItem, mediaType === 'movie' ? 'this movie' : mediaType === 'collection' ? 'this collection' : 'this show');
        if (mediaType === 'collection' && collectionId) { void ui().showCollectionRequestModal?.(collectionId, title); return; }
        if (mediaType === 'tv' && tmdbId) { void ui().showSeasonSelectionModal?.(tmdbId, mediaType, title, resultItem); return; }
        if (mediaType !== 'movie' || !tmdbId) return;
        if (api.shouldShowAdvanced()) { void ui().showMovieRequestModal?.(tmdbId, title, resultItem); return; }
        askForMovie(resultItem, tmdbId, title, false);
    }

    liveFeature(JE, {
        name: 'seerr-request-clicks', config: ['JellyseerrEnabled'],
        enabled: () => !!JE.pluginConfig?.JellyseerrEnabled,
        start(undo) {
            const listen = (target: EventTarget, type: string, listener: (event: Event) => void, options?: AddEventListenerOptions | boolean): void => {
                target.addEventListener(type, listener, options);
                undo(() => { target.removeEventListener(type, listener, options); });
            };
            undo(() => {
                closeFourKPopup();
                ui().toggleHoverPopoverLock?.(false);
                ui().hideHoverPopover?.();
            });
            // Touching outside a request button, or scrolling, hides (and unlocks) the popover.
            listen(document, 'touchstart', event => {
                if (!(event.target instanceof Element) || !event.target.closest('.jellyseerr-request-button')) {
                    ui().toggleHoverPopoverLock?.(false);
                    ui().hideHoverPopover?.();
                }
            }, { passive: true });
            listen(document, 'scroll', () => {
                ui().toggleHoverPopoverLock?.(false);
                ui().hideHoverPopover?.();
                // The 4K popup is fixed-position under its button too, so it would float at stale coordinates.
                // A scroll in the instant after it opened is the browser bringing the tapped control into view:
                // keep the popup open and move it under the button again.
                const openPopup = internals.state.active4KPopup;
                if (!openPopup) return;
                if (Date.now() - (internals.fourKSources?.get(openPopup)?.openedAt ?? 0) <= 300) internals.position4KPopup?.(openPopup);
                else closeFourKPopup();
            }, true);
            listen(document.body, 'touchstart', event => {
                if (!(event.target instanceof Element) || !event.target.closest('.jellyseerr-card')) {
                    document.querySelectorAll('.jellyseerr-card.is-touch').forEach(card => card.classList.remove('is-touch'));
                }
            }, { passive: true });
            listen(document.body, 'click', event => {
                const target = event.target instanceof Element ? event.target : null;
                if (!target?.closest('.jellyseerr-button-group') && !target?.closest('.jellyseerr-4k-popup')) closeFourKPopup();
            });

            // Request buttons without a handler of their own (TV, collections) and 4K popup items.
            listen(document.body, 'click', event => {
                const target = event.target instanceof Element ? event.target : null;
                if (!target) return;
                const popupItem = target.closest('.jellyseerr-4k-popup-item');
                if (popupItem) {
                    if (popupItem instanceof HTMLButtonElement) onPopupItem(popupItem, event.target);
                    return;
                }
                const button = target.closest('.jellyseerr-request-button');
                if (button instanceof HTMLButtonElement && !button.disabled) onRequestButton(button);
            });
        }
    })();
}
