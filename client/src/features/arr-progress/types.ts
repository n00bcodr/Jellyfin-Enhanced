import type { ArrivalApi } from './arrival-types';

/** What a title in an arr queue is doing. `pct` carries a percentage, the others don't. */
export type ProgressMode = 'pct' | 'busy' | 'almost' | 'delayed' | 'paused' | 'unavailable' | 'warning';

/** A title's download, as the progress routes report it. */
export interface Progress {
    readonly mode: ProgressMode;
    readonly pct: number | null;
    /** A re-download of a title that already has a file: the ring doesn't dim the artwork. */
    readonly upgrade: boolean;
}

/** R1 (POST arr/progress): the titles of a batch that have a download. */
export interface ProgressBatch {
    readonly rev: string | null;
    readonly next: number | null;
    readonly items: ReadonlyMap<string, Progress | null>;
}

/** R2 (GET arr/progress/rev): the server's state counter and when to ask again (seconds). */
export interface RevAnswer { readonly rev: string; readonly next: number | null }

export type ItemKind = 'movie' | 'series' | 'season' | 'episode';

/** R3 (GET arr/progress/item/{id}): what is available of one item, and its download. */
export interface ItemRead {
    /** Null: an item the server does not track (a person, a collection, a folder). */
    readonly kind: ItemKind | null;
    readonly key: string | null;
    readonly parentId: string | null;
    readonly ready: boolean;
    readonly versions: number | null;
    /** The server's fingerprint of the item's versions. */
    readonly fp: string | null;
    readonly readyEpisodes: number | null;
    readonly progress: Progress | null;
    readonly rev: string;
    readonly next: number | null;
}

/** R4 (GET arr/progress/arrival): the item that took a removed one's place. */
export interface ArrivalAnswer { readonly openItemId: string | null }

/**
 * One call's outcome: `gone` (404 "gone"), `disabled` (the feature is off on the server, or not for this user),
 * `aborted` (nobody wants the answer any more), `unavailable` (the server didn't answer, or not with something usable:
 * never "nothing in flight").
 */
export type Answer<T> = { readonly outcome: 'ok'; readonly data: T } | { readonly outcome: FailedOutcome; readonly data: null };
export type FailedOutcome = 'gone' | 'disabled' | 'aborted' | 'unavailable';

/** Which of the two features: the ring on artwork, and the pickup of arrivals on an open page. */
export interface FeatureSwitches { ring: boolean; arrival: boolean }

/** Pauses and limits in ms (tests shorten them). */
export interface CoreTiming {
    /** Per-request timeout of every progress route. */
    request: number;
    /** Fallback re-poll when an answer carries no usable `next`. */
    fallbackNext: number;
    /** Shortest and longest re-poll the client accepts from a `next`. */
    minNext: number;
    maxNext: number;
    /** Pauses before asking `rev` again after a failed read (the last one repeats). */
    revRetry: number[];
    /** After an item-menu write, `rev` is asked this often for `hurryFor` ms: the arr lists a new grab within seconds. */
    hurryNext: number;
    hurryFor: number;
}

/** A surface following the server's `rev`. */
export interface RevListener {
    /** Whether it follows `rev` now (it keeps the poller running). */
    wanted(): boolean;
    /** Whether a read of its own is out, so a change seen meanwhile still reaches it. */
    busy?(): boolean;
    changed(rev: string): void;
}

/** What a progress answer draws. */
export type ArtworkSpec = Progress;

/** `JE.arrProgress`: the shared core of the surfaces (core-entry.ts). */
export interface ArrProgressApi {
    readonly timing: CoreTiming;
    norm(id: unknown): string;
    libraryId(id: unknown): string | null;
    isAdmin(): boolean;
    ringOn(): boolean;
    arrivalOn(): boolean;
    active(): boolean;
    onOff(name: string, listener: (off: FeatureSwitches) => void): () => void;
    markOff(which: Partial<FeatureSwitches>): void;
    follow(): void;
    responseGuard(): () => boolean;
    fetchProgress(ids: readonly string[]): Promise<Answer<ProgressBatch>>;
    fetchRev(): Promise<Answer<RevAnswer>>;
    fetchItem(id: string, signal?: AbortSignal): Promise<Answer<ItemRead>>;
    fetchArrival(itemId: string, parentId: string | null, key: string | null): Promise<Answer<ArrivalAnswer>>;
    nextMs(next: number | null | undefined): number | null;
    watchRev(name: string, listener: RevListener): () => void;
    kickRev(wait?: number | null): void;
    hurry(): void;
    readRev(): Promise<void>;
    lastRev(): string | null;
    /** How many changes of its state the server has told of. */
    changes(): number;
    artworkSpec(progress: Progress | null): ArtworkSpec | null;
    buildArtworkProgress(progress: Progress | null): HTMLElement | null;
    paintArtwork(host: Element, progress: Progress | null): boolean;
    reset(): void;
}

/** `JE.internals.arrProgressStyles` (styles-entry.ts). */
export interface ArrProgressStyles { ensure(): void; readonly CSS: string }

/** An item's last card answer, and the `rev` it was read at. */
/** `changes`: how many changes the server had told of when this was asked for. */
export interface CachedProgress { readonly progress: Progress | null; readonly at: number; readonly changes: number }

export interface CardsTiming {
    /** The first look at the page's cards waits for it to settle. */
    start: number;
    /** Cards seen close together make one request. */
    flush: number;
    /** Ids per request (the route takes at most 200). */
    batch: number;
    /** An answer is reused this long for a card scrolled back to (and only while `rev` has not moved since). */
    ttl: number;
    /** Pauses before asking again for the cards of a failed batch (the last one repeats). */
    retry: number[];
}

/** `JE.internals.arrProgressCards` (cards-entry.ts). */
export interface ArrProgressCards {
    readonly timing: CardsTiming;
    scan(): void;
    flush(): Promise<void>;
    paint(card: Element, progress: Progress | null): void;
    touched(itemId: unknown): void;
    refreshShown(): void;
    prune(): void;
    readonly cache: ReadonlyMap<string, CachedProgress>;
    readonly shown: ReadonlySet<Element>;
    stop(): void;
}

export interface DetailsTiming {
    /** Pauses before asking again after a failed read. */
    retry: number[];
    /** Nothing during load: a navigation in the first moments waits until then. */
    startDelay: number;
}

/** `JE.internals.arrProgressDetails` (details-entry.ts). */
export interface ArrProgressDetails {
    readonly timing: DetailsTiming;
    /** Reads the item of the details page shown now; `force` reads again a page already followed. */
    update(force?: boolean): Promise<void>;
    /** Draws the last good read again (after Jellyfin redrew its page in place). */
    repaint(): void;
    stop(): void;
    clear(root?: ParentNode): void;
    state(): object | null;
}

/** The feature's `JE.internals` slots. */
export interface ArrProgressSlots {
    arrProgressStyles?: ArrProgressStyles;
    arrProgressCards?: ArrProgressCards;
    arrProgressDetails?: ArrProgressDetails;
    arrProgressArrival?: ArrivalApi;
}

/** The facades the feature publishes on `window.JellyfinEnhanced`. */
export interface ArrProgressFacades {
    arrProgress?: ArrProgressApi;
    initializeArrProgress?: () => void;
    initializeArrProgressCards?: () => void;
    initializeArrProgressDetails?: () => void;
}
