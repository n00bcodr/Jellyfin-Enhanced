import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHarness } from '../../helpers/harness.mjs';

// The lean tag-cache form (every GET tag-cache?ids= answer, Features/MediaTags/Services/TagCache/TagCacheLeanWire.cs) leaves out subtitle streams
// and the stream fields no web reader uses. tests/fixtures/tag-cache-lean-wire.json holds production-shaped
// entries as the server writes them in both forms (PerfRound2TagCacheResponseTests holds the server to it).
// The server decides on the full entry (native poster tags, rules), the browser draws from the lean one, so every
// renderer that reads an entry's streams must draw exactly the same from either.

const fixture = JSON.parse(readFileSync(new URL('../../../fixtures/tag-cache-lean-wire.json', import.meta.url), 'utf8'));
const ids = Object.keys(fixture.entries);
const copy = value => JSON.parse(JSON.stringify(value));
const MULTI = 'a1000000000000000000000000000001';
const SECOND_VERSION = 'b1000000000000000000000000000002';

test('the fixture\'s lean entries are its full entries without subtitle streams or the unread stream fields', () => {
  assert.ok(ids.length >= 9);
  assert.deepEqual(Object.keys(fixture.lean), ids);
  for (const id of ids) {
    const full = fixture.entries[id];
    const lean = fixture.lean[id];
    const streams = full.StreamData?.Streams;
    assert.deepEqual({ ...lean, StreamData: undefined }, { ...full, StreamData: undefined }, `${id}: only StreamData differs`);
    if (!Array.isArray(streams)) { assert.deepEqual(lean, full); continue; }
    assert.ok(lean.StreamData.Streams.every(stream => stream.Type !== 'Subtitle' && !('IsHearingImpaired' in stream)), id);
  }
  // Production-shaped: subtitles (SDH among them), interlaced video, commentary audio, several versions.
  const all = ids.flatMap(id => fixture.entries[id].StreamData?.Streams || []);
  assert.ok(all.some(s => s.Type === 'Subtitle' && s.IsHearingImpaired === true));
  assert.ok(all.some(s => s.Type === 'Video' && s.IsInterlaced === true));
  assert.ok(all.some(s => s.Type === 'Video' && s.Language) && all.some(s => s.Type === 'Audio' && s.CodecTag));
  assert.equal(fixture.entries[MULTI].StreamData.Sources.length, 2);
});

/** The real quality renderer with only pipeline discovery stubbed (as features-quality-display.test.mjs). */
function qualityHarness(t, settings) {
  const renderers = new Map();
  const h = createHarness({ html: '<div class="card"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div></div><div class="cardText">Title</div></div></div>',
    JE: { t: key => key,
      currentSettings: { qualityTagsEnabled: true, qualityTagsPreferredAudioLanguage: 'none', tagLabelDensity: 'full', tagLayoutSettingsVersion: 1, tagLayout: 'corners', ...settings },
      pluginConfig: { TagCacheServerMode: true },
      session: { getUserId: () => 'a', getServerId: () => 's', onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} },
      tagPipeline: { tagStripRevision: () => 'none', registerRenderer: (key, renderer) => renderers.set(key, renderer), clearProcessed() {}, scheduleScan() {} } } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/qualitytags.js']) h.load(file);
  h.JE.initializeQualityTags();
  const card = h.document.querySelector('.cardImageContainer');
  /** Draw one entry on the card; the labels and the card's markup. */
  h.draw = (entry, id) => {
    h.JE.core.tagLayout.clearCard(card);
    delete h.document.querySelector('.card').dataset.jeQualityTagged;
    renderers.get('quality').renderFromServerCache(card, entry, id);
    return { labels: [...h.document.querySelectorAll('.quality-overlay-label')].map(el => el.textContent), html: h.document.querySelector('.card').outerHTML };
  };
  // The first draw creates the card's tag host; draw once so every compared draw reuses it alike.
  h.draw(copy(fixture.entries[MULTI]), MULTI);
  return h;
}

const ALL_MODES = { qualityAudioDisplayMode: 'all', qualityVideoCodecDisplayMode: 'all', qualityHdrDisplayMode: 'all' };
const EVERY_CATEGORY = { showSourceTag: true, showEditionTag: true, showRuntimeTag: true, showAspectRatioTag: true, showFrameRateTag: true, showVersionsTag: true };

for (const [name, settings, pick] of [
  ['default settings', {}],
  ['every category, All display modes', { ...EVERY_CATEGORY, ...ALL_MODES }],
  ['a preferred audio language (French)', { qualityTagsPreferredAudioLanguage: 'fre', ...ALL_MODES }],
  ['a preferred audio language (English)', { qualityTagsPreferredAudioLanguage: 'eng', ...EVERY_CATEGORY }],
  ['a legacy settings document (legacy sound vocabulary)', { tagLayoutSettingsVersion: undefined, ...ALL_MODES }],
  ['compact labels', { tagLabelDensity: 'compact', ...EVERY_CATEGORY }],
  ['series aggregation: latest', { seriesQualityAggregation: 'latest', ...ALL_MODES }],
  ['series aggregation: best', { seriesQualityAggregation: 'best', ...EVERY_CATEGORY }],
  ['the remembered second version', { ...EVERY_CATEGORY, ...ALL_MODES }, SECOND_VERSION],
]) {
  test(`quality tags draw the same from the full and lean forms: ${name}`, t => {
    const h = qualityHarness(t, settings);
    if (pick) h.window.localStorage.setItem('je-quality-source:s:a', JSON.stringify({ [MULTI]: pick }));
    let drew = 0;
    for (const id of ids) {
      const full = h.draw(copy(fixture.entries[id]), id);
      const lean = h.draw(copy(fixture.lean[id]), id);
      assert.deepEqual(lean, full, id);
      if (full.labels.length) drew++;
    }
    assert.ok(drew >= 5, 'most entries draw something, so the comparison means something');
    if (pick) assert.ok(h.draw(copy(fixture.lean[MULTI]), MULTI).labels.includes('1080i'), 'the second version is the interlaced one');
  });
}

/** The real language renderer (as features-language-display.test.mjs). */
function languageHarness(t, settings) {
  const registrations = new Map();
  const h = createHarness({ html: '<div class="card" data-id="a"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div></div><div class="cardText">Title</div></div></div>',
    JE: { currentSettings: { languageTagsEnabled: true, ...settings }, pluginConfig: { TagCacheServerMode: true }, t: key => key,
      cdn: { flagSvg: code => `/flags/${code}.svg` }, session: { getUserId: () => 'a', getServerId: () => 's', onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} }, tagPipeline: { tagStripRevision: () => 'none', registerRenderer: (key, value) => registrations.set(key, value), clearProcessed() {}, scheduleScan() {} } } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/media-language.js', 'tags/languagetags.js']) h.load(file);
  h.JE.initializeLanguageTags();
  const target = h.document.querySelector('.cardScalable');
  h.draw = (entry) => {
    h.JE.core.tagLayout.clearCard(target);
    delete h.document.querySelector('.card').dataset.jeLanguageTagged;
    registrations.get('language').renderFromServerCache(target, entry);
    return h.document.querySelector('.card').outerHTML;
  };
  // The first draw creates the card's tag host; draw once so every compared draw reuses it alike.
  h.draw(copy(fixture.entries[MULTI]));
  return h;
}

for (const [name, settings] of [['audio only', {}], ['with subtitles', { languageTagsShowSubtitles: true }], ['codes with subtitles', { languageTagsStyle: 'codes', languageTagsShowSubtitles: true, tagLayoutSettingsVersion: 1 }]]) {
  test(`language tags draw the same from the full and lean forms: ${name}`, t => {
    const h = languageHarness(t, settings);
    let drew = 0;
    for (const id of ids) {
      const full = h.draw(copy(fixture.entries[id]));
      assert.equal(h.draw(copy(fixture.lean[id])), full, id);
      if (full.includes('language-overlay-container')) drew++;
    }
    assert.ok(drew >= 4);
  });
}

const NOW = 1760000000000;

/**
 * Status Tags with the direct-play warning over a stubbed PlaybackInfo (every answer a transcode), one card per
 * fixture entry. The warning is the Status family that reads an entry's streams and sources: whether the media
 * was probed, its fingerprint (`media`), its versions and whether it is a .strm.
 */
function statusHarness(t) {
  const renderers = new Map();
  const requests = [];
  const idle = [];
  class Observer {
    constructor(callback) { this.callback = callback; }
    observe(target) { this.callback([{ target, isIntersecting: true }]); }
    unobserve() {}
    disconnect() {}
  }
  const streams = [{ Type: 'Video', Codec: 'hevc', Index: 0 }, { Type: 'Audio', Codec: 'dts', Index: 1 }];
  const h = createHarness({
    html: ids.map(id => `<div class="card" data-id="${id}"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div><div class="je-tag-host"></div></div><div class="cardText">Title</div></div></div>`).join(''),
    globals: { IntersectionObserver: Observer, requestIdleCallback: (fn) => { idle.push(fn); return idle.length; } },
    JE: {
      currentSettings: { statusTagsEnabled: true, statusTagsTrending: false, statusTagsDirectPlay: true },
      pluginConfig: { StatusTagsEnabled: true, TmdbEnabled: false, TagCacheServerMode: true },
      t: key => key,
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} },
      tagPipeline: { tagStripRevision: () => 'none', registerRenderer: (name, r) => renderers.set(name, r), getRenderer: name => renderers.get(name), peekServerEntry: () => null, clearProcessed() {}, scheduleScan() {} },
    },
    apiClient: {
      getUrl: (path, params) => (params ? `${path}?${new URLSearchParams(params)}` : path),
      getCurrentUserId: () => 'user-a',
      ajax: async (request) => {
        assert.ok(request.url.includes('status-tags/trending'), `unexpected ApiClient request ${request.url}`);
        return { source: null, movies: {}, series: {} };
      },
    },
    fetch: async (url, init) => {
      const id = /Items\/([^/]+)\/PlaybackInfo/.exec(url)?.[1];
      assert.ok(id, `unexpected request ${url}`);
      requests.push({ id, url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ MediaSources: [{ SupportsDirectPlay: false, SupportsDirectStream: false, Container: 'mkv', TranscodeReasons: ['VideoCodecNotSupported'], MediaStreams: streams, DefaultAudioStreamIndex: 1 }] }) };
    },
  });
  t.after(() => h.close());
  h.window.Date.now = () => NOW;
  h.document.documentElement.setAttribute('lang', 'en-US');
  for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'tags/tag-direct-play.js', 'tags/status-vocabulary.js', 'tags/statustags.js']) h.load(file);
  h.JE.initializeStatusTags();
  const hosts = [...h.document.querySelectorAll('.je-tag-host')];
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  return Object.assign(h, {
    requests,
    /** Draw every entry of `form` on its card, then run the idle slices and answers. */
    async show(form) {
      ids.forEach((id, i) => {
        delete hosts[i].closest('.card').dataset.jeStatusTagged;
        hosts[i].querySelectorAll('.status-overlay-container').forEach(n => n.remove());
        renderers.get('status').renderFromServerCache(hosts[i], copy(form[id]), id);
      });
      for (let i = 0; i < 4; i++) {
        for (const fn of idle.splice(0)) fn({ timeRemaining: () => 50, didTimeout: false });
        await settle(); await settle();
      }
      return hosts.map(host => host.innerHTML);
    },
  });
}

test('the direct-play warning asks about, fingerprints and badges the same items from the full and lean forms', async t => {
  const full = statusHarness(t);
  const fullCards = await full.show(fixture.entries);
  const lean = statusHarness(t);
  const leanCards = await lean.show(fixture.lean);
  assert.deepEqual(lean.requests, full.requests);
  assert.deepEqual(leanCards, fullCards);
  // Probed video items, and one without a stream list, are asked about; the subtitles-only, unprobed, .strm,
  // series and collection entries are not (nor the new episode, whose added badge comes first).
  assert.deepEqual(full.requests.map(r => r.id).sort(), ['a1000000000000000000000000000001', 'a1000000000000000000000000000006', 'a1000000000000000000000000000009']);
  assert.ok(fullCards.filter(html => html.includes('status-tag')).length >= 4);
  // The same page, handed the other form of the same items:
  // the same media fingerprint, so the answers already given still badge the cards and nothing is asked again.
  const again = await full.show(fixture.lean);
  assert.equal(full.requests.length, 3);
  assert.deepEqual(again, fullCards);
});
