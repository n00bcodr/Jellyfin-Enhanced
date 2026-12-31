import { captureIdentity, isSameIdentity, type BodyMutationCallback, type ChromeLifecycle, type ChromeSession, type IdentityClient, type IdentitySnapshot, type Unsubscribe } from './host';
import type { Live } from '../../core/live';
import { pressOnce } from '../../core/ui/held-key';
import type { WindowStep } from '../../core/ui/window-step';
import { ACTIVE_STREAMS_CSS } from './active-streams-styles';
import { createCustomElement } from '../shared/dom';
import { dateLocale } from '../shared/date-locale';
import { headerButton, type HeaderButtons } from '../shared/header-button';
import { isIdle, setIdle } from '../shared/idle-control';
import { drawRows, setText, type DrawnRows, type KeyedRow } from '../shared/keyed-rows';
import { focusWindow } from '../shared/modal-focus';
import { openItem } from '../shared/open-title';
import { DIALOGS } from '../../core/ui/keep-place';
import { countTitle, counterState, sessionBadges, ticksToTime, type Translate } from './active-streams-text';
import { isTyping } from './typing';

/** Live Active Streams counter and sessions panel in the Jellyfin header (and the player OSD bar). */
export interface ActiveStreamsBridge extends HeaderButtons {
    pluginConfig?: { ActiveStreamsEnabled?: unknown; ActiveStreamsAllUsers?: unknown };
    /** The server's answer for this user (bootstrap ActiveStreamsAllowed), which a trusted user gets. */
    activeStreamsAllowed?: boolean;
    helpers?: {
        isAdmin?(): boolean;
        onBodyMutation?(id: string, callback: BodyMutationCallback, options?: { outsideCards?: boolean }): Unsubscribe;
        getHeaderButtonTray?(): HTMLElement | null;
        getHeaderBottom?(): number;
    };
    themer?: { getThemeVariables?(): { primaryAccent?: string } | null | undefined };
    t?: (key: string, params?: Record<string, string | number>) => string;
    takePrefetched?: (name: string, maxAgeMs: number) => unknown;
    isVideoPage?: () => boolean;
    session?: ChromeSession;
    live?: Live;
    core: {
        api: { plugin(path: string, options?: { method?: string; body?: unknown; skipRetry?: boolean; givesWay?: boolean; skipCache?: boolean }): Promise<unknown> };
        lifecycle: { register(name: string): ChromeLifecycle };
        navigation: { onNavigate(callback: () => void): () => void };
        ui?: { isTvBackKey?(event: KeyboardEvent): boolean; swallowTvBack?(): void; isTvLayout?(): boolean; windowStep?: WindowStep };
    };
    activeStreams?: { initialize(): void; destroy(): void };
}
export interface ActiveStreamsClient extends IdentityClient {
    getImageUrl(id: string, options: { type: string; tag: string; height: number; quality: number }): string;
    getUrl(path: string, query?: Record<string, string>): string;
}
interface StreamsWindow extends Window { Emby?: { Page?: { showItem?(id: string): void } } }

/** The server's GET active-streams/sessions projection, validated at the boundary. */
export interface StreamSession {
    UserId?: string | undefined; UserName?: string | undefined; UserHasPrimaryImage?: boolean | undefined; Client?: string | undefined; DeviceName?: string | undefined;
    RemoteEndPoint?: string | undefined;
    NowPlayingItem?: {
        Id?: string | undefined; Name?: string | undefined; SeriesName?: string | undefined; RunTimeTicks?: number | undefined; ProductionYear?: number | undefined;
        ParentIndexNumber?: number | undefined; IndexNumber?: number | undefined; ImageTags?: Record<string, string> | undefined;
        SeriesId?: string | undefined; SeriesPrimaryImageTag?: string | undefined; MediaStreams?: Array<{ Type?: string | undefined; Codec?: string | undefined; BitRate?: number | undefined }> | undefined;
    } | undefined;
    PlayState?: { IsPaused?: boolean | undefined; PositionTicks?: number | undefined; PlayMethod?: string | undefined } | undefined;
    TranscodingInfo?: {
        IsVideoDirect?: boolean | undefined; VideoCodec?: string | undefined; AudioCodec?: string | undefined; Bitrate?: number | undefined; TranscodeReasons?: string[] | undefined;
        CompletionPercentage?: number | undefined; Width?: number | undefined; Height?: number | undefined; Framerate?: number | undefined;
    } | undefined;
}
export interface BroadcastResult { sent: number; skipped: number; errors: string[] }

const LOG = '🪼 Jellyfin Enhanced:';
// The page-load bootstrap's copy is used for the first count only when at most this old.
const PREFETCHED_SESSIONS_MAX_AGE_MS = 5000;
/** A change of page does not ask again what was answered this short a time ago. */
const COUNT_FRESH_MS = 15_000;
/** The same for whoever goes to the button and presses it. */
const PRESS_FRESH_MS = 2000;
/** Dialogs, menus and JE windows over the panel that take Escape before it does (DIALOGS plus Jellyfin 12's MUI menus). */
const OVER_PANEL = `${DIALOGS}, .MuiModal-root`;
const hasDialogOver = (panel: HTMLElement): boolean => [...document.querySelectorAll(OVER_PANEL)].some(el => {
    if (el === panel || el.id === 'pause-screen-overlay' || el.closest('.hide,[hidden],[aria-hidden="true"],.MuiModal-hidden,dialog:not([open])')) return false;
    const { display, visibility } = getComputedStyle(el);
    return display !== 'none' && visibility !== 'hidden';
});

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined;
const num = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const bool = (value: unknown): boolean | undefined => typeof value === 'boolean' ? value : undefined;
function compact<T extends object>(value: T): T {
    for (const key of Object.keys(value) as Array<keyof T>) if (value[key] === undefined) delete value[key];
    return value;
}
function sub<T extends object>(value: unknown, decode: (record: Json) => T): T | undefined {
    return isRecord(value) ? compact(decode(value)) : undefined;
}

/** Decode one session; fields of the wrong type are dropped rather than rendered. */
function decodeSession(value: unknown): StreamSession | null {
    if (!isRecord(value)) return null;
    return compact<StreamSession>({
        UserId: str(value.UserId), UserName: str(value.UserName), UserHasPrimaryImage: bool(value.UserHasPrimaryImage),
        Client: str(value.Client), DeviceName: str(value.DeviceName), RemoteEndPoint: str(value.RemoteEndPoint),
        NowPlayingItem: sub(value.NowPlayingItem, item => ({
            Id: str(item.Id), Name: str(item.Name), SeriesName: str(item.SeriesName), RunTimeTicks: num(item.RunTimeTicks),
            ProductionYear: num(item.ProductionYear), ParentIndexNumber: num(item.ParentIndexNumber), IndexNumber: num(item.IndexNumber),
            ImageTags: isRecord(item.ImageTags)
                ? Object.fromEntries(Object.entries(item.ImageTags).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
                : undefined,
            SeriesId: str(item.SeriesId), SeriesPrimaryImageTag: str(item.SeriesPrimaryImageTag),
            MediaStreams: Array.isArray(item.MediaStreams)
                ? item.MediaStreams.filter(isRecord).map(stream => compact({ Type: str(stream.Type), Codec: str(stream.Codec), BitRate: num(stream.BitRate) }))
                : undefined
        })),
        PlayState: sub(value.PlayState, state => ({ IsPaused: bool(state.IsPaused), PositionTicks: num(state.PositionTicks), PlayMethod: str(state.PlayMethod) })),
        TranscodingInfo: sub(value.TranscodingInfo, info => ({
            IsVideoDirect: bool(info.IsVideoDirect), VideoCodec: str(info.VideoCodec), AudioCodec: str(info.AudioCodec),
            Bitrate: num(info.Bitrate), CompletionPercentage: num(info.CompletionPercentage),
            TranscodeReasons: Array.isArray(info.TranscodeReasons) ? info.TranscodeReasons.filter((reason): reason is string => typeof reason === 'string') : undefined,
            Width: num(info.Width), Height: num(info.Height), Framerate: num(info.Framerate)
        }))
    });
}
/** A non-array body is a failed read, not "no streams". */
function decodeSessions(value: unknown): StreamSession[] | null {
    if (!Array.isArray(value)) return null;
    return value.map(decodeSession).filter((session): session is StreamSession => session !== null);
}
function decodeBroadcast(value: unknown): BroadcastResult {
    if (!isRecord(value)) throw new Error('Invalid broadcast response');
    const sent = num(value.sent), skipped = num(value.skipped);
    if (sent === undefined || skipped === undefined) throw new Error('Invalid broadcast response');
    const errors = Array.isArray(value.errors) ? value.errors.map(String) : [];
    return { sent, skipped, errors };
}

export function createActiveStreams(JE: ActiveStreamsBridge, readClient: () => ActiveStreamsClient | undefined) {
    const host: StreamsWindow = window;
    let panelOpen = false;
    let leaveStep: ReturnType<WindowStep> | undefined;
    let observer: Unsubscribe | null = null;
    let lifecycle: ChromeLifecycle | null = null;
    let outsideClickListener: ((event: MouseEvent) => void) | null = null;
    let escapeListener: ((event: KeyboardEvent) => void) | null = null;
    let lastUpdated: Date | null = null;
    /** What the last read said, for this account only: the panel shows it as it opens, while it is asked again. */
    let last: { readonly sessions: StreamSession[] | null } | null = null;
    let reading: Promise<void> | null = null;
    /** Counts what may change the server's answers: one that was asked for before is not shown. */
    let answers = 0;
    /** The button the last count is drawn on: the player has one of its own. */
    let drawnOn: HTMLElement | null = null;
    let cards: DrawnRows = new Map();
    let broadcastFormOpen = false;
    let broadcastCollapseTimer: number | null = null;
    /** Bumped by destroy(): in-flight reads and retries of a torn-down instance must not touch the next one's DOM. */
    let generation = 0;
    /** The account (and its admin view) the current instance was built for (CHR-STREAMS-1). */
    let owner: IdentitySnapshot | null = null;
    let ownerIsAdmin = false;

    const t: Translate = (key, params) => JE.t?.(key, params) ?? key;
    const currentIdentity = (): IdentitySnapshot => captureIdentity(JE.session, readClient());
    const isAdmin = (): boolean => JE.helpers?.isAdmin?.() === true;
    /** Admins always see it; non-admins with ActiveStreamsAllUsers, or when the server said they may. */
    const isVisible = (): boolean => isAdmin() || JE.pluginConfig?.ActiveStreamsAllUsers === true || JE.activeStreamsAllowed === true;
    /** The instance still belongs to the signed-in account. */
    const ownerCurrent = (): boolean => owner !== null && isSameIdentity(owner, currentIdentity());

    function accentColor(): string {
        try { return JE.themer?.getThemeVariables?.()?.primaryAccent || '#00a4dc'; }
        catch { return '#00a4dc'; }
    }
    /**
     * Only for what is on screen in the accent colour: the count of running streams and the open panel. Reading the
     * theme, like measuring the header, makes the browser style and lay out the whole page there and then; done while
     * JE starts and on every navigation, that cost a phone a tenth of a second or more for a panel nobody had opened.
     */
    const applyThemeVars = (): void => { document.documentElement.style.setProperty('--je-as-accent', accentColor()); };

    function injectStyles(): void {
        if (document.getElementById('je-active-streams-styles')) return;
        const style = document.createElement('style');
        style.id = 'je-active-streams-styles';
        style.textContent = ACTIVE_STREAMS_CSS;
        document.head.appendChild(style);
    }

    /**
     * The now-playing sessions through the plugin proxy (non-admins need no Sessions permission).
     * Only the initial count accepts the bootstrap's fresh copy; opens and refreshes ask the server.
     */
    async function fetchSessions(usePrefetched: boolean): Promise<StreamSession[] | null> {
        if (usePrefetched) {
            const prefetched = decodeSessions(JE.takePrefetched?.('ActiveStreamSessions', PREFETCHED_SESSIONS_MAX_AGE_MS));
            if (prefetched) return prefetched;
        }
        try { return decodeSessions(await JE.core.api.plugin('/active-streams/sessions', { givesWay: !panelOpen, skipCache: true })); }
        catch { return null; }
    }

    function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    }
    function materialIcon(name: string, size?: string): HTMLSpanElement {
        const icon = el('span', 'material-icons', name);
        icon.setAttribute('aria-hidden', 'true');
        if (size) icon.style.fontSize = size;
        return icon;
    }

    function showItem(id: string): void {
        try {
            if (host.Emby?.Page?.showItem) openItem(id);
            else window.location.hash = `#!/details?id=${id}`;
        } catch {
            window.location.hash = `#!/details?id=${id}`;
        }
    }

    function buildSessionCard(session: StreamSession, item: NonNullable<StreamSession['NowPlayingItem']>): HTMLElement {
        const client = readClient();
        const title = item.SeriesName || item.Name || t('requests_unknown');
        const subtitle = item.SeriesName
            ? `S${String(item.ParentIndexNumber || 0).padStart(2, '0')}E${String(item.IndexNumber || 0).padStart(2, '0')} · ${item.Name}`
            : (item.ProductionYear ? String(item.ProductionYear) : '');
        const card = el('div', 'je-as-card je-as-card-with-poster');
        const placeholder = (): HTMLElement => el('div', 'je-as-poster-placeholder');
        // Episodes prefer the series poster over the episode thumbnail.
        const useSeries = !!(item.SeriesId && item.SeriesPrimaryImageTag);
        const posterId = useSeries ? item.SeriesId : item.Id;
        const posterTag = useSeries ? item.SeriesPrimaryImageTag : item.ImageTags?.Primary;
        if (posterTag && posterId && client) {
            const poster = el('img', 'je-as-poster');
            poster.alt = '';
            poster.loading = 'lazy';
            poster.src = client.getImageUrl(posterId, { type: 'Primary', tag: posterTag, height: 120, quality: 80 });
            poster.addEventListener('error', () => { poster.replaceWith(placeholder()); });
            card.appendChild(poster);
        } else {
            card.appendChild(placeholder());
        }
        const main = el('div', 'je-as-card-main');
        const top = el('div', 'je-as-card-top');
        const info = el('div', 'je-as-card-info');
        const titleEl = el('div', 'je-as-card-title');
        const itemId = item.Id;
        if (itemId && client) {
            const link = el('a', 'je-as-card-title-link', title);
            link.href = '#';
            link.addEventListener('click', event => { event.preventDefault(); closePanel(true); showItem(itemId); });
            titleEl.appendChild(link);
        } else {
            titleEl.textContent = title;
        }
        info.appendChild(titleEl);
        if (subtitle) info.appendChild(el('div', 'je-as-card-subtitle', subtitle));
        top.appendChild(info);
        top.appendChild(el('span', 'je-as-state'));
        main.appendChild(top);
        if (item.RunTimeTicks) {
            const progressRow = el('div', 'je-as-progress-row');
            const bar = el('div', 'je-as-progress-bar');
            // Transcoding buffer: amber layer behind the playback position.
            bar.appendChild(el('div', 'je-as-transcode-fill'));
            bar.appendChild(el('div', 'je-as-progress-fill'));
            progressRow.appendChild(bar);
            progressRow.appendChild(el('span', 'je-as-progress-time'));
            main.appendChild(progressRow);
        }
        main.appendChild(el('div', 'je-as-badges'));
        const userRow = el('div', 'je-as-user');
        if (session.UserId && session.UserHasPrimaryImage && client) {
            const img = el('img', 'je-as-avatar');
            img.alt = '';
            img.src = client.getUrl('UserImage', { userId: session.UserId });
            const fallback = materialIcon('person');
            fallback.style.display = 'none';
            img.addEventListener('error', () => { img.style.display = 'none'; fallback.style.display = 'inline'; });
            userRow.appendChild(img);
            userRow.appendChild(fallback);
        } else {
            userRow.appendChild(materialIcon('person'));
        }
        userRow.appendChild(el('span', undefined, [session.UserName, session.Client, session.DeviceName].filter(Boolean).join(' · ')));
        main.appendChild(userRow);
        // RemoteEndPoint is null for non-admins (stripped server-side).
        if (session.RemoteEndPoint) {
            const ipRow = el('div', 'je-as-user');
            ipRow.appendChild(materialIcon('router'));
            ipRow.appendChild(el('span', undefined, session.RemoteEndPoint));
            main.appendChild(ipRow);
        }
        card.appendChild(main);
        showState(card, session);
        return card;
    }

    /** What changes while something plays. The rest of its card, the pictures too, stays as it is. */
    function showState(card: HTMLElement, session: StreamSession): void {
        const { IsPaused: paused, PositionTicks: pos = 0 } = session.PlayState || {}, dur = session.NowPlayingItem?.RunTimeTicks || 0;
        const state = card.querySelector('.je-as-state');
        state?.classList.toggle('je-as-state-paused', !!paused);
        state?.classList.toggle('je-as-state-playing', !paused);
        setText(state, paused ? t('downloads_status_paused') : t('toast_playing'));
        const width = (selector: string, percent: number): void => {
            const fill = card.querySelector<HTMLElement>(selector);
            if (fill) fill.style.width = `${Math.min(100, percent).toFixed(1)}%`;
        };
        width('.je-as-transcode-fill', session.TranscodingInfo?.CompletionPercentage ?? 0);
        width('.je-as-progress-fill', dur ? (pos / dur) * 100 : 0);
        setText(card.querySelector('.je-as-progress-time'), `${ticksToTime(pos)} / ${ticksToTime(dur)}`);
        const badges = sessionBadges(session, t).map(badge => el('span', `je-as-badge ${badge.cls}`, badge.label)), row = card.querySelector('.je-as-badges');
        if (row && (row.childElementCount !== badges.length || badges.some((badge, index) => !badge.isEqualNode(row.children[index] ?? null)))) row.replaceChildren(...badges);
    }

    function renderPanel(sessions: StreamSession[] | null): void {
        const panel = document.getElementById('je-active-streams-panel');
        if (!panel) return;
        const active = (sessions || []).filter(s => s.NowPlayingItem);
        const titleEl = panel.querySelector('.je-as-panel-title');
        if (titleEl) {
            titleEl.textContent = sessions === null ? t('active_streams_unavailable') : active.length
                ? countTitle(t('active_streams_count'), active.length)
                : t('active_streams_none');
        }
        const body = panel.querySelector<HTMLElement>('.je-as-panel-body');
        if (!body) return;
        const focused = body.contains(document.activeElement);
        const note = (className: string, text: string): KeyedRow => ({ key: className + text, make: () => el('div', className, text) });
        const rows = sessions === null ? [note('je-as-panel-error', t('active_streams_load_failed'))]
            : !active.length ? [note('je-as-panel-empty', t('active_streams_none'))]
                : active.flatMap(({ PlayState: _state, TranscodingInfo: _transcoding, NowPlayingItem: item, ...person }, index): KeyedRow[] => {
                    const session = active[index];
                    if (!item || !session) return [];
                    return [{ key: JSON.stringify([person, { ...item, MediaStreams: undefined }]), make: () => buildSessionCard(session, item), touch: card => { showState(card, session); } }];
                });
        // Jellyfin names whoever was active last first, which changes all the time: what is on screen keeps its place.
        const places = [...cards.keys()], place = (row: KeyedRow): number => { const at = places.indexOf(row.key); return at < 0 ? places.length : at; };
        cards = drawRows(body, rows.sort((a, b) => place(a) - place(b)), cards);
        // The title that had the focus stopped playing: the panel has it.
        if (focused && !body.contains(document.activeElement)) focusWindow(JE, panel);
        let footer = panel.querySelector('.je-as-panel-footer');
        if (!footer) {
            footer = el('div', 'je-as-panel-footer');
            panel.appendChild(footer);
        }
        if (sessions === null) footer.textContent = lastUpdated ? t('active_streams_last_success').replace('{time}', lastUpdated.toLocaleTimeString(dateLocale())) : '';
        else if (lastUpdated) footer.textContent = t('active_streams_updated', { time: lastUpdated.toLocaleTimeString(dateLocale()) });
    }

    /** Refresh the header counter, and the panel when open, from one read: whoever asks while it is out waits for it. */
    function updateCounter(usePrefetched = false): Promise<void> {
        const run = reading ??= readCount(usePrefetched);
        void run.finally(() => { if (reading === run) reading = null; });
        return run;
    }
    const answeredWithin = (ms: number): boolean => !!last?.sessions && !!lastUpdated && Date.now() - lastUpdated.getTime() < ms;
    async function readCount(usePrefetched: boolean): Promise<void> {
        const startGeneration = generation, asked = answers;
        const sessions = await fetchSessions(usePrefetched);
        // Torn down, re-initialized or signed into another account mid-read, or a guard was switched on.
        if (startGeneration !== generation || asked !== answers || !ownerCurrent()) return;
        last = { sessions };
        if (sessions !== null) lastUpdated = new Date();
        const btn = document.getElementById('je-active-streams');
        // (Between the page's button and the player's: whichever comes is drawn then.)
        if (!btn) { drawnOn = null; return; }
        drawCount(btn, sessions);
        if (panelOpen) renderPanel(sessions);
    }
    function drawCount(btn: HTMLElement, sessions: StreamSession[] | null): void {
        drawnOn = btn;
        const iconEl = btn.querySelector('.je-as-icon');
        const supEl = btn.querySelector('.je-as-sup');
        btn.classList.remove('je-as-active', 'je-as-err');
        if (!sessions) {
            if (iconEl) iconEl.textContent = 'cast';
            if (supEl) supEl.textContent = '';
            btn.classList.add('je-as-err');
            btn.title = t('active_streams_unavailable');
        } else {
            const state = counterState(sessions, t);
            if (iconEl) iconEl.textContent = state.icon;
            if (supEl) supEl.textContent = state.sup;
            if (state.active) {
                applyThemeVars();
                btn.classList.add('je-as-active');
            }
            btn.title = state.title;
        }
    }
    /** The server may say something else now: what it said so far is not what the next opening begins with. */
    function forgetAnswers(): void {
        const waited = reading;
        answers++;
        last = null;
        reading = null;
        if (waited) void updateCounter();
    }
    function emptyPanel(): void {
        const panel = document.getElementById('je-active-streams-panel'), body = panel?.querySelector('.je-as-panel-body');
        const focused = !!body?.contains(document.activeElement);
        cards = new Map();
        body?.replaceChildren();
        if (panel && focused) focusWindow(JE, panel);
    }
    /** A title that was named may be hidden now, so nothing of it stays, in an open panel either. */
    function followGuard(): void {
        forgetAnswers();
        emptyPanel();
        if (panelOpen) void updateCounter();
    }

    interface BroadcastForm {
        button: HTMLButtonElement; form: HTMLElement; result: HTMLElement;
        text: HTMLTextAreaElement; header: HTMLInputElement; timeout: HTMLInputElement;
    }
    function resetForm(view: BroadcastForm): void {
        view.result.className = 'je-as-broadcast-result';
        view.result.textContent = '';
        view.text.value = '';
        view.header.value = '';
        view.timeout.value = '10';
    }
    /** The form closes by itself after a sent broadcast, unless it is used again first. */
    function keepBroadcastForm(): void {
        if (broadcastCollapseTimer !== null) clearTimeout(broadcastCollapseTimer);
        broadcastCollapseTimer = null;
    }
    function toggleBroadcastForm(view: BroadcastForm): void {
        keepBroadcastForm();
        broadcastFormOpen = !broadcastFormOpen;
        view.button.classList.toggle('je-as-broadcast-active', broadcastFormOpen);
        view.form.classList.toggle('je-as-broadcast-form-open', broadcastFormOpen);
        if (broadcastFormOpen) {
            resetForm(view);
            view.text.focus();
        }
    }
    function collapseBroadcastForm(view: BroadcastForm): void {
        keepBroadcastForm();
        broadcastFormOpen = false;
        // The form goes with whichever of its controls has the focus.
        if (view.form.contains(document.activeElement)) { pressOnce(); view.button.focus(); }
        view.button.classList.remove('je-as-broadcast-active');
        view.form.classList.remove('je-as-broadcast-form-open');
        resetForm(view);
    }

    /** Whether the server took the broadcast; `result` says what happened. */
    async function sendBroadcast(header: string | undefined, text: string, timeoutMs: number, result: HTMLElement, sendGeneration: number): Promise<boolean> {
        let message: { ok: boolean; text: string };
        try {
            // skipRetry: broadcasting is not idempotent, never auto-repeat it.
            const data = decodeBroadcast(await JE.core.api.plugin('/active-streams/broadcast', {
                method: 'POST', body: { header: header || null, text, timeoutMs }, skipRetry: true
            }));
            const errNote = data.errors.length ? ` (${t('active_streams_broadcast_errors', { count: data.errors.length })})` : '';
            message = { ok: true, text: t('active_streams_broadcast_sent', { sent: data.sent, total: data.sent + data.skipped }) + errNote };
        } catch (error) {
            const status = isRecord(error) ? error.status : undefined;
            const detail = error instanceof Error ? error.message : String(error);
            // HTTP errors surface the response body; transport failures their message.
            message = status
                ? { ok: false, text: t('active_streams_broadcast_failed', { error: (isRecord(error) ? str(error.responseText) : undefined) || detail }) }
                : { ok: false, text: t('active_streams_broadcast_failed', { error: detail }) };
        }
        // The result belongs to the admin instance that sent it.
        if (sendGeneration !== generation) return false;
        result.className = `je-as-broadcast-result ${message.ok ? 'je-as-broadcast-ok' : 'je-as-broadcast-err'}`;
        result.textContent = message.text;
        return message.ok;
    }

    function injectBroadcastButton(panel: HTMLElement): void {
        if (panel.querySelector('.je-as-broadcast-btn')) return;
        const header = panel.querySelector('.je-as-panel-header');
        if (!header) return;
        const form = el('div', 'je-as-broadcast-form');
        const headerInput = el('input', 'je-as-broadcast-input');
        headerInput.type = 'text';
        headerInput.placeholder = t('active_streams_broadcast_title_example');
        headerInput.maxLength = 200;
        const textArea = el('textarea', 'je-as-broadcast-textarea');
        textArea.placeholder = t('active_streams_broadcast_message_example');
        textArea.maxLength = 1000;
        const timeoutRow = el('div', 'je-as-broadcast-timeout-row');
        const timeoutInput = el('input', 'je-as-broadcast-timeout-input');
        timeoutInput.type = 'number';
        timeoutInput.value = '10';
        timeoutInput.min = '1';
        timeoutInput.max = '3600';
        timeoutRow.appendChild(el('span', 'je-as-broadcast-timeout-label', t('active_streams_broadcast_timeout')));
        timeoutRow.appendChild(timeoutInput);
        const result = el('div', 'je-as-broadcast-result');
        const actions = el('div', 'je-as-broadcast-actions');
        const sendBtn = el('button', 'je-as-broadcast-send', t('active_streams_broadcast_send'));
        const cancelBtn = el('button', 'je-as-broadcast-cancel', t('remove_confirm_cancel'));
        actions.appendChild(cancelBtn);
        actions.appendChild(sendBtn);
        form.appendChild(el('div', 'je-as-broadcast-field-label', t('active_streams_broadcast_title')));
        form.appendChild(headerInput);
        form.appendChild(el('div', 'je-as-broadcast-field-label', t('active_streams_broadcast_message')));
        form.appendChild(textArea);
        form.appendChild(el('div', 'je-as-broadcast-field-note', `⚠ ${t('active_streams_broadcast_note')}`));
        form.appendChild(timeoutRow);
        form.appendChild(result);
        form.appendChild(actions);
        const button = el('button', 'je-as-broadcast-btn');
        button.setAttribute('aria-label', t('active_streams_broadcast_all'));
        button.title = t('active_streams_broadcast');
        button.appendChild(materialIcon('campaign', '18px'));
        header.insertBefore(button, header.querySelector('.je-as-panel-close'));
        panel.insertBefore(form, panel.querySelector('.je-as-panel-body'));
        const view: BroadcastForm = { button, form, result, text: textArea, header: headerInput, timeout: timeoutInput };
        button.addEventListener('click', event => { event.stopPropagation(); toggleBroadcastForm(view); });
        cancelBtn.addEventListener('click', event => { event.stopPropagation(); collapseBroadcastForm(view); });
        form.addEventListener('input', keepBroadcastForm);
        sendBtn.addEventListener('click', event => {
            event.stopPropagation();
            if (isIdle(sendBtn)) return;
            void (async () => {
                const text = textArea.value.trim();
                if (!text) { textArea.focus(); return; }
                // Only the admin account that opened this form may send from it (CHR-STREAMS-1).
                if (!ownerCurrent() || !ownerIsAdmin || !isAdmin()) {
                    console.warn(`${LOG} Active Streams: broadcast refused, the signed-in account changed.`);
                    destroy();
                    return;
                }
                keepBroadcastForm();
                const sendGeneration = generation;
                const secs = parseFloat(timeoutInput.value) || 10;
                setIdle(sendBtn, true);
                result.className = 'je-as-broadcast-result';
                result.textContent = '';
                const typed = [textArea.value, headerInput.value];
                const sent = await sendBroadcast(headerInput.value.trim() || undefined, text, Math.round(secs * 1000), result, sendGeneration);
                if (sendGeneration !== generation) return;
                setIdle(sendBtn, false);
                // Auto-collapse after 3 s. A failed message stays, and so does one typed while this one was sent.
                if (!sent || textArea.value !== typed[0] || headerInput.value !== typed[1]) return;
                keepBroadcastForm();
                broadcastCollapseTimer = setTimeout(() => { broadcastCollapseTimer = null; collapseBroadcastForm(view); }, 3000);
            })();
        });
    }

    function handleEscape(event: KeyboardEvent, panel: HTMLElement): void {
        if (!panelOpen || event.defaultPrevented || event.isComposing || (event.key !== 'Escape' && !JE.core.ui?.isTvBackKey?.(event))) return;
        const target = event.target, active = document.activeElement;
        if (!(target instanceof Node && panel.contains(target))
            && ((!panel.contains(active) && isTyping() && !active?.matches('input[type="range"],input[type="checkbox"],input[type="radio"],input[type="button"],input[type="submit"],input[type="reset"],input[type="image"]'))
                || (target instanceof Element && !target.isConnected))) return;
        if (hasDialogOver(panel)) return;
        event.preventDefault(); event.stopPropagation(); closePanel(); JE.core.ui?.swallowTvBack?.();
    }

    function togglePanel(): void {
        if (!ownerCurrent()) { destroy(); return; }
        const panel = document.getElementById('je-active-streams-panel');
        if (!panel) return;
        if (panelOpen) { closePanel(); return; }
        panelOpen = true;
        const btn = document.getElementById('je-active-streams');
        applyThemeVars();
        const bottom = btn?.closest('.osdHeader, .videoOsd-appBar')
            ? btn.getBoundingClientRect().bottom
            : JE.helpers?.getHeaderBottom?.() ?? 0;
        panel.style.top = bottom > 0 ? (bottom + 2) + 'px' : '';
        if (last) renderPanel(last.sessions); else emptyPanel();
        panel.classList.add('je-as-panel-open');
        btn?.setAttribute('aria-expanded', 'true');
        leaveStep = JE.core.ui?.windowStep?.(panel, closePanel);
        focusWindow(JE, panel);
        if (escapeListener) document.removeEventListener('keydown', escapeListener);
        document.addEventListener('keydown', escapeListener = event => handleEscape(event, panel));
        if (!answeredWithin(PRESS_FRESH_MS)) void updateCounter();
    }

    /** @param goesOn What was pressed may open a page. */
    function closePanel(goesOn?: unknown): void {
        panelOpen = false;
        leaveStep?.(goesOn);
        if (escapeListener) { document.removeEventListener('keydown', escapeListener); escapeListener = null; }
        const panel = document.getElementById('je-active-streams-panel'), btn = document.getElementById('je-active-streams');
        const focused = panel?.contains(document.activeElement);
        panel?.classList.remove('je-as-panel-open');
        btn?.setAttribute('aria-expanded', 'false');
        if (focused) { pressOnce(); btn?.focus({ preventScroll: true }); }
    }

    function injectPanel(): void {
        if (document.getElementById('je-active-streams-panel')) return;
        const panel = el('div');
        panel.id = 'je-active-streams-panel';
        // It opens beside the page: the keyboard and the remote go into it, and Escape or Back closes it.
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', t('activity_section_active_streams'));
        panel.className = 'focuscontainer';
        panel.tabIndex = -1;
        panel.addEventListener('keydown', event => handleEscape(event, panel));
        const header = el('div', 'je-as-panel-header');
        const closeBtn = el('button', 'je-as-panel-close');
        closeBtn.setAttribute('aria-label', t('awards_close'));
        closeBtn.appendChild(materialIcon('close', '18px'));
        closeBtn.addEventListener('click', event => {
            event.stopPropagation();
            closePanel();
        });
        header.appendChild(el('span', 'je-as-panel-title', t('activity_section_active_streams')));
        header.appendChild(closeBtn);
        panel.appendChild(header);
        panel.appendChild(el('div', 'je-as-panel-body'));
        document.body.appendChild(panel);
        // Refresh: available to everyone who can see the panel.
        const refreshBtn = el('button', 'je-as-refresh-btn');
        refreshBtn.setAttribute('aria-label', t('common_refresh'));
        refreshBtn.title = t('common_refresh');
        refreshBtn.appendChild(materialIcon('refresh', '18px'));
        refreshBtn.addEventListener('click', event => {
            event.stopPropagation();
            refreshBtn.classList.add('je-as-refreshing');
            refreshBtn.addEventListener('animationend', () => refreshBtn.classList.remove('je-as-refreshing'), { once: true });
            void updateCounter();
        });
        header.insertBefore(refreshBtn, closeBtn);
        // The broadcast control exists only in an administrator's panel; the server also enforces it.
        if (ownerIsAdmin) injectBroadcastButton(panel);
        outsideClickListener = event => {
            const btn = document.getElementById('je-active-streams');
            const target = event.target;
            if (panelOpen && target instanceof Node && !panel.contains(target) && btn && !btn.contains(target)) closePanel(target instanceof Element && !!target.closest('a, button, [role="button"], [data-action], .card'));
        };
        document.addEventListener('click', outsideClickListener);
    }

    function getOsdHeaderContainer(): Element | null {
        const bar = document.querySelector('.videoOsd-appBar');
        if (bar) {
            const menuButtons = [...bar.querySelectorAll<HTMLElement>('[aria-controls="app-sync-play-menu"], [aria-controls="app-remote-play-menu"]')];
            const visible = menuButtons.find(element => element.offsetParent !== null) || menuButtons[0];
            return visible?.parentElement || null;
        }
        return document.querySelector('.skinHeader.osdHeader .headerRight');
    }
    // videoosd.scss hides every .headerButton in the player bar except back/cast/syncplay.
    function syncPlacementClasses(btn: Element): void {
        const inOsd = !!btn.closest('.osdHeader, .videoOsd-appBar');
        btn.classList.toggle('je-as-in-osd', inOsd);
        btn.classList.toggle('headerButton', !inOsd);
        btn.classList.toggle('headerButtonRight', !inOsd);
    }

    function tryInjectHeader(attempts = 0, injectGeneration = generation): void {
        if (injectGeneration !== generation) return; // torn down while retrying
        if (document.getElementById('je-active-streams') || attempts > 20) return;
        const headerRight = JE.isVideoPage?.() ? getOsdHeaderContainer() : (JE.helpers?.getHeaderButtonTray?.() ?? null);
        if (!headerRight) {
            setTimeout(() => tryInjectHeader(attempts + 1, injectGeneration), 500);
            return;
        }
        // The shared tray may have just restored this button after a remount.
        if (document.getElementById('je-active-streams')) return;
        const btn = createCustomElement('button', 'paper-icon-button-light');
        btn.classList.add('headerButton', 'headerButtonRight', 'paper-icon-button-light');
        btn.id = 'je-active-streams';
        btn.type = 'button';
        btn.title = t('active_streams_none');
        btn.setAttribute('aria-expanded', String(panelOpen));
        btn.dataset.headerLabel = JE.t?.('activity_section_active_streams') ?? '';
        const icon = el('i', 'material-icons je-as-icon', 'play_circle');
        icon.setAttribute('aria-hidden', 'true');
        const sup = el('span', 'je-as-sup');
        sup.setAttribute('aria-hidden', 'true');
        btn.appendChild(icon);
        btn.appendChild(sup);
        btn.addEventListener('click', event => { event.stopPropagation(); togglePanel(); });
        // On the way to it: the answer is there by the time it is pressed.
        btn.addEventListener('pointerenter', () => { if (!panelOpen && ownerCurrent() && !answeredWithin(PRESS_FRESH_MS)) void updateCounter(); });
        headerRight.insertBefore(btn, headerRight.firstChild);
        syncPlacementClasses(btn);
        injectPanel();
        // The initial read only; panel opens, refreshes and navigation drive later updates.
        void updateCounter(true);
    }

    function startObserver(): void {
        if (observer) return;
        const callback = (): void => {
            const btn = document.getElementById('je-active-streams');
            if (!btn) tryInjectHeader(0);
            else {
                syncPlacementClasses(btn);
                // Back from the player, whose own button had the news.
                if (last && btn !== drawnOn) drawCount(btn, last.sessions);
            }
        };
        if (JE.helpers?.onBodyMutation) {
            observer = JE.helpers.onBodyMutation('active-streams', callback, { outsideCards: true });
        } else {
            const native = new MutationObserver(callback);
            native.observe(document.body, { childList: true, subtree: true });
            observer = { unsubscribe: () => native.disconnect() };
        }
    }

    function initialize(): void {
        if (!JE.pluginConfig?.ActiveStreamsEnabled) return;
        // Idempotent for the same account: boot and the user-data reload may both call this.
        if (owner && ownerCurrent()) return;
        if (owner) destroy();
        if (!isVisible()) {
            console.log(`${LOG} Active Streams: skipping — not visible for this user.`);
            return;
        }
        console.log(`${LOG} Active Streams: initializing.`);
        owner = currentIdentity();
        ownerIsAdmin = isAdmin();
        injectStyles();
        startObserver();
        tryInjectHeader(0);
        // A fresh read with a navigation (hashchange, popstate, pushState), unless the last one is hardly older.
        lifecycle = JE.core.lifecycle.register('active-streams');
        window.addEventListener('je:spoiler-state-changed', followGuard);
        lifecycle.track(() => { window.removeEventListener('je:spoiler-state-changed', followGuard); });
        lifecycle.track(JE.core.navigation.onNavigate(() => {
            if (panelOpen) applyThemeVars();
            if (document.getElementById('je-active-streams') && (panelOpen || !answeredWithin(COUNT_FRESH_MS))) void updateCounter();
        }));
    }

    function destroy(): void {
        console.log(`${LOG} Active Streams: destroying.`);
        generation++;
        owner = null;
        ownerIsAdmin = false;
        observer?.unsubscribe();
        observer = null;
        if (lifecycle) { lifecycle.teardown(); lifecycle = null; }
        if (outsideClickListener) { document.removeEventListener('click', outsideClickListener); outsideClickListener = null; }
        if (escapeListener) { document.removeEventListener('keydown', escapeListener); escapeListener = null; }
        if (broadcastCollapseTimer !== null) { clearTimeout(broadcastCollapseTimer); broadcastCollapseTimer = null; }
        if (panelOpen) closePanel();
        // Two of them while the player is open: its own, and the header's, which is off the page.
        document.getElementById('je-active-streams')?.remove();
        headerButton(JE, 'je-active-streams')?.remove();
        document.getElementById('je-active-streams-panel')?.remove();
        document.getElementById('je-active-streams-styles')?.remove();
        panelOpen = false;
        broadcastFormOpen = false;
        lastUpdated = null;
        last = null;
        reading = null;
        drawnOn = null;
        cards = new Map();
    }

    /** Who may see it is the administrator's to change, for everybody, for some users or with a user's rights. */
    function follow({ words }: { words: boolean }): void {
        const wanted = !!JE.pluginConfig?.ActiveStreamsEnabled && isVisible();
        if (wanted && !words && owner && ownerCurrent() && ownerIsAdmin === isAdmin()) { forgetAnswers(); return; }
        const wasOpen = panelOpen;
        if (owner) destroy();
        if (!wanted) return;
        initialize();
        if (wasOpen) togglePanel();
    }
    /** An administrator is writing to everybody: the panel is not drawn anew under their hands. */
    const writing = (): boolean => isAdmin() && !!JE.pluginConfig?.ActiveStreamsEnabled
        && [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.je-as-broadcast-textarea, .je-as-broadcast-input')].some(field => field.value.trim());

    /**
     * The panel shows other users' sessions (admin view) and its visibility was decided
     * for the old account: tear down on every switch, re-initialize once the new account's
     * data (including its admin policy) is loaded, so a non-admin never inherits the admin panel.
     */
    function bindSession(): void {
        JE.live?.feature({
            name: 'active-streams', config: ['ActiveStreamsEnabled', 'ActiveStreamsAllUsers'], settings: ['isAdmin'], answers: true, words: true,
            busy: writing, apply: follow
        });
        // With the setting itself: where the guard was off, its code is still on the way, and with it the event.
        JE.live?.feature({ name: 'active-streams-titles', config: ['SpoilerBlurEnabled', 'SpoilerReplaceTitle', 'SpoilerAdvancedMode'], first: true, apply: followGuard });
        JE.session?.onUserChange('active-streams', destroy);
        document.addEventListener('je:user-data-loaded', event => {
            const epoch = event instanceof CustomEvent && isRecord(event.detail) ? num(event.detail.epoch) : undefined;
            // A late announcement for an account that has already been replaced is ignored.
            if (epoch !== undefined && typeof JE.session?.isCurrent === 'function' && !JE.session.isCurrent(epoch)) return;
            initialize();
        });
    }

    return { initialize, destroy, bindSession };
}
