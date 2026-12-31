import type { Info } from './item-answers';
/** Existing bookmark.json records are patched, never reconstructed on ordinary saves. */
export interface Details {
 itemId: string; tmdbId?: string | null | undefined; tvdbId?: string | null | undefined;
 mediaType?: string | undefined; name?: string | undefined; type?: string | undefined;
 seasonNumber?: number | null | undefined; episodeNumber?: number | null | undefined;
}
export interface Bookmark extends Details {
 timestamp: number; label?: string | undefined; createdAt?: string | undefined; updatedAt?: string | undefined;
 syncedFrom?: string | undefined; progress?: number | undefined;
 [field: string]: unknown;
}
export interface IdentifiedBookmark extends Bookmark { id: string; exactMatch?: boolean }
export type BookmarkMap = Record<string, Bookmark>;
export interface BookmarkDocument { bookmarks: BookmarkMap; [field: string]: unknown }
export interface Owner { bookmark?: BookmarkDocument; bookmarkRevision?: string | null; bookmarkBinding?: { client: unknown; userId: string; token: string | undefined; baseUrl: string } }
export type MediaTab = 'movie' | 'tv' | 'other';
export interface Group { details: Details; bookmarks: IdentifiedBookmark[]; type?: MediaTab }
export interface Item {
 Id: string; Name?: string | undefined; Type?: string | undefined; LocationType?: string | undefined; SeriesId?: string | undefined; SeriesName?: string | undefined;
 ParentIndexNumber?: number | undefined; IndexNumber?: number | undefined; ProductionYear?: number | undefined;
 ProviderIds?: { Tmdb?: string | undefined; Tvdb?: string | undefined } | undefined;
 ImageTags?: { Primary?: string | undefined } | undefined; UserData?: { Key?: string | undefined } | undefined;
}
export interface BookmarkApi {
 add(timestamp: number, label?: string): Promise<IdentifiedBookmark | null>;
 update(id: string, updates: Partial<Bookmark>): Promise<boolean | null>;
 delete(id: string): Promise<boolean | null>; deleteAll(): Promise<boolean>;
 findForItem(itemId: string, tmdbId?: string | null, tvdbId?: string | null, seasonNumber?: number | null, episodeNumber?: number | null, mediaType?: string | null): { bookmarks: IdentifiedBookmark[]; exactMatches: IdentifiedBookmark[]; providerMatches: IdentifiedBookmark[]; hasIdMismatch: boolean };
 showModal(mode?: string, bookmark?: IdentifiedBookmark | null): Promise<void>;
 updateMarkers(): Promise<boolean>; formatTimestamp(seconds: number): string;
 syncBookmarks(old: IdentifiedBookmark[], details: Details, offset?: number, options?: { replaceOriginals?: boolean; complete?: () => Promise<Details>; failure?: string }): Promise<IdentifiedBookmark[]>;
 cleanupOrphaned(): Promise<{cleaned: number; errors: number; told?: true}>; backfillEpisodeMetadata(): Promise<void>;
 itemDetails(itemId: string): Promise<Details | null>;
 adjustOffsets(bookmarks: IdentifiedBookmark[], offset: number): Promise<number>;
}
export interface Library {
 renderIfSectionExists(matches?: NodeListOf<Element>): void; hookViewEvents(): void;
 /** Draws what is on screen anew, now or when it is next shown. */
 redraw(): void;
 /** The library is switched off: its dialogs close and nothing of it is left on the page. */
 clear(): void; renderBookmarksLibrary(container: HTMLElement): Promise<void>;
 renderBookmarkItems(container: HTMLElement, groups: Record<string, Group>, tab: string, options?: {query?: string; again?: boolean}): Promise<void>;
 /** What Jellyfin said about an item that was on screen, while that may still be used. */
 knownItem(itemId: string): Info | undefined;
 findAndOfferReplacement(group: Group): void;
 showOffsetAdjustmentModal(group: Group): void; showDuplicatesSyncModal(bookmarks: BookmarkMap): Promise<void>;
 showPage(): void; hidePage(): void;
 handleNavigation(): void; handleViewShow(event: Event): void; handleNavClick(event: Event): void;
}
