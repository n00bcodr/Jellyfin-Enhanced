/**
 * media-tags' public API (frontend.md §2.3): types only, no runtime code. Another feature imports these with
 * `import type … from '…/media-tags/public-api'` (feature-boundaries rule 1).
 */
import type { PanelContext } from '../settings-panel/public-api';
import type { TagGroupEditorApi, TagGroupEditorData } from './settings/ui-panel-tag-editor';
import type { TagLooksPanel } from './settings/ui-panel-tag-looks';
import type { TagPortableTools, WireTagPortable } from './settings/ui-panel-tag-portable';
import type { PreviewInteraction, PreviewInteractionOptions } from './settings/tag-preview-interaction';
import type { TagPreview, TagPreviewData, TagPreviewOptions } from './settings/ui-panel-tag-preview';

/**
 * media-tags' `JE.mediaTagsSettingsUi` facade (step C4), published by core/tag-layout.js together with
 * `JE.core.tagLayout`. `registry` forwards, on each read, the settings registry `JE.internals.enhancedUi` (where the
 * Media Tags panels put their members): the admin configuration page's Media Tags tab waits for it before it draws.
 */
export interface MediaTagsSettingsUiFacade { readonly registry: MediaTagsSettingsUi | undefined }

/** The open hub's controls other sections and tests drive (settings/ui-panel-media-tags.ts). */
export interface MediaTagsHubApi {
    /** Show the settings as they are now, after something other than the section's own controls set them. */
    follow(): void;
    openTab(tab: string, options?: { focus?: boolean; focusTab?: boolean }): boolean;
    announce(message: string): void;
    refreshPreview(): void;
    hasPreview(): boolean;
    searchIndex(): Array<{ label: string; path: string; el: HTMLElement }>;
    reveal(el: HTMLElement): void;
    dispose(): void;
}

/**
 * The Media Tags panels' members of `JE.internals.enhancedUi` (settings-panel/registry.ts `EnhancedUi` extends
 * this; same runtime object and key). Every member is optional: each settings/ module fills its own part when it
 * loads, in manifest order.
 */
export interface MediaTagsSettingsUi {
    buildMediaTagsHubHtml?: (ctx: PanelContext) => string;
    /** The same section as an element, apart from the page: for a panel that opened before this code ran. */
    buildMediaTagsHub?: (ctx: PanelContext) => HTMLElement | null;
    wireMediaTagsHub?: (ctx: PanelContext) => void;
    wireTagLooks?: (ctx: PanelContext) => void;
    tagLooksPanel?: TagLooksPanel;
    tagPortable?: TagPortableTools;
    buildTagPortableHtml?: () => string;
    wireTagPortable?: WireTagPortable;
    wireTagGroupEditor?: (ctx: PanelContext) => void;
    buildTagGroupEditorHtml?: (ctx: PanelContext) => string;
    tagGroupEditor?: TagGroupEditorApi | null;
    tagGroupEditorData?: TagGroupEditorData;
    mediaTagsHub?: MediaTagsHubApi | null;
    bindTagPreviewInteraction?: (cards: readonly HTMLElement[], view: HTMLElement, options?: PreviewInteractionOptions) => PreviewInteraction;
    createTagPreview?: (mount: HTMLElement | null, options?: TagPreviewOptions) => TagPreview | null;
    tagPreviewData?: TagPreviewData;
}
// settings-panel/host.ts takes these.
export type { MediaLanguage } from './types/language/media-language';
export type { PosterColours } from './layout/poster-colours';
export type { RatingSources } from './types/ratings/rating-sources';
export type { TagLayout } from './layout/tag-layout';
export type { TagLook } from './layout/tag-look';
