import type { RequestOptions } from '../activity/public-api';
import type { LikeState, PlayState } from './model';
/** A film, show or season the swipe marked, and the play states in it before that. By the server's clock, as far as that is known: `since`: it was told to not
 * before then; `answered`: it had ended by then; `until`: its last mark. `told`: what Rewind has said it could not read. */
export interface Marked {id: string; states: PlayState[]; since?: number; answered?: number; until?: number; told?: Set<string>}
/** What a swipe changed, as it was before. */
export type Prior = Marked[] | LikeState;
export interface Item {Id: string; Name: string; Type?: string | undefined; ProviderIds?: {Tmdb?: string | undefined} | undefined; SeriesId?: string | undefined; SeriesPrimaryImageTag?: string | undefined;
 ImageTags?: {Primary?: string | undefined} | undefined; Genres?: string[] | undefined; Overview?: string | undefined;
 ChildCount?: number | undefined; RunTimeTicks?: number | undefined; ProductionYear?: number | undefined; CommunityRating?: number | undefined;
 IndexNumber?: number | undefined; UserData?: {UnplayedItemCount?: number | undefined} | undefined;}
export type Direction = 'left' | 'right' | 'up';
export type Gesture = Direction | 'down';
export interface Options {seasons: string[] | null; numbers: string[]}
/** One swipe, which can still be on its way to the server. `prior` is set as soon as something may have been changed there; `unsure`: nobody knows how much. */
export interface Swipe {readonly item: Item; readonly dir: Direction; readonly opts?: Options | null | undefined; prior?: Prior | undefined; unsure?: boolean; cancelled: boolean}
export type Mode = 'Movie' | 'Series';
/** A pile of titles to show, and when it was last added to. */
export interface Pile {mode: Mode; queue: Item[]; seen: Set<string>; loading: boolean; exhausted: boolean; at: number}
/** `undoStacks` keeps each tab's Rewind history for `undoUser` (upstream c930a60b); `undoStack` is the current tab's. */
export interface State extends Pile {undoStack: Swipe[]; undoStacks: Partial<Record<Mode, Swipe[]>>; undoUser: string; dismissed: Set<string>; pickerOpen: boolean}
export interface Image {id: string; tag: string}
export interface CatchRuntime {
 LOG: string; state: State;
 tt(key: string, fallback: string, params?: Record<string, string | number>): string;
 h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string | null): HTMLElementTagNameMap[K];
 icon(name: string): HTMLElement;
 userId(): string; jf(path: string, options?: RequestOptions): Promise<unknown>;
 imageOf(item: Item): Image | null; imageUrl(image: Image | null, width: number): string; navigateToItem(id: string): void;
 loadDismissed(): void; isHidden(item: Item): boolean; refill(): Promise<number>;
 /** The person is not interested in a title, or is again after all: it and what has its number. */
 dismiss(item: Item, back?: boolean): void;
 /** Asks which films and shows those are that were dismissed before their numbers were kept. True when it has learned one. */
 learnNumbers(): Promise<boolean>;
 /** Titles whose swipe the server has not confirmed: a list that is read meanwhile still holds them. */
 onTheWay: Set<Swipe>;
 /** The last swipe of each title: what an older one has to say is no longer about what is on screen. */
 newest: Map<string, Swipe>;
 /** Titles that are being rewound, until that has ended: what the server says of them meanwhile is neither before nor after. */
 rewinding: Map<string, Promise<void>>;
 send(swipe: Swipe): Promise<boolean>;
 /** @returns Whether something stays marked, as it may have been watched since. */
 rewind(swipe: Swipe): Promise<boolean>;
 /** What of a swipe that was taken back has not gone out yet does not go out. */
 withdraw(swipe: Swipe): void;
 /** Reads the pile of a tab that is about to be opened. */
 ahead(mode: Mode): void;
 /** Puts what is left of the open pile aside; `shown`: the cards on the stage, the top one first. */
 keep(shown: Item[]): void;
 /** A title comes back into, or leaves, the pile of a tab that is not open. */
 shelve(mode: Mode, item: Item, back: boolean): void;
 /** The pile for the open tab, left there before or read ahead; still coming; null when there is none to use. 'old': something in it can have been watched since. */
 take(): Promise<void> | 'old' | 'fresh' | null;
 /** Which of these titles are still unwatched. */
 unwatched(items: readonly Item[]): Promise<Set<string>>;
 /** Somebody else is signed in. */
 forget(): void;
 ACT_NAME: Record<Gesture, string>; logEvent(event: unknown): void; logSwipe(item: Item, dir: Gesture, options: Options | null | undefined, ok: boolean): void;
 injectStyles?: () => void; deck?: {mount(root: HTMLElement, main: HTMLElement): {start(): Promise<void>; headActions: HTMLElement}; start(): Promise<void>; dispose(): void; lastMode(): Mode};
 activity?: {mount(root: HTMLElement, head: HTMLElement): Promise<void>; dispose(): void};
 reset(): void; lease(): () => boolean;
}
