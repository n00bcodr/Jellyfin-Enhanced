import { emptyStateHtml } from '../shared/page-chrome';
import type { Stream } from './model';

/**
 * @file The Activity page's paged sections (upstream c930a60b): the feed is read whole once and each section shows it
 * 20 rows at a time under Today / Yesterday / dd-Mmm-yyyy headings with a Show more button, long reviews expand in
 * place, and a live stream says how it plays, where, and how long is left.
 */

export const PAGE_SIZE = 20;
/** The server caps a feed at 200 rows: the page asks for all of them once and pages through them here. */
export const FEED_LIMIT = 200;

/** Translated text for `key`, or `fallback` when the key has no translation. */
export type Translate = (key: string, fallback: string) => string;

/** A section's body and what it shows. `shown` survives repaints (refresh, filters) so the list does not collapse. */
export interface PagedSection<T> {
    body: HTMLElement;
    items: T[];
    rowFn: (item: T) => HTMLElement;
    shown: number;
    lastDay: string;
}

export function pagedSection<T>(body: HTMLElement, rowFn: (item: T) => HTMLElement): PagedSection<T> {
    return { body, items: [], rowFn, shown: PAGE_SIZE, lastDay: '' };
}

/** "13-Dec-2026" in every browser locale, with a localised month name. */
export function formatDay(date: Date): string {
    const month = new Intl.DateTimeFormat(undefined, { month: 'short' }).format(date).replace(/\.$/, '');
    return `${String(date.getDate()).padStart(2, '0')}-${month}-${date.getFullYear()}`;
}

/** Day heading text: Today, Yesterday, else dd-Mmm-yyyy. */
export function dayLabel(timestamp: number, t: Translate): string {
    const date = new Date(timestamp);
    const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((startOf(new Date()) - startOf(date)) / 86400000);
    if (days === 0) return t('calendar_today', 'Today');
    if (days === 1) return t('calendar_yesterday', 'Yesterday');
    return formatDay(date);
}

/** Paints a section: rows under day headings, PAGE_SIZE at a time with a Show more button, or the empty message. */
export function paintSection<T extends { Timestamp: number }>(section: PagedSection<T>, emptyText: string, t: Translate): void {
    section.body.textContent = '';
    if (!section.items.length) {
        section.body.innerHTML = emptyStateHtml(emptyText);
        return;
    }
    section.lastDay = '';
    appendRows(section, 0, t);
}

/**
 * Appends rows `from` up to `section.shown` and the Show more button. Show more only appends, so the rows already
 * there keep their expanded reviews. Returns the first new element, which the Show more click focuses.
 */
function appendRows<T extends { Timestamp: number }>(section: PagedSection<T>, from: number, t: Translate): HTMLElement | null {
    const { body, items, rowFn } = section;
    let firstNew: HTMLElement | null = null;
    for (const item of items.slice(from, section.shown)) {
        const day = dayLabel(item.Timestamp, t);
        if (day !== section.lastDay) {
            section.lastDay = day;
            const heading = document.createElement('div');
            heading.className = 'je-activity-day';
            heading.textContent = day;
            body.appendChild(heading);
            firstNew = firstNew || heading;
        }
        const row = rowFn(item);
        body.appendChild(row);
        firstNew = firstNew || row;
    }
    if (items.length > section.shown) {
        const more = document.createElement('div');
        more.className = 'je-activity-more';
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = t('common_show_more', 'Show more');
        button.addEventListener('click', () => {
            const had = section.shown;
            more.remove();
            section.shown += PAGE_SIZE;
            // Focus the first new row (a screen reader reads on from there): the button it replaced is gone.
            const next = appendRows(section, had, t);
            if (next) { next.tabIndex = -1; next.focus({ preventScroll: true }); }
        });
        more.appendChild(button);
        body.appendChild(more);
    }
    return firstNew;
}

/**
 * Adds a Show more / Show less toggle under a clamped review, but only when the text really is cut off (measured once
 * the row is on screen).
 */
export function addExpander(content: HTMLElement, body: HTMLElement, t: Translate): void {
    const nextFrame = typeof window.requestAnimationFrame === 'function'
        ? (fn: () => void) => window.requestAnimationFrame(fn)
        : (fn: () => void) => setTimeout(fn, 0);
    nextFrame(() => {
        if (!content.isConnected || content.scrollHeight <= content.clientHeight + 1) return;
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'je-activity-toggle';
        toggle.setAttribute('aria-expanded', 'false');
        toggle.textContent = t('common_show_more', 'Show more');
        toggle.addEventListener('click', () => {
            const open = content.classList.toggle('je-expanded');
            toggle.setAttribute('aria-expanded', String(open));
            toggle.textContent = open ? t('common_show_less', 'Show less') : t('common_show_more', 'Show more');
        });
        body.appendChild(toggle);
    });
}

/** How a live stream plays, on what, and how long is left: "Transcoding · Web · Chrome · 1h 00m left". */
export function streamMeta(session: Stream, t: Translate): string {
    const ps = session.PlayState;
    const transcoding = session.TranscodingInfo?.IsVideoDirect === false || ps.PlayMethod === 'Transcode';
    const parts = [
        transcoding ? t('pi_transcoding', 'Transcoding')
            : ps.PlayMethod === 'DirectStream' ? t('activity_direct_stream', 'Direct Stream')
                : t('activity_direct_play', 'Direct Play'),
        [session.Client, session.DeviceName].filter(Boolean).join(' · '),
    ];
    const dur = session.NowPlayingItem.RunTimeTicks || 0;
    const pos = ps.PositionTicks || 0;
    if (dur > pos) {
        const minutes = Math.max(1, Math.round((dur - pos) / 6e8));
        const left = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m` : `${minutes}m`;
        parts.push(t('arr_search_time_remaining', '{time} left').replace('{time}', left));
    }
    return parts.filter(Boolean).join(' · ');
}
