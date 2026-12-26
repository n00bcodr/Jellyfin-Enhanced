import type { Calls } from './core/calls';
import type { Dialogs } from './core/dialog';
import type { DialogDom } from './core/dom';
import type { Errors } from './core/errors';
import type { Formatters } from './core/format';
import type { Gates } from './core/gates';
import type { Opening } from './core/opening';
import type { Queue } from './core/queue';
import type { Reports } from './core/report';
import type { DialogHandle } from './types';

/** How often, and how many times, an open Manage dialog reads the queue. */
export interface PollTiming { pollMs: number; maxPolls: number }
/** Interactive Search: when the "can take a minute" hint appears, the filter's delay, and the rows per "Show more". */
export interface InteractiveTiming { slowMs: number; filterMs: number; chunk: number }

/**
 * `JE.internals.arrSearch`: what arr-search-core.js publishes for the item menu's rows and the two dialogs, whose
 * scripts load later and add their openers. The timings are read at each use, so a test can shorten them.
 */
export interface ArrSearchRuntime extends Gates, Calls, Opening, Errors, Reports, Formatters, Queue, DialogDom, Dialogs {
    routeKey(href: string): string;
    timing: PollTiming;
    interactiveTiming?: InteractiveTiming;
    openInteractive?(itemId: string, opener?: HTMLElement | null): Promise<DialogHandle>;
    openManage?(itemId: string, opener?: HTMLElement | null): DialogHandle;
}
