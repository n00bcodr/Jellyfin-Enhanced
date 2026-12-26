import { growList } from '../shared/grow-list';
import { drawRows, type KeyedRow } from '../shared/keyed-rows';
import { emptyStateHtml } from '../shared/page-chrome';
import type { Stream } from './model';
import { dayMonthYear } from '../shared/date-locale';

/**
 * @file The Activity page's paged sections (upstream c930a60b): the feed is read whole once and each section shows it
 * 20 rows at a time under Today / Yesterday / dd-Mmm-yyyy headings with a Show more button, long reviews expand in
 * place, and a live stream says how it plays, where, and how long is left.
 */

const PAGE_SIZE = 20;
/** The server caps a feed at 200 rows: the page asks for all of them once and pages through them here. */
export const FEED_LIMIT = 200;
/** What a day's heading and a row take of the screen at least (activity-page.ts: a picture and the space around it, on a phone). */
const HEADING_PX = 33, ROW_PX = 72;
/** Rows drawn in one go as somebody scrolls down to them. */
const STEP = 6;
/** The key of the Show more button among the rows. */
const MORE = 'more';

/** Translated text for `key`, or `fallback` when the key has no translation. */
export type Translate = (key: string, fallback: string) => string;

/** How an entry becomes a row, and what of a drawn row changes with time alone. */
export interface RowPainter<T> { make(item: T): HTMLElement; touch(row: HTMLElement, item: T): void }

/** A section's body and what it shows. `shown` survives repaints (refresh, filters) so the list does not collapse. */
export interface PagedSection<T> {
    body: HTMLElement;
    items: T[];
    painter: RowPainter<T>;
    shown: number;
    /** The rows made so far, by key, and the keys of all it shows. */
    drawn: Map<string, HTMLElement>;
    keys: string[];
    /** Ends the drawing of further rows as the user scrolls down. */
    stop(): void;
}

export function pagedSection<T>(body: HTMLElement, painter: RowPainter<T>): PagedSection<T> {
    return { body, items: [], painter, shown: PAGE_SIZE, drawn: new Map(), keys: [], stop() {} };
}

/** Another choice is shown next: from its first page, and nothing that is there has to stay. */
export function fromStart<T>(section: PagedSection<T>): void { section.shown = PAGE_SIZE; section.keys = []; }

const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Day heading text for the start of a day: Today, Yesterday, else dd-Mmm-yyyy. */
function dayLabel(day: number, t: Translate): string {
    const days = Math.round((startOfDay(new Date()) - day) / 86400000);
    if (days === 0) return t('calendar_today', 'Today');
    if (days === 1) return t('calendar_yesterday', 'Yesterday');
    return dayMonthYear(new Date(day));
}

/**
 * Paints a section: rows under day headings, PAGE_SIZE at a time with a Show more button, or the empty message. Rows
 * already shown stay as they are, so a refresh that brings nothing new changes nothing and expanded reviews stay open.
 * New rows are made for the screen at once, the others as the user scrolls down to them (shared/grow-list.ts).
 * @param room How much of the screen the section has, in px.
 * @param below How much of it is under the rows that are there already, when that is known.
 * @returns How much of it is left after this section.
 */
export function paintSection<T extends { Timestamp: number }>(section: PagedSection<T>, emptyText: string, t: Translate, room = window.innerHeight, below?: number): number {
    const { body, items, painter, drawn } = section;
    if (!items.length) {
        section.stop();
        drawn.clear(); section.keys = [];
        body.innerHTML = emptyStateHtml(emptyText);
        return room - ROW_PX;
    }
    const rows: (KeyedRow & { px: number })[] = [], keys = new Set<string>();
    const add = (key: string, row: Omit<KeyedRow, 'key'>, px = ROW_PX): void => {
        while (keys.has(key)) key += '+';
        keys.add(key);
        rows.push({ key, px, ...row });
    };
    let lastDay = NaN;
    for (const item of items.slice(0, section.shown)) {
        const day = startOfDay(new Date(item.Timestamp));
        if (day !== lastDay) {
            lastDay = day;
            const label = dayLabel(day, t);
            add(`day ${label}`, { make: () => dayHeading(label) }, HEADING_PX);
        }
        add(JSON.stringify(item), { make: () => painter.make(item), touch: row => { painter.touch(row, item); } });
    }
    if (items.length > section.shown) add(MORE, { make: () => moreButton(section, emptyText, t) });

    // What stands there stays, the button too: somebody may have the focus on it. A press on it puts it after what is new.
    let count = 0;
    if (section.keys.length) rows.forEach(({ key }, index) => { if (drawn.get(key)?.parentNode === body && (key !== MORE || below === undefined)) count = index + 1; });
    let left = rows.slice(0, count).reduce((rest, { px }) => rest - px, room);
    if (count && section.keys.length === rows.length && section.keys.every((key, index) => key === rows[index]?.key)) {
        for (const { key, touch } of rows.slice(0, count)) touch?.(drawn.get(key) as HTMLElement);
        return left;
    }
    section.stop();
    section.keys = [...keys];
    for (const key of [...drawn.keys()]) if (!keys.has(key)) drawn.delete(key);
    // Up to the last one that stood there, what the screen has room for, a little of a section below it, and what is made already.
    left = below ?? left;
    for (let row = rows[count]; row && (left > 0 || count < 2 || drawn.has(row.key)); row = rows[count]) { left -= row.px; count++; }
    for (const [key, row] of drawRows(body, rows.slice(0, count), drawn)) drawn.set(key, row);
    section.stop = growList(body, rows, ({ key, make, touch }) => {
        const kept = drawn.get(key), row = kept ?? make();
        if (kept) touch?.(kept); else drawn.set(key, row);
        return row;
    }, { step: STEP, there: count });
    return left;
}

function dayHeading(day: string): HTMLElement {
    const heading = document.createElement('div');
    heading.className = 'je-activity-day';
    heading.textContent = day;
    return heading;
}

function moreButton<T extends { Timestamp: number }>(section: PagedSection<T>, emptyText: string, t: Translate): HTMLElement {
    const more = document.createElement('div');
    more.className = 'je-activity-more';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = t('common_show_more', 'Show more');
    button.addEventListener('click', () => {
        // (With a keyboard it can be pressed below the screen, too.)
        const last = more.previousSibling, below = Math.max(2 * ROW_PX, window.innerHeight - more.getBoundingClientRect().top);
        section.shown += PAGE_SIZE;
        paintSection(section, emptyText, t, 0, below);
        // Focus the first new row: a screen reader reads on from there.
        const next = last?.nextSibling;
        if (next instanceof HTMLElement && next !== more) { next.tabIndex = -1; next.focus({ preventScroll: true }); }
    });
    more.appendChild(button);
    return more;
}

/** Reviews that were just put on the page: whether they are cut off is not known yet. */
let unmeasured: { content: HTMLElement; body: HTMLElement; t: Translate }[] = [];

/**
 * Adds a Show more / Show less toggle under a clamped review, but only when the text really is cut off (measured once
 * the row is on screen, all new rows together: one layout for them, not one each).
 */
export function addExpander(content: HTMLElement, body: HTMLElement, t: Translate): void {
    if (unmeasured.push({ content, body, t }) > 1) return;
    const nextFrame = typeof window.requestAnimationFrame === 'function'
        ? (fn: () => void) => window.requestAnimationFrame(fn)
        : (fn: () => void) => setTimeout(fn, 0);
    nextFrame(() => {
        const added = unmeasured;
        unmeasured = [];
        for (const review of added.filter(({ content }) => content.isConnected && content.scrollHeight > content.clientHeight + 1)) expandable(review);
    });
}

function expandable({ content, body, t }: { content: HTMLElement; body: HTMLElement; t: Translate }): void {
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
