import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createApiClient, createHarness } from './harness.mjs';
import { sharedWindow } from './shared-window.mjs';
import { advance } from './runtime/clock.mjs';

// The Media Tags tab of the configuration page (Configuration/configPage.html,
// #media-tags): the real tab core and every real section module over a mocked
// plugin configuration and server. Each test changes controls the way an administrator does and reads
// back what the page saved.

const LIBRARY = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER_LIBRARY = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/** A configuration as the server hands it out (only the fields the page reads). */
const BASE = {
  AwardsTagsEnabled: false, AwardsTagsPosition: 'top-left', AwardsTagsImdb: true, AwardsTagsCertifiedFresh: true, AwardsTagsOscar: true, AwardsTagsEmmy: true, AwardsTagsLetterboxd: true, AwardsTagsImdbList: 'owner/imdb', AwardsTagsLetterboxdList: 'owner/letterboxd', AwardsTagsRefreshHours: 24, AwardsTagImageSizes: null, AwardsTagImageArrangement: 'stack',
  LogoTagsEnabled: false, LogoTagsPosition: 'bottom-left', LogoTagsMovieMode: 'provider', LogoTagsSeriesMode: 'network', LogoTagsRegion: '', LogoTagsMaxLogos: 1,
  CustomTagsEnabled: false, CustomTagsPosition: 'top-left', CustomTagRules: [], TagScale: 'default', TagGap: 'default', TagEdgeSpacing: 'default',
  QualityTagsEnabled: true, GenreTagsEnabled: false, LanguageTagsEnabled: true, RatingTagsEnabled: true, AgeRatingTagsEnabled: false, StatusTagsEnabled: true, PeopleTagsEnabled: false,
  ShowResolutionTag: true, ShowSourceTag: true, ShowDynamicRangeTag: true, ShowSpecialFormatTag: true, ShowVideoCodecTag: true, ShowAudioInfoTag: true, ShowEditionTag: true, ShowLowQualitySourceTag: false,
  ResolutionTagOrder: 1, SourceTagOrder: 2, DynamicRangeTagOrder: 3, SpecialFormatTagOrder: 4, VideoCodecTagOrder: 5, AudioInfoTagOrder: 6, EditionTagOrder: 7,
  SeriesQualityAggregation: 'representative', QualityTagsPreferredAudioLanguage: '', QualityTagsAudioLanguageFromUser: false,
  QualityTagsPosition: 'top-left', GenreTagsPosition: 'top-right', LanguageTagsPosition: 'bottom-left', RatingTagsPosition: 'bottom-right', AgeRatingTagsPosition: 'bottom-right', StatusTagsPosition: 'top-right',
  LanguageTagsPriority: '', LanguageTagsPriorityStrict: false, LanguageTagsMergeRegions: false, LanguageTagsShowAudio: true, LanguageTagsShowSubtitles: false, LanguageTagsStyle: 'flags', LanguageTagsCountBadge: 'off',
  RatingTagsOnMovies: true, RatingTagsOnSeries: true, RatingTagsOnSeasons: true, RatingTagsOnEpisodes: true, RatingTagsOnContinueWatching: true, RatingTagsOnNextUp: true,
  RatingTagsShowCommunity: true, RatingTagsShowCritic: true, RatingTagsMinScore: 0, RatingTagsColorByScore: false, ShowRatingInPlayer: true,
  StatusTagsJustAdded: true, StatusTagsNewRelease: true, StatusTagsTrending: true, StatusTagsSchedule: true, StatusTagsMilestones: true, StatusTagsSeriesStatus: false, StatusTagsJustAddedDays: 7, StatusTagsNewReleaseDays: 30,
  StatusTagsLeaving: false, StatusTagsDirectPlay: false, LeavingSoonMaintainerrUrl: '', LeavingSoonMaintainerrApiKey: '', LeavingSoonCollections: '', LeavingSoonRefreshHours: 6,
  // As Jellyfin's plugin configuration API sends them: an unset list is [], an
  // unset object (TagLayouts, TagGroupCaps, TagShapeOverrides, RatingTagsSources) is omitted.
  TagLayout: 'corners', TagLabelDensity: 'full', TagGroupOrder: [], TagLookRules: [],
  TagsHideOnHover: false, DisableTagsOnSearchPage: false,
  TagStylesEnabled: true, TagStyleTarget: 'both', TagStyleOverrides: '', TagStylePreset: 'default', TagStylesAllowUserPreset: false,
  TagCacheServerMode: true, TagCacheExcludeLibraries: false, TagCacheExcludedLibraryIds: '', EnableTagsLocalStorageFallback: false, TagsCacheTtlDays: 30,
  NativePosterTagsEnabled: false, NativePosterTagsWebClientNames: '',
  MdblistApiKey: '', MdblistRatingsEnabled: false, MdblistRatingsFetchEnabled: false, TMDB_API_KEY: 'key',
  // A field this page never touches: saves must keep the server's value.
  DevMode: false,
};

const catalog = { presets: ['default', 'glass'], age: [], groups: { quality: [{ key: '4K', name: '4K' }], ageRating: [], rating: [{ key: 'community', name: 'Community' }], genre: [{ key: 'genre', name: 'Genre' }], status: [{ key: 'added', name: 'Just Added' }], language: [{ key: 'flag', name: 'Flag' }] }, palettes: { default: {}, glass: {} } };

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * POST JellyfinEnhanced/admin/configuration as the server answers it
 * (Shared/MediaTags/PluginConfigurationPatch.cs): refused with the server's values when
 * an expected field moved on (and is not already the requested value),
 * otherwise only the changed fields are written.
 * @param {object} server
 * @param {{Changes: object, Expected?: object}} body
 */
function serverPatch(server, body) {
  const mutation = body.Changes.TagLookItemOverrides;
  if (mutation && !Array.isArray(mutation)) {
    const ids = new Set([...mutation.Remove, ...mutation.Set.map(e => e.ItemId)]);
    body = { Changes: { ...body.Changes, TagLookItemOverrides: [...(server.TagLookItemOverrides || []).filter(e => !ids.has(e.ItemId)), ...mutation.Set].sort((a,b) => b.LockedAt - a.LockedAt) }, Expected: body.Expected };
    if (!body.Changes.TagLookItemOverrides.length) body.Changes.TagLookItemOverrides = null;
  }
  const conflicts = {};
  for (const [key, before] of Object.entries(body.Expected || {})) {
    if (!same(server[key], before) && !same(server[key], body.Changes[key])) conflicts[key] = structuredClone(server[key] ?? null);
  }
  if (Object.keys(conflicts).length) throw { status: 409, json: async () => ({ conflicts }) };
  Object.assign(server, structuredClone(body.Changes));
  const values = structuredClone(body.Changes);
  return { values };
}

const PAGE_URL = 'http://jellyfin.test/web/index.html#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags';
const translate = (key, params) => (params ? `${key}:${Object.values(params).join('|')}` : key);

/**
 * A section draws its own content when its tab is first opened. Most tests read or use one without going there first, so
 * each view they build has had every tab opened once and shows again the one it began with. `asOpened` leaves views as they
 * open.
 */
function openEveryTab(h, asOpened) {
  const { adminTags: A } = h.JE;
  const builders = h.viewBuilders ??= { createPage: A.createPage, activate: A.activate, mountTab: A.mountTab };
  Object.assign(A, builders);
  if (asOpened) return;
  const been = new WeakSet();
  const visited = (ctx) => {
    if (!ctx || been.has(ctx) || ctx.disposed) return ctx;
    been.add(ctx);
    const first = ctx.currentTab();
    for (const id of [...A.TABS.map(tab => tab.id), first]) ctx.openTab(id);
    return ctx;
  };
  for (const [name, build] of Object.entries(builders)) {
    A[name] = (...args) => { const built = build(...args); return typeof built?.then === 'function' ? built.then(visited) : visited(built); };
  }
}

/** The page core and every section module in a browser realm of their own, without a page built yet. */
function openRealm({ url = PAGE_URL, apiClient, session = false, modules = [] } = {}) {
  const h = createHarness({ html: '<div id="jeTaRoot"></div>', url, JE: { t: translate, pluginConfig: {}, currentSettings: {} }, apiClient });
  // jsdom has no canvas: the colour editor's parser gets a minimal 2D context.
  h.window.HTMLCanvasElement.prototype.getContext = () => {
    let fill = '#000000';
    return { get fillStyle() { return fill; }, set fillStyle(v) { if (/^(#[0-9a-f]{6}|rgba?\([\d.,\s]+\))$/i.test(String(v).trim())) fill = String(v).trim().toLowerCase(); } };
  };
  h.window.Element.prototype.scrollIntoView = function () {};
  for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/rating-sources.js', 'enhanced/settingspanel/ui-panel-tag-editor.js', ...modules]) h.load(file);
  if (session) {
    h.JE.core.navigation = { onNavigate: () => {} };
    h.load('core/session.js');
  }
  h.load('enhanced/admintags/admin-tags.js');
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  for (const file of h.JE.adminTags.SECTION_FILES) h.load(`enhanced/admintags/${file}`);
  return h;
}

/** The mocked server's answers, over which a test may lay its own `apiClient` methods and `routes`. */
function serverClient({ server, apiClient = {}, patch, routes = {}, posts, patches }) {
  return {
    // Jellyfin's real ApiClient rejects an empty URL name (as the harness does).
    getUrl: (path, query) => {
      if (!path) throw new Error('Url name cannot be empty');
      return `http://jellyfin.test/${path.replace(/^\//, '')}${query ? `?${new URLSearchParams(query)}` : ''}`;
    },
    getJSON: async () => [{ ItemId: LIBRARY, Name: 'Movies' }, { ItemId: OTHER_LIBRARY, Name: 'Shows' }],
    getPluginConfiguration: async () => structuredClone(server),
    ajax: async (request) => {
      const path = new URL(request.url).pathname;
      if (request.type === 'POST' && path.endsWith('/JellyfinEnhanced/admin/configuration')) {
        const body = JSON.parse(request.data);
        patches.push(structuredClone(body));
        return (patch || ((b) => serverPatch(server, b)))(body);
      }
      if (request.type === 'POST') { posts.push(path); return { message: 'started' }; }
      for (const [suffix, answer] of Object.entries(routes)) if (path.endsWith(suffix)) return answer(request);
      if (path.endsWith('/tag-cache/summary')) return { enabled: true, entries: 1234, lastModified: 0, rebuilding: false };
      if (path.endsWith('/Localization/Cultures')) return [{ TwoLetterISOLanguageName: 'en', DisplayName: 'English' }, { TwoLetterISOLanguageName: 'ja', DisplayName: 'Japanese' }];
      if (path.endsWith('/tag-styles/catalog')) return catalog;
      return null;
    },
    ...apiClient,
  };
}

/**
 * Keep only some sections of the page: section ids ('rules', 'group-rating') or whole tabs ('layout', 'groups'). Drawing
 * and redrawing all 29 is nearly all a page costs, and a test of one section, of saving or of the page's lifecycle reads
 * none of the others. JE_TEST_WHOLE_ADMIN_PAGE=1 builds every page with all of them, to show that no result depends on it.
 */
function keepSections(h, wanted) {
  const { sections } = h.JE.adminTags;
  const all = h.allSections ??= [...sections];
  for (const name of wanted ?? []) if (!all.some(s => s.id === name || s.tab === name)) throw new Error(`the page has no section or tab "${name}"`);
  const whole = !wanted || process.env.JE_TEST_WHOLE_ADMIN_PAGE === '1';
  sections.splice(0, sections.length, ...all.filter(s => whole || wanted.includes(s.id) || wanted.includes(s.tab)));
}

/**
 * End the view the tab shows, for a window that outlives it: the tab forgets a view only when the next one opens, so
 * open one whose administrator signs out while its settings load.
 */
async function endView(h) {
  const { adminTags } = h.JE, view = adminTags?.current?.();
  if (!view) return;
  view.dispose();
  h.window.ApiClient = createApiClient({ getPluginConfiguration: async () => { h.window.ApiClient = undefined; return {}; } });
  const page = h.document.createElement('div');
  page.innerHTML = '<div class="je-tag-admin"></div>';
  await adminTags.activate(page);
  assert.equal(adminTags.current(), null, 'the view has ended');
}

/** What boot() returns around a realm: the page core, what the page sent, and how a test drives it. */
function driver(t, h, { posts, patches, sections, asOpened, end }) {
  keepSections(h, sections);
  openEveryTab(h, asOpened);
  // Views are disposed before the realm closes.
  const cleanup = [];
  t.after(async () => { for (const fn of cleanup.reverse()) fn(); await end?.(); });
  const settle = () => advance(0);
  /** Set a control's value and fire change as a user would. */
  const change = (el, value) => {
    assert.ok(el, 'control exists');
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = value === undefined ? !el.checked : value;
    else el.value = value;
    el.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  };
  return { ...h, A: h.JE.adminTags, posts, patches, settle, change, cleanup };
}

// configPage.html defines the local CDN route (flags in the colour editor).
const pageGlobals = (globals) => ({ jeCdnUrl: (path) => `http://jellyfin.test/JellyfinEnhanced/cdn/${path}`, Dashboard: {}, ...globals });

/**
 * A browser realm with the page core and every section module loaded, over a
 * mocked server (`server`), without a page built yet. Field saves go through
 * `patch` (default: serverPatch) and are recorded in `patches`.
 * @param {import('node:test').TestContext} t
 * @param {{server: object, url?: string, apiClient?: object, globals?: object, patch?: Function, routes?: Object<string, Function>, session?: boolean}} options
 *   routes: GET path suffix → answer, before the defaults. session: run the real core/session.js first.
 *   sections: the page has only these (keepSections). modules: further scripts, loaded before the page core.
 *   asOpened: views as they open, without a visit to every tab (openEveryTab).
 */
function boot(t, { url, globals = {}, session = false, sections, modules, asOpened, ...answers }) {
  const posts = [], patches = [];
  const h = openRealm({ url, session, modules, apiClient: serverClient({ ...answers, posts, patches }) });
  Object.assign(h.window, pageGlobals(globals));
  return driver(t, h, { posts, patches, sections, asOpened, end: () => h.close() });
}

/**
 * The page over a mocked server.
 * @param {import('node:test').TestContext} t
 * @param {{config?: object, url?: string, confirm?: boolean}} [options]
 */
function setupWith(open, t, { config = {}, url, confirm = true, apiClient = {}, patch, routes, sections } = {}) {
  const server = structuredClone({ ...BASE, ...config });
  const confirms = [];
  const h = open(t, { server, url, apiClient, patch, routes, sections });
  const root = h.document.getElementById('jeTaRoot');
  // The page's own host: ApiClient.getPluginConfiguration and the field patch above.
  const ctx = h.A.createPage(root, structuredClone(server), { confirm: (text, title) => { confirms.push(title); return confirm; } });
  h.cleanup.push(() => ctx.dispose());
  const $ = (sel) => root.querySelector(sel);
  return { ...h, ctx, root, server, confirms, $, $$: (sel) => [...root.querySelectorAll(sel)], save: async () => { await ctx.flush(); } };
}
const setup = (t, options) => setupWith(boot, t, options);

/**
 * boot() and setup() for a file whose tests only use the page: the modules are loaded once for the file, and every test
 * gets a new administrator's session (a new ApiClient) with a new page. Call it at the top level of the test file. A
 * test that loads scripts itself or needs the real session (`session`) takes boot() or setup() above.
 * @param {{ sections?: string[], modules?: string[] }} [page] The sections of the pages whose test names none, and
 *   further scripts the file's tests need.
 */
function sharedAdminPage({ sections: usual, modules } = {}) {
  let views = 0;
  const realm = sharedWindow({
    open: () => openRealm({ modules }),
    reset(h, { url, globals, client }) {
      Object.assign(h.window, pageGlobals(globals));
      h.window.ApiClient = createApiClient(client);
      // The page opens the section an address names once per address, so no two tests have the same one.
      const address = url || PAGE_URL;
      h.window.history.replaceState(null, '', /[?&]tab=/.test(address) ? `${address}&view=${++views}` : address);
      h.document.body.innerHTML = '<div id="jeTaRoot"></div>';
    },
  });
  const open = (t, { url, globals, session, sections = usual, asOpened, ...answers }) => {
    if (session) throw new Error('the real session needs a realm of its own: boot()');
    const posts = [], patches = [];
    const h = realm(t, { url, globals, client: serverClient({ ...answers, posts, patches }) });
    return driver(t, h, { posts, patches, sections, asOpened, end: () => endView(h) });
  };
  return { boot: open, setup: (t, options) => setupWith(open, t, options) };
}

/**
 * The binding oracle, independent of the page's own declarations: every
 * control id of the old main form's Media Tags and Tag Cache fieldsets
 * (configPage.html at aa1354dd) and the PluginConfiguration field its own
 * load/save line used there.
 */
const OLD_FORM = JSON.parse(readFileSync(new URL('../features/media-tags/admin/features-admin-tags-page.old-form-fields.json', import.meta.url), 'utf8'));
/** Positions are the nine anchors on Layout defaults now (Corners). */
const POSITION_GROUPS = { qualityTagsPosition: 'quality', genreTagsPosition: 'genre', languageTagsPosition: 'language', ratingTagsPosition: 'rating', ageRatingTagsPosition: 'ageRating', statusTagsPosition: 'status', awardsTagsPosition: 'awards', logoTagsPosition: 'logos', customTagsPosition: 'custom' };
/** Fields the new page writes with a control on purpose: without the server cache the browser cache is always on. */
const ALSO_WRITES = { tagCacheServerMode: ['EnableTagsLocalStorageFallback'] };


const PAGE_FIELDS = JSON.parse(readFileSync(new URL('../../fixtures/admin-tags-page-fields.json', import.meta.url), 'utf8')).fields;

/** Two retained views of the configuration page, each with its Media Tags tab (Jellyfin keeps earlier views in the document). */
const TWO_PAGES = '<div class="page" data-role="page" id="JellyfinEnhancedPage"><div id="media-tags" class="jellyfin-tab-content je-mt-tab active"><div class="je-tag-admin"></div></div></div>'
  + '<div class="page" data-role="page" id="JellyfinEnhancedPage"><div id="media-tags" class="jellyfin-tab-content je-mt-tab active"><div class="je-tag-admin"></div></div></div>';

/**
 * The dashboard's ApiClient identity, switched the way Jellyfin signs out and in
 * (setAuthenticationInfo, which core/session.js follows).
 */
function signedIn(user = 'admin-a', server = 'server-a') {
  const who = { user, server };
  return {
    who,
    apiClient: {
      getCurrentUserId: () => who.user,
      serverId: () => who.server,
      setAuthenticationInfo(token, userId) { who.user = userId || null; },
    },
  };
}


export { LIBRARY, OTHER_LIBRARY, BASE, catalog, same, serverPatch, boot, setup, sharedAdminPage, keepSections, endView, OLD_FORM, POSITION_GROUPS, ALSO_WRITES, PAGE_FIELDS, TWO_PAGES, signedIn };
