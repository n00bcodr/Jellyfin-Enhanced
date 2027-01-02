import type { LayoutDocument, Layout, Group } from './layout-rules';
import type { TagLook } from './tag-look';
import type { PosterColours } from './poster-colours';
export interface CardController {
    host: HTMLElement;
    itemId: string;
    groups: Map<Group, {
        master: HTMLElement;
        seq: number;
    }>;
    nodes: Map<Group, HTMLElement[]>;
    outlet: HTMLElement | null;
    pill: HTMLElement | null;
    layout: Layout | null;
    seq: number;
    arrived?: Map<Group, number>;
    narrow?: boolean;
    moreTip?: HTMLElement | null;
    described?: HTMLElement | null;
    lookKey: string;
    pendingPresentation?: boolean;
    /** The settings it was last laid out under (looks.ts settingsNow). */
    presentedUnder?: SettingsNow;
    shape: string | null;
    /** It is to be fitted again when the state it is waited out of ends (snap.ts snapLater). */
    refit?: boolean;
    /** Elements of the card the page's CSS moves or makes a layer (flow.ts layeredFlow). */
    layered: Set<HTMLElement>;
    /** The kinds of slot the card holds now (flow.ts laidOutAlike). */
    kinds: string;
    /** The kinds it held when it was last let into flow. */
    flowKinds: string;
}
/** The settings of one revision (state.ts settingsRevision): which tag types are on, and all else in the user's and the plugin's. */
export interface SettingsNow { readonly revision: number; readonly types: string; readonly rest: string }
export interface LayoutHost {
    currentSettings?: LayoutDocument & {
        tagsHideOnHover?: unknown;
    };
    pluginConfig?: LayoutDocument;
    core: {
        tagLook?: TagLook | undefined;
        ui?: {
            injectCss(id: string, css: string): unknown;
            isScrolling(): boolean;
        };
        dom?: {
            afterNextPaint(callback: () => void): unknown;
        };
        tagRenderer?: {
            isIgnoredContext(host: HTMLElement): boolean;
        };
        tagScopes?: {
            excludes(group: string, element: HTMLElement): boolean;
        };
        /** Hidden tags (pipeline/tag-hidden.ts), read at call time. */
        tagHidden?: Pick<import('../pipeline/tag-hidden').TagHidden, 'any' | 'hides' | 'hidesAgeRating'> | undefined;
        /** Tag text (pipeline/tag-text.ts), read at call time. */
        tagText?: import('../pipeline/tag-text').TagText | undefined;
        /** Quality tag and award images (pipeline/tag-images.ts), read at call time. */
        tagImages?: import('../pipeline/tag-images').TagImages | undefined;
    };
    tagPosterColours?: Pick<PosterColours, 'track' | 'release'>;
    /** The status-tag backdrop painter (types/status/backdrop/), once its group has loaded. */
    statusTagBackdrop?: { release?(host: HTMLElement): void; resume?(host: HTMLElement): void; releasedBack?(): boolean | null } | undefined;
    /** Draw the cards on screen that are to be drawn in the next idle moment (the tag pipeline: a tag type came on). */
    drawDue?(): void;
    session?: {
        onUserChange?(name: string, callback: () => void): unknown;
    };
    t(key: string, values?: {
        tags: string;
    }): string;
}
