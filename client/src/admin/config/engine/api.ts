import type { AdminConfig } from '../domain/config';
import type { AlertInput, ConfirmLabels } from './dialogs';
import type { MountLifecycle } from './lifecycle';
import type { SectionMap, SectionSpec } from './schema';

export interface MountOptions {
    /** false renders the sections only (no sidebar, no event wiring): used to read the finished page offline. */
    shell?: boolean;
    /** Releases the mount's listeners, observers and timers; a later mount replaces an earlier one. */
    lifecycle?: MountLifecycle;
}

export interface DashboardSource {
    showLoadingMsg?(): void;
    hideLoadingMsg?(): void;
    processPluginConfigurationUpdateResult?(result?: unknown): void;
    /** Jellyfin's own message, which any of its pages can show. */
    alert?(message: string): void;
}

export interface EngineDashboard {
    showLoadingMsg(): void;
    hideLoadingMsg(): void;
    processPluginConfigurationUpdateResult(result?: unknown): void;
    alert(options: string | AlertInput): Promise<void>;
    confirm(message: string, title?: string, callback?: (accepted: boolean) => void): Promise<boolean>;
}

/** window.JEAdmin: the schema-driven settings engine. */
export interface AdminEngine {
    sections: Record<string, SectionSpec>;
    alert(options?: string | AlertInput): Promise<void>;
    confirm(message: string, title?: string, danger?: boolean, labels?: ConfirmLabels): Promise<boolean>;
    dashboardShim(real?: DashboardSource): EngineDashboard;
    define(sections: SectionMap): void;
    mount(root?: ParentNode, options?: MountOptions): void;
    /**
     * mount() in the parts it consists of, to be run in this order: the sidebar with the cards of one tab, which can
     * then be painted; the cards of each other tab; and what connects them. Nothing but the first tab's cards may be
     * looked for before the last part has run.
     * @param first The id of the tab to draw first; null for none.
     */
    mountInParts(lifecycle: MountLifecycle, first: string | null, root?: ParentNode): Array<() => void>;
    /**
     * Fill the fields it knows from a configuration.
     * @param only The settings stored elsewhere while the page is in use: only their fields are filled, and the others
     * still count as changed for "apply to all users". Null or none for all of them.
     */
    load(config: AdminConfig, only?: ReadonlySet<string> | null): void;
    collect(config: AdminConfig): AdminConfig;
    /** @param properties The settings every user has now, when that is not all of them: the others are still offered. */
    markApplied(properties?: readonly string[]): void;
    /** Settings were held or let go: their linked copies follow, and so does what is shown only with them. */
    followHeld(): void;
    setPerUser(properties: readonly string[]): void;
    /** The label and the control id of the field that edits a configuration property. */
    labelOf(property: string): string | undefined;
    idOf(property: string): string | undefined;
    /** The title of a card. */
    sectionTitle(card: Element): string;
    /** Set one parameter of the page's address (tab, card, jeSection), or remove it with no value, without navigating. */
    setHash(key: string, value: string | null | undefined): void;
    /** Show the card an address names on the tab of this sidebar button. */
    openCard(button: Element | null | undefined, slug: string | null | undefined): void;
    /** Put the analytics icon on every setting whose property the usage report carries (GET usage/fields). Without a list: again, with the last one. */
    markAnalytics(properties?: readonly string[]): void;
    /**
     * Listen on document only while the copy of the page that adds the listener is the live one: jellyfin-web may hold
     * several copies, and a plain listener from an older one keeps acting.
     */
    onDocument<K extends keyof DocumentEventMap>(type: K, listener: (event: DocumentEventMap[K]) => void, signal?: AbortSignal, capture?: boolean): void;
    onDocument(type: string, listener: (event: Event) => void, signal?: AbortSignal, capture?: boolean): void;
}
