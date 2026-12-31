import type { ArrSearchHost } from '../host';
import { errorLine, errorList } from '../error-list';
import type { ArrSearchRuntime } from '../runtime';
import type { ArrContext, InstanceError, QueueGroup, QueueRow, StatusAnswer } from '../types';
import { isUnresolved } from './context-changes';
import { inlineMessage, section } from './view-parts';

/** Status reads after something was sent during which an empty queue reads "waiting for Sonarr or Radarr". */
const WAIT_READS = 3;

/** What is known about the item's downloads. */
export interface QueueState {
    rows: QueueRow[];
    errors: InstanceError[];
    /** Every tracking instance's queue was read in full. */
    complete: boolean;
    /** The instances whose rows are last-known ones. */
    kept: ReadonlySet<string>;
    /** The first read of this view has not come back yet. */
    pending: boolean;
    /** The latest read failed as a whole: the rows are the ones known before it. */
    failed: boolean;
    waitReads: number;
}
export const emptyQueue = (): QueueState => ({ rows: [], errors: [], complete: true, kept: new Set(), pending: false, failed: false, waitReads: 0 });

/** The item's part of the download queues, below the dialog's title. Reads only ever replace this block. */
export function createQueueView(JE: ArrSearchHost, runtime: ArrSearchRuntime) {
    const { el } = runtime;

    /** Percent, or null when the arr reported none: 0 % is never made up. */
    const progressOf = (row: QueueRow): number | null => (row.progress === null ? null : Math.max(0, Math.min(100, row.progress)));
    function progressBar(progress: number): HTMLElement {
        const rounded = Math.round(progress * 10) / 10;
        const bar = el('div', 'je-as-bar');
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '100');
        bar.setAttribute('aria-valuenow', String(rounded));
        bar.setAttribute('aria-label', JE.t('arr_search_progress', { progress: rounded }));
        const fill = el('div', 'je-as-bar-fill');
        fill.style.width = `${progress}%`;
        bar.append(fill);
        return bar;
    }
    /** One download. `showRelease`: another one reads the same, so its release title tells the two apart. */
    function queueRow(context: ArrContext, group: QueueGroup, isLastKnown: boolean, showRelease: boolean): HTMLElement {
        const row = group.item;
        const state = runtime.queueStatus(row.status);
        const chip = el('span', 'je-as-chip', state.label);
        chip.style.background = state.color;
        const head = el('div', 'je-as-q-head');
        head.append(el('span', 'je-as-q-title', runtime.queueTitle(group, context.name)), chip);
        const box = el('div', isLastKnown ? 'je-as-q je-as-q-stale' : 'je-as-q');
        box.append(head);
        if (showRelease && row.releaseTitle) box.append(el('div', 'je-as-q-release', row.releaseTitle));
        const progress = progressOf(row);
        if (progress !== null) box.append(progressBar(progress));

        const facts = el('div', 'je-as-q-meta');
        const fact = (text: string): void => { facts.append(el('span', '', text)); };
        if (isLastKnown) fact(JE.t('arr_search_status_last_known'));
        if (row.quality) facts.append(el('span', 'je-as-badge', row.quality));
        if (progress !== null) fact(`${progress.toFixed(0)}%`);
        const time = runtime.formatTimeRemaining(row.timeRemaining);
        if (time) fact(JE.t('arr_search_time_remaining', { time }));
        if (row.instanceName) fact(`${runtime.serviceLabel(row.service ?? context.service)} · ${row.instanceName}`);
        if (facts.hasChildNodes()) box.append(facts);
        return box;
    }
    function hint(className: string, text: string): HTMLElement { return el('p', `je-as-hint ${className}`, text); }

    /** The block's content for what is known now. */
    function render(context: ArrContext, queue: QueueState): HTMLElement[] {
        const parts: HTMLElement[] = [];
        const tracked = context.targets.length > 0;
        const pending = queue.pending && tracked;
        if (pending) {
            const loading = hint('je-as-dim je-as-q-loading', JE.t('arr_search_queue_loading'));
            loading.setAttribute('role', 'status');
            parts.push(loading);
        }
        if (queue.failed && !pending) parts.push(inlineMessage(runtime, 'error', JE.t('arr_search_status_refresh_failed'), true));
        // Each error means an instance was not read in full; one the view lists already is not repeated.
        const listed = new Set(context.errors.map(errorLine));
        const errors = pending ? [] : queue.errors.filter(error => !listed.has(errorLine(error)));
        const incomplete = !queue.complete && !pending;
        // An item no instance is known to track has a notice of its own about the instances that did not answer.
        if (!isUnresolved(context) && (errors.length || (incomplete && !queue.failed))) {
            const notice = el('div', 'je-as-notice');
            notice.setAttribute('role', 'status');
            notice.append(inlineMessage(runtime, 'error', JE.t('arr_search_status_degraded')), ...errorList(runtime, errors));
            parts.push(notice);
        }
        if (queue.rows.length) {
            const groups = runtime.groupQueue(queue.rows);
            const alike = runtime.collidingGroups(groups, context.name);
            parts.push(section(runtime, JE.t('requests_downloads'),
                groups.map(group => queueRow(context, group, queue.kept.has(group.item.instanceName), alike.has(group)))));
        } else if (tracked && !pending) {
            if (queue.waitReads > 0) parts.push(hint('je-as-waiting', JE.t('arr_search_waiting_for_arr')));
            // Only a queue that was read in full can be said to be empty.
            else if (queue.complete) parts.push(hint('je-as-dim', JE.t('arr_search_queue_empty')));
        }
        return parts;
    }

    return {
        render,
        /** The state after a status answer: rows of an instance that could not be read stay, marked as last known. */
        afterAnswer(queue: QueueState, answer: StatusAnswer): QueueState {
            const merged = runtime.mergeStatus(queue.rows, answer);
            return { ...queue, rows: merged.items, errors: merged.errors, complete: merged.isComplete, kept: new Set(merged.kept), pending: false, failed: false };
        },
        /** The state after a read that failed as a whole: that is not an empty queue, so the rows stay. */
        afterFailure: (queue: QueueState): QueueState => ({ ...queue, pending: false, failed: true }),
        /** One more read came back since something was sent. */
        countRead: (queue: QueueState): QueueState => ({ ...queue, waitReads: queue.rows.length ? 0 : Math.max(0, queue.waitReads - 1) }),
        /** Something was sent: its download is expected soon. */
        expectDownload: (queue: QueueState): QueueState => ({ ...queue, waitReads: WAIT_READS }),
    };
}
