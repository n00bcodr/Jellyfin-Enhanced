import { apiClient, mediaTagsContext, type TagRuntimeBridge } from '../host';
import { isRecord, text } from '../pipeline/dto';
import { guardWindow } from '../second-press';
import { pressOnce } from '../../../core/ui/held-key';
import { closeOnBack, holdFocus } from './dialog-focus';
import CSS from './maintainerr-item-menu.css';
import { aboutToPress } from '../../shared/about-to-press';
import { createCustomElement } from '../../shared/dom';
import { shortDate } from '../../shared/date-locale';
import { addMenuRows, leavesHeld, noteMenu, pageItemType } from '../../shared/item-menu';
import { liveFeature } from '../../shared/live-feature';
import { createMenuTurns } from '../../shared/menu-turns';
import { itemRemovalName } from './removal-name';
import { createRemovalStates } from './removal-states';

// Removal actions in Jellyfin's item menu (the ⋮ action sheet of the detail
// page and of cards), for whichever removal tool is on (Maintainerr or
// Reclaimerr, upstream da0ea773). Administrators get "Mark for removal" on an
// item the tool does not list, and "Keep" plus "Postpone removal" (Reclaimerr:
// "Change removal date") on one it does; movies, series and seasons (seasons:
// upstream 8f902bf7). With Reclaimerr and Let users request removals, anyone signed in
// gets "Request removal" instead, filed as a Reclaimerr deletion request. The
// rows call the plugin's /JellyfinEnhanced/maintainerr or /reclaimerr routes,
// whichever tool is on; the tool's address and key never reach the browser,
// and the server refuses what a user may not do regardless of what this
// module shows (upstream 481a10ee, tags/maintainerr-item-menu.js).
//
// Mark and Keep apply at once and show a toast with Undo (which runs the
// opposite call; Reclaimerr's Keep has none, and Maintainerr's puts the title
// back where it was); there is no confirm dialog, so the toast names the title,
// and of one that Jellyfin has more than once also the copy.
// Postpone opens a small chooser (a few day counts or a custom count;
// Reclaimerr also an exact day, and Mark opens the same chooser to
// schedule), closed by its close button or Escape (upstream fc9b58ea dropped
// its Reset timer and Cancel buttons). It names its title, read by the item's
// id, and opens only for the user, the page and the tool it was asked from:
// what cannot be known for sure gets no row and no window, as the next press
// in it deletes. Marking from the detail page's ⋮ also sends the version
// picked on that page (its .selectSource), so the server can tell a 4K
// copy's collection from a 1080p one's (upstream 06837783); a card's menu
// sends none. A done action tells the Leaving soon page to reload
// (je-leaving-soon-changed).
//
// The rows are appended to the sheet the way tag-item-menu.ts appends "Media
// Tags" (jellyfin-web's itemContextMenu and actionsheet are not reachable
// from a plugin): the item is captured when its ⋮ button is pressed (through
// the Media Tags row's own capture listener, which hands every press to
// `capture` here, so the page holds one pair of listeners for both), the rows
// are added once the sheet is in the document, and a row id the menu does
// not know makes the sheet simply close while the row's own click handler
// runs. Re-check this with Jellyfin's private item-menu changes (IE-1). What
// the tool has on the item is asked for as the pointer or the focus reaches the
// button, so the menu opens with the rows in it.
//
// The output js/tags/tag-item-menu.js carries this module after the Media
// Tags row (the bundle's load order is pinned, so it has no script of its own).
//
// Public surface: JE.removalMenu { inject, postpone, ROWS, act } (also
// JE.maintainerrMenu), used by the tests and the Leaving soon page.

/** The item whose menu is about to open, captured from the press that opens it. */
interface MenuContext {
    /** Normalised id. */
    itemId: string;
    /** The ⋮ button or card (focus returns there). */
    opener: HTMLElement | null;
    /** What the rows depend on, being read; null for an item without any. */
    facts: Promise<MenuFacts | null>;
    /** The page it was pressed on. */
    page: string;
    ts: number;
}

interface PickedVersion { id: string; label: string }

/** Who asks, the item's type and what the tool has on it. */
interface MenuFacts { type: string; admin: boolean; state: MaintainerrItemState }

/** The tool that removes: each has its own routes, and an action goes to the one its button was drawn for. */
export type RemovalTool = 'reclaimerr' | 'maintainerr';

/** GET maintainerr/item/{id} and every action's answer (MaintainerrItemState). */
export interface MaintainerrItemState {
    ItemId?: string;
    Marked?: boolean;
    CollectionId?: number | null;
    CollectionName?: string | null;
    DeleteAt?: number | null;
    Supported?: boolean;
    /** Of a title that Jellyfin has more than once: what the folder of this copy is called. */
    Copy?: string | null;
    /** Of a film in several versions: the one that leaves, or would when none is picked. */
    Version?: string | null;
    /** A mark's answer: why the tool, which took it, does not have the title on its list. */
    Problem?: string | null;
    /** Reclaimerr's item route: whether this user may request a removal. */
    canRequest?: boolean;
    /** A removal request that was already waiting: whose it is. */
    AlreadyRequested?: 'mine' | 'other' | null;
}

/** What the day chooser is about: the title's state, what the window calls it, and the tool it was asked from (else the one in use). */
export interface RemovalSubject extends MaintainerrItemState { Name?: string; /** The name without the copy it is. */ Title?: string; Tool?: RemovalTool }

/** A series' Sonarr copies (HD and UHD are one each), the one this item is when that can be shown, and which Reclaimerr numbered them (its copies route). */
export interface CopyInfo { copies: { id: number; name: string }[]; guess: number | null; source?: string }

/** An action's opposite, run by the toast's Undo. */
export interface UndoAction { path: string; body: Readonly<Record<string, unknown>>; doneKey: string }

export interface MaintainerrMenu {
    inject(): Promise<void>;
    /** The day chooser: postpone (or, for Reclaimerr, change the date), or with mode 'mark' schedule a removal. */
    postpone(itemId: string, state: RemovalSubject, opener: { focus(): void } | null, mode?: 'postpone' | 'mark', mediaSourceId?: string, copyInfo?: CopyInfo | null,
        chosen?: (deleteAt: number, send: () => Promise<MaintainerrItemState | null>) => void): void;
    /** Run one action against the tool its button was drawn for (else the one in use), then tell the user, with the title's `name` (and with Undo when there is an opposite). A failure names the title too when it was about a `copy` somebody chose. */
    act(path: string, body: Readonly<Record<string, unknown>>, doneKey: string, undo: UndoAction | null, tool?: RemovalTool, name?: string, copy?: string): Promise<MaintainerrItemState | null>;
    ROWS: Readonly<{ mark: string; keep: string; postpone: string; request: string }>;
}

/** A refused request: the server's reason (its {error}) as the message, the HTTP status, and its {code} when it gives no reason. */
class RequestError extends Error {
    constructor(message: string, readonly status: number | undefined, readonly code: string | null = null) {
        super(message);
    }
}
/** What someone who is no administrator reads when Reclaimerr did not take a removal request: the server tells them no more. */
const UNTOLD: Readonly<Record<string, string>> = { removal_request_failed: 'reclaimerr_request_failed', removal_request_refused: 'reclaimerr_request_refused' };

/** The menu, and the capture the item menu's click and contextmenu listener hands every press to. */
export interface MaintainerrMenuParts { menu: MaintainerrMenu; capture(e: Event): void }

export function createMaintainerrMenu(JE: TagRuntimeBridge): MaintainerrMenuParts {
    const ROWS = Object.freeze({ mark: 'je-maintainerr-mark', keep: 'je-maintainerr-keep', postpone: 'je-maintainerr-postpone', request: 'je-maintainerr-request' });
    const ROW_SELECTOR = Object.values(ROWS).map((id) => `[data-id="${id}"]`).join(', ');
    const TYPES = new Set(['Movie', 'Series', 'Season']);
    const CONTEXT_TTL_MS = 5000;
    const DAY_MS = 86400000;
    const QUICK_DAYS = [7, 14, 30, 90];
    const MAX_DAYS = 3650;
    /** Rows only the item menu (itemContextMenu.getCommands) has: a sheet without one is another menu. */
    const ITEM_ROWS = ['addtocollection', 'addtoplaylist', 'share', 'edit', 'editimages', 'editsubtitles', 'identify', 'moremediainfo', 'refresh', 'delete', 'download', 'copy-stream', 'playallfromhere', 'queueallfromhere', 'resume', 'play', 'queue', 'shuffle', 'instantmix', 'multiSelect', 'removefromcollection'];
    const ITEM_ROW_SELECTOR = ITEM_ROWS.map((id) => `[data-id="${id}"]`).join(', ');
    const LOG = '🪼 Jellyfin Enhanced [Maintainerr]:';
    const featureCtx = mediaTagsContext(JE);

    let context: MenuContext | null = null;
    let adminCheck: Promise<boolean> | null = null;
    /** What that found; undefined until it is known. */
    let admin: boolean | undefined;
    /** Closes the open day chooser. */
    let closeChooser: (() => void) | null = null;
    /** Counts what asked for a window: one that comes late does not open after a newer press. */
    let asked = 0;
    const turns = createMenuTurns();

    /** The server offers the actions (the switch and a Maintainerr or Reclaimerr address) or removal requests. */
    function enabled(): boolean {
        return JE.pluginConfig?.MaintainerrActionsAvailable === true || JE.pluginConfig?.RemovalRequestsAvailable === true;
    }

    /** Reclaimerr is the removal tool: it schedules removals for an exact day, and has its own routes. */
    function exactDates(): boolean {
        return JE.pluginConfig?.LeavingSoonProvider === 'reclaimerr';
    }

    const toolInUse = (): RemovalTool => (exactDates() ? 'reclaimerr' : 'maintainerr');

    /** Noon (local) on a calendar day (yyyy-mm-dd), as ISO 8601: the instant sent for an exact removal day. */
    function dayToIso(day: string): string | null {
        const d = new Date(`${day}T12:00:00`);
        return Number.isFinite(d.getTime()) ? d.toISOString() : null;
    }

    /** The local calendar day (yyyy-mm-dd) some days after an instant, as a date field and dayToIso read it. */
    function localDay(ms: number, days: number): string {
        const d = new Date(ms);
        d.setDate(d.getDate() + days);
        return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    /** The signed-in user is an administrator (asked once per signed-in user). */
    function isAdmin(): Promise<boolean> {
        if (adminCheck) return adminCheck;
        const check: Promise<boolean> = Promise.resolve()
            .then(() => apiClient().getCurrentUser())
            .then((user) => {
                const is = isRecord(user) && isRecord(user.Policy) && user.Policy.IsAdministrator === true;
                if (adminCheck === check) { admin = is; if (!offered()) turns.forget(); }
                return is;
            })
            .catch(() => { if (adminCheck === check) adminCheck = null; return false; });
        return adminCheck = check;
    }

    /** Whether there are rows for this person, as far as that is known: anyone signed in may ask for a removal where that is on, the rest is administrators only. */
    function offered(): boolean {
        return enabled() && (admin !== false || JE.pluginConfig?.RemovalRequestsAvailable === true);
    }

    function normalizeId(id: string): string | null {
        const clean = String(id || '').replace(/-/g, '').toLowerCase();
        return /^[0-9a-f]{32}$/.test(clean) ? clean : null;
    }

    /** The id of the item the visible detail page shows (its route's id=). */
    function detailItemId(): string | null {
        const query = (window.location.hash.split('?')[1] || window.location.search.slice(1) || '');
        const id = new URLSearchParams(query).get('id');
        return id ? normalizeId(id) : null;
    }

    async function readItem(itemId: string): Promise<unknown> {
        return await (JE.helpers?.getItemCached?.(itemId) ?? apiClient().getItem(apiClient().getCurrentUserId(), itemId));
    }

    /** The type of a detail page's item when the page does not tell it. */
    async function readType(itemId: string): Promise<string | null> {
        const item = await readItem(itemId);
        return isRecord(item) ? text(item.Type) : null;
    }

    /** What the tool has on the items; other settings or another user drop it. */
    const states = createRemovalStates(
        async (itemId) => stateOf(await request('GET', `item/${itemId}`)),
        () => `${exactDates()}|${String(JE.pluginConfig?.MaintainerrActionsAvailable)}|${String(JE.pluginConfig?.RemovalRequestsAvailable)}`);

    /** What the rows of an item's menu depend on, or null when it gets none. Asks the server at most once a minute for an item. */
    async function readFacts(itemId: string, shownType: string | null): Promise<MenuFacts | null> {
        if (!enabled() || (shownType && !TYPES.has(shownType))) return null;
        const type = shownType ?? await readType(itemId);
        if (!type || !TYPES.has(type)) return null;
        const admin = await isAdmin();
        // Anyone signed in may ask for a removal (Reclaimerr, as their linked account); the rest is administrators only.
        if (!admin && JE.pluginConfig?.RemovalRequestsAvailable !== true) return null;
        const state = await states.read(itemId);
        return state ? { type, admin, state } : null;
    }

    /** The item a ⋮ button (or, with `anywhere`, a card) is for; null for a button that names none, undefined for anything else. */
    function pressed(el: Element, anywhere: boolean): { itemId: string; type: string | null; opener: HTMLElement } | null | undefined {
        if (el.closest('.actionSheet, .dialogContainer, .je-mt-backdrop')) return undefined;
        const more = el.closest<HTMLElement>('.btnMoreCommands'), page = more?.closest('#itemDetailPage');
        if (more && page) {
            const itemId = detailItemId(), type = itemId ? pageItemType(page, itemId) : null;
            // The address can be ahead of the page: this ⋮ then still opens the menu of the title that is leaving the screen.
            const shows = more.parentElement?.querySelector<HTMLElement>('.btnPlaystate')?.dataset.id;
            return itemId && (type || !shows) ? { itemId, type, opener: more } : null;
        }
        const button = anywhere ? el : el.closest<HTMLElement>('button[data-action="menu"]');
        if (!button) return undefined;
        const card = button.closest<HTMLElement>('.card[data-id], .listItem[data-id], [data-id][data-type]');
        const itemId = card ? normalizeId(card.dataset.id || '') : null;
        if (!card || !itemId) return anywhere ? undefined : null;
        return { itemId, type: card.dataset.type || null, opener: !anywhere && button instanceof HTMLElement ? button : card };
    }

    /** Remember the item whose menu is about to open. */
    function capture(e: Event): void {
        if (leavesHeld(e, context?.opener)) context = null;
        const held = e.type !== 'click', target = e.target instanceof Element ? e.target : null;
        const press = target ? pressed(target, held) : undefined;
        if (offered() && admin === undefined) void isAdmin();
        if (offered()) turns.heard(e, press);
        // (The command only says that a right-click brings a menu, and the right-click has said whose.)
        if (press === undefined || e.type === 'command') return;
        asked++;
        if (!press) { context = null; return; }
        const facts = readFacts(press.itemId, press.type);
        facts.catch(() => { /* told where the rows are added */ });
        context = { itemId: press.itemId, opener: press.opener, facts, page: window.location.href, ts: Date.now() };
    }

    /** The pointer or the focus has reached a ⋮ button: ask now what its menu will need. */
    function approach(e: Event): void {
        if (!enabled() || !(e.target instanceof Element)) return;
        const near = pressed(e.target, false);
        if (near?.type) readFacts(near.itemId, near.type).catch(() => { /* asked again by the press */ });
    }
    liveFeature(JE, {
        // (Whether the tool can be used is something the server works out.)
        name: 'removal-menu', answers: true, enabled,
        start(undo) {
            const life = new AbortController(), { signal } = life;
            undo(() => { life.abort(); turns.forget(); });
            document.addEventListener('pointerover', approach, { capture: true, passive: true, signal });
            document.addEventListener('focusin', approach, { capture: true, signal });
            window.addEventListener('je-leaving-soon-changed', () => { states.forget(); }, { signal });
            return () => { states.forget(); };
        }
    })();

    /** The action sheet on screen (the newest visible one). */
    function activeScroller(): HTMLElement | null {
        const scrollers = document.querySelectorAll<HTMLElement>('.actionSheetScroller');
        for (let i = scrollers.length - 1; i >= 0; i--) {
            const el = scrollers[i];
            if (el && (el.offsetParent !== null || el.getClientRects().length)) return el;
        }
        return scrollers[scrollers.length - 1] || null;
    }

    /** The version (media source id) picked on the detail page whose own ⋮ opened the menu, and what the page calls it where there are several; none from a card's ⋮. */
    function pickedVersion(opener: HTMLElement | null): PickedVersion | null {
        const page = opener?.matches('.btnMoreCommands') ? opener.closest('#itemDetailPage') : null;
        const select = page?.querySelector<HTMLSelectElement>('select.selectSource');
        return select?.value ? { id: select.value, label: select.options.length > 1 ? select.selectedOptions[0]?.textContent?.trim() ?? '' : '' } : null;
    }

    const versionPart = (version: PickedVersion | null): Readonly<Record<string, string>> => (version ? { mediaSourceId: version.id } : {});

    /** A row with the native rows' markup. */
    function buildRow(scroller: HTMLElement, dataId: string, icon: string, label: string): HTMLButtonElement {
        const shared = featureCtx.peer('homeRemoval')?.buildNativeActionSheetItem;
        if (typeof shared === 'function') return shared(scroller, { dataId, icon, text: label });
        const ref = scroller.querySelector('.actionSheetMenuItem');
        const button = createCustomElement('button', 'emby-button');
        button.type = 'button';
        button.className = (ref?.getAttribute('class') || 'listItem listItem-button actionSheetMenuItem').replace(/\bselected\b/g, '').replace(/\s+/g, ' ').trim();
        button.dataset.id = dataId;
        const iconEl = document.createElement('span');
        iconEl.className = `actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons ${icon}`;
        iconEl.setAttribute('aria-hidden', 'true');
        const body = document.createElement('div');
        body.className = 'listItemBody actionsheetListItemBody';
        const textEl = document.createElement('div');
        textEl.className = 'listItemBodyText actionSheetItemText';
        textEl.textContent = label;
        body.appendChild(textEl);
        button.append(iconEl, body);
        return button;
    }

    /** One plugin request. Rejects with a RequestError whose message is the server's reason. */
    async function request(method: 'GET' | 'POST', path: string, body?: Readonly<Record<string, unknown>>, tool = toolInUse()): Promise<unknown> {
        const client = apiClient();
        try {
            return await client.ajax({
                type: method,
                // Each tool has its own routes: JellyfinEnhanced/reclaimerr/... or JellyfinEnhanced/maintainerr/... (the one that is off refuses).
                url: client.getUrl(`JellyfinEnhanced/${tool}/${path}`),
                dataType: 'json',
                ...(body ? { data: JSON.stringify(body), contentType: 'application/json' } : {}),
            });
        } catch (err: unknown) {
            const failure = isRecord(err) ? err : {};
            let reason: string | null = null, code: string | null = null;
            try {
                const answer: unknown = typeof failure.json === 'function' ? await (failure.json as () => Promise<unknown>)() : null;
                if (isRecord(answer)) { reason = text(answer.error); code = text(answer.code); }
            } catch { /* no body */ }
            const status = typeof failure.status === 'number' ? failure.status : undefined;
            const message = reason || (status ? `HTTP ${status}` : String(text(failure.message) ?? err));
            throw new RequestError(message, status, code);
        }
    }

    function stateOf(value: unknown): MaintainerrItemState | null {
        return isRecord(value) ? value : null;
    }

    /** A series' copies as Reclaimerr's copies route answers them ({copies:[{id,name,path}], guess}), or null. */
    function copiesOf(value: unknown): CopyInfo | null {
        if (!isRecord(value) || !Array.isArray(value.copies)) return null;
        const copies = value.copies.flatMap((c: unknown) => isRecord(c) && typeof c.id === 'number' && typeof c.name === 'string' ? [{ id: c.id, name: c.name }] : []);
        const source = text(value.source);
        return { copies, guess: typeof value.guess === 'number' ? value.guess : null, ...(source ? { source } : {}) };
    }

    /** Local calendar days from now to a delete time (a DST day is not 24 hours). */
    function daysLeft(deleteAt: number | null | undefined): number | null {
        if (typeof deleteAt !== 'number' || !Number.isFinite(deleteAt)) return null;
        const day = (ms: number): number => { const d = new Date(ms); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS); };
        return day(deleteAt) - day(Date.now());
    }

    /** What a toast says was done: the message, with the days left when the server knows them, and under it the title it was done to. */
    function done(key: string, state: MaintainerrItemState | null, name: string): string {
        const days = daysLeft(state?.DeleteAt);
        return about(days === null ? JE.t(key) : JE.t(`${key}_days`, { days }), name);
    }

    /** A toast's message, and under it the title it is about. */
    function about(message: string, name: string): string {
        return name ? `<span>${JE.escapeHtml(message)}<br><bdi>${JE.escapeHtml(name)}</bdi></span>` : JE.escapeHtml(message);
    }

    /** Run one action, then tell the user (with Undo when there is an opposite). */
    async function act(path: string, body: Readonly<Record<string, unknown>>, doneKey: string, undo: UndoAction | null, tool = toolInUse(), name = '', copy = ''): Promise<MaintainerrItemState | null> {
        const subject = [name, copy].filter(Boolean).join(' · ');
        const failed = (err: unknown): void => { tellFailed(err, copy && subject); };
        const lease = JE.session?.createLease?.();
        try {
            const state = stateOf(await request('POST', path, body, tool));
            const itemId = text(body.itemId);
            // Another user signed in meanwhile: their screen gets no toast about this one's action.
            if (lease && !lease.isCurrent()) return state;
            // A removal request that is already waiting: say whose it is, nothing was filed again.
            const waiting = state?.AlreadyRequested;
            if (waiting) { JE.toast?.(JE.escapeHtml(JE.t(waiting === 'mine' ? 'maintainerr_already_requested_mine' : 'maintainerr_already_requested'))); return state; }
            if (state?.Problem) { if (itemId) states.put(itemId, state); failed(new Error(state.Problem)); return null; }
            // Maintainerr says only now which version of a film it is that leaves.
            const marked = path === 'mark' && state?.Version && !name.split(' · ').includes(state.Version) ? state.Version : '';
            // Anything showing what is leaving (the Leaving soon page) reloads.
            try { window.dispatchEvent(new CustomEvent('je-leaving-soon-changed')); } catch { /* no event support */ }
            // A request's answer does not say whether another may follow: that is asked again.
            if (itemId) states.put(itemId, path === 'request' ? null : state);
            JE.toast?.(done(doneKey, state, [subject, marked].filter(Boolean).join(' · ')), undefined, undo ? {
                action: {
                    label: JE.t('maintainerr_undo'),
                    onClick: () => { if (!lease || lease.isCurrent()) void act(undo.path, undo.path === 'mark' ? { ...undo.body, undo: true } : undo.body, undo.doneKey, null, tool, name, copy); },
                },
            } : undefined);
            return state;
        } catch (err: unknown) {
            console.warn(LOG, path, 'failed:', err);
            states.forget();
            if (lease && !lease.isCurrent()) return null;
            const untold = err instanceof RequestError && err.code ? UNTOLD[err.code] : undefined;
            if (untold) JE.toast?.(JE.escapeHtml(JE.t(untold)), 6000, { failed: true });
            else failed(err);
            return null;
        }
    }

    /** Says that something did not happen, and why. */
    function tellFailed(err: unknown, name = ''): void {
        const error = err instanceof Error ? err.message : isRecord(err) && typeof err.status === 'number' ? `HTTP ${err.status}` : '';
        JE.toast?.(about(JE.t('maintainerr_failed', { error }), name), 6000, { failed: true });
    }

    /** Dark text on a light accent (a pale theme colour made white text unreadable), white on a dark one. */
    function onAccent(accent: string): string | null {
        const probe = document.createElement('span');
        probe.style.color = accent;
        document.body.appendChild(probe);
        const rgb = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g)?.map(Number);
        probe.remove();
        if (!rgb || rgb.length < 3) return null;
        const [r = 0, g = 0, b = 0] = rgb;
        return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.55 ? '#10151a' : '#fff';
    }

    /**
     * The day chooser: a few day counts or a custom count; with Reclaimerr also an exact day, and with mode 'mark' it
     * schedules a removal (Reclaimerr: the same chooser, with a date). The tool's logo, the title it is about, the day it leaves now, and a
     * preview of the day a choice sets; no footer (upstream fc9b58ea): the close button or Escape closes it. A series or
     * season kept in several Sonarr copies (`copyInfo`) also gets a choice of which copy a mark removes (upstream 253bdf78).
     * `chosen`: who shows the new day before it is sent.
     */
    function postpone(itemId: string, state: RemovalSubject, opener: { focus(): void } | null, mode: 'postpone' | 'mark' = 'postpone', mediaSourceId?: string, copyInfo: CopyInfo | null = null,
        chosen: (deleteAt: number, send: () => Promise<MaintainerrItemState | null>) => void = (_, send) => { void send(); }): void {
        closeChooser?.();
        asked++;
        JE.core.ui?.injectCss?.('je-maintainerr-menu', CSS);
        const backdrop = document.createElement('div');
        backdrop.className = 'je-mt-backdrop';
        backdrop.id = 'je-mt-dialog';
        const dialog = document.createElement('div');
        dialog.className = 'je-mt-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.tabIndex = -1;
        dialog.setAttribute('aria-labelledby', 'je-mt-title');
        const days = daysLeft(state.DeleteAt);
        // The tool this acts on (Reclaimerr or Maintainerr): its logo, and where the choice goes even when the other one is in use by then.
        const tool = state.Tool ?? toolInUse(), exact = tool === 'reclaimerr';
        dialog.innerHTML = '<div class="je-mt-head"><h2 id="je-mt-title" class="je-mt-title"><img class="je-mt-logo" alt="" width="34" height="34" /><span class="je-mt-titles"><span class="je-mt-titletext"></span> <span class="je-mt-name" dir="auto"></span></span></h2>'
            + '<button type="button" class="je-mt-x" aria-label="' + JE.escapeHtml(JE.t('awards_close')) + '"><i class="material-icons" aria-hidden="true">close</i></button></div>'
            + (mode === 'mark' && (copyInfo?.copies.length ?? 0) > 1 ? '<div class="je-mt-section"><label class="je-mt-copylabel"><span class="je-mt-copytext"></span><select class="je-mt-copy"></select></label></div>' : '')
            + '<div class="je-mt-current"><i class="material-icons" aria-hidden="true">event</i><div><p class="je-mt-hint"></p><div class="je-mt-when"></div></div></div>'
            + '<div class="je-mt-section"><div class="je-mt-quick"></div></div>'
            + `<div class="je-mt-section"><div class="je-mt-custom"><label><span class="je-mt-label"></span><input type="number" min="1" max="${MAX_DAYS}" step="1" inputmode="numeric" class="je-mt-input" /></label><button type="button" class="je-mt-button je-mt-primary je-mt-apply"></button></div></div>`
            + (exact ? '<div class="je-mt-section"><div class="je-mt-custom"><label><span class="je-mt-datelabel"></span><input type="date" class="je-mt-date" /></label><button type="button" class="je-mt-button je-mt-primary je-mt-applydate"></button></div></div>' : '')
            + '<div class="je-mt-preview" aria-live="polite"></div>';
        const setText = (selector: string, value: string): void => { const el = dialog.querySelector(selector); if (el) el.textContent = value; };
        const logo = dialog.querySelector<HTMLImageElement>('.je-mt-logo');
        if (logo) {
            try { logo.src = JE.cdn.url('selfhst', `svg/${tool}.svg`); logo.title = exact ? 'Reclaimerr' : 'Maintainerr'; } catch { logo.remove(); }
        }
        // Reclaimerr takes any future day, earlier or later, so it is a date change; Maintainerr only moves a removal later.
        setText('.je-mt-titletext', JE.t(mode === 'mark' ? 'reclaimerr_schedule_title' : (exact ? 'reclaimerr_change_date' : 'maintainerr_postpone_title')));
        let name = state.Name;
        if (name) setText('.je-mt-name', name);
        else dialog.querySelector('.je-mt-name')?.remove();
        // The Leaving Soon page knows the title. Which copy of it this is, the server says.
        if (name && state.Supported === undefined) {
            states.read(itemId).then((known) => {
                name = [state.Name, known?.Version, known?.Copy].filter(Boolean).join(' · ');
                setText('.je-mt-name', name);
            }).catch((err: unknown) => { console.warn(LOG, 'could not read which copy it is:', err); });
        }
        setText('.je-mt-datelabel', JE.t('reclaimerr_pick_date'));
        setText('.je-mt-applydate', JE.t('reclaimerr_apply_date'));
        if (days === null) dialog.querySelector('.je-mt-hint')?.remove();
        else setText('.je-mt-hint', JE.t('maintainerr_postpone_hint', { days }));
        setText('.je-mt-label', JE.t('maintainerr_postpone_days_label'));
        setText('.je-mt-apply', JE.t('maintainerr_postpone_apply'));
        try {
            const accent = JE.themer?.getThemeVariables?.()?.primaryAccent;
            if (accent) {
                dialog.style.setProperty('--je-mt-accent', accent);
                const text = onAccent(accent);
                if (text) dialog.style.setProperty('--je-mt-on-accent', text);
            }
        } catch { /* default accent */ }
        // Which Sonarr copy a series or season is removed from (HD and UHD are separate copies); the item's own is preselected when known.
        const copySelect = dialog.querySelector<HTMLSelectElement>('.je-mt-copy');
        if (copySelect && copyInfo) {
            setText('.je-mt-copytext', JE.t('reclaimerr_copy_label'));
            const add = (value: string, label: string): void => { const o = document.createElement('option'); o.value = value; o.textContent = label; copySelect.appendChild(o); };
            if (copyInfo.guess == null) add('', JE.t('reclaimerr_copy_choose'));
            for (const c of copyInfo.copies) add(String(c.id), c.name);
            add('all', JE.t('reclaimerr_copy_all'));
            copySelect.value = copyInfo.guess == null ? '' : String(copyInfo.guess);
            // The window was opened from one copy's menu: once another one is chosen, it is about that one.
            copySelect.addEventListener('change', () => { setText('.je-mt-name', chosenCopy() ? [state.Title, chosenCopy()].filter(Boolean).join(' · ') : name ?? ''); });
        }
        /** What the list calls the copy that is chosen, or all of them: that is what is sent, and what the messages name in place of `state`'s own copy. */
        const chosenCopy = (): string => (copySelect?.value ? copySelect.selectedOptions[0]?.textContent ?? '' : '');
        /** What a mark sends for the chosen copy: nothing without a choice to make. */
        const copyPart = (): Record<string, unknown> => (!copySelect ? {} : copySelect.value === 'all' ? { allCopies: true } : { copyIds: [Number(copySelect.value)], ...(copyInfo?.source ? { source: copyInfo.source } : {}) });
        /** A mark needs a copy chosen when there is a choice. */
        const copyMissing = (): boolean => { if (copySelect && copySelect.value === '') { copySelect.focus(); return true; } return false; };
        const quick = dialog.querySelector<HTMLElement>('.je-mt-quick');
        const input = dialog.querySelector<HTMLInputElement>('.je-mt-input');
        const dayOf = (ms: number): string => shortDate(new Date(ms));
        // The day it leaves now, or today for a removal not yet scheduled: what a day count is added to.
        const known = typeof state.DeleteAt === 'number' && Number.isFinite(state.DeleteAt);
        const base = known ? state.DeleteAt as number : Date.now();
        const whenEl = dialog.querySelector('.je-mt-when');
        if (whenEl) { if (known) whenEl.textContent = dayOf(base); else whenEl.remove(); }
        let armed = false;
        const previewEl = dialog.querySelector<HTMLElement>('.je-mt-preview');
        /** Show the day an action would set, or nothing. */
        const preview = (ms: number | null): void => { if (previewEl) previewEl.textContent = ms === null ? '' : JE.t('reclaimerr_new_date', { date: dayOf(ms) }); };
        const releaseFocus = holdFocus(backdrop, dialog, () => Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select')), JE.core.ui, () => close());
        const onKey = (e: KeyboardEvent): void => { closeOnBack(e, close, JE.core.ui); };
        const closing = guardWindow(backdrop);
        const close = (): void => {
            closing();
            releaseFocus();
            backdrop.remove();
            document.removeEventListener('keydown', onKey, true);
            window.removeEventListener('hashchange', close);
            closeChooser = null;
            pressOnce();
            try { opener?.focus?.(); } catch { /* gone */ }
        };
        const markUndo: UndoAction = { path: 'unmark', body: { itemId }, doneKey: 'maintainerr_kept' };
        const version = mediaSourceId ? { mediaSourceId } : {};
        const mark = (body: Readonly<Record<string, unknown>>): void => {
            const copy = chosenCopy();
            void act('mark', { itemId, ...body, ...version, ...copyPart() }, 'maintainerr_marked', markUndo, tool, copy ? state.Title : name, copy);
        };
        const run = (count: number | null): void => {
            if (mode === 'mark' && copyMissing()) return;
            close();
            if (mode === 'mark') { mark(exact ? { date: new Date(Date.now() + (count ?? 30) * DAY_MS).toISOString() } : {}); return; }
            if (count === null) void act('postpone', { itemId }, 'maintainerr_reset', null, tool, name);
            else chosen(base + count * DAY_MS, () => act('postpone', { itemId, days: count }, 'maintainerr_postponed', null, tool, name));
        };
        const runDate = (day: string): void => {
            const iso = dayToIso(day);
            if (!iso) return;
            if (mode === 'mark' && copyMissing()) return;
            close();
            if (mode === 'mark') mark({ date: iso });
            else chosen(new Date(iso).getTime(), () => act('postpone', { itemId, date: iso }, 'maintainerr_postponed', null, tool, name));
        };
        for (const count of QUICK_DAYS) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'je-mt-button je-mt-day';
            b.textContent = JE.t('maintainerr_postpone_plus_days', { days: count });
            b.addEventListener('click', () => run(count));
            b.addEventListener('mouseenter', () => preview(base + count * DAY_MS));
            b.addEventListener('mouseleave', () => preview(null));
            // Keyboard focus previews too, but not the focus the dialog gives the first button when it opens.
            b.addEventListener('focus', () => { if (armed) preview(base + count * DAY_MS); });
            b.addEventListener('blur', () => preview(null));
            quick?.appendChild(b);
        }
        const apply = (): void => {
            if (!input) return;
            const n = Math.floor(Number(input.value));
            if (!Number.isFinite(n) || n < 1 || n > MAX_DAYS) { input.focus(); input.select?.(); return; }
            run(n);
        };
        dialog.querySelector('.je-mt-apply')?.addEventListener('click', apply);
        input?.addEventListener('input', () => { const n = Math.floor(Number(input.value)); preview(Number.isFinite(n) && n >= 1 && n <= MAX_DAYS ? base + n * DAY_MS : null); });
        input?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
        const dateInput = dialog.querySelector<HTMLInputElement>('.je-mt-date');
        if (dateInput) {
            // Reclaimerr moves a cleanup candidate only later than its deadline; a scheduled deletion (negative id) either way.
            dateInput.min = localDay((state.CollectionId ?? 0) > 0 && state.DeleteAt ? Math.max(Date.now(), state.DeleteAt) : Date.now(), 1);
            const intended = localDay(Date.now(), mode === 'mark' || days === null ? 30 : days);
            dateInput.value = intended > dateInput.min ? intended : dateInput.min;
            dialog.querySelector('.je-mt-applydate')?.addEventListener('click', () => {
                if (!dateInput.value) dateInput.focus();
                else if (dateInput.reportValidity()) runDate(dateInput.value);
            });
            dateInput.addEventListener('input', () => { const iso = dayToIso(dateInput.value); preview(iso ? new Date(iso).getTime() : null); });
        }
        dialog.querySelector('.je-mt-x')?.addEventListener('click', close);
        backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('hashchange', close);
        closeChooser = close;
        backdrop.appendChild(dialog);
        document.body.appendChild(backdrop);
        const first = quick?.firstElementChild;
        if (first instanceof HTMLElement) first.focus();
        setTimeout(() => { armed = true; }, 0);
    }

    /** Add the rows to the open item menu for the captured item (or drop stale ones a reused sheet still holds). */
    async function inject(): Promise<void> {
        const scroller = activeScroller();
        if (!scroller) return;
        noteMenu(scroller);
        const existing = Array.from(scroller.querySelectorAll<HTMLElement>(ROW_SELECTOR));
        // The menu of several chosen items: the long press on the first of them began the choosing, it opened no menu of its own.
        if (scroller.querySelector('[data-id="selectall"]')) context = null;
        const menu = !!scroller.querySelector(ITEM_ROW_SELECTOR), sure = !menu || turns.came(scroller, context?.itemId);
        // Not the menu of the title pressed last: that one's can still come, unless nobody can tell them apart.
        if (!sure && !(context && turns.waits(context.itemId))) context = null;
        const ctx = sure ? context : null;
        if (!menu || !ctx || Date.now() - ctx.ts > CONTEXT_TTL_MS) {
            // (The rows of this menu's own title stay: adding them changes the menu, and it is looked at again while another one may come.)
            for (const row of existing) if (ctx ? row.dataset.jeItemId !== ctx.itemId : !menu || !sure) row.remove();
            return;
        }
        if (existing.some((row) => row.dataset.jeItemId === ctx.itemId)) return;
        for (const row of existing) row.remove();
        // One ⋮ press, one item menu: a later sheet never gets rows for this item.
        context = null;
        const lease = JE.session?.createLease?.(), tool = toolInUse();
        // Jellyfin can open a late menu over the page of another title: it is not what is on the screen.
        const left = (): boolean => ctx.page !== window.location.href;
        if (left()) return;
        let facts: MenuFacts | null = null;
        try {
            facts = await ctx.facts;
        } catch (err: unknown) {
            // 404: the actions are off on the server (or it does not know the item); no rows.
            if (!(err instanceof RequestError && err.status === 404)) console.warn(LOG, 'could not read the item state:', err);
            return;
        }
        if ((lease && !lease.isCurrent()) || tool !== toolInUse() || left()) return;
        if (!facts || !facts.state.Supported || !scroller.isConnected || scroller.querySelector(ROW_SELECTOR)) return;
        const { type, admin, state: current } = facts;
        const itemId = ctx.itemId;
        const opener = ctx.opener;
        const rows: HTMLButtonElement[] = [];
        const exact = tool === 'reclaimerr';
        /** A press on a row, once Jellyfin has closed the menu; nothing when somebody else is signed in by then. */
        const onPress = (row: HTMLElement, press: () => void): void => {
            row.addEventListener('click', () => { setTimeout(() => { if (!lease || lease.isCurrent()) press(); }, 0); });
        };
        // What the window and the messages call the title. The item with the id that is sent says it, not the page.
        let title: Promise<string> | null = null;
        const readTitle = (): Promise<string> => title ??= readItem(itemId).then((item) => {
            const name = itemRemovalName(item);
            if (!name) throw new Error('');
            return name;
        }).catch((err: unknown) => { title = null; throw err; });
        const readName = async (version?: PickedVersion | null): Promise<string> => [await readTitle(), version?.label || current.Version, current.Copy].filter(Boolean).join(' · ');
        /** Reads the name as soon as somebody is about to press the row. */
        const soon = (row: HTMLElement, more?: () => void): void => { aboutToPress(row, () => { readName().catch(() => { /* told by the press */ }); more?.(); }); };
        /** What a row does at once: nothing to a title that cannot be named. */
        const actNow = async (path: string, version: PickedVersion | null, doneKey: string, undo: UndoAction | null): Promise<void> => {
            const mine = (): boolean => !lease || lease.isCurrent();
            try {
                const name = await readName(version);
                if (mine()) void act(path, { itemId, ...versionPart(version) }, doneKey, undo, tool, name);
            } catch (err: unknown) {
                console.warn(LOG, 'could not read what it is about:', err);
                if (mine()) tellFailed(err);
            }
        };
        /** Opens the day chooser with what it needs from the server, unless something else has the screen by the time that is here. */
        const choose = async (mode: 'mark' | 'postpone', picked: PickedVersion | null, copies: () => Promise<CopyInfo | null>): Promise<void> => {
            const turn = ++asked, page = window.location.href;
            const here = (): boolean => turn === asked && page === window.location.href && tool === toolInUse() && (!lease || lease.isCurrent());
            try {
                const [Name, Title, copyInfo] = await Promise.all([readName(picked), readTitle(), copies()]);
                if (here()) postpone(itemId, { ...current, Name, Title, Tool: tool }, opener, mode, picked?.id, copyInfo);
            } catch (err: unknown) {
                console.warn(LOG, 'could not read what the window is about:', err);
                if (here()) tellFailed(err);
            }
        };
        const none = (): Promise<null> => Promise.resolve(null);
        if (!admin) {
            if (current.Marked || current.canRequest !== true) return;
            const ask = buildRow(scroller, ROWS.request, 'delete_sweep', JE.t('reclaimerr_request'));
            soon(ask);
            onPress(ask, () => { void actNow('request', null, 'reclaimerr_requested', null); });
            rows.push(ask);
        } else if (current.Marked) {
            const keep = buildRow(scroller, ROWS.keep, 'restore', JE.t('maintainerr_keep'));
            // Reclaimerr's Keep cannot be undone by marking again (a candidate stays protected, a schedule would restart at 30 days): no Undo.
            soon(keep);
            onPress(keep, () => { void actNow('unmark', null, 'maintainerr_kept', exact ? null : { path: 'mark', body: { itemId }, doneKey: 'maintainerr_marked' }); });
            const later = buildRow(scroller, ROWS.postpone, exact ? 'event' : 'more_time', JE.t(exact ? 'reclaimerr_change_date' : 'maintainerr_postpone'));
            soon(later);
            onPress(later, () => { void choose('postpone', null, none); });
            rows.push(keep, later);
        } else {
            const mark = buildRow(scroller, ROWS.mark, 'auto_delete', JE.t('maintainerr_mark'));
            // A series or season kept in several Sonarr copies (HD and UHD): the dialog asks which to remove.
            let copies: Promise<CopyInfo | null> | null = null;
            const readCopies = (): Promise<CopyInfo | null> => copies ??= request('GET', `item/${itemId}/copies`, undefined, tool).then(copiesOf, (err: unknown) => {
                console.warn(LOG, 'could not read the copies:', err);
                copies = null; // the press asks again
                return null;
            });
            const hasCopies = exact && (type === 'Series' || type === 'Season');
            soon(mark, () => { if (hasCopies) void readCopies(); });
            onPress(mark, () => {
                const version = pickedVersion(opener);
                // Reclaimerr schedules for an exact day: choose it (30 days is only the default).
                if (exact) void choose('mark', version, hasCopies ? readCopies : none);
                else void actNow('mark', version, 'maintainerr_marked', { path: 'unmark', body: { itemId }, doneKey: 'maintainerr_kept' });
            });
            rows.push(mark);
        }
        for (const row of rows) row.dataset.jeItemId = itemId;
        addMenuRows(scroller, rows, scroller.querySelector('[data-id="je-media-tags"], [data-id="share"]'));
    }

    let scheduled = false;
    const SHEET_SELECTOR = '.actionSheet, .actionSheetScroller, .dialogContainer';
    /** Whether a mutation batch opened or changed an action sheet. */
    function touchesSheet(mutations: MutationRecord[]): boolean {
        for (const m of mutations) {
            if (m.target instanceof Element && m.target.closest(SHEET_SELECTOR)) return true;
            for (const node of m.addedNodes) {
                if (node instanceof Element && (node.matches(SHEET_SELECTOR) || node.querySelector(SHEET_SELECTOR))) return true;
            }
        }
        return false;
    }

    JE.core.dom?.onBodyMutation?.('maintainerr-item-menu', (mutations) => {
        if (scheduled || (!context && !turns.waits()) || !touchesSheet(mutations)) return;
        scheduled = true;
        requestAnimationFrame(() => {
            scheduled = false;
            inject().catch((err) => console.warn(LOG, 'could not add the Maintainerr rows to the item menu:', err));
        });
    }, { priority: 1, outsideCards: true });
    JE.session?.onUserChange?.('maintainerr-item-menu', () => { closeChooser?.(); context = null; turns.forget(); adminCheck = null; admin = undefined; states.forget(); });

    // The removal actions are not specific to one tool: JE.removalMenu is the name to use, JE.maintainerrMenu the earlier one.
    const menu: MaintainerrMenu = { inject, postpone, act, ROWS };
    JE.removalMenu = menu;
    JE.maintainerrMenu = menu;
    return { menu, capture };
}
