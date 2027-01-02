/**
 * @file Subtitle sync: the dialog's markup and what it shows (the sync point, the offset, the hint, the
 * lines and the search). Every value is written through textContent.
 */
import { pressOnce } from '../../../core/ui/held-key';
import { filterLines, formatTime, lineIndexAt, roundOffset, searchKey, type SubtitleLine } from './lines';
import type { LookupState } from './track';
import { syncSupport, type Renderer, type SubtitleWatch } from './watch';

export const OVERLAY_ID = 'je-subtitle-sync';

/** One open dialog. */
export interface DialogState extends LookupState {
    src: string;
    /** The watch's generation when the dialog opened. */
    generationAtOpen: number;
    returnFocus: Element | null;
    overlay: HTMLElement;
    lines: SubtitleLine[] | null;
    rows: Map<number, HTMLElement>;
    searchTimer: number | undefined;
    /** Whether the hint currently says choosing a line syncs it. */
    supportShown: boolean;
    /** What drew the subtitles when the lines were checked. */
    renderer: Renderer | null;
    /** Film frame rate for a track eligible for cadence correction. */
    filmFps: number | null;
    /** Factor already applied to the track and to the listed lines. */
    cadenceFactor: number;
    /** Whether the lines were looked up again after the surface changed during a load. */
    relooked?: boolean;
}
export type Translate = (key: string, fallback: string, params?: Record<string, string | number>) => string;

/*
 * tabindex="0" on the window, though Tab never stops there (dialog.ts): at the next movement of the pointer jellyfin-web's
 * player takes the focus from an element with "-1". Its class `focusable` would do too, but then a TV that focuses what the
 * pointer passes takes the focus from the search box when the pointer crosses the title.
 */
const OVERLAY_MARKUP = `
            <div class="je-subsync-dialog" role="dialog" aria-modal="true" aria-labelledby="je-subsync-title" tabindex="0">
                <div class="je-subsync-head">
                    <div class="je-subsync-titles">
                        <h2 class="je-subsync-title" id="je-subsync-title"></h2>
                        <div class="je-subsync-track"></div>
                    </div>
                    <button type="button" class="je-subsync-icon-btn je-subsync-close"><span class="material-icons close" aria-hidden="true"></span></button>
                </div>
                <div class="je-subsync-meta">
                    <span class="je-subsync-anchor"></span>
                    <span class="je-subsync-offset"></span>
                    <button type="button" class="je-subsync-reset" hidden></button>
                </div>
                <div class="je-subsync-search"><input type="search" class="je-subsync-input" autocomplete="off" spellcheck="false" enterkeyhint="search"></div>
                <div class="je-subsync-hint"></div>
                <div class="je-subsync-status" role="status" aria-live="polite"></div>
                <ul class="je-subsync-list"></ul>
                <div class="je-subsync-foot" aria-live="polite"></div>
            </div>`;

/** The dialog's own elements; the markup above always has them. */
export function part(state: { overlay: HTMLElement }, selector: string): HTMLElement {
    const el = state.overlay.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`Subtitle sync dialog lost ${selector}`);
    return el;
}
export const searchInput = (state: { overlay: HTMLElement }): HTMLInputElement | null => state.overlay.querySelector<HTMLInputElement>('.je-subsync-input');

/** Gives the focus to the window itself: a TV and a phone open their keyboard for the search box, and OK on Close would close it. */
export function focusWindow(state: { overlay: HTMLElement }): void {
    pressOnce();
    part(state, '.je-subsync-dialog').focus({ preventScroll: true });
}

/**
 * Changes what the dialog shows. When the element that has the focus goes with it (a pressed button, a line, a line the search
 * hides), the window takes the focus: with none in the dialog, the next key would reach the player behind it.
 */
export function change(state: { overlay: HTMLElement }, make: () => void): void {
    const inside = state.overlay.contains(document.activeElement);
    make();
    const left = document.activeElement;
    if (inside && (!state.overlay.contains(left) || left?.closest('[hidden]'))) focusWindow(state);
}

export function createView(watch: SubtitleWatch, tr: Translate) {
    /** Formats an offset the way jellyfin-web's sync control shows it, with a sign: "+1.5 s". */
    function formatOffset(seconds: number): string {
        const v = roundOffset(seconds);
        return tr('subtitle_sync_seconds', '{value} s', { value: (v > 0 ? '+' : '') + v.toFixed(1) });
    }

    /** Builds the dialog's static markup. Every value is set through textContent afterwards. */
    function buildOverlay(): HTMLElement {
        const overlay = document.createElement('div');
        overlay.id = OVERLAY_ID;
        overlay.setAttribute('data-je-own-keys', '');
        overlay.innerHTML = OVERLAY_MARKUP;
        part({ overlay }, '.je-subsync-title').textContent = tr('subtitle_sync_title', 'Sync subtitles');
        const close = part({ overlay }, '.je-subsync-close');
        close.title = tr('subtitle_sync_close', 'Close');
        close.setAttribute('aria-label', close.title);
        const input = searchInput({ overlay });
        if (input) {
            input.placeholder = tr('subtitle_sync_placeholder', 'Search the subtitles');
            input.setAttribute('aria-label', input.placeholder);
        }
        return overlay;
    }

    /** Shows a message above the list; `action` adds a button after it. */
    function setStatus(state: DialogState, text: string, kind?: 'info' | 'error', action?: { label: string; run: () => void }): void {
        const box = part(state, '.je-subsync-status');
        box.replaceChildren();
        box.dataset.kind = kind || 'info';
        if (!text) return;
        box.append(document.createTextNode(text));
        if (action) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'je-subsync-reset';
            btn.textContent = action.label;
            btn.addEventListener('click', action.run);
            box.append(btn);
        }
    }

    /**
     * Refreshes the sync point, offset, hint and each line's time from the player's current offset
     * (jellyfin-web owns it; it is read again on every refresh).
     */
    function refreshMeta(state: DialogState): void {
        const offset = watch.effectiveOffset(state.video, state.lines);
        const o = offset === null ? 0 : offset;
        part(state, '.je-subsync-anchor').textContent = tr('subtitle_sync_sync_point', 'Heard at {time}', { time: formatTime(state.anchor) });
        const support = syncSupport(state.video);
        // Only with a track listed that the offset moves: without one the slider may still hold an earlier
        // track's value, and burned-in subtitles don't move with it.
        const showOffset = offset !== null && !!(state.lines && state.lines.length) && support.ok;
        part(state, '.je-subsync-offset').textContent = showOffset ? tr('subtitle_sync_offset', 'Offset {offset}', { offset: formatOffset(o) }) : '';
        const reset = part(state, '.je-subsync-meta .je-subsync-reset');
        reset.hidden = !showOffset || (roundOffset(o) === 0 && state.cadenceFactor === 1);
        reset.textContent = state.cadenceFactor === 1 ? tr('subtitle_sync_reset', 'Reset offset')
            : tr('subtitle_sync_reset_cadence', 'Reset subtitle sync');
        state.supportShown = support.ok;
        const hint = part(state, '.je-subsync-hint');
        if (!state.lines || !state.lines.length) {
            hint.textContent = '';
        } else if (support.ok) {
            hint.textContent = tr('subtitle_sync_hint', 'Choose the line you just heard to sync the subtitles to it. The arrow button jumps to a line.');
        } else if (support.reason === 'burned') {
            hint.textContent = tr('subtitle_sync_hint_burned', 'These subtitles are part of the video picture, so they can\'t be shifted. Choosing a line jumps to it.');
        } else {
            hint.textContent = tr('subtitle_sync_hint_unavailable', 'This player can\'t shift subtitles. Choosing a line jumps to it.');
        }
        if (state.lines) {
            const currentIndex = lineIndexAt(state.lines, state.anchor, o);
            for (const [index, row] of state.rows) {
                const time = row.querySelector('.je-subsync-time');
                if (time) time.textContent = formatTime((state.lines[index]?.start ?? 0) - o);
                row.classList.toggle('is-current', index === currentIndex);
            }
        }
    }

    /**
     * Hides the rows the search does not match and updates the count; with an empty search it scrolls to
     * the line showing at the sync point.
     */
    function applyFilter(state: DialogState): void {
        if (!state.lines) return;
        const query = searchInput(state)?.value ?? '';
        const matches = filterLines(state.lines, query);
        const shown = new Set(matches.map(line => line.index));
        for (const [index, row] of state.rows) row.hidden = !shown.has(index);
        const list = part(state, '.je-subsync-list');
        let empty = list.querySelector('.je-subsync-empty');
        if (!matches.length && state.lines.length) {
            if (!empty) {
                empty = document.createElement('li');
                empty.className = 'je-subsync-empty';
                list.append(empty);
            }
            empty.textContent = tr('subtitle_sync_no_match', 'No lines match your search.');
        } else if (empty) {
            empty.remove();
        }
        part(state, '.je-subsync-foot').textContent = tr('subtitle_sync_count', '{shown} of {total} lines', { shown: matches.length, total: state.lines.length });
        if (!searchKey(query)) {
            list.querySelector('.je-subsync-row.is-current')?.scrollIntoView({ block: 'center' });
        } else {
            list.scrollTop = 0;
        }
    }

    /** Renders every line once; searching only hides rows. */
    function renderLines(state: DialogState): void {
        const fragment = document.createDocumentFragment();
        state.rows = new Map();
        const jumpLabel = tr('subtitle_sync_jump', 'Go to this line');
        for (const line of state.lines || []) {
            const row = document.createElement('li');
            row.className = 'je-subsync-row';
            row.dataset.index = String(line.index);
            const main = document.createElement('button');
            main.type = 'button';
            main.className = 'je-subsync-line';
            const time = document.createElement('span');
            time.className = 'je-subsync-time';
            const text = document.createElement('span');
            text.className = 'je-subsync-text';
            text.textContent = line.text;
            main.append(time, text);
            const jump = document.createElement('button');
            jump.type = 'button';
            jump.className = 'je-subsync-icon-btn je-subsync-jump';
            jump.title = jumpLabel;
            jump.setAttribute('aria-label', jumpLabel);
            jump.innerHTML = '<span class="material-icons redo" aria-hidden="true"></span>';
            row.append(main, jump);
            fragment.append(row);
            state.rows.set(line.index, row);
        }
        part(state, '.je-subsync-list').replaceChildren(fragment);
        refreshMeta(state);
        applyFilter(state);
    }

    /**
     * Moves focus up or down through the dialog: Close, "Reset offset", the search box, the button of a message, the
     * visible lines. From the window itself it goes on as from the search box.
     * @returns Whether focus moved.
     */
    function moveFocus(state: DialogState, from: Element, step: 1 | -1): boolean {
        const stops = Array.from(state.overlay.querySelectorAll<HTMLElement>(
            '.je-subsync-close, .je-subsync-reset:not([hidden]), .je-subsync-input, .je-subsync-row:not([hidden]) .je-subsync-line'));
        const search = searchInput(state);
        const own = from.closest('.je-subsync-row')?.querySelector('.je-subsync-line') ?? (from.matches('.je-subsync-dialog') ? search : from);
        const at = stops.findIndex(stop => stop === own);
        // Into the list at the highlighted line when it is shown, else at the first match.
        const current = step > 0 && own === search
            ? state.overlay.querySelector<HTMLElement>('.je-subsync-row.is-current:not([hidden]) .je-subsync-line') : null;
        const target = current ?? stops[at + step];
        if (at === -1 || !target) return false;
        target.focus();
        target.scrollIntoView({ block: 'nearest' });
        return true;
    }

    /**
     * Moves focus between a line and its jump button, which lies at the line's end.
     * @returns Whether focus moved.
     */
    function moveAside(state: DialogState, from: Element, key: 'ArrowLeft' | 'ArrowRight'): boolean {
        const end = getComputedStyle(state.overlay).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
        const target = from.closest('.je-subsync-row')?.querySelector<HTMLElement>(key === end ? '.je-subsync-jump' : '.je-subsync-line');
        if (!target || target === from) return false;
        target.focus();
        return true;
    }

    const keeping = <More extends unknown[]>(make: (state: DialogState, ...more: More) => void) =>
        (state: DialogState, ...more: More): void => { change(state, () => { make(state, ...more); }); };
    return {
        formatOffset, buildOverlay, moveFocus, moveAside,
        setStatus: keeping(setStatus), refreshMeta: keeping(refreshMeta), applyFilter: keeping(applyFilter), renderLines: keeping(renderLines),
    };
}
