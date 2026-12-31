import { seerrCoreContext, type SeerrCoreHost } from '../../host-core';
import { liveFeature } from '../../../shared/live-feature';
import { MEDIA_ASKED, isAsked, isWaiting, type AskedDetail } from '../ask';
import { isMediaItem, isRecord, isString } from '../decode';
import { groupInternals } from '../runtime';
import { MEDIA, isRequestable } from '../status';
import type { SeerrMediaInfo, SeerrMediaItem } from '../types';
import { ICONS } from './icon-markup';

const isTmdbId = (value: string): boolean => /^\d+$/.test(value);

/** Takes one element back to what it was. */
type TakeBack = () => void;
/** Marks an element, and says how to take that back. One that was drawn anew since says what is true now: it stays. */
function draw(element: HTMLElement, mark: () => void): TakeBack {
    const { className } = element, { display } = element.style, content = [...element.childNodes];
    const disabled = element instanceof HTMLButtonElement && element.disabled;
    mark();
    const marked = [element.innerHTML, element.className].join();
    return () => {
        if ([element.innerHTML, element.className].join() !== marked) return;
        element.replaceChildren(...content);
        element.className = className;
        element.style.display = display;
        if (element instanceof HTMLButtonElement) element.disabled = disabled;
    };
}

/** What is marked for a title whose requests are on their way. */
interface Marks {
    /** How each element looked before. */
    readonly before: Map<HTMLElement, TakeBack>;
    /** Seerr has one of them: the cards are not as before, whatever becomes of the others. */
    made: boolean;
}

/**
 * Requests on the page's cards. From the press on (core/ask.ts) every card and button of the title says that it is requested,
 * those drawn meanwhile too. (A film that waits for others of its collection says that it is being requested.) When Seerr has it they are drawn from what Seerr says; when it has not, they are as they were.
 */
export function installAskedMarks(host: SeerrCoreHost): void {
    const { JE, document } = host;
    const internals = groupInternals(JE);
    const { own } = seerrCoreContext(JE);
    const icons = () => internals.icons ?? ICONS;
    const marked = new Map<string, Marks>();
    const keyOf = (mediaType: string, tmdbId: string, is4k: boolean) => `${mediaType}:${tmdbId}:${is4k}`;

    /** A disabled button loses the focus: the card's poster has it then, not the top of the page. */
    const keepOnCard = (control: HTMLElement): void => { control.closest('.jellyseerr-card')?.querySelector<HTMLElement>('.jellyseerr-poster-image')?.focus({ preventScroll: true }); };
    /** `before`: where it is kept how things looked; `drawn`: they have just been drawn anew. */
    function markIn(root: ParentNode, mediaType: string, tmdbId: string, is4k: boolean, before?: Map<HTMLElement, TakeBack>, drawn = false): void {
        const mark = (element: HTMLElement | null | undefined, change: (element: HTMLElement) => void) => {
            if (!element) return;
            const takeBack = draw(element, () => { change(element); });
            if (before && (drawn && root.contains(element) || !before.has(element))) before.set(element, takeBack);
        };
        const waits = isWaiting(own, mediaType, tmdbId, is4k);
        for (const element of root.querySelectorAll<HTMLElement>(`[data-tmdb-id="${tmdbId}"]`)) {
            const button = element instanceof HTMLButtonElement && element.classList.contains('jellyseerr-request-button') ? element : null;
            const type = element.dataset.mediaType?.toLowerCase();
            // (The arrow of a split button says no type.)
            if (type ? type !== mediaType : !button) continue;
            if (is4k) {
                // The main button and the badge describe the regular copy. (Who may ask for 4K only has one button, for that.)
                const only = button?.dataset.action === 'request4k' ? button : null;
                mark(only ?? button?.parentElement?.querySelector<HTMLElement>('.jellyseerr-split-arrow'), control => {
                    const held = control === document.activeElement;
                    if (only) {
                        only.innerHTML = `${icons().requested}<span>${JE.t('jellyseerr_btn_requested_4k')}</span>`;
                        only.classList.replace('jellyseerr-button-request', 'jellyseerr-button-pending');
                    }
                    control.classList.add('jellyseerr-4k-pending');
                    (control as HTMLButtonElement).disabled = true;
                    if (held) keepOnCard(control);
                });
                continue;
            }
            mark(button, () => {
                if (!button) return;
                const held = button === document.activeElement;
                button.innerHTML = waits ? `<span>${JE.t('jellyseerr_btn_requesting') || 'Requesting'}</span><span class="jellyseerr-button-spinner"></span>`
                    : `${icons().requested}<span>${JE.t('jellyseerr_btn_requested') || 'Requested'}</span>`;
                button.classList.remove('jellyseerr-button-error');
                button.classList.toggle('jellyseerr-button-request', waits);
                button.classList.toggle('jellyseerr-button-pending', !waits);
                button.disabled = true;
                if (held) keepOnCard(button);
            });
            if (!waits) mark(element.closest('.jellyseerr-card')?.querySelector<HTMLElement>('.jellyseerr-status-badge'), badge => {
                badge.innerHTML = icons().requested;
                badge.className = 'jellyseerr-status-badge status-requested';
                badge.style.display = 'flex';
            });
        }
    }
    /** Shows a request made elsewhere (a window, More Info) on the cards of that title: a film and a show can share a number. */
    function markCardRequested(tmdbId: string, mediaType: string, is4k = false): void {
        if (isTmdbId(tmdbId)) markIn(document, mediaType.toLowerCase(), tmdbId, is4k, marked.get(keyOf(mediaType.toLowerCase(), tmdbId, is4k))?.before);
    }
    /** Marks a card or button that is drawn while its title is asked for. */
    function markDrawn(root: ParentNode, { mediaType, id }: SeerrMediaItem): void {
        if (!own.seerrAsked?.length) return;
        for (const is4k of [false, true]) {
            const marks = isAsked(own, mediaType, id, is4k) && marked.get(keyOf(mediaType, String(id), is4k));
            if (marks) markIn(root, mediaType, String(id), is4k, marks.before, true);
        }
    }

    /** Reads what Seerr has of a title now, and draws its cards from that. */
    async function readAgain({ mediaType, tmdbId, is4k, status: asked }: AskedDetail): Promise<void> {
        if (!document.querySelector(`.jellyseerr-card [data-tmdb-id="${tmdbId}"][data-media-type="${mediaType}"]`)) return;
        const api = JE.jellyseerrAPI;
        let details: unknown;
        try { details = await (mediaType === 'tv' ? api?.fetchTvShowDetails : api?.fetchMovieDetails)?.call(api, tmdbId, { skipCache: true }); }
        catch { return; } // (Seerr does not answer: the cards stay as they are.)
        const info = isRecord(details) ? details.mediaInfo : null;
        if (!isMediaItem({ id: 1, mediaType, mediaInfo: info }) || !info) return;
        const { status, status4k, seasons, requests, downloadStatus, downloadStatus4k } = info as SeerrMediaInfo;
        // (Seerr goes on calling a deleted show that until somebody says yes to the request it just took.)
        const now = (own?: number | null) => (asked && isRequestable(own) ? asked : own);
        // (The mark is that of the regular copy, also after a request in 4K. One asked for keeps its own while Seerr says nothing of it yet.)
        const regular = isRequestable(status) ? {} : { status };
        internals.titleChanged?.(mediaType, tmdbId, { seasons, requests, ...(is4k ? { ...regular, status4k: now(status4k), downloadStatus4k } : { status: now(status), downloadStatus }) });
    }

    function onAsked(event: Event): void {
        const detail = (event as CustomEvent<AskedDetail>).detail;
        const { mediaType, tmdbId, is4k, step, status } = detail, key = keyOf(mediaType, tmdbId, is4k);
        if (!isTmdbId(tmdbId)) return;
        if (step === 'asked' || step === 'sent') {
            const marks = marked.get(key) ?? { before: new Map<HTMLElement, TakeBack>(), made: false };
            marked.set(key, marks);
            // Its other words take the place of those it waited with; how it looked before is kept.
            if (step === 'sent') { marks.before.forEach(takeBack => { takeBack(); }); marks.before.clear(); }
            markIn(document, mediaType, tmdbId, is4k, marks.before);
            return;
        }
        if (step === 'unsure') { void readAgain(detail); return; }
        const marks = marked.get(key);
        // (More seasons of the same show are still on their way.)
        if (isAsked(own, mediaType, tmdbId, is4k)) {
            if (marks && step === 'made') marks.made = true;
            return;
        }
        marked.delete(key);
        if (step === 'undone' && !marks?.made) marks?.before.forEach(takeBack => { takeBack(); });
        else if (mediaType === 'movie') internals.titleChanged?.(mediaType, tmdbId, { [is4k ? 'status4k' : 'status']: status ?? MEDIA.PROCESSING });
        // Which seasons a show still lacks is Seerr's to say.
        else void readAgain(detail);
    }
    /** A request that was not made through core/ask.ts. */
    function onRequested(event: Event): void {
        const detail: unknown = event instanceof CustomEvent ? event.detail : null;
        if (!isRecord(detail)) return;
        const { tmdbId, mediaType } = detail, is4k = detail.is4k === true;
        if ((!isString(tmdbId) && typeof tmdbId !== 'number') || !tmdbId || !isString(mediaType) || !mediaType) return;
        if (isAsked(own, mediaType, tmdbId, is4k)) return;
        markCardRequested(String(tmdbId), mediaType, is4k);
        if (mediaType === 'movie') internals.titleChanged?.(mediaType, String(tmdbId), { [is4k ? 'status4k' : 'status']: MEDIA.PROCESSING });
    }
    liveFeature(JE, {
        name: 'seerr-asked-marks', config: ['JellyseerrEnabled'],
        enabled: () => JE.pluginConfig?.JellyseerrEnabled !== false,
        start(undo) {
            document.addEventListener(MEDIA_ASKED, onAsked);
            document.addEventListener('jellyseerr-media-requested', onRequested);
            undo(() => {
                document.removeEventListener(MEDIA_ASKED, onAsked);
                document.removeEventListener('jellyseerr-media-requested', onRequested);
                marked.clear();
            });
        }
    })();

    internals.markCardRequested = markCardRequested;
    internals.markDrawn = markDrawn;
}
