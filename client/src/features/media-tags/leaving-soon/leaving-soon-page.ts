import { apiClient, type TagRuntimeBridge } from '../host';
import { isRecord } from '../pipeline/dto';
import { drawnCards, growList } from '../../shared/grow-list';
import { headStart } from '../../shared/head-start';
import { isAway, notUpdatedLine, outlasts } from '../../shared/last-shown';
import { pageHeader, refreshButton } from '../../shared/page-chrome';
import CSS from './leaving-soon-page.css';
import { loadOverview, paintOverview, type OverviewPainter, type ReclaimerrOverview } from './leaving-soon-overview';
import { drawRows } from '../../shared/keyed-rows';
import { pressedChanges, type PressedChange } from '../../shared/pressed-changes';
import { removalName } from '../editor/removal-name';
import { secondPresses } from '../second-press';
import { cardFor, keepingFocus, wayBack, type DrawnCard } from './leaving-soon-cards';
import { createKeptList, lockButton } from './leaving-soon-kept';
import { isIdle } from '../../shared/idle-control';
import { withDecided, withMoved, type Decided, type Moved } from './leaving-soon-changes';
import { unreadPage } from './leaving-soon-unread';
import { answeredList, canMove, requesterNote, type LeavingItem, type LeavingList, type LeavingRequest } from './leaving-soon-list';
import { paintPopups } from './leaving-soon-popups';
import { answerFirst } from '../../../core/answer-first';
import { shortDate } from '../../shared/date-locale';
import { tmdbImage } from '../../../core/tmdb-image';

// The Leaving soon page (upstream da0ea773, extras/leavingsoon-page.js): everything the removal tool (Maintainerr or
// Reclaimerr, whichever is on) will remove, with the days left, for every user (only items they can see: the server's
// leaving-soon/list leaves the others out). Administrators can also keep an item or change its date from here (the
// item menu's actions, JE.removalMenu), and with Reclaimerr see the pending deletion requests to approve (with a
// Reclaimerr that can schedule: after its grace period, now, or on a chosen day; upstream 1de354c0) or deny; anyone else
// sees their own requests and their state. Cards use the Requests page's layout (upstream 40738412: poster
// left, details right, the leave date and what leaving frees; a request says what it would delete and how an approved
// one ended). JE.leavingSoonPage = { injectStyles, prepare, renderForCustomTab, stopPolling, chip, daysLeft } so any host
// container (the native Home tab, a Custom Tabs panel, the Plugin Pages page) mounts the same rendering; leaving-soon-custom-tab.ts finds them.
//
// Shipped as js/extras/leavingsoon-page.js in the group leavingsoon-page, which runs after the tags group: Keep and
// Change date are the item menu's actions (js/tags/tag-item-menu.js).

export interface LeavingChip { text: string; level: string }

export interface LeavingSoonPage {
    injectStyles(): void;
    /** The user is about to open the page: starts reading the list. */
    prepare(): void;
    /** Mount into any host element (a Custom Tabs panel, the native Home tab, the Plugin Pages page). `again`: the host still holds what an earlier visit drew. */
    renderForCustomTab(host: HTMLElement, again?: boolean): void;
    stopPolling(): void;
    chip(deleteAt: number | null | undefined): LeavingChip;
    daysLeft(deleteAt: number | null | undefined): number | null;
}

const LOG = '🪼 Jellyfin Enhanced: Leaving Soon:';
const POLL_MS = 5 * 60 * 1000;
const DAY_MS = 86400000;

type Filter = 'all' | 'movies' | 'shows';
/** Why the list is asked for: the page was opened or Refresh pressed, something was done to a title or a request, or nobody asked. */
type Why = 'press' | 'action' | 'poll';

interface Section { readonly all: HTMLElement; readonly title: HTMLElement; readonly grid: HTMLElement }

/** The page on screen. It is built once; its parts are filled anew when what they show has changed. */
interface View {
    readonly host: HTMLElement;
    readonly top: HTMLElement;
    /** Says over the list that it could not be read again. */
    readonly failed: ReturnType<typeof notUpdatedLine>;
    readonly count: Element | null;
    readonly pills: HTMLElement;
    readonly leaving: HTMLElement;
    /** The cards in `leaving`, null when it says that nothing is. */
    grid: HTMLElement | null;
    readonly notice: HTMLElement;
    readonly requests: HTMLElement;
    /** What stands in `requests`, null while there are none. */
    asking: Section | null;
    readonly overview: HTMLElement;
    readonly cards: { readonly leaving: Map<string, DrawnCard>; readonly requests: Map<string, DrawnCard> };
    /** What each part shows. */
    readonly says: { leaving: string; requests: string; overview: string };
    /** The list what is leaving is drawn from, and the one the requests are. */
    list: LeavingList;
    asked: LeavingList;
}

/** Reclaimerr writes its times in UTC, sometimes without the zone: read those as UTC. */
const utcDate = (value: string): Date => new Date(/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(value) ? value : `${value}Z`);
const pad2 = (n: number): string => String(n).padStart(2, '0');
/** A Date as the local "YYYY-MM-DDTHH:mm" a datetime-local input takes. */
const localInput = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/** Bytes as the cards show them: "4.1 GB", else "350 MB"; empty when unknown. */
function formatSize(bytes: number | null | undefined): string {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
    const gb = bytes / 1073741824;
    if (gb >= 1024) return `${(gb / 1024).toFixed(2)} TB`;
    return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1048576)} MB`;
}

/**
 * A request's poster when the title is not in the library: TMDB's, from a path or a full address on TMDB's image host.
 * Upstream 40738412 takes any full address Reclaimerr names; another host would be a new request from the browser.
 */
function tmdbPoster(path: string | null | undefined): string | null {
    if (!path) return null;
    if (path.startsWith('https://image.tmdb.org/')) return path;
    return tmdbImage('w185', path) || null;
}

/** Jellyfin's item page for an item (jellyfin-web's router, else the hash). */
function navigateToItem(itemId: string | null | undefined): void {
    if (!itemId) return;
    try {
        const host: Window & { Emby?: { Page?: { showItem?(id: string): void } } } = window;
        if (host.Emby?.Page?.showItem) { host.Emby.Page.showItem(itemId); return; }
    } catch { /* fall through to the hash */ }
    window.location.hash = `#!/details?id=${itemId}`;
}

export function createLeavingSoonPage(JE: TagRuntimeBridge): LeavingSoonPage | null {
    if (JE.pluginConfig?.LeavingSoonPageEnabled !== true) return null;

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let mounted: HTMLElement | null = null;
    let filter: Filter = 'all';
    let loadTicket = 0, overviewTicket = 0, revision = 0;
    let view: View | null = null;
    /** When the server said what `view` shows. */
    let saidAt = 0;
    /** The list of the last visit, which stands here until the server has said it again. */
    const last = createKeptList(() => JE.live), { before } = last;
    /** Reclaimerr's holds and recent removals for administrators, as last read; null for everyone else (upstream c917329b). */
    let overview: ReclaimerrOverview | null = null;
    /**
     * The requests whose Approve form is open, and what brings its words up to date: a list that comes meanwhile leaves the
     * half-filled note and date alone (upstream c930a60b).
     */
    const openForms = new Map<number, () => void>();
    /** Stops the grid of what is leaving from drawing more cards. */
    let stopGrowing = (): void => {};
    /** Which Reclaimerr the drawn requests came from (the list's `source`); every review sends it back (upstream da3d9ee9). */
    let requestSource: string | null = null;
    const moved = pressedChanges<Moved>(), decided = pressedChanges<Decided>(), presses = secondPresses();
    /** How many of the page's own changes are on their way: the list is read again when they are through. */
    let sending = 0;

    const t = (key: string, params?: Readonly<Record<string, unknown>>): string => {
        try { return JE.t(key, params); } catch { return key; }
    };
    const unread = unreadPage(t, host => { renderForCustomTab(host); });
    const esc = (value: unknown): string => JE.escapeHtml(String(value ?? ''));

    /** Local calendar days from now to a delete time (a DST day is not 24 hours); null when undated. */
    function daysLeft(deleteAt: number | null | undefined): number | null {
        if (typeof deleteAt !== 'number' || !Number.isFinite(deleteAt)) return null;
        const day = (ms: number): number => { const d = new Date(ms); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS); };
        return day(deleteAt) - day(Date.now());
    }

    /** How long ago, as the Requests page words it ("3d ago", then "23 Nov 2026" after a month); the same strings. */
    function relativeDate(value: string): string {
        const date = utcDate(value);
        if (Number.isNaN(date.getTime())) return '';
        const diff = Date.now() - date.getTime();
        if (diff < 0) return shortDate(date);
        const minutes = Math.floor(diff / 60000), hours = Math.floor(diff / 3600000), days = Math.floor(diff / DAY_MS);
        if (minutes < 1) return t('requests_just_now');
        if (minutes < 60) return t('requests_minutes_ago').replace('{minutes}', String(minutes));
        if (hours < 24) return t('requests_hours_ago').replace('{hours}', String(hours));
        if (days < 30) return t('requests_days_ago').replace('{days}', String(days));
        return shortDate(date);
    }

    /** The chip for an item's delete time. */
    function chip(deleteAt: number | null | undefined): LeavingChip {
        const d = daysLeft(deleteAt);
        if (d === null) return { text: t('leavingsoon_soon'), level: 'soon' };
        if (d <= 0) return { text: t('leavingsoon_today'), level: 'urgent' };
        if (d === 1) return { text: t('leavingsoon_tomorrow'), level: 'urgent' };
        return { text: t('leavingsoon_in_days', { days: d }), level: d <= 7 ? 'warn' : 'soon' };
    }

    function injectStyles(): void {
        // Greys are rgba(128,128,128) so the page reads on dark and light themes alike; text inherits the theme's colour.
        JE.core.ui?.injectCss?.('je-leavingsoon-styles', CSS);
        try { document.documentElement.style.setProperty('--je-ls-accent', JE.themer?.getThemeVariables?.()?.primaryAccent || '#00a4dc'); } catch { /* default accent */ }
    }

    /** The server's list for the signed-in user, and what to forget once it is there: the changes the server had when it was asked. */
    async function load(opening = false) {
        const client = apiClient(), itemsKnown = moved.asking(), requestsKnown = decided.asking(), keep = last.keeper();
        // A page that opens does not wait for Reclaimerr: it gets the requests as they were last, or none yet, and asks again.
        const list = answeredList(await client.ajax({ type: 'GET', url: client.getUrl('JellyfinEnhanced/leaving-soon/list', opening ? { last: true } : undefined), dataType: 'json' }));
        keep(list);
        return { list, itemsKnown, requestsKnown };
    }

    const ahead = headStart(() => {
        const lease = JE.session?.createLease?.(), at = revision;
        return () => at === revision && (!lease || lease.isCurrent());
    }, () => load(before.leaving || !view?.host.isConnected));

    /** The server's reason from a refused request ({error}), or its status. */
    async function reasonOf(err: unknown): Promise<string> {
        const failure = isRecord(err) ? err : {};
        try {
            const body: unknown = typeof failure.json === 'function' ? await (failure.json as () => Promise<unknown>)() : null;
            if (isRecord(body) && typeof body.error === 'string' && body.error) return body.error;
        } catch { /* no body */ }
        return typeof failure.status === 'number' ? String(failure.status) : '';
    }

    /** Something was done to a title or a request: the list says what came of it, when somebody still looks at it. */
    function readAgain(): void {
        last.forget();
        if (pollTimer !== null) void refresh('action');
    }

    /** Keep and Change date: the list shows it in the press. The item menu's action (`send`) says how it went. */
    function move(change: Moved, send: () => Promise<unknown> | undefined): void {
        let made: PressedChange | null = null;
        answerFirst(JE).press({
            key: `removal:${change.id}`,
            show() {
                made = moved.add(change);
                drawLeaving();
                presses.moved();
                return () => { made?.drop(); drawLeaving(); };
            },
            async send() {
                sending++;
                try { if (!await send()) throw new Error('refused'); } finally { sending--; }
            },
            done() { made?.agreed(); readAgain(); },
            failed() { readAgain(); return null; },
        });
    }

    /**
     * Approve or deny a request: its card says so in the press, and has its buttons (and the filled form) back when it did not
     * happen. The optional note goes to Reclaimerr (and the requester), `timing` ({when, date, graceDays}) says when an approval
     * is deleted, and the list's source goes along so the server refuses a card read from another Reclaimerr.
     */
    function review(request: LeavingRequest, approve: boolean, note?: string, timing?: Readonly<Record<string, string | number>> | null): void {
        const { id } = request, source = requestSource;
        let made: PressedChange | null = null;
        answerFirst(JE).press({
            key: `removal-request:${id}`,
            show() {
                const before = view?.cards.requests.get(String(id)), form = openForms.get(id);
                openForms.delete(id);
                const day = typeof timing?.date === 'string' ? { scheduledAt: timing.date } : {};
                made = decided.add({ row: { ...request, status: approve ? 'approved' : 'denied', ...day }, place: view ? requestRows(view).findIndex(row => row.id === id) : 0 });
                drawRequests();
                presses.moved();
                return () => {
                    made?.drop();
                    // The same number at another Reclaimerr is another request.
                    if (view && before && source === requestSource) {
                        view.cards.requests.set(String(id), before);
                        last.waits('requests', ...before.card.querySelectorAll<HTMLButtonElement>('.je-ls-reqactions .je-ls-icon-btn'));
                        if (form) openForms.set(id, form);
                    }
                    drawRequests();
                };
            },
            async send() {
                const client = apiClient();
                try {
                    await client.ajax({ type: 'POST', url: client.getUrl(`JellyfinEnhanced/reclaimerr/requests/${id}/${approve ? 'approve' : 'deny'}`), data: JSON.stringify({ ...(note ? { note } : {}), ...(timing ?? {}), ...(source ? { source } : {}) }), contentType: 'application/json', dataType: 'json' });
                } catch (err: unknown) {
                    throw new Error(await reasonOf(err));
                }
            },
            done() {
                made?.agreed();
                JE.toast?.(esc(t(approve ? 'leavingsoon_approved' : 'leavingsoon_denied')));
                readAgain();
            },
            failed(error) {
                // The list may be another Reclaimerr's by now, or it may have happened after all: the list says so.
                readAgain();
                return t('maintainerr_failed', { error: error instanceof Error ? error.message : '' });
            },
        });
    }

    function iconButton(kind: string, icon: string, label: string): HTMLButtonElement {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `je-ls-icon-btn ${kind}`;
        b.title = label;
        b.setAttribute('aria-label', label);
        b.innerHTML = `<i class="material-icons" aria-hidden="true">${esc(icon)}</i>`;
        return b;
    }

    function linkTo(el: HTMLElement, itemId: string | null | undefined): void {
        for (const target of el.querySelectorAll<HTMLElement>('.je-ls-poster, .je-ls-name')) {
            target.addEventListener('click', () => navigateToItem(itemId));
            target.addEventListener('keydown', (e) => { if (e.key === 'Enter') navigateToItem(itemId); });
        }
    }

    function card(item: LeavingItem, data: LeavingList): HTMLElement {
        const c = chip(item.deleteAt);
        const el = document.createElement('div');
        el.className = 'je-ls-card';
        el.dataset.type = String(item.type ?? '');
        const poster = apiClient().getUrl(`Items/${encodeURIComponent(String(item.id))}/Images/Primary`, { maxHeight: 360, quality: 90 });
        const date = typeof item.deleteAt === 'number' && Number.isFinite(item.deleteAt) ? shortDate(new Date(item.deleteAt)) : '';
        const when = [date ? t('leavingsoon_leaves_on', { date }) : '', formatSize(item.size)].filter(Boolean).join(' · ');
        // `focusable`: a TV remote stops there. Once per card: the title leads to the same page.
        el.innerHTML = `<div class="je-ls-poster focusable" role="link" tabindex="0" aria-label="${esc(item.name)}"><span class="je-ls-fallback material-icons" aria-hidden="true">${item.type === 'Movie' ? 'movie' : 'tv'}</span>`
            + `<img referrerpolicy="no-referrer" alt="" loading="lazy" src="${esc(poster)}"/></div>`
            + `<div class="je-ls-info"><div class="je-ls-head"><div class="je-ls-name" role="link" tabindex="0" title="${esc(item.name)}">${esc(item.name)}</div>`
            + (item.year ? `<span class="je-ls-year">(${esc(item.year)})</span>` : '') + '</div>'
            + (item.detail ? `<div class="je-ls-sub">${esc(item.detail)}</div>` : '')
            + `<div class="je-ls-badges"><span class="je-ls-chip ${esc(c.level)}">${esc(c.text)}</span>`
            // One file of a movie kept in several versions is leaving; the title and its other versions stay.
            + (item.versionOnly ? `<span class="je-ls-scope">${esc(t('leavingsoon_one_version'))}</span>` : '') + '</div>'
            + (when ? `<div class="je-ls-sub">${esc(when)}</div>` : '')
            + (canMove(data, item) ? '<div class="je-ls-actions"></div>' : '') + '</div>';
        const img = el.querySelector('img');
        img?.addEventListener('error', () => img.remove());
        linkTo(el, item.id);
        const actions = el.querySelector('.je-ls-actions');
        if (actions) {
            const reclaimerr = data.provider === 'reclaimerr';
            const keep = iconButton('keep', 'shield', t('maintainerr_keep'));
            keep.addEventListener('click', () => {
                if (isIdle(keep)) return;
                move({ id: item.id, kept: true }, () => (JE.removalMenu ?? JE.maintainerrMenu)?.act?.('unmark', { itemId: item.id }, 'maintainerr_kept', reclaimerr ? null : { path: 'mark', body: { itemId: item.id }, doneKey: 'maintainerr_marked' }, data.provider));
            });
            const when = iconButton('date', 'event', t(reclaimerr ? 'reclaimerr_change_date' : 'maintainerr_postpone'));
            // (The list can be read again while the window is open, and the card drawn anew.)
            when.addEventListener('click', () => { if (!isIdle(when)) (JE.removalMenu ?? JE.maintainerrMenu)?.postpone?.(item.id, { Marked: true, DeleteAt: item.movesFrom ?? item.deleteAt ?? null, Name: removalName(item.name, item.year, item.detail, item.versionOnly ? t('leavingsoon_one_version') : ''), Tool: data.provider }, view && wayBack(view.leaving, when, focusTop), 'postpone', undefined, null,
                (deleteAt, send) => { move({ id: item.id, kept: false, deleteAt }, send); }); });
            last.waits('leaving', keep, when);
            actions.append(keep, when);
        }
        return el;
    }

    /** The poster for a request: the Jellyfin item's own when it is in the library, else TMDB's. */
    function requestPoster(r: LeavingRequest): string | null {
        if (r.itemId) return apiClient().getUrl(`Items/${encodeURIComponent(r.itemId)}/Images/Primary`, { maxHeight: 360, quality: 90 });
        return tmdbPoster(r.posterPath);
    }

    /** What exactly a request is about when that is less than the whole title: a season, an episode or one file of a film (its only one too, so nothing is said of the others). */
    function scopeLabel(r: Pick<LeavingRequest, 'scope' | 'seasonNumber' | 'episodeNumber' | 'versionResolution' | 'versionSize'>): string {
        if (r.scope === 'season' && r.seasonNumber != null) return t('leavingsoon_scope_season', { season: r.seasonNumber });
        if (r.scope === 'episode' && r.episodeNumber != null && r.seasonNumber != null) return t('leavingsoon_scope_episode', { season: r.seasonNumber, episode: r.episodeNumber });
        if (r.scope === 'movie_version') return [r.versionResolution, formatSize(r.versionSize)].filter(Boolean).join(' · ');
        return '';
    }

    /** The state chip of a request. */
    function requestChip(r: LeavingRequest): LeavingChip {
        if (r.executionError || r.scheduleState === 'failed' || r.scheduleState === 'blocked') return { text: t('leavingsoon_status_failed'), level: 'urgent' };
        if (r.deferred) return { text: t('leavingsoon_status_deferred'), level: 'warn' };
        return { text: t(`leavingsoon_status_${r.status}`) || r.status, level: r.status === 'denied' ? 'urgent' : r.status === 'approved' ? 'ok' : 'warn' };
    }

    /**
     * A deletion request as a card in the Requests page's layout: poster (opens the item), title, state, what it would delete
     * (a season, an episode or one version, when not the whole title), who asked (their Jellyfin name and avatar), their note,
     * why a deletion failed, the day an approved one is deleted, and for administrators the Approve and Deny buttons on a
     * pending one. Approving deletes from the library (after Reclaimerr's grace period, now, or on a chosen day), so it asks
     * first, names the scope, offers when, and takes an optional note.
     */
    function requestCard(r: LeavingRequest, admin: boolean): HTMLElement {
        const el = document.createElement('div');
        el.className = 'je-ls-card je-ls-reqcard';
        const when = r.createdAt ? relativeDate(r.createdAt) : '';
        const poster = requestPoster(r);
        const person = r.jellyfinUser || r.requestedBy || '';
        const linked = r.itemId ? ' role="link" tabindex="0"' : '';
        const state = requestChip(r);
        const scope = scopeLabel(r);
        const answer = admin ? '' : requesterNote(r.adminNotes);
        // A cancelled (Keep) or finished schedule keeps its old day in Reclaimerr's answer: it no longer says when the title leaves (upstream da3d9ee9).
        const live = r.scheduleState !== 'canceled' && r.scheduleState !== 'completed';
        const leaves = r.scheduledAt && r.status === 'approved' && live ? utcDate(r.scheduledAt) : null;
        const avatar = r.jellyfinUserId ? `<img alt="" src="${esc(apiClient().getUrl('UserImage', { userId: r.jellyfinUserId }))}"/>` : '';
        el.innerHTML = `<div class="je-ls-poster${r.itemId ? ' focusable' : ' plain'}"${linked && `${linked} aria-label="${esc(r.title)}"`}><span class="je-ls-fallback material-icons" aria-hidden="true">${r.mediaType === 'movie' ? 'movie' : 'tv'}</span>`
            + (poster ? `<img referrerpolicy="no-referrer" alt="" loading="lazy" src="${esc(poster)}"/>` : '') + '</div>'
            + `<div class="je-ls-info"><div class="je-ls-head"><div class="je-ls-name${r.itemId ? '' : ' plain'}"${linked} title="${esc(r.title)}">${esc(r.title)}</div>`
            + (r.year ? `<span class="je-ls-year">(${esc(r.year)})</span>` : '') + '</div>'
            + `<div class="je-ls-badges"><span class="je-ls-chip ${esc(state.level)}">${esc(state.text)}</span>${scope ? `<span class="je-ls-scope">${esc(scope)}</span>` : ''}</div>`
            + `<div class="je-ls-who"${admin && r.requestedBy ? ` title="${esc(t('leavingsoon_reclaimerr_account', { name: r.requestedBy }))}"` : ''}>`
            + (person ? `<span class="je-ls-avatar" aria-hidden="true">${esc(person.charAt(0).toUpperCase())}${avatar}</span><span>${esc(t('leavingsoon_requested_by', { name: person }))}</span>` : '')
            + '</div>'
            + (when ? `<div class="je-ls-sub">${esc(when)}</div>` : '')
            + (leaves && !Number.isNaN(leaves.getTime()) ? `<div class="je-ls-sub">${esc(t('leavingsoon_leaves_on', { date: shortDate(leaves) }))}</div>` : '')
            + (r.note ? `<div class="je-ls-sub je-ls-note">${esc(r.note)}</div>` : '')
            + (answer ? `<div class="je-ls-sub je-ls-note">${esc(answer)}</div>` : '')
            + (r.executionError ? `<div class="je-ls-err">${esc(r.executionError)}</div>` : '')
            + (admin && r.status === 'pending' ? '<div class="je-ls-reqactions"></div>' : '') + '</div>';
        for (const img of el.querySelectorAll('img')) img.addEventListener('error', () => img.remove());
        if (r.itemId) linkTo(el, r.itemId);
        const actions = el.querySelector<HTMLElement>('.je-ls-reqactions');
        if (actions) {
            const box = actions;
            const showChoice = (): void => {
                const inside = box.contains(document.activeElement);
                openForms.delete(r.id);
                box.textContent = '';
                const ok = iconButton('approve', 'check', t('leavingsoon_approve'));
                const no = iconButton('deny', 'close', t('leavingsoon_deny'));
                ok.addEventListener('click', () => { if (!isIdle(ok)) showConfirm(); });
                no.addEventListener('click', () => { if (!isIdle(no)) review(r, false); });
                box.append(ok, no);
                if (inside) ok.focus({ preventScroll: true });
                last.waits('requests', ok, no);
            };
            // Approving removes it from the library (after Reclaimerr's grace period, now, or on a day): one more click, with the
            // words (naming a season or an episode; which file of a film, the card says, and nobody promises that another one stays), the choice of when, and an optional note.
            const deleteText = scope && r.scope !== 'movie_version' ? t('leavingsoon_confirm_delete_scope', { scope }) : t('leavingsoon_confirm_delete');
            const showConfirm = (): void => {
                const inside = box.contains(document.activeElement);
                box.textContent = '';
                const warn = document.createElement('div');
                warn.className = 'je-ls-warn';
                warn.textContent = deleteText;
                const note = document.createElement('input');
                note.type = 'text';
                note.className = 'je-ls-note-input';
                note.maxLength = 300;
                note.placeholder = t('leavingsoon_note_placeholder');
                note.setAttribute('aria-label', t('leavingsoon_note_placeholder'));
                const row = document.createElement('div');
                row.className = 'je-ls-confirm';
                const yes = document.createElement('button');
                yes.type = 'button';
                yes.className = 'je-ls-btn danger';
                yes.textContent = t('leavingsoon_approve');
                const cancel = document.createElement('button');
                cancel.type = 'button';
                cancel.className = 'je-ls-btn';
                cancel.textContent = t('maintainerr_cancel');
                const when = document.createElement('select');
                when.className = 'je-ls-note-input';
                when.setAttribute('aria-label', t('reclaimerr_schedule_title'));
                const byDefault = new Option('', 'default');
                when.append(byDefault, new Option(t('leavingsoon_delete_now'), 'now'), new Option(t('leavingsoon_when_date'), 'date'));
                const day = document.createElement('input');
                day.type = 'datetime-local';
                day.className = 'je-ls-note-input';
                day.hidden = true;
                day.min = localInput(new Date(Date.now() + 60000));
                day.value = localInput(new Date(Date.now() + 7 * DAY_MS));
                day.setAttribute('aria-label', t('leavingsoon_when_date'));
                /** Reclaimerr's grace period as the form says it now. It can come after the form was opened. */
                let graceDays: number | null = null;
                const sync = (): void => {
                    graceDays = view?.asked.graceDays ?? graceDays;
                    byDefault.textContent = graceDays !== null && graceDays > 0 ? t('leavingsoon_when_default_days', { days: graceDays }) : t('leavingsoon_when_default');
                    day.hidden = when.value !== 'date';
                    const picked = new Date(day.value);
                    const valid = when.value !== 'date' || (day.value !== '' && !Number.isNaN(picked.getTime()) && picked.getTime() > Date.now());
                    lockButton(yes, !valid || before.requests);
                    warn.textContent = when.value === 'now' ? deleteText
                        : when.value === 'date' ? (valid ? t('leavingsoon_confirm_on', { date: shortDate(picked) }) : '')
                        : graceDays === 0 ? deleteText
                        : graceDays !== null && graceDays > 0 ? t('leavingsoon_confirm_on', { date: shortDate(new Date(Date.now() + graceDays * DAY_MS)) })
                        : t('leavingsoon_confirm_grace');
                };
                when.addEventListener('change', sync);
                day.addEventListener('input', sync);
                sync();
                yes.addEventListener('click', () => {
                    if (isIdle(yes)) return;
                    // The grace period this confirm promised goes along: the server refuses when Reclaimerr's setting changed since.
                    const timing = when.value === 'date' ? { when: 'date', date: new Date(day.value).toISOString() }
                        : when.value === 'default' && graceDays !== null ? { when: 'default', graceDays } : { when: when.value };
                    review(r, true, note.value.trim(), timing);
                });
                cancel.addEventListener('click', showChoice);
                row.append(yes, cancel);
                box.append(warn, when, day, note, row);
                paintPopups(when, day);
                openForms.set(r.id, sync);
                if (inside) when.focus({ preventScroll: true });
            };
            showChoice();
        }
        return el;
    }

    /** What the On hold and Recently removed sections borrow from the page. */
    const painter: OverviewPainter = { t, esc, scopeLabel, relativeDate, formatSize, linkTo };

    /** A heading with its icon, over an empty grid of request cards. */
    function section(icon: string): Section {
        const all = document.createElement('div'), title = document.createElement('span'), grid = document.createElement('div');
        all.className = 'je-ls-section';
        all.innerHTML = `<h3><span class="material-icons" aria-hidden="true">${esc(icon)}</span></h3>`;
        all.firstElementChild?.append(title);
        grid.className = 'je-ls-grid';
        all.append(grid);
        return { all, title, grid };
    }

    /** A button whose text is a translated label. */
    function textButton(className: string, label: string): HTMLButtonElement {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = className;
        b.textContent = label;
        return b;
    }

    /** The title row: what is listed, the movie/show filter, and Refresh. */
    function topBar(): Pick<View, 'top' | 'count' | 'pills'> {
        const pills = document.createElement('div');
        pills.className = 'je-ls-pills';
        const top = pageHeader({ title: t('leavingsoon_title'), icon: 'auto_delete', count: '' }, pills, refreshButton(t('leavingsoon_refresh'), () => refresh('press')));
        return { top, count: top.querySelector('.je-page-count'), pills };
    }

    function filterPills(): HTMLElement[] {
        return ([['all', 'leavingsoon_all'], ['movies', 'leavingsoon_movies'], ['shows', 'leavingsoon_shows']] as const).map(([key, label]) => {
            const b = textButton('je-ls-pill', t(label));
            b.dataset.filter = key;
            b.addEventListener('click', () => { filter = key; drawLeaving(true); });
            return b;
        });
    }

    function build(host: HTMLElement, list: LeavingList): View {
        const root = document.createElement('div');
        root.className = 'je-ls';
        presses.guard(root);
        const { top, count, pills } = topBar();
        const part = (): HTMLElement => document.createElement('div'), failed = notUpdatedLine();
        const leaving = part(), notice = part(), requests = part(), holds = part();
        holds.className = 'je-ls-overview';
        root.append(top, failed.line, leaving, notice, requests, holds);
        host.replaceChildren(root);
        paintOverview(holds, overview, painter);
        return {
            host, top, failed, count, pills, leaving, grid: null, notice, requests, asking: null, overview: holds, list, asked: list,
            cards: { leaving: new Map(), requests: new Map() }, says: { leaving: '', requests: '', overview: overviewSays() },
        };
    }

    /** Where the focus goes when what had it is gone and nothing in its place can have it. */
    const focusTop = (): void => { view?.top.querySelector<HTMLElement>('.je-ls-pill.active, .je-page-refresh')?.focus({ preventScroll: true }); };

    /** What is leaving, with the changes made here. `chosen`: another filter was pressed, so the list starts anew. */
    function drawLeaving(chosen = false): void {
        if (!view) return;
        const { list, count, pills, leaving, says, cards } = view;
        const items = withMoved(list.items, moved.list());
        // Everything listed, whatever the filter shows, like the count beside it.
        const total = formatSize(items.reduce((sum, item) => sum + (item.within ? 0 : item.size || 0), 0));
        count?.replaceChildren([`${items.length} ${t(items.length === 1 ? 'leavingsoon_item' : 'leavingsoon_items')}`,
            total ? t('leavingsoon_to_free', { size: total }) : ''].filter(Boolean).join(' · '));
        if (!items.length) keepingFocus(pills, () => { pills.replaceChildren(); }, focusTop); else if (!pills.firstChild) pills.append(...filterPills());
        for (const pill of pills.children) {
            const on = (pill as HTMLElement).dataset.filter === filter;
            pill.classList.toggle('active', on);
            pill.setAttribute('aria-pressed', String(on));
        }
        const shown = items.filter((i) => filter === 'all' || (filter === 'movies' ? i.type === 'Movie' : i.type !== 'Movie'));
        // The days left are drawn with the cards, so tomorrow they say something else.
        const about = JSON.stringify([new Date().toDateString(), list.provider, list.actions, !items.length]), now = about + JSON.stringify(shown);
        if (now === says.leaving) return;
        says.leaving = now;
        // Drawn again under the user's eyes: as many cards as were there.
        const { grid } = view, atLeast = chosen ? 0 : drawnCards(grid);
        // (One just kept may come back.)
        const listed = new Set(list.items.map(item => item.id));
        for (const id of cards.leaving.keys()) if (!listed.has(id)) cards.leaving.delete(id);
        stopGrowing();
        stopGrowing = () => {};
        if (!shown.length) {
            const empty = document.createElement('div');
            empty.className = 'je-ls-empty';
            empty.textContent = t(items.length ? 'leavingsoon_none_here' : 'leavingsoon_none');
            keepingFocus(leaving, () => { leaving.replaceChildren(empty); }, focusTop);
            view.grid = null;
            return;
        }
        keepingFocus(leaving, () => {
            const target = grid ?? document.createElement('div');
            if (!grid) { target.className = 'je-ls-grid'; leaving.replaceChildren(target); }
            if (view) view.grid = target;
            // Only the cards near the screen; the rest follow as the user scrolls (it measures, so the list is on the page by now).
            stopGrowing = growList(target, shown, item => cardFor(cards.leaving, item.id, about + JSON.stringify(item), () => card(item, list)), { atLeast });
        }, focusTop);
    }

    /** The requests this person sees: every waiting one with the decisions made here, or their own. */
    const requestRows = ({ asked }: View): readonly LeavingRequest[] => asked.admin ? withDecided(asked.requests, decided.list()) : asked.mine;

    function drawRequests(): void {
        if (!view) return;
        const { asked, notice, requests, says, cards } = view, { admin } = asked;
        if (asked.source !== requestSource) {
            // Another Reclaimerr: its request 7 is not the one a form is open for.
            requestSource = asked.source;
            cards.requests.clear();
            openForms.clear();
            decided.clear();
            says.requests = '';
        }
        for (const upToDate of openForms.values()) upToDate();
        const rows = requestRows(view);
        // How long ago somebody asked is drawn with the card, so later it says something else.
        const about = (row: LeavingRequest): string => JSON.stringify([admin, row.createdAt ? relativeDate(row.createdAt) : '', row]);
        const now = JSON.stringify([asked.requestsUnavailable, asked.requestsError, rows.map(about)]);
        if (now === says.requests) return;
        says.requests = now;
        notice.className = asked.requestsUnavailable ? 'je-ls-notice' : '';
        // Administrators get Reclaimerr's reason instead of the refresh advice (a scope the token lacks is not fixed by
        // refreshing); the server sends it to them only.
        notice.textContent = !asked.requestsUnavailable ? '' : admin && asked.requestsError ? t('leavingsoon_requests_unavailable_reason', { reason: asked.requestsError }) : t('leavingsoon_requests_unavailable');
        const listed = new Set(rows.map(row => String(row.id)));
        for (const id of cards.requests.keys()) if (!listed.has(id)) { cards.requests.delete(id); openForms.delete(Number(id)); }
        if (!rows.length) { keepingFocus(requests, () => { requests.replaceChildren(); }, focusTop); view.asking = null; return; }
        const { all, title, grid } = view.asking ??= section(admin ? 'inbox' : 'outbox');
        if (!requests.firstChild) requests.append(all);
        title.textContent = admin ? t('leavingsoon_requests_title', { count: rows.length - decided.list().length }) : t('leavingsoon_my_requests');
        keepingFocus(requests, () => {
            drawRows(grid, rows.map(row => ({ key: String(row.id), make: () => cardFor(cards.requests, String(row.id), about(row),
                () => requestCard(row, admin), row.status === 'pending' && openForms.has(row.id)) })));
        }, focusTop);
    }

    /** What the holds and removals say: with how long ago each removal was. */
    const overviewSays = (): string => JSON.stringify([overview, overview?.removed.map(({ at }) => at ? relativeDate(at) : '')]);

    /** Reclaimerr's holds and recent removals: filled in after the list, so a slow answer never delays it. */
    async function readOverview(fresh: boolean): Promise<void> {
        const ticket = ++overviewTicket, shownIn = view, lease = JE.session?.createLease?.();
        const { list } = shownIn ?? {};
        const answer = list?.admin && list.provider === 'reclaimerr' ? await loadOverview(fresh, LOG) : null;
        if (ticket !== overviewTicket || !shownIn || view !== shownIn || (lease && !lease.isCurrent())) return;
        // A failed answer clears the sections instead of leaving an old one that looks current.
        overview = answer;
        const now = overviewSays();
        if (now === shownIn.says.overview) return;
        shownIn.says.overview = now;
        keepingFocus(shownIn.overview, () => { paintOverview(shownIn.overview, answer, painter); }, focusTop);
    }

    /** Nothing of the drawn page is used again. */
    function dropView(): void {
        stopGrowing();
        stopGrowing = () => {};
        view = null;
        overview = null;
        openForms.clear();
        last.isNow('leaving', 'requests');
        // (What is still on its way is shown over the next list, too.)
        decided.asking()();
    }

    /** `read`: how the list is read. `holds`: whether Reclaimerr's holds are asked for too. */
    async function refresh(why: Why, read = load, holds = true): Promise<void> {
        if (!mounted) return;
        const ticket = ++loadTicket;
        const lease = JE.session?.createLease?.();
        try {
            const { list, itemsKnown, requestsKnown } = await read();
            // A newer load, another mount, or another user signed in meanwhile: this answer is not theirs to draw.
            if (ticket !== loadTicket || !mounted || (lease && !lease.isCurrent())) return;
            const drawn = view?.host === mounted;
            if (!view || !drawn) view = build(mounted, list);
            view.list = list;
            view.failed.say(null);
            saidAt = Date.now();
            last.isNow('leaving');
            itemsKnown();
            drawLeaving();
            unread.keepFocus(focusTop);
            const { asked } = view;
            const none = !(list.admin ? list.requests : list.mine).length;
            // An older answer says nothing new about requests that are there already, and one nobody asked for waits until the
            // Approve form someone opened meanwhile is closed (upstream c930a60b), unless what is there is older itself.
            if (!(drawn && (before.requests ? list.older && none : list.older || (why === 'poll' && openForms.size && !asked.older)))) {
                // Not read is not "none": what is there stays, with its forms, and the notice says so.
                const unread = drawn && list.requestsUnavailable && list.source === asked.source && list.admin === asked.admin && none;
                view.asked = unread ? { ...asked, requestsUnavailable: true, requestsError: list.requestsError } : list;
                if (!unread) { last.isNow('requests'); requestsKnown(({ row }) => why !== 'press' && !list.requests.some(request => request.id === row.id)); }
                drawRequests();
            }
            const now = list.older ? refresh('poll', load, false) : null;
            // A manual refresh or an action taken here asks Reclaimerr afresh; the timer-driven one may reuse a few seconds' answer.
            if (holds) await readOverview(why !== 'poll');
            await now;
        } catch (err: unknown) {
            console.warn(LOG, 'could not load the list:', err);
            if (ticket !== loadTicket || !mounted) return;
            // What was refused is not shown again either, as the page opens the next time.
            if (!isAway(err)) last.forget();
            // Unknown is not "nothing": a failed first load says so; a failed reload says it over the last list.
            if (view?.host !== mounted || !outlasts(JE.live?.kept, err, saidAt)) { dropView(); unread.draw(mounted, err); return; }
            view.failed.say(t('leavingsoon_unavailable')); // The requests are the ones of last time, too: as if the answer had said that they cannot be read.
            if (view.asked.older && !before.requests) { view.asked = { ...view.asked, requestsUnavailable: true }; drawRequests(); }
        }
    }

    /** Draws the list of the last visit, before anything has been asked. */
    function drawLast(host: HTMLElement): boolean {
        const kept = last.take();
        if (!kept) return false;
        overview = null;
        saidAt = kept.at;
        view = build(host, kept.list);
        drawLeaving();
        drawRequests();
        return true;
    }

    const onChanged = (): void => { if (!sending) void refresh('action'); };

    function stopPolling(): void {
        if (pollTimer !== null) { clearInterval(pollTimer); pollTimer = null; }
        window.removeEventListener('je-leaving-soon-changed', onChanged);
    }

    function renderForCustomTab(host: HTMLElement, again = false): void {
        stopPolling();
        const kept = again && view?.host === host;
        // One poller, one host: the host it leaves (a Plugin Pages page under a Custom Tabs panel) is emptied.
        if (mounted && mounted !== host) mounted.replaceChildren();
        mounted = host;
        injectStyles();
        if (!kept) {
            dropView();
            if (!drawLast(host)) {
                const blocks = JE.core.ui?.skeletonGrid?.(12, { label: t('leavingsoon_loading') }) ?? document.createElement('div');
                blocks.className = 'je-ls';
                host.replaceChildren(blocks);
            }
        }
        void refresh(kept ? 'poll' : 'press', ahead.take);
        // A data poll: what is leaving changes on the server's schedule. Leaving the page stops it (the custom tab, the
        // Plugin Pages page and the navigation hook below call stopPolling).
        pollTimer = setInterval(() => {
            // Nobody is looking at a hidden tab, and an open Approve form waits only for requests that are not the last reading.
            if (!mounted || document.visibilityState === 'hidden' || (openForms.size && !view?.asked.older)) return;
            void refresh('poll');
        }, POLL_MS);
        // An action taken here or from the item menu (keep, change date) changes the list.
        window.addEventListener('je-leaving-soon-changed', onChanged);
    }

    // A host that left the document (its view was rebuilt or closed) stops the poller at the next navigation.
    JE.core.navigation?.onNavigate?.(() => { if (mounted && !mounted.isConnected) { stopPolling(); mounted = null; } });

    const page: LeavingSoonPage = { injectStyles, prepare: ahead.start, renderForCustomTab, stopPolling, chip, daysLeft };
    JE.leavingSoonPage = page;
    // Another source, another removal tool, other people's rights: the server says so once it has read it.
    JE.live?.feature({
        name: 'leaving-soon-page', answers: true, config: ['LeavingSoonCollections', 'LeavingSoonMaintainerr*', 'Reclaimerr*'],
        apply: ({ user }) => {
            if (user) return;
            revision++;
            if (!mounted?.isConnected) { loadTicket++; overviewTicket++; dropView(); return; }
            overviewTicket++;
            if (view) {
                view.asked = { ...view.asked, older: true };
                const inCards = (cards: Map<string, DrawnCard>, selector: string): HTMLButtonElement[] =>
                    [...cards.values()].flatMap(({ card }) => [...card.querySelectorAll<HTMLButtonElement>(selector)]);
                last.notNow(inCards(view.cards.leaving, '.je-ls-actions button'), inCards(view.cards.requests, '.je-ls-reqactions .je-ls-icon-btn'));
                for (const upToDate of openForms.values()) upToDate();
            }
            void refresh('poll');
        },
    });
    // Another user signed in: nothing of the former one's page stays (an administrator's shows everyone's requests, the
    // approve and deny controls and Reclaimerr's holds). Whoever mounts the page next loads their own list.
    JE.session?.onUserChange?.('leaving-soon-page', () => {
        loadTicket++;
        stopPolling();
        mounted?.replaceChildren();
        mounted = null;
        dropView();
        moved.clear();
        decided.clear();
        requestSource = null;
        overview = null;
        filter = 'all';
    });
    return page;
}
