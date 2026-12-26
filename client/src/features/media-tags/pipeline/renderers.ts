import type { PipelineRenderer, PipelineRendererConfig } from './contract';
import { logPrefix, type PipelineFns, type PipelineState, TAG_SETTING_KEYS } from './state';
import type { TagRuntimeBridge } from './tag-pipeline';

// ── Pipeline-level exclusions ─────────────────────────────────────
// Elements matching these selectors are skipped before any renderer runs.
// This catches contexts where tags should never appear regardless of which
// renderers are enabled, and avoids the cardScalable vs cardImageContainer
// mismatch that can cause renderer-level shouldIgnoreElement to miss.
const PIPELINE_SKIP_SELECTORS = [
    '.chapterCardImageContainer',           // Scenes / chapters
    '#indexPage .verticalSection.MyMedia .cardImageContainer', // My Media row
    '.formDialog .cardImageContainer',       // Modal dialogs
    '#pluginsPage .cardImageContainer',      // Admin pages
    '#pluginCatalogPage .cardImageContainer',
    '#devicesPage .cardImageContainer',
    '#mediaLibraryPage .cardImageContainer',
    '.listItemImage:not(.listItemImage-large)', // Small list rows (Playlists, Albums); listItemImage-large (e.g. episode lists) is big enough for overlays
    '.jellyseerr-card .cardImageContainer',  // Seerr cards (search, discovery, recommendations): TMDB posters, no Jellyfin item id, so they can never get tags — mark them processed instead of re-walking them on every scan
];
// One ancestor walk per card: closest() with a selector list matches the
// element itself or any ancestor against every selector in one pass, which
// is what matches()||closest() per selector did in eight passes.
const PIPELINE_SKIP_SELECTOR = PIPELINE_SKIP_SELECTORS.join(', ');

/**
 * The registered tag renderers: which cards to skip, registration, and whether any tag type is on.
 * @param s - The pipeline's shared mutable state (state.ts).
 * @param JE - The tag runtime bridge.
 * @param deps - The other pipeline modules' functions, filled in by createTagPipeline before any of them runs.
 */
export function createRenderers(s: PipelineState, JE: TagRuntimeBridge, deps: PipelineFns) {
    /**
     * Check if an element should be skipped by the pipeline entirely.
     * @param el - The cardImageContainer element.
     * */
    function shouldSkipElement(el: HTMLElement): boolean {
        return el.closest(PIPELINE_SKIP_SELECTOR) !== null;
    }


    // ── Renderer Registration ──────────────────────────────────────────

    /**
     * Register a tag renderer with the pipeline.
     * @param name - Unique renderer name (e.g., 'genre', 'quality')
     * @param config.render - (el, item, extras) => void. Renders the overlay.
     *   `extras` contains: { firstEpisode, parentSeries, ratingParentSeries, renderTarget,
     *   stripRevision } (stripRevision: the answer's Spoiler Guard tag strip revision, null
     *   when the item did not come from /tag-data)
     * @param [config.returned] - (el, entry, itemId) => void. The tags it drew from this very entry are back on the page
     *   (kept-cards.ts), in a new card at the same spot. A renderer that draws from more than the entry, the spot and the
     *   settings checks the rest here, and draws its tags again if they would differ.
     * @param config.isEnabled - () => boolean. Checked before rendering.
     * @param [config.renderFromCache] - (el, itemId) => boolean. Try to render from
     *   localStorage/hot cache without any API call. Returns true if rendered successfully.
     *   This is called BEFORE any batch fetch to handle revisited pages instantly.
     * @param [config.needsFirstEpisode=false] - Whether Series/Season items need first episode data.
     * @param [config.needsParentSeries] - (item) => boolean. Whether this Season/Episode is drawn with its
     *   parent Series' data. Without it no series is looked up for the renderer.
     * @param [config.needsLatestEpisode=false] - Whether the /tag-data batch should resolve
     *   Series/Season LatestEpisodeAdded (one extra server query per container, so only on request).
     * @param [config.injectCss] - Called once on registration to inject styles.
     * @param [config.cleanup] - Called to clean up old overlays before re-render.
     */
    function registerRenderer(name: string, config: PipelineRendererConfig) {
        s.renderers.set(name, {
            render: config.render,
            renderFromCache: config.renderFromCache || null,
            renderFromServerCache: config.renderFromServerCache || null,
            returned: config.returned || null,
            onServerCacheRefresh: config.onServerCacheRefresh || null,
            undraw: config.undraw || null,
            isEnabled: config.isEnabled,
            needsFirstEpisode: config.needsFirstEpisode || false,
            needsParentSeries: config.needsParentSeries || null,
            needsLatestEpisode: config.needsLatestEpisode || false,
            injectCss: config.injectCss || null,
            cleanup: config.cleanup || null,
        });
        if (config.injectCss) {
            try { config.injectCss(); } catch (e) {
                console.warn(`${logPrefix} Failed to inject CSS for ${name}:`, e);
            }
        }
        console.log(`${logPrefix} Renderer registered: ${name} (total: ${s.renderers.size})`);
        // (A renderer can register late, after its user switched to one with
        // every tag type off: then there is still nothing to start.)
        if (s.startWhenRendererRegisters && anyTagTypeEnabled()) {
            deps.initialize();
            return;
        }

        // Cards already on the page get this renderer's tags too.
        deps.resetCards();
        deps.scheduleScan();
    }


    /** Have every enabled renderer draw one card; the layout places what they made in one go. */
    function drawWithRenderers(draw: (renderer: PipelineRenderer, name: string) => void): void {
        const drawAll = () => {
            for (const [name, renderer] of s.renderers) {
                if (!renderer.isEnabled()) continue;
                try { draw(renderer, name); } catch (err) { console.warn(`${logPrefix} Renderer "${name}" failed:`, err); }
            }
        };
        const layout = JE.core.tagLayout;
        if (layout?.placeTogether) layout.placeTogether(drawAll);
        else drawAll();
    }

    /**
     * Whether the user has any poster tag type on. Read from the settings as
     * well as the registered renderers, because a renderer can register after
     * the pipeline starts (quality tags wait for Jellyfin's audio preference).
     * */
    function anyTagTypeEnabled(): boolean {
        return TAG_SETTING_KEYS.some((key) => !!JE.currentSettings?.[key]) || hasAnyEnabledRenderer();
    }


    /** Whether a registered renderer is on. */
    function hasAnyEnabledRenderer(): boolean {
        for (const [, r] of s.renderers) {
            if (r.isEnabled()) return true;
        }
        return false;
    }

    return { shouldSkipElement, registerRenderer, drawWithRenderers, anyTagTypeEnabled, hasAnyEnabledRenderer };
}
