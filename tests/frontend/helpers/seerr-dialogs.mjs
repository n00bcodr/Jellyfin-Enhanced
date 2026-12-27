import { createHarness, deferred } from './harness.mjs';

/**
 * The request dialogs with the real session: `signIn(user)` is Jellyfin's own authentication setter. Every read of the
 * server options waits in `options` until the test answers it. `je`: more of JE.
 */
export function requestDialogs(t, je = {}) {
  let user = 'admin';
  const toasts = [], options = [];
  const h = createHarness({
    apiClient: { getCurrentUserId: () => user, setAuthenticationInfo(_token, id) { user = id; } },
    JE: {
      pluginConfig: { JellyseerrShowAdvanced: true }, t: key => key, toast: text => toasts.push(text), helpers: { isAdmin: () => user === 'admin' }, cdn: { url: () => '' },
      core: { api: { fetch: async () => ({}), plugin: async () => ({}) }, ui: { isTvLayout: () => false } },
      ...je,
    },
  });
  t.after(() => h.close());
  h.load('core/session.js');
  for (const file of ['seerr-status.js', 'api.js', 'ui/ui-icons.js', 'ui/ui-quota.js', 'modal.js', 'ui/ui-popover.js', 'ui/ui-request-modals.js', 'ui/ui-season-modal.js']) h.load(`jellyseerr/${file}`);
  const api = h.JE.jellyseerrAPI, ui = h.JE.jellyseerrUI;
  const show = { seasons: [{ seasonNumber: 1, name: 'Season 1', episodeCount: 8, airDate: '2020-01-01' }], externalIds: { tvdbId: 1 } };
  Object.assign(api, {
    shouldShowAdvanced: () => true, fetchUserQuota: async () => null, fetchRequestSettings: async () => ({ partialRequestsEnabled: false, enableSpecialEpisodes: false }),
    fetchCollectionDetails: async () => ({ parts: [{ id: 2, title: 'Two' }] }), fetchTvShowDetails: async () => show,
    fetchAdvancedRequestData(mediaType) { const pending = deferred(); options.push({ mediaType, ...pending }); return pending.promise; },
  });
  return Object.assign(h, {
    api, ui, toasts, options,
    signIn: id => h.window.ApiClient.setAuthenticationInfo('token', id),
    dialogs: () => [...h.document.querySelectorAll('.jellyseerr-season-modal')],
    open: {
      movie: () => ui.showMovieRequestModal(7, 'Film', null),
      fourK: () => ui.showMovieRequestModal(7, 'Film', null, true),
      season: () => ui.showSeasonSelectionModal(42, 'tv', 'Show', null),
      collection: () => ui.showCollectionRequestModal(9, 'Saga'),
    },
  });
}
