import { askPage, bridge, identityLease, moreInfoRegistry, seerrDetailsContext, sibling, translator, type ActionContext, type MediaType, type MoreInfoModalElement } from '../../host-details';
import { idText, isRecord, num, record, type JsonRecord } from '../domain/json';
import { anyTitle, mediaState, requesters, tmdbIdOf, type MediaState } from '../domain/media';
import { askAtOnce, isAsked, isWaiting } from '../../core/ask';
import { MEDIA, effectiveMediaStatus, isRequestable } from '../../core/status';
import { tmdbImage } from '../domain/links';
import { attachFourKPopup, silent, splitButton } from './four-k-popup';
import { avatarSource } from '../../../shared/url-domain';
import { ASK_AGAIN, isAway } from '../../../shared/last-shown';
import { createModalScope, detachedContext, isLive } from './scope';
import { focusFirstAction, holdFocus, leaveFocus } from './focus';
import { escapeHtml } from '../../../../core/ui/escape-html';

const JE = bridge();
const internal = moreInfoRegistry(JE);
const { state } = internal;
const t = translator(JE);
const DOWNLOAD_ICON = '<span class="material-icons" aria-hidden="true">download</span>';
const requestIcon = (): string => JE.jellyseerrUI?.icons?.request || DOWNLOAD_ICON;
const FOUR_K_LABEL = 'Request in 4K';

/** Whether a request of that kind is offered: not when it is known that Seerr would refuse it to this account. */
const may = (mediaType: MediaType, is4k = false): boolean => JE.jellyseerrAPI?.mayRequest?.(mediaType, is4k) !== false;

const fourKOn = (mediaType: MediaType): boolean => !!(mediaType === 'tv' ? JE.pluginConfig?.JellyseerrEnable4KTvRequests : JE.pluginConfig?.JellyseerrEnable4KRequests);

/** Asks for a movie with one press: the window and the page's cards show it as requested at once (core/ask.ts). */
function requestMovie(details: JsonRecord, is4k: boolean, context: ActionContext): void {
    const api = JE.jellyseerrAPI;
    const id = tmdbIdOf(details), title = anyTitle(details);
    if (!context.current() || !api || isAsked(seerrDetailsContext(JE).own, 'movie', id, is4k)) return;
    if (api.shouldShowAdvanced()) {
        JE.jellyseerrUI?.showMovieRequestModal?.(id, title, details, is4k);
        return;
    }
    const { scope } = context;
    if (scope) scope.requests++;
    askAtOnce(askPage(JE), {
        mediaType: 'movie', tmdbId: id, is4k, title,
        send: () => api.requestMedia(id, 'movie', {}, is4k, details),
        settled() { if (scope) scope.requests--; },
    });
}

function movieRequestButton(details: JsonRecord, label: string, is4k: boolean, context: ActionContext, existing?: HTMLButtonElement): HTMLButtonElement {
    const button = existing ?? document.createElement('button');
    if (!existing) {
        button.className = 'jellyseerr-request-button jellyseerr-button-request';
        button.innerHTML = `${requestIcon()}<span>${escapeHtml(label)}</span>`;
    }
    if (isWaiting(seerrDetailsContext(JE).own, 'movie', tmdbIdOf(details), is4k)) {
        button.disabled = true;
        button.innerHTML = `<span>${escapeHtml(t('jellyseerr_btn_requesting'))}</span><span class="jellyseerr-button-spinner"></span>`;
    }
    button.addEventListener('click', event => {
        silent(event);
        requestMovie(details, is4k, context);
    });
    return button;
}

function buildSingle4kButton(rawDetails: unknown, context: ActionContext = detachedContext()): HTMLElement {
    const button = movieRequestButton(record(rawDetails) ?? {}, t('jellyseerr_btn_request_4k', FOUR_K_LABEL), true, context);
    button.dataset.request4k = 'true';
    return button;
}

function fillMovie4kOption(option: HTMLButtonElement, details: JsonRecord, context: ActionContext, close: () => void): void {
    const seerrStatus = JE.seerrStatus;
    if (!seerrStatus) return;
    const display = seerrStatus.resolve4kDisplayStatus(record(details.mediaInfo));
    const { AVAILABLE, PENDING, PROCESSING, REQUESTED, BLOCKED } = seerrStatus.DISPLAY;
    const requestLabel = t('jellyseerr_btn_request_4k', FOUR_K_LABEL);
    // A disabled option says what the 4K copy is (upstream 616ed621).
    option.textContent = requestLabel;
    if (display === AVAILABLE) {
        option.textContent = `4K ${t('jellyseerr_btn_available', 'Available')}`;
        option.disabled = true;
        option.classList.add('je-4k-available');
    } else if (display === PENDING || display === REQUESTED || display === PROCESSING) {
        option.textContent = `4K ${display === PROCESSING ? t('jellyseerr_btn_processing', 'Processing') : t('jellyseerr_btn_requested', 'Requested')}`;
        option.disabled = true;
        option.classList.add(display === PROCESSING ? 'je-4k-processing' : 'je-4k-pending');
    } else if (display === BLOCKED) {
        option.textContent = t('jellyseerr_btn_blocklisted', 'Blocklisted');
        option.disabled = true;
        option.classList.add('je-4k-blocklisted');
    } else {
        option.classList.add('je-4k-request');
        option.addEventListener('click', event => {
            silent(event);
            close();
            requestMovie(details, true, context);
        });
    }
}

/** The request control of a requestable movie, split when 4K requests are on. */
function buildMovieActions(rawDetails: unknown, show4k: boolean, context: ActionContext = detachedContext()): HTMLElement | null {
    const details = record(rawDetails) ?? {};
    const media = mediaState(details);
    const seerrStatus = JE.seerrStatus;
    // A stale Available (no library item left) is requestable again, as for TV.
    if (!seerrStatus?.isRequestable(seerrStatus.effectiveMediaStatus(media.status, media.jellyfinId), media.downloads.length > 0)) return null;

    const container = document.createElement('div');
    container.className = 'je-more-info-actions-row';
    const label = t('jellyseerr_btn_request');
    if (!show4k) {
        container.appendChild(movieRequestButton(details, label, false, context));
        return container;
    }
    const { group, main, arrow } = splitButton(escapeHtml(label), requestIcon(), idText(details.id) ?? '', 'movie', t('jellyseerr_btn_request_4k', FOUR_K_LABEL));
    movieRequestButton(details, label, false, context, main);
    attachFourKPopup(arrow, context, (option, close) => fillMovie4kOption(option, details, context, close));
    container.appendChild(group);
    return container;
}

/** A title with what is asked for and has no answer yet, for drawing only: its own data stay as Seerr sent them. */
function withAsked(details: JsonRecord, mediaType: MediaType): JsonRecord {
    const { own } = seerrDetailsContext(JE), changed: JsonRecord = {}, info = record(details.mediaInfo);
    for (const is4k of [false, true]) {
        const copy = is4k ? 'status4k' : 'status';
        // As the buttons ask it: what Seerr calls available and Jellyfin does not have can be requested again.
        // (Of a show that is there in part, more seasons change nothing here.)
        const status = effectiveMediaStatus(num(info?.[copy]), info?.[is4k ? 'jellyfinMediaId4k' : 'jellyfinMediaId']);
        // (A film that waits for others of its collection is not requested yet: its button says so.)
        if (isAsked(own, mediaType, tmdbIdOf(details), is4k) && !isWaiting(own, mediaType, tmdbIdOf(details), is4k) && isRequestable(status)) changed[copy] = MEDIA.PROCESSING;
    }
    return Object.keys(changed).length ? { ...details, mediaInfo: { ...info, ...changed } } : details;
}

let quotaRenderToken = 0;

async function maybeRenderMoreInfoQuotaChip(mount: HTMLElement | null, mediaType: MediaType, context: ActionContext = detachedContext()): Promise<void> {
    if (!mount) return;
    const token = String(++quotaRenderToken);
    mount.dataset.quotaRenderToken = token;
    await JE.jellyseerrUI?.showQuotaLine?.(mount, mediaType, () => context.current() && mount.dataset.quotaRenderToken === token, 'je-more-info-quota-chip');
}

function renderRequestedBy(mount: Element | null, info: unknown): void {
    if (!mount) return;
    const entries = requesters(info);
    if (entries.length === 0) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'je-requested-by-row';
    const label = document.createElement('span');
    label.className = 'je-requested-by-label';
    label.textContent = t('jellyseerr_modal_requested_by', 'Requested by');
    wrapper.appendChild(label);
    for (const entry of entries) {
        const item = document.createElement('span');
        item.className = 'je-requested-by-item';
        const source = avatarSource(entry.avatar);
        if (source) {
            const image = document.createElement('img');
            image.className = 'je-request-avatar';
            image.setAttribute('data-avatar-src', source);
            image.alt = '';
            image.loading = 'lazy';
            image.style.display = 'none';
            image.addEventListener('error', () => { image.style.display = 'none'; });
            item.appendChild(image);
        }
        const name = document.createElement('span');
        name.className = 'je-requested-by-name';
        name.textContent = entry.label;
        item.appendChild(name);
        wrapper.appendChild(item);
    }
    mount.appendChild(wrapper);
    JE.helpers?.hydrateAvatarImages?.(mount);
}

function renderChips(mount: Element | null, media: MediaState): void {
    const seerrStatus = JE.seerrStatus;
    if (!mount || !seerrStatus) return;
    const chip = (is4k: boolean) => sibling(internal, 'buildStatusChip')(media.status, media.status4k, media.downloads, media.downloads4k, media.openId, media.openId4k, is4k);
    const normal = seerrStatus.hasStatus(media.status);
    if (normal) mount.appendChild(chip(false));
    if (seerrStatus.hasStatus(media.status4k)) {
        const chip4k = chip(true);
        if (normal) chip4k.style.marginLeft = '0.5em';
        mount.appendChild(chip4k);
    }
}

/** Each modal's latest render; a new one takes over its mounts and everything it opened. */
const renders = new WeakMap<MoreInfoModalElement, { dispose(): void }>();

function beginRender(modal: MoreInfoModalElement): ActionContext {
    const previous = renders.get(modal);
    previous?.dispose();
    const render = createModalScope();
    renders.set(modal, render);
    const scope = modal._scope ?? null;
    if (!previous) scope?.onDispose(() => renders.get(modal)?.dispose());
    const sameAccount = identityLease(JE);
    const live = () => isLive(state, modal) && sameAccount();
    return {
        live, current: () => live() && !render.signal.aborted,
        signal: render.signal, onDispose: render.onDispose, scope, modal,
    };
}

function renderMovieActions(details: JsonRecord, media: MediaState, mount: HTMLElement | null, context: ActionContext): void {
    const seerrStatus = JE.seerrStatus;
    if (!seerrStatus) return;
    const canRequest = may('movie') && seerrStatus.isRequestable(seerrStatus.effectiveMediaStatus(media.status, media.jellyfinId), media.downloads.length > 0);
    const free4k = seerrStatus.isRequestable(seerrStatus.effectiveMediaStatus(media.status4k, media.jellyfinId4k), media.downloads4k.length > 0);
    // (Without the right to ask for it: only what there is of the 4K copy is said.)
    const show4k = fourKOn('movie') && (may('movie', true) || !free4k);
    if (!canRequest) {
        if (show4k && free4k && mount) {
            mount.appendChild(buildSingle4kButton(details, context));
            void maybeRenderMoreInfoQuotaChip(mount, 'movie', context);
        }
        return;
    }
    const actions = buildMovieActions(details, show4k, context);
    if (actions && mount) mount.appendChild(actions);
    void maybeRenderMoreInfoQuotaChip(mount, 'movie', context);
}

function renderTvActions(details: JsonRecord, media: MediaState, mount: HTMLElement | null, context: ActionContext): void {
    const seerrStatus = JE.seerrStatus;
    if (!seerrStatus) return;
    const effective = seerrStatus.effectiveMediaStatus(media.status, media.jellyfinId);
    const effective4k = seerrStatus.effectiveMediaStatus(media.status4k, media.jellyfinId4k);
    const canRequest4k = seerrStatus.isRequestable(effective4k, media.downloads4k.length > 0);
    // (As for a film.)
    const show4k = fourKOn('tv') && (may('tv', true) || !canRequest4k);
    const append = (actions: HTMLElement | null) => {
        if (actions && mount) mount.appendChild(actions);
        void maybeRenderMoreInfoQuotaChip(mount, 'tv', context);
    };
    if (!may('tv')) {
        if (show4k && canRequest4k) append(sibling(internal, 'buildSingleTv4kButton')(details, context));
        return;
    }
    if (seerrStatus.isRequestable(effective, media.downloads.length > 0)) {
        append(sibling(internal, 'buildTvActions')(details, show4k, context));
        return;
    }
    if (!seerrStatus.hasStatus(media.status) && !seerrStatus.hasStatus(media.status4k)) {
        append(sibling(internal, 'buildTvActions')(details, false, context));
        return;
    }
    if (!mount) return;
    const target = mount;
    let timer: number | undefined;
    let fallback4k = false;
    context.onDispose(() => clearTimeout(timer));
    const showFallback4k = () => {
        if (!show4k || !canRequest4k || fallback4k) return;
        fallback4k = true;
        append(sibling(internal, 'buildSingleTv4kButton')(details, context));
    };
    async function checkSeasons(times: number): Promise<void> {
        if (!context.current()) return;
        try {
            const unrequested = await sibling(internal, 'checkForUnrequestedSeasons')(details, context.signal, { throwOnError: true });
            if (!context.current()) return;
            if (unrequested) {
                const focused = fallback4k && target.contains(document.activeElement);
                if (fallback4k) target.innerHTML = '';
                append(sibling(internal, 'buildTvRequestMoreButton')(details, show4k, canRequest4k, context));
                if (focused) target.querySelector<HTMLElement>('button')?.focus();
            } else {
                showFallback4k();
            }
        } catch (error) {
            if (!context.current()) return;
            console.error('[More Info Modal] Error checking unrequested seasons:', error);
            showFallback4k();
            if (times < ASK_AGAIN.length && isAway(error)) {
                timer = window.setTimeout(() => { void checkSeasons(times + 1); }, ASK_AGAIN[times]);
            }
        }
    }
    void checkSeasons(0);
}

/**
 * Draws a modal's status chips, downloads and actions from its own title's data. The control that had the focus has it again
 * (`giveBack`: of a caller that draws more than this, and sees to the rest itself). On the TV layout it may be nowhere by now:
 * older TV engines drop focus to <body> as soon as the pressed Request button is disabled, before this redraw.
 */
function renderActions(rawDetails: unknown, mediaType: MediaType, modal: MoreInfoModalElement | null = state.currentModal, giveBack?: () => boolean): void {
    if (!isLive(state, modal) || !modal || !isRecord(rawDetails)) return;
    const nowhere = !giveBack && document.activeElement === document.body, back = giveBack ?? holdFocus(modal);
    drawActions(rawDetails, mediaType, modal);
    if (!back() && nowhere && JE.core?.ui?.isTvLayout?.()) leaveFocus(modal);
}

/** A show whose seasons were just asked for: it says so, and its buttons wait. (Which seasons are left only Seerr knows: renderActions asks.) */
function showAsked(details: JsonRecord, mediaType: MediaType, modal: MoreInfoModalElement): void {
    renders.get(modal)?.dispose();
    const chips = modal.querySelector('[data-mount="je-status-chip"]');
    if (chips) chips.innerHTML = '';
    renderChips(chips, mediaState(withAsked(details, mediaType)));
    const active = document.activeElement;
    let held = active === document.body;
    for (const button of modal.querySelectorAll<HTMLButtonElement>('[data-mount="je-actions"] button')) {
        held ||= button === active;
        button.disabled = true;
    }
    if (held && JE.core?.ui?.isTvLayout?.()) focusFirstAction(modal);
}

function drawActions(own: JsonRecord, mediaType: MediaType, modal: MoreInfoModalElement): void {
    const rawDetails = withAsked(own, mediaType);
    const mountOf = (name: string) => modal.querySelector<HTMLElement>(`[data-mount="${name}"]`);
    const actions = mountOf('je-actions');
    const chips = mountOf('je-status-chip');
    const downloads = mountOf('je-downloads');
    const secondary = mountOf('je-secondary-actions');
    const requestedBy = mountOf('je-requested-by');
    for (const mount of [actions, chips, downloads, secondary, requestedBy]) if (mount) mount.innerHTML = '';

    const context = beginRender(modal);
    renderRequestedBy(requestedBy, rawDetails.mediaInfo);
    seerrDetailsContext(JE).peer('spoilerBlur')?.appendSeerrToggle?.(secondary, rawDetails, mediaType, context.onDispose);

    const media = mediaState(rawDetails);
    renderChips(chips, media);
    const bars = sibling(internal, 'buildDownloadBars')(media.downloads, media.downloads4k);
    if (bars && downloads) downloads.appendChild(bars);
    if (mediaType === 'movie') renderMovieActions(rawDetails, media, actions, context);
    else renderTvActions(rawDetails, media, actions, context);
}

/**
 * The poster and status a card gave, and the place of the request button, while the title's details load. The button itself waits
 * for them: pressed on the card's copy it could ask for what someone requested since.
 */
function renderOpening(details: JsonRecord, modal: MoreInfoModalElement): void {
    renderChips(modal.querySelector('[data-mount="je-status-chip"]'), mediaState(details));
    const poster = modal.querySelector<HTMLImageElement>('.header-poster img');
    if (poster) {
        // The card's own copy, until the larger one has loaded. (Not `aspectRatio`, which came with Chrome 88.)
        [poster.width, poster.height, poster.style.height] = [2, 3, 'auto'];
        poster.style.backgroundSize = 'cover';
        poster.style.backgroundImage = `url("${tmdbImage('w400', details.posterPath)}")`;
    }
    const actions = modal.querySelector('[data-mount="je-actions"]'), type = modal.dataset.mediaType === 'tv' ? 'tv' : 'movie';
    // (No place is held for a button that does not come.)
    if (actions && (may(type) || (fourKOn(type) && may(type, true)))) actions.innerHTML = '<span class="je-skel-badge" style="width:9em;height:2.6em"></span>';
}

internal.renderOpening = renderOpening;
internal.buildSingle4kButton = buildSingle4kButton;
internal.buildMovieActions = buildMovieActions;
internal.showAsked = showAsked;
internal.maybeRenderMoreInfoQuotaChip = maybeRenderMoreInfoQuotaChip;
internal.renderActions = renderActions;
