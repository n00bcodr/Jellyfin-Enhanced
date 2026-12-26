import { createHarness } from './harness.mjs';
import { liveFixture } from './live.mjs';

// A details page as Jellyfin has it, with everything JE adds to one: the parts' real scripts, and a server that answers them.
const PAGE = `<div id="itemDetailPage" class="page libraryPage itemDetailPage">
  <div class="nameContainer"></div><div class="itemMiscInfo itemMiscInfo-primary mediaInfoItems"></div>
  <div class="mainDetailButtons"><button class="btnMoreCommands"></button></div><select class="selectSource"></select>
  <div class="detailSectionContent"><h3 class="tagline"></h3><div class="itemExternalLinks"></div></div></div>`;
export const ITEMS = {
  movie: { Id: 'movie', Type: 'Movie', Name: 'Film', Tags: ['JE Arr Tag: anime'], ProviderIds: { Tmdb: '42', Imdb: 'tt42', AniList: '5' }, MediaSources: [{ Id: 'src1', Bitrate: 9000000, MediaStreams: [{ Type: 'Video', BitRate: 8000000 }] }] },
  multi: { Id: 'multi', Type: 'Movie', ProviderIds: { Tmdb: '43' }, MediaSources: [{ Id: 'a' }, { Id: 'b' }] },
  series: { Id: 'series', Type: 'Series', ProviderIds: { Tmdb: '7' } },
  season: { Id: 'season', Type: 'Season', SeriesId: 'series', IndexNumber: 1, ProviderIds: {} },
  person: { Id: 'person', Type: 'Person' },
  episode: { Id: 'episode', Type: 'Episode', SeriesId: 'show', ParentIndexNumber: 1, IndexNumber: 2, PremiereDate: '2020-05-01T00:00:00Z', ProviderIds: { Tmdb: '900' } },
};
const ANSWERS = {
  '/tmdb/tv/7': { seasons: [{ season_number: 1 }] },
  '/item-stats/': { size: 1024, progress: 50, totalPlaybackTicks: 1, totalRuntimeTicks: 2 },
  '/reviews/': { reviews: [{ userId: 'x', userName: 'X', content: 'good' }] },
  '/awards/': { Found: true, Confirmed: true, Wins: 1, Nominations: 0, Awards: [{ Name: 'Academy Award for X', Result: 'Won', Year: 2020 }] },
  '/mdblist-ratings/': { Found: true, Confirmed: true, Ratings: [{ Source: 'imdb', Score: 72 }], Ids: { imdb: 'tt1' } },
  '/ddd/': { Found: true, Confirmed: true, ItemId: 3, Topics: [{ Id: 1, Name: 'dog dies', Yes: 9, No: 1 }] },
  '/arr/movie-instances': { matches: [{ instanceName: 'A', instanceUrl: 'http://a', hasFile: true }] },
  '/watch/providers': { results: { US: { flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png' }] } } },
  '/release_dates': { results: [{ iso_3166_1: 'US', release_dates: [{ type: 4, release_date: '2025-03-01' }] }] },
  '/anilist/reviews': { Reviews: [{ Author: 'Fan', Content: 'lovely', Url: 'https://anilist.co/review/1' }] },
  '/translate/languages': { languages: ['de'] },
  '/season/1/watch/providers': { results: { US: { flatrate: [{ provider_id: 9, provider_name: 'Hulu', logo_path: '/h.png' }] } } },
  '/movie/42/reviews': { results: [{ author: 'Critic', content: 'fine' }] },
};
/** Jellyfin's own TMDB link. */
const LINKS = { season: 'tv/7/season/1' };
export const answerTo = path => Object.entries(ANSWERS).filter(([part]) => path.includes(part)).at(-1)?.[1];

/** `parts`: the scripts loaded besides the page's own, with what starts each. */
export function detailsPage(t, { id = 'movie', settings = { showWatchProgress: true, showFileSizes: true }, config = {}, parts = [], answer = async path => answerTo(path), people, words = key => key, hidden } = {}) {
  const views = new Set(), navigations = [], asked = [], placeAgain = [], observing = new Set(), userChanges = [], { live, change } = liveFixture();
  let epoch = 0;
  const h = createHarness({
    html: PAGE, url: `http://jellyfin.test/web/index.html#/details?id=${id}`,
    apiClient: { ajax: async ({ url }) => url.includes('/audio-language-tags') ? { en: { baseTag: 'English' } }
      : url.includes('/tag-data') ? { Items: [{ Type: 'Movie', MediaStreams: [{ Type: 'Audio', Language: 'en' }] }] } : url.includes('/jellyseerr/status') ? { active: true } : { Triggers: [] },
      getCurrentUser: async () => ({ Id: 'user-a' }), getItem: async (_user, itemId) => ITEMS[itemId], serverAddress: () => 'http://jellyfin.test' },
    fetch: async () => new Response('US\tUnited States'),
    JE: {
      live, currentSettings: settings, t: words, session: { getEpoch: () => epoch, isCurrent: then => then === epoch, onUserChange: (_name, fn) => { userChanges.push(fn); return () => { userChanges.splice(userChanges.indexOf(fn), 1); }; } }, escapeHtml: text => text, icon: () => '', IconName: { STAR: 'star', TAG: 'tag' }, internals: {}, saveUserSettings: async () => {}, toast() {},
      pluginConfig: { ShowReleaseDates: true, TmdbEnabled: true, ...config }, userConfig: { elsewhere: {} }, ...(people ? { peopleTags: people } : {}), ...(hidden ? { hiddenContent: hidden } : {}),
      cdn: { url: (source, file) => `/cdn/${source}/${file}`, selfhst: file => `/cdn/${file}`, flagSvg: code => `/flags/${code}.svg` },
      jellyseerrAPI: { resolveJellyseerrBaseUrl: () => 'http://seerr' },
      helpers: {
        getItemCached: async itemId => ITEMS[itemId] ?? new Promise(() => {}), isAdmin: () => true, addCSS() {},
        onBodyMutation: name => { observing.add(name); return { unsubscribe() { observing.delete(name); } }; }, debounce: fn => { placeAgain.push(fn); return () => {}; },
        createExternalLink: (href, options = {}) => { const link = Object.assign(h.document.createElement('a'), { href, className: options.className ?? '', title: options.title ?? '', textContent: options.text ?? '' }); options.setup?.(link); return link; },
        onViewPage: (...args) => h.JE.core.navigation.onViewPage(...args), onNavigate: fn => h.JE.core.navigation.onNavigate(fn),
      },
      core: {
        lifecycle: { register: () => ({ track: value => value, addListener: (target, type, listener, options) => target.addEventListener(type, listener, options) }) }, ui: { skeletonGridHtml: () => '' },
        navigation: { onNavigate: fn => { navigations.push(fn); }, onViewPage: (fn, options) => { views.add(fn); if (options?.immediate) fn(); return () => views.delete(fn); } },
        api: { plugin: path => { asked.push(path); return answer(path); }, fetch: url => { asked.push(String(url)); return answer(String(url)); }, manager: { clearCacheMatching() {} } },
      },
    },
  });
  t.after(() => h.close());
  for (const file of ['core/media-language.js', 'enhanced/itemdetails/features-details-media-info.js', 'enhanced/itemdetails/features-release-dates.js', 'enhanced/itemdetails/features-details-page.js']) h.load(file);
  for (const [file, init] of parts) { h.load(file); h.JE[init]?.(); }
  const page = h.document.getElementById('itemDetailPage');
  return {
    ...h, page, asked,
    /** What waits for something to happen: the observers by name, and how many follow the pages shown. */
    waiting: () => [...[...observing].sort(), `${views.size} views`, `${userChanges.length} users`],
    row: page.querySelector('.itemMiscInfo-primary'),
    /** Jellyfin fills the page, in one go. */
    draw(target = page) {
      target.querySelector('.nameContainer').innerHTML = '<h1 class="itemName">Film</h1>';
      target.querySelector('.itemMiscInfo-primary').insertAdjacentHTML('afterbegin', '<div class="mediaInfoItem">2025</div>');
      target.querySelector('.itemExternalLinks').innerHTML = `<a href="https://www.themoviedb.org/${LINKS[id] ?? 'movie/42'}">TMDB</a>`;
    },
    /** Every promise callback, and nothing else: no timer, frame or idle time comes in between. */
    async beforePaint() { for (let i = 0; i < 200; i++) await null; },
    show() { for (const view of [...views]) view(); },
    navigate(hash) { h.window.location.hash = hash; for (const fn of navigations) fn(); },
    placeAgain() { for (const fn of placeAgain) fn(); },
    /** What the loader does when settings were changed elsewhere: the new values first, then the features are told. */
    change({ config = {}, settings: mine = {}, ...rest }) {
      Object.assign(h.JE.pluginConfig, config); Object.assign(h.JE.currentSettings, mine);
      change({ config: Object.keys(config), settings: Object.keys(mine), ...rest });
    },
    /** Another user signs in here: their session, then their settings. */
    signIn(id, mine = {}) {
      epoch++; h.window.ApiClient.getCurrentUserId = () => id;
      for (const fn of [...userChanges]) fn();
      this.change({ settings: mine, user: true });
      h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded', { detail: { epoch } }));
      this.show();
    },
  };
}

export const PARTS = [
  ['elsewhere/elsewhere.js', 'initializeElsewhereScript', '.streaming-lookup-container', { ElsewhereEnabled: true, DEFAULT_REGION: 'US' }],
  ['elsewhere/reviews.js', 'initializeReviewsScript', '.tmdb-reviews-section', { ShowReviews: true, ShowUserReviews: true }],
  ['awards/awards.js', 'initializeAwardsScript', '.je-awards-section', { ShowAwards: true }],
  ['others/mdblist-ratings.js', 'initializeMdblistRatingsScript', '.je-mdblist-ratings-section', { MdblistRatingsEnabled: true, MdblistRatingsShowOnItemDetails: true }],
  ['others/doesthedogdie.js', 'initializeDoesTheDogDieScript', '.je-ddd-section', { DoesTheDogDieEnabled: true }],
  ['others/letterboxd-links.js', 'initializeLetterboxdLinksScript', '.letterboxd-link', { LetterboxdEnabled: true }],
  ['arr/arr-links.js', 'initializeArrLinksScript', '.arr-link', { ArrLinksEnabled: true, RadarrInstances: [{ Name: 'A', Url: 'http://a' }] }],
  ['arr/arr-tag-links.js', 'initializeArrTagLinksScript', '.arr-tag-link', { ArrTagsShowAsLinks: true }],
  ['jellyseerr/seerr-detail-link.js', 'initializeSeerrDetailLinkScript', '.seerr-link', { JellyseerrEnabled: true, JellyseerrShowDetailPageLink: true }],
];
export const everything = { parts: PARTS, config: Object.assign({}, ...PARTS.map(part => part[3])), settings: { showWatchProgress: true, showFileSizes: true, showAudioLanguages: true } };
export const CHIPS = ['.mediaInfoItem-watchProgress-value', '.mediaInfoItem-fileSize', '.audio-language-item', '.je-release-date-digital'];
