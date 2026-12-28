/**
 * The answers of the plugin's administrator-only `/JellyfinEnhanced/arr/search` routes as decode.ts returns them, and
 * the shapes the dialogs share. The server picks an instance by its name: no Sonarr or Radarr address or key is in any
 * of these. Every string can come from Sonarr, Radarr or an indexer, so it is shown with textContent only.
 */

export type ArrService = 'sonarr' | 'radarr';
export type ItemKind = 'movie' | 'series' | 'season' | 'episode' | 'unknown';
export type Tone = 'info' | 'success' | 'warning' | 'error';

/**
 * Something about one instance. `revision` names the configured destination the instance's name stood for when it was
 * read, so a name that now stands for another server is told apart; null when the server gave none.
 */
export interface InstanceRef { instanceName: string; revision: string | null }
/** An instance that could not be read or used, and why. */
export interface InstanceError extends InstanceRef { reason: string }

/** An instance that tracks the item. The episode counts are for a series or season only. */
export interface ArrTarget extends InstanceRef {
    service: ArrService | null;
    monitored: boolean;
    hasFile: boolean;
    episodeFileCount: number | null;
    episodeCount: number | null;
}

/** GET context: which instances track the item, and what can be done with it. */
export interface ArrContext {
    kind: ItemKind;
    service: ArrService | null;
    name: string;
    seasonNumber: number | null;
    episodeNumber: number | null;
    hasIdentity: boolean;
    serviceConfigured: boolean;
    supportsInteractive: boolean;
    canManage: boolean;
    /** False when an instance did not answer or was misconfigured: no target does not mean "not tracked" then. */
    resolutionComplete: boolean;
    targets: ArrTarget[];
    addableInstances: string[];
    errors: InstanceError[];
}

/** A dispatch that failed on one instance. */
export interface DispatchError extends InstanceError {
    /** The instance got the write and its answer never came: it may have been carried out. */
    outcomeUnknown: boolean;
    /** 'configurationChanged': the instance's settings changed since the dialog read them; nothing was sent. */
    code: string | null;
}
/** POST auto and POST monitor: what each instance did with it. */
export interface DispatchResult { dispatched: { instanceName: string }[]; errors: DispatchError[] }

/** One release an instance's indexers returned; `key` is the server's opaque handle for grabbing it. */
export interface ArrRelease {
    key: string;
    title: string;
    indexer: string;
    quality: string;
    protocol: string;
    releaseGroup: string;
    size: number | null;
    ageHours: number | null;
    seeders: number | null;
    leechers: number | null;
    customFormatScore: number;
    rejections: string[];
    languages: string[];
}
/** GET releases. `truncated`: the indexers found more than the server lists. */
export interface ReleaseList { releases: ArrRelease[]; error: string | null; truncated: boolean }

/** GET add-options: what an item can be added to one instance with. */
export interface AddOptions {
    service: ArrService | null;
    revision: string | null;
    qualityProfiles: { id: number; name: string }[];
    rootFolders: { path: string; freeSpace: number | null }[];
    minimumAvailabilityOptions: string[];
    error: string | null;
}
export interface AddRequest {
    itemId: string;
    instanceName: string;
    qualityProfileId: number | string;
    rootFolderPath: string;
    monitored?: boolean;
    searchOnAdd?: boolean;
    minimumAvailability?: string | null;
    seriesType?: string | null;
    revision?: string | null;
}

/** One row of a tracking instance's download queue. */
export interface QueueRow {
    instanceName: string;
    revision?: string | null;
    service: ArrService | null;
    status: string;
    progress: number | null;
    timeRemaining: string | null;
    seasonNumber: number | null;
    episodeNumber: number | null;
    /** The server's opaque id of the download the row belongs to: a season pack's episodes share it. */
    groupKey: string | null;
    quality: string | null;
    /** The download's release title, shown only to tell apart rows that would otherwise read the same. */
    releaseTitle: string | null;
}
/** GET status. `isComplete` false: an instance's queue could not be read (in full). */
export interface StatusAnswer {
    items: QueueRow[];
    errors: InstanceError[];
    isComplete: boolean;
    /** Every instance found tracking the item, also with an empty queue; absent when the server did not say. */
    targets?: InstanceRef[];
}
/** A status answer merged with the rows known before; `kept` names the instances whose rows are last-known ones. */
export interface MergedStatus { items: QueueRow[]; errors: InstanceError[]; isComplete: boolean; kept: string[] }

/** One line of the queue: a download, or a season pack's episodes folded into one. */
export interface QueueGroup { type: 'single' | 'seasonPack'; item: QueueRow; episodes: QueueRow[]; count: number }
export interface QueueState { status: string; key: string; label: string; color: string; rank: number }

/** How to report a failed write. `unknown`: it may have gone through, so it is a warning and never a failure. */
export interface WriteFailure { text: string; tone: 'warning' | 'error'; unknown: boolean; expired: boolean }

export interface DialogAction { label: string; icon?: string; className?: string; onClick: () => void }
/** `allowed`: whether the settings still give the user this dialog, which closes otherwise; default: Search is on. */
export interface DialogOptions { title: string; icon?: string; opener?: HTMLElement | null; className?: string; allowed?: () => boolean }
export interface DialogHandle {
    readonly backdrop: HTMLElement;
    readonly dialog: HTMLElement;
    readonly body: HTMLElement;
    readonly foot: HTMLElement;
    readonly status: HTMLElement;
    /** The sign-in the dialog belongs to. */
    readonly epoch: number;
    /** Still open, and the user who opened it is still signed in. Checked again after every await. */
    isActive(): boolean;
    setSubtitle(text: string): void;
    setStatus(text: string, options?: { tone?: Tone; action?: DialogAction | null }): void;
    clearStatus(): void;
    /** Take the links to the Downloads page out while there is none, and put them back where they were once there is. */
    followDownloads(): void;
    /** Resolves once the dialog's history entry is gone too. */
    close(): Promise<void>;
    onClose(callback: () => void): void;
}
