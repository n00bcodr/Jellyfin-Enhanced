import { createHarness } from './harness.mjs';
import { sessionStub, sharedWindow } from './shared-window.mjs';

const CARD = '<div class="card"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div></div><div class="cardText">Show</div></div></div>';

/**
 * The real quality renderer, stream detection, series summary and layout on one card, with only pipeline discovery
 * stubbed. Call it at the top level of a test file; each test then gets the renderer after a sign-in, with nothing
 * cached, the settings it asks for and a new card.
 * @param {{ html?: string, t: (key: string, params?: object) => string, layout?: boolean }} page
 *   layout: load the layout too (default), not only the renderer.
 * @returns {(t: import('node:test').TestContext, options?: { settings?: object, plugin?: object, stored?: object, own?: boolean }) => object}
 *   stored: the entries of the browser's own tag cache, which is then on. own: newly loaded modules in a window of the
 *   test's own, for a test that changes a browser prototype or what the modules remember for the page's lifetime.
 */
export function qualityTags({ html = CARD, t: translate, layout = true }) {
  const open = () => {
    const h = createHarness({ JE: {
      t: translate, currentSettings: {}, pluginConfig: {}, session: sessionStub('a', 's'), _cacheManager: { register() {}, markDirty() {} },
      tagPipeline: { tagStripRevision: () => 'none', clearProcessed() {}, scheduleScan() {},
        registerRenderer: (key, renderer) => { if (key === 'quality') h.registered = renderer; } },
    } });
    for (const file of ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', ...(layout ? ['core/tag-layout.js'] : []), 'tags/qualitytags.js']) h.load(file);
    return h;
  };
  const reset = (h, { settings, plugin, stored } = {}) => {
    const { JE } = h;
    h.registered?.onServerCacheRefresh();
    JE.session.signIn();
    JE.t = translate;
    JE.currentSettings = { qualityTagsEnabled: true, qualityTagsPreferredAudioLanguage: 'none', tagLabelDensity: 'full', ...settings };
    JE.pluginConfig = { TagCacheServerMode: true, ...(stored ? { EnableTagsLocalStorageFallback: true } : {}), ...plugin };
    h.document.getElementById('quality-tag-enhanced-style')?.remove();
    h.document.body.innerHTML = html;
    if (stored) {
      h.window.localStorage.setItem('JellyfinEnhanced-qualityTagsCache:identity-owner', 's:a');
      h.window.localStorage.setItem('JellyfinEnhanced-qualityTagsCache', JSON.stringify(stored));
    }
    JE.initializeQualityTags();
  };
  const shared = sharedWindow({ open, reset });
  return (t, { own = false, ...options } = {}) => {
    let h;
    if (own) { h = open(); t.after(() => h.close()); reset(h, options); } else h = shared(t, options);
    const { document, JE, registered } = h;
    const card = document.querySelector('.cardImageContainer, .je-tag-host');
    const labels = () => Array.from(document.querySelectorAll('.quality-overlay-label'), el => el.textContent);
    /** Take the tags off the card, as the pipeline does before it draws the card again. */
    const clear = () => { JE.core.tagLayout?.clearCard(card); delete card.closest('.card').dataset.jeQualityTagged; };
    // The pipeline hands every batch render the Spoiler Guard revision it was fetched under.
    const renderer = { ...registered, render: (el, item, extras = {}) => registered.render(el, item, { stripRevision: 'none', ...extras }) };
    return {
      ...h, card, labels, clear, renderer,
      /** Draw a server-cache entry on the empty card and read its chips. */
      render(entry, id = 'series') { clear(); renderer.renderFromServerCache(card, entry, id); return labels(); },
      /** The same for an item of a batch request. */
      renderBatch(item, extras) { clear(); renderer.render(card, item, extras); return labels(); },
    };
  };
}
