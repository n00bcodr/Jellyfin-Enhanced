import { bridge, moreInfoRegistry, translator, type ActionContext } from '../../host-details';
import { idText, record } from '../domain/json';
import { anyTitle, mediaState, tmdbIdOf } from '../domain/media';
import { attachFourKPopup, silent, splitButton } from './four-k-popup';
import { detachedContext } from './scope';
import { escapeHtml } from '../../../../core/ui/escape-html';

const JE = bridge();
const internal = moreInfoRegistry(JE);
const t = translator(JE);
const DOWNLOAD_ICON = '<span class="material-icons" aria-hidden="true">download</span>';
const requestIcon = (): string => JE.jellyseerrUI?.icons?.request || DOWNLOAD_ICON;

/** Every TV request goes through the season picker, for the normal or the 4K version. It has its seasons from here at once. */
function openSeasonPicker(details: unknown, context: ActionContext, is4k = false): void {
    if (!context.current()) return;
    const media = record(details) ?? {};
    const show = JE.jellyseerrUI?.showSeasonSelectionModal;
    if (!show) return;
    const id = tmdbIdOf(media);
    show(id, 'tv', anyTitle(media), details, is4k, true);
}

function plainButton(labelText: string, details: unknown, context: ActionContext, is4k?: boolean): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = 'jellyseerr-request-button jellyseerr-button-request';
    if (is4k) button.dataset.request4k = 'true';
    button.innerHTML = `${requestIcon()}<span>${escapeHtml(labelText)}</span>`;
    button.addEventListener('click', event => {
        silent(event);
        openSeasonPicker(details, context, is4k);
    });
    return button;
}

let reading: Promise<unknown> | null = null;
/** Whether Seerr takes single seasons is asked for once, before somebody presses: the picker is drawn by it. */
function prepareSeasonPicker(): void {
    const api = JE.jellyseerrAPI;
    if (reading || !api?.knownRequestSettings || api.knownRequestSettings()) return;
    reading = Promise.resolve(api.fetchRequestSettings?.()).catch(() => undefined).finally(() => { reading = null; });
}

/** Where a control goes that opens the season picker. */
function row(): HTMLElement {
    prepareSeasonPicker();
    const container = document.createElement('div');
    container.className = 'je-more-info-actions-row';
    return container;
}

/** The request control of a show with nothing requested yet. */
function buildTvActions(details: unknown, show4k = false, context: ActionContext = detachedContext()): HTMLElement | null {
    const media = record(details) ?? {};
    const state = mediaState(media);
    const seerrStatus = JE.seerrStatus;
    // Seerr reporting Available with no Jellyfin id means the library was wiped: requestable again.
    if (!seerrStatus?.isRequestable(seerrStatus.effectiveMediaStatus(state.status, state.jellyfinId))) return null;

    const container = row();
    const requestLabel = t('jellyseerr_btn_request');
    if (!show4k) {
        container.appendChild(plainButton(requestLabel, details, context));
        return container;
    }
    const { group, main, arrow } = splitButton(escapeHtml(requestLabel), requestIcon(), idText(media.id) ?? '', 'tv', t('jellyseerr_btn_request_4k', 'Request in 4K'));
    main.addEventListener('click', event => {
        silent(event);
        openSeasonPicker(details, context, false);
    });
    attachFourKPopup(arrow, context, (option, close) => {
        const display = seerrStatus.resolve4kDisplayStatus(record(media.mediaInfo));
        const { AVAILABLE, PENDING, PROCESSING, REQUESTED, BLOCKED } = seerrStatus.DISPLAY;
        if (display === AVAILABLE) {
            option.textContent = `4K ${t('jellyseerr_btn_available', 'Available')}`;
            option.disabled = true;
            option.classList.add('je-4k-available');
        } else if (display === PENDING || display === REQUESTED || display === PROCESSING) {
            option.textContent = `4K ${t('jellyseerr_btn_requested', 'Requested')}`;
            option.disabled = true;
            option.classList.add(display === PROCESSING ? 'je-4k-processing' : 'je-4k-pending');
        } else if (display === BLOCKED) {
            option.textContent = `4K ${t('jellyseerr_btn_blocklisted', 'Blocklisted')}`;
            option.disabled = true;
            option.classList.add('je-4k-blocklisted');
        } else {
            option.textContent = t('jellyseerr_btn_request_4k', 'Request in 4K');
            option.classList.add('je-4k-request');
            option.addEventListener('click', event => {
                silent(event);
                close();
                openSeasonPicker(details, context, true);
            });
        }
    });
    container.appendChild(group);
    return container;
}

function buildSingleTv4kButton(details: unknown, context: ActionContext = detachedContext()): HTMLElement {
    return plainButton(t('jellyseerr_btn_request_4k', 'Request in 4K'), details, context, true);
}

/** "Request More", for a show with some seasons already requested. */
function buildTvRequestMoreButton(details: unknown, show4k = false, canRequest4k = false, context: ActionContext = detachedContext()): HTMLElement {
    const container = row();
    const labelText = t('jellyseerr_btn_request_more', 'Request More');
    if (!show4k) {
        container.appendChild(plainButton(labelText, details, context));
        return container;
    }
    const { group, main, arrow } = splitButton(escapeHtml(labelText), requestIcon(), idText(record(details)?.id) ?? '', 'tv', t('jellyseerr_btn_request_4k', 'Request in 4K'), false);
    main.addEventListener('click', event => {
        silent(event);
        openSeasonPicker(details, context, false);
    });
    attachFourKPopup(arrow, context, (option, close) => {
        option.textContent = t('jellyseerr_btn_request_4k', 'Request in 4K');
        if (!canRequest4k) {
            option.disabled = true;
            // Say what the 4K copy is, not "requested" for every state that can't be requested (upstream 616ed621).
            const display = JE.seerrStatus?.resolve4kDisplayStatus(record(record(details)?.mediaInfo));
            const DISPLAY = JE.seerrStatus?.DISPLAY;
            option.textContent = display === DISPLAY?.BLOCKED ? t('jellyseerr_btn_blocklisted', 'Blocklisted')
                : display === DISPLAY?.AVAILABLE ? `4K ${t('jellyseerr_btn_available', 'Available')}`
                : display === DISPLAY?.PROCESSING ? `4K ${t('jellyseerr_btn_processing', 'Processing')}`
                : `4K ${t('jellyseerr_btn_requested', 'Requested')}`;
            option.classList.add(display === DISPLAY?.AVAILABLE ? 'je-4k-available' : display === DISPLAY?.BLOCKED ? 'je-4k-blocklisted' : 'je-4k-pending');
            return;
        }
        option.classList.add('je-4k-request');
        option.addEventListener('click', event => {
            silent(event);
            close();
            openSeasonPicker(details, context, true);
        });
    });
    container.appendChild(group);
    return container;
}

internal.buildTvActions = buildTvActions;
internal.buildSingleTv4kButton = buildSingleTv4kButton;
internal.buildTvRequestMoreButton = buildTvRequestMoreButton;
