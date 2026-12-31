import type { ItemKind, ItemRead } from './types';

/** What a read says is available of a title. */
export interface Signature {
    readonly ready: boolean;
    /** Ready episodes of a season or series. */
    readonly count: number | null;
    /** Versions of a movie or episode. */
    readonly versions: number | null;
    /** Which versions (the server's fingerprint): a replaced file or a swapped version is a change too. */
    readonly set: string | null;
    readonly at: number;
}

/** A redraw of the page with a change; `since`: when the first of the arrivals it waits for was seen. */
export interface RedrawAction { readonly kind: 'reload'; base: Signature; readonly since: number }

/** What the page is to do once the viewer isn't busy. */
export type Action = RedrawAction | { readonly kind: 'replace'; readonly target: string };

type Timer = ReturnType<typeof setTimeout> | undefined;

/** The details page followed, from its first read until the viewer leaves it. */
export interface ArrivalPage {
    readonly view: HTMLElement;
    readonly id: string;
    /** From the last read: what finds the item's successor once it is gone. */
    key: string | null;
    parent: string | null;
    kind: ItemKind | null;
    /** What the page shows. */
    base: Signature | null;
    /** What a redraw that has not settled yet is to show. */
    drawing: Signature | null;
    pending: Action | null;
    /** The pending action. */
    timer: Timer;
    /** The read a LibraryChanged message asked for. */
    probeTimer: Timer;
    /** The next look for a successor. */
    lostTimer: Timer;
    settleTimer: Timer;
    lostTries: number;
    /** A LibraryChanged message about the page has not been answered by a read yet. */
    libraryDue: boolean;
    /** The destination of a move is being checked. */
    checking: boolean;
    reloadedAt: number;
    /** Successors already moved to. */
    readonly tried: Set<string>;
    /** The item, its season, series and parent: LibraryChanged entries that concern the page. */
    readonly parents: Set<string>;
    /** The page was redrawn on this visit. */
    refreshed: boolean;
    /** The versions of JE's own newest read of the item, and when it was made. */
    truth: { readonly ids: readonly string[]; readonly at: number } | null;
    /** Redraws Jellyfin's version picker did not reflect. */
    failures: { readonly base: Signature; readonly tries: number } | null;
    /** A change given up on. */
    abandoned: Signature | null;
    latest: Signature | null;
    /** The page has shown a version picker. */
    pickerSeen: boolean;
    /** The view events of the page's own redraw are being sent. */
    refreshing: boolean;
    readonly epoch: number | undefined;
    /** Jellyfin removed a row of this restored season or series while the viewer was away. */
    removedSince: boolean;
    /** Ends what the page listens to. */
    readonly lifetime: AbortController;
}

/** Pauses and limits in ms (tests shorten them). */
export interface ArrivalTiming {
    /** Jellyfin messages close together make one read. */
    probe: number;
    /** How soon a held change looks again whether the viewer is still busy. */
    recheck: number;
    /** After a redraw, when Jellyfin has drawn its page again (JE's page handlers then run on it). */
    settle: number;
    /** Least time between two redraws of one page. */
    gap: number;
    /** A movie or episode redraw that Jellyfin's version picker doesn't reflect is tried at most this often per change. */
    redrawTries: number;
    /** A season or series page redraws once its count has stopped changing for this long. */
    batch: number;
    /** The longest a season or series page waits for its arrivals to settle, from the first one. */
    batchMax: number;
    /** After the item a page showed is gone with no successor yet, when to look again; then the page gives up. */
    lost: number[];
}

/** Why the page can't change under the viewer right now. */
export type BusyReason = 'interaction' | 'typing' | 'dialog' | 'playing';

/** `JE.internals.arrProgressArrival` (arrival-entry.ts). */
export interface ArrivalApi {
    readonly timing: ArrivalTiming;
    /** The page's item was read. */
    seen(view: HTMLElement, id: string, read: ItemRead): void;
    /** The page's item is gone. Answers whether a successor is opening or still looked for. */
    vanished(view: HTMLElement, id: string): Promise<boolean>;
    busy(): BusyReason | null;
    /** Forgets the page followed, and what it was waiting to do. */
    drop(): void;
    state(): ArrivalPage | null;
}
