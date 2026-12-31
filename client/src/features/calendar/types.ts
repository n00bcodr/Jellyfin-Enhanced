import type { LiveChange } from '../../core/live';
import type { createMonths } from './calendar-months';
export interface CalendarEvent {
 id: string; releaseDate: string; title: string; type: string; releaseType: string; source: string;
 subtitle?: string | undefined; instanceName?: string | undefined; alsoInInstances?: string[] | undefined;
 itemId?: string | undefined; itemEpisodeId?: string | undefined; imdbId?: string | undefined; episodeImdbId?: string | undefined;
 tvdbId?: number | undefined; tmdbId?: number | undefined; episodeTvdbId?: number | undefined; shokoEpisodeId?: number | undefined; shokoSeriesId?: number | undefined;
 seasonNumber?: number | undefined; episodeNumber?: number | undefined; monitored?: boolean | undefined; hasFile?: boolean | undefined;
 posterUrl?: string | undefined; backdropUrl?: string | undefined; finaleType?: string | undefined;
 groupKey?: string | undefined; groupExpanded?: boolean | undefined; groupMembers?: CalendarEvent[] | undefined;
}
export interface InstanceError { source?: string | undefined; instanceName?: string | undefined; reason?: string | undefined; code?: string | undefined }
export interface CalendarSettings {
 firstDayOfWeek: string; timeFormat: string; highlightFavorites: boolean; highlightWatchedSeries: boolean;
 showUnmonitored: boolean; showOnlyRequested: boolean; forceOnlyRequested: boolean;
 collapseEpisodes?: boolean; displayMode?: string; filterByLibraryAccess?: boolean;
}
export interface CalendarState {
 /** What is shown could not be read again, or some of it: the notice over it. */
 notUpdated?: string | null;
 /** The caller's requests could not be read again: those of before count. */
 requestsNotUpdated?: boolean;
 events: CalendarEvent[]; isLoading: boolean; pageVisible: boolean; previousPage: HTMLElement | null;
 currentDate: Date; viewMode: string; rangeStart: Date | null; rangeEnd: Date | null; sidebarCollapsed: boolean | null;
 settings: CalendarSettings; userDataMap: Map<string, {isFavorite: boolean; isWatched: boolean}>;
 activeFilters: Set<string>; expandedGroups: Set<string>; filterMatchMode: string; filterInvert: boolean;
 requestedItems: Set<string>; requestedLoaded: boolean; requestedLoading: boolean;
 locationSignature: string | null; locationUnsubscribe: (() => void) | null; _customTabContainer: HTMLElement | null;
 filtersRestored?: boolean; error?: string | null; requestError?: string | null; /** Trying again does not help then. */ requestsNoAccount?: boolean;
}
export interface CalendarInternal {
 state: CalendarState; initializeEntry(): void;
 STATUS_COLORS: {CinemaRelease: string; DigitalRelease: string; PhysicalRelease: string; Episode: string; Anime: string};
 offersFilter(type: string): boolean; saveFilters(): void; setStoredCollapse(value: boolean): void; setStoredShowUnmonitored(value: boolean): void; loadSettings(): void;
 months: ReturnType<typeof createMonths>; showRange(start: Date, end: Date): boolean;
 fetchCalendarEvents(start: Date, end: Date, only?: 'missing' | 'stale' | 'look'): Promise<boolean | null>; ensureRequestData(): Promise<void>; refreshRequestData(): Promise<void>; outdate(shown: boolean): void;
 filterEvents(events: CalendarEvent[]): CalendarEvent[]; groupEventsByDate(events: CalendarEvent[]): Record<string, CalendarEvent[]>;
 searchFromProviders(event: CalendarEvent, options?: {preferSeries?: boolean}): Promise<string | null>;
 getRangeForView(date: Date, mode: string): {start: Date; end: Date}; getDaysInMonth(date: Date): number; getFirstDayOfMonth(date: Date): number;
 isTodayDate(date: Date): boolean; formatRangeLabel(): string; formatHourLabel(hour: number): string; locale(): string | undefined;
 renderEvent(event: CalendarEvent): string; renderAgendaEvent(event: CalendarEvent): string; renderCardItems(events: CalendarEvent[]): string;
 collapseEpisodes(events: CalendarEvent[]): CalendarEvent[]; eventHasTime(event: CalendarEvent): boolean; compareEventsWithinDay(a: CalendarEvent,b: CalendarEvent): number;
 updateDisplayModeButtons(): void; toggleSidebarCollapsed(): void; renderPage(target?: HTMLElement): void; syncPageModeClasses(): void; createPageContainer(): HTMLElement;
 loadAllData(): Promise<void>; openRange(): Promise<void>; isShown(): boolean; prepare(): void; setViewMode(mode: string): void; setDisplayMode(mode: string): void; shiftPeriod(direction: string): void;
 goToday(): void; takeOver(change: LiveChange, shown: boolean): void; toggleFilter(type: string): void; toggleShowUnmonitored(): void; toggleCollapseEpisodes(): void; handleEventClick(event: Event): void; injectStyles(opened?: boolean): void;
}
export interface CalendarFacade extends Pick<CalendarInternal,'setViewMode'|'shiftPeriod'|'goToday'|'toggleFilter'|'toggleShowUnmonitored'|'toggleCollapseEpisodes'|'renderPage'|'injectStyles'|'loadSettings'|'handleEventClick'|'setDisplayMode'|'prepare'> {
 initialize(): void; showPage(): void; hidePage(): void; refresh(): Promise<void>; renderForCustomTab(target?: HTMLElement, again?: boolean): void;
}
