import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, plain } from '../helpers/harness.mjs';

function makeSonarrServers() {
  return [
    {
      id: 0,
      name: 'Sonarr Main',
      is4k: false,
      isDefault: true,
      activeProfileId: 7,
      activeDirectory: '/data/media/tv',
      activeTags: [1],
      activeAnimeProfileId: 8,
      activeAnimeDirectory: '/data/media/anime/shows',
      activeAnimeTags: [2],
      qualityProfiles: [
        { id: 7, name: 'TV — MULTI' },
        { id: 8, name: 'ANIME — VOSTFR' },
      ],
      rootFolders: [
        { path: '/data/media/tv', freeSpace: 2 * 1024 ** 4 },
        { path: '/data/media/anime/shows', freeSpace: 2 * 1024 ** 4 },
      ],
      tags: [
        { id: 1, label: 'tv' },
        { id: 2, label: 'anime' },
      ],
    },
  ];
}

function setupModal(t, { isAnime = false, servers = makeSonarrServers(), preset = null, is4k = false } = {}) {
  const h = createHarness({
    JE: {
      t: key => key,
      escapeHtml: value => String(value ?? ''),
    },
  });
  t.after(() => h.close());
  // Capture populateAdvancedOptions's interval callback and invoke it after setInterval returns.
  let tick = null;
  h.window.setInterval = fn => { tick = fn; return 1; };
  h.window.clearInterval = () => {};
  h.load('core/ui-kit.js');
  h.load('jellyseerr/modal.js');

  const bodyHtml = h.JE.jellyseerrModal.createAdvancedOptionsHTML('tv', { isAnime });
  const created = h.JE.jellyseerrModal.create({
    title: 'Request Series',
    subtitle: 'Dragon Ball DAIMA',
    bodyHtml,
    onSave() {},
  });
  h.document.body.appendChild(created.modalElement);
  h.JE.jellyseerrModal.populateAdvancedOptions(
    created.modalElement,
    { servers, tags: [], users: [], currentUserId: null },
    'tv',
    is4k,
    preset,
    { isAnime },
  );
  assert.equal(typeof tick, 'function', 'populateAdvancedOptions should schedule DOM-ready tick');
  tick();
  return { h, modalEl: created.modalElement };
}

test('isAnimeMedia matches Seerr TMDB anime keyword 210024 (including Spoiler Guard jeRuleKeywords)', t => {
  const h = createHarness({ JE: { t: key => key, escapeHtml: value => String(value ?? '') } });
  t.after(() => h.close());
  h.load('core/ui-kit.js');
  h.load('jellyseerr/modal.js');
  const { isAnimeMedia } = h.JE.jellyseerrModal;

  assert.equal(isAnimeMedia({ keywords: [{ id: 210024, name: 'anime' }] }), true);
  assert.equal(isAnimeMedia({ keywords: [{ id: '210024', name: 'anime' }] }), true);
  assert.equal(isAnimeMedia({ jeRuleKeywords: [{ id: 210024, name: 'anime' }] }), true);
  assert.equal(isAnimeMedia({ jeRuleKeywords: [{ id: 210024, name: 'anime' }], keywords: [] }), true);
  assert.equal(isAnimeMedia({ jeRuleKeywords: [{ id: 1234, name: 'drama' }] }), false);
  assert.equal(isAnimeMedia({ keywords: [{ id: 1234, name: 'drama' }] }), false);
  assert.equal(isAnimeMedia({ keywords: [] }), false);
  assert.equal(isAnimeMedia({}), false);
  assert.equal(isAnimeMedia(null), false);
});

test('populateAdvancedOptions selects Sonarr anime profile, root folder, and tags when isAnime is true', t => {
  const { h, modalEl } = setupModal(t, { isAnime: true });
  const settings = plain(h.JE.jellyseerrModal.readAdvancedOptions(modalEl, 'tv'));

  assert.deepEqual(settings, {
    serverId: 0,
    profileId: 8,
    rootFolder: '/data/media/anime/shows',
    tags: [2],
  });
  assert.equal(modalEl.querySelector('.jellyseerr-anime-notice')?.textContent, 'jellyseerr_anime_series_notice');
});

test('populateAdvancedOptions keeps standard defaults and omits anime notice when isAnime is false', t => {
  const { h, modalEl } = setupModal(t, { isAnime: false });
  const settings = plain(h.JE.jellyseerrModal.readAdvancedOptions(modalEl, 'tv'));

  assert.deepEqual(settings, {
    serverId: 0,
    profileId: 7,
    rootFolder: '/data/media/tv',
    tags: [1],
  });
  assert.equal(modalEl.querySelector('.jellyseerr-anime-notice'), null);
});

test('populateAdvancedOptions never inherits regular tags on anime when activeAnimeTags is empty or null', t => {
  for (const activeAnimeTags of [[], null, undefined]) {
    const servers = makeSonarrServers();
    servers[0].activeAnimeTags = activeAnimeTags;
    const { h, modalEl } = setupModal(t, { isAnime: true, servers });
    const settings = plain(h.JE.jellyseerrModal.readAdvancedOptions(modalEl, 'tv'));
    assert.deepEqual(settings.tags, []);
  }
});

test('populateAdvancedOptions falls back to standard profile/folder when anime defaults are unset or stale', t => {
  const unsetServers = makeSonarrServers();
  unsetServers[0].activeAnimeProfileId = null;
  unsetServers[0].activeAnimeDirectory = '';
  unsetServers[0].activeAnimeTags = null;
  const unset = setupModal(t, { isAnime: true, servers: unsetServers });
  assert.deepEqual(plain(unset.h.JE.jellyseerrModal.readAdvancedOptions(unset.modalEl, 'tv')), {
    serverId: 0,
    profileId: 7,
    rootFolder: '/data/media/tv',
    tags: [],
  });

  const staleServers = makeSonarrServers();
  staleServers[0].activeAnimeProfileId = 999;
  staleServers[0].activeAnimeDirectory = '/deleted/anime';
  staleServers[0].activeAnimeTags = [999];
  const stale = setupModal(t, { isAnime: true, servers: staleServers });
  assert.deepEqual(plain(stale.h.JE.jellyseerrModal.readAdvancedOptions(stale.modalEl, 'tv')), {
    serverId: 0,
    profileId: 7,
    rootFolder: '/data/media/tv',
    tags: [],
  });
});

test('explicit preset wins on initial load, while switching servers applies the chosen server anime defaults', t => {
  const servers = [
    ...makeSonarrServers(),
    {
      id: 1,
      name: 'Sonarr Secondary',
      is4k: false,
      isDefault: false,
      activeProfileId: 10,
      activeDirectory: '/tv2',
      activeTags: [1],
      activeAnimeProfileId: 11,
      activeAnimeDirectory: '/anime2',
      activeAnimeTags: [2],
      qualityProfiles: [
        { id: 10, name: 'Standard 2' },
        { id: 11, name: 'Anime 2' },
      ],
      rootFolders: [
        { path: '/tv2' },
        { path: '/anime2' },
      ],
      tags: [
        { id: 1, label: 'tv' },
        { id: 2, label: 'anime' },
      ],
    },
  ];
  const preset = { serverId: 0, profileId: 7, rootFolder: '/data/media/tv', tags: [1] };
  const { h, modalEl } = setupModal(t, { isAnime: true, servers, preset });

  // Initial load honors explicit preset.
  assert.deepEqual(plain(h.JE.jellyseerrModal.readAdvancedOptions(modalEl, 'tv')), preset);

  // Switching servers switches to the secondary server's anime defaults.
  const serverSelect = modalEl.querySelector('#tv-server');
  serverSelect.value = '1';
  serverSelect.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  assert.deepEqual(plain(h.JE.jellyseerrModal.readAdvancedOptions(modalEl, 'tv')), {
    serverId: 1,
    profileId: 11,
    rootFolder: '/anime2',
    tags: [2],
  });
});

test('showSeasonSelectionModal pre-selects and submits anime defaults for anime series (including under Spoiler Guard)', async t => {
  for (const [label, detailsFields, expectedProfile, expectedFolder, expectedTags, expectNotice] of [
    ['anime series', { keywords: [{ id: 210024, name: 'anime' }] }, 8, '/data/media/anime/shows', [2], true],
    ['spoiler-guarded anime series', { jeRuleKeywords: [{ id: 210024, name: 'anime' }] }, 8, '/data/media/anime/shows', [2], true],
    ['non-anime series', { keywords: [{ id: 1234, name: 'drama' }] }, 7, '/data/media/tv', [1], false],
  ]) {
    const h = createHarness({
      JE: {
        t: key => key,
        escapeHtml: value => String(value ?? ''),
        toast() {},
        pluginConfig: { JellyseerrEnabled: true, JellyseerrShowAdvanced: true },
        helpers: { isAdmin: () => false },
      },
    });
    t.after(() => h.close());

    // Capture populateAdvancedOptions's DOM-ready timer while ignoring the 10s poll loop.
    let populateTick = null;
    h.window.setInterval = (fn, ms) => {
      if (ms <= 200) populateTick = fn;
      return 1;
    };
    h.window.clearInterval = () => {};

    for (const file of ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/modal.js', 'jellyseerr/ui/ui-icons.js', 'jellyseerr/ui/ui-quota.js', 'jellyseerr/ui/ui-season-modal.js']) {
      h.load(file);
    }

    let resolveSubmitted;
    const submittedPromise = new Promise(resolve => { resolveSubmitted = resolve; });
    h.JE.internals.jellyseerrUi.markCardRequested = () => {};
    h.JE.jellyseerrAPI = {
      shouldShowAdvanced: () => true,
      willAutoApprove: () => false,
      fetchRequestSettings: async () => ({ partialRequestsEnabled: true, enableSpecialEpisodes: false }),
      fetchTvShowDetails: async () => ({
        id: 236994,
        name: 'Dragon Ball DAIMA',
        ...detailsFields,
        externalIds: { tvdbId: 440123 },
        seasons: [{ seasonNumber: 1, name: 'Season 1', episodeCount: 20, airDate: '2024-10-11' }],
      }),
      fetchTvSeasonDetails: async () => ({}),
      fetchTmdbTvDetails: async () => null,
      fetchSonarrLookup: async () => [],
      fetchUserQuota: async () => null,
      followUpOptions: () => undefined,
      fetchAdvancedRequestData: async () => ({
        servers: makeSonarrServers(),
        tags: [],
        users: [],
        currentUserId: null,
      }),
      requestTvSeasons: async (_tmdbId, seasons, settings) => {
        resolveSubmitted({ seasons, settings });
      },
      requestMedia: async () => {},
    };

    await h.JE.jellyseerrUI.showSeasonSelectionModal(236994, 'tv', 'Dragon Ball DAIMA', null, false);
    assert.equal(typeof populateTick, 'function', `${label}: populateAdvancedOptions tick scheduled`);
    populateTick();
    const modalEl = h.document.querySelector('.jellyseerr-season-modal');
    assert.ok(modalEl, `${label}: modal should mount`);
    assert.equal(Boolean(modalEl.querySelector('.jellyseerr-anime-notice')), expectNotice, `${label}: anime notice`);

    const seasonCb = modalEl.querySelector('.jellyseerr-season-item .jellyseerr-season-checkbox');
    seasonCb.checked = true;
    modalEl.querySelector('.jellyseerr-modal-button-primary').click();
    const submitted = await submittedPromise;

    assert.deepEqual(plain(submitted.settings), {
      serverId: 0,
      profileId: expectedProfile,
      rootFolder: expectedFolder,
      tags: expectedTags,
    }, `${label}: submitted advanced settings`);
  }
});

test('handleApproveWithOptions applies anime defaults on pending TV requests without overrides and respects explicit overrides', async t => {
  for (const [label, currentOptions, expectedSettings] of [
    [
      'pending anime request without overrides',
      { id: 42, type: 'tv', is4k: false, serverId: null, profileId: null, rootFolder: null, tags: null, userId: null },
      { serverId: 0, profileId: 8, rootFolder: '/data/media/anime/shows', tags: [2] },
    ],
    [
      'pending anime request with explicit overrides and empty tags',
      { id: 42, type: 'tv', is4k: false, serverId: 0, profileId: 7, rootFolder: '/data/media/tv', tags: [], userId: null },
      { serverId: 0, profileId: 7, rootFolder: '/data/media/tv', tags: [] },
    ],
  ]) {
    let resolveApproved;
    const approvedPromise = new Promise(resolve => { resolveApproved = resolve; });
    const h = createHarness({
      JE: {
        t: key => key,
        escapeHtml: value => String(value ?? ''),
        toast() {},
        helpers: {
          isAdmin: () => false,
          clearAvatarObjectUrlCache() {},
          hydrateAvatarImages() {},
        },
        core: {
          api: {
            plugin: async (url, options) => {
              if (url === '/arr/requests/42/options') return currentOptions;
              if (url === '/arr/requests/42/approve') {
                resolveApproved(options?.body);
                return {};
              }
              // This tree opens the dialog only for a request the account's own list shows as pending.
              return {
                requests: [{ id: 42, type: 'tv', tmdbId: 236994, title: 'Dragon Ball DAIMA', requestStatus: 1 }],
                totalPages: 1,
                canApproveRequests: true,
              };
            },
          },
        },
      },
    });
    t.after(() => h.close());

    let populateTick = null;
    h.window.setInterval = fn => { populateTick = fn; return 1; };
    h.window.clearInterval = () => {};

    h.load('core/ui-kit.js');
    h.load('jellyseerr/modal.js');
    h.load('arr/requests/requests-page-data.js');

    const P = h.JE.internals.requestsPage;
    P.renderPage = () => {};
    P.renderSection = () => {};
    await P.fetchRequests();
    h.JE.jellyseerrAPI = {
      fetchTvShowDetails: async tmdbId => {
        assert.equal(tmdbId, 236994);
        return { id: tmdbId, keywords: [{ id: 210024, name: 'anime' }] };
      },
      fetchAdvancedRequestData: async mediaType => {
        assert.equal(mediaType, 'tv');
        return { servers: makeSonarrServers(), tags: [], users: [], currentUserId: null };
      },
    };

    const btn = h.document.createElement('button');
    btn.dataset.requestId = '42';
    btn.dataset.requestTitle = 'Dragon Ball DAIMA';
    h.document.body.append(btn);

    await P.handleApproveWithOptions(btn);
    assert.equal(typeof populateTick, 'function', `${label}: populateAdvancedOptions tick scheduled`);
    populateTick();

    const modalEl = h.document.querySelector('.jellyseerr-season-modal');
    assert.ok(modalEl, `${label}: modal should mount`);
    assert.equal(modalEl.querySelector('.jellyseerr-anime-notice')?.textContent, 'jellyseerr_anime_series_notice');
    assert.deepEqual(plain(h.JE.jellyseerrModal.readAdvancedOptions(modalEl, 'req')), expectedSettings);

    modalEl.querySelector('.jellyseerr-modal-button-primary').click();
    const approvedBody = await approvedPromise;
    assert.deepEqual(plain(approvedBody), expectedSettings, `${label}: approved body`);
  }
});

test('default tags come from the Seerr details route, which the list route leaves empty', async t => {
  const [{ qualityProfiles, rootFolders, tags, activeTags, activeAnimeTags, ...listed }] = makeSonarrServers();
  const api = createHarness({ JE: {
    pluginConfig: {}, t: key => key, escapeHtml: value => String(value ?? ''),
    session: { getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
    core: { api: { plugin: async () => ({}), fetch: async url => url.endsWith('/sonarr')
      ? [{ ...listed, activeTags: [] }]
      : { server: { ...listed, activeTags, activeAnimeTags }, profiles: qualityProfiles, rootFolders, tags } } },
  } });
  t.after(() => api.close());
  api.load('jellyseerr/api.js');
  const { servers } = await api.JE.jellyseerrAPI.fetchAdvancedRequestData('tv');

  for (const [isAnime, expected] of [[true, [2]], [false, [1]]]) {
    const { h, modalEl } = setupModal(t, { isAnime, servers: plain(servers) });
    assert.deepEqual(plain(h.JE.jellyseerrModal.readAdvancedOptions(modalEl, 'tv')).tags, expected);
  }
});
