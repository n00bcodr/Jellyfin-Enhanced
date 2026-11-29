import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { createHarness, deferred, jsRoot, plain } from '../helpers/harness.mjs';

// Facet patches on tag-cache deltas: the pipeline asks with facets=1, rebuilds each patched entry from the one
// it holds (memory, else the stored copy) and applies the result exactly like a whole entry; a patch with no
// fitting entry here makes it ask for the same delta without patches.

const SCHEMA = Number(readFileSync(`${jsRoot}/../Services/TagCacheService.cs`, 'utf8').match(/CurrentCacheSchemaVersion = (\d+);/)[1]);
const FULL = {
  a: { Type: 'Movie', Genres: ['Drama'], Logos: [{ kind: 'studio', name: 'Old' }], Awards: { OscarWinner: true }, StreamData: { RunTimeTicks: 5 }, LastUpdated: 40 },
  b: { Type: 'Movie', Genres: ['Comedy'], LastUpdated: 45 },
};

/**
 * A memory-held copy (full download of FULL under r1) and a stub stored copy; `answer(url, n)` gives the n-th
 * delta response. Records request urls, store writes and the cards the pipeline releases.
 */
async function memoryHarness(t, answer, html = '', full = FULL) {
  const urls = [];
  const applied = [];
  const cleared = [];
  let deltas = 0;
  const h = createHarness({
    html,
    globals: { requestIdleCallback: cb => setTimeout(() => cb({ timeRemaining: () => 50, didTimeout: false }), 0) },
    apiClient: {
      getCurrentUserId: () => 'user-a',
      ajax: async ({ url }) => {
        urls.push(url);
        if (!url.includes('since=')) return { items: structuredClone(full), count: Object.keys(full).length, version: 4, timestamp: 50, filterRevision: 'r1', filterBase: 'b1', servedAt: 60 };
        return answer(url, deltas++);
      },
    },
    JE: {
      pluginConfig: { TagCacheServerMode: true }, currentSettings: { qualityTagsEnabled: true },
      helpers: { onBodyMutation() {}, onNavigate() {}, addCSS() {} },
      core: { tagRenderer: { applyCornerStacking() {}, scheduleCornerStacking() {} }, tagLayout: { clearCard: el => cleared.push(el.closest('[data-id]')?.dataset.id) } },
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      tagCacheStore: {
        available: () => true,
        getMeta: async () => null,
        getMany: async () => { throw new Error('a complete memory copy never reads the stored copy'); },
        clearScope: async () => {}, clearOtherScopes: async () => {},
        beginFullWrite: async () => true, putManyIfOwner: async () => true, commitFullWrite: async () => true,
        applyDelta: async (scope, base, entries, timestamp) => { applied.push({ entries: structuredClone(entries), timestamp }); return true; },
      },
    },
  });
  t.after(() => h.close());
  h.load('tags/tag-pipeline.js');
  const refreshed = [];
  h.JE.tagPipeline.registerRenderer('probe', { render() {}, isEnabled: () => false, onServerCacheRefresh: ids => refreshed.push(ids) });
  h.JE.tagPipeline.initialize();
  await h.JE.tagPipeline.getReviewRatings();
  await settle();
  urls.length = 0;
  const pipeline = h.JE.tagPipeline;
  return { h, urls, applied, cleared, refreshed, pipeline, delta: () => pipeline.waitForServerCache(() => false, { delays: [0] }) };
}

/** Wait (bounded) for the queued stored-copy writes; the first one starts after the pipeline's idle delay. */
async function written(applied, count = 1) {
  for (let i = 0; i < 80 && applied.length < count; i++) await new Promise(resolve => setTimeout(resolve, 50));
}

const answer = (fields) => ({ items: {}, count: 0, version: 4, timestamp: 90, filterRevision: 'r1', filterBase: 'b1', servedAt: 95, ...fields });

test('a facet patch rebuilds the whole entry from the one memory holds and is applied and stored like one', async t => {
  const { urls, applied, refreshed, pipeline, delta } = await memoryHarness(t, () => answer({
    items: { b: { Type: 'Movie', Genres: ['Changed'], LastUpdated: 70 } },
    facetFloor: 75,
    facets: { a: { LastUpdated: 80, ContentStamp: 40, Ratings: { imdb: 8.1 }, Logos: [{ kind: 'studio', name: 'New' }] } },
  }));
  const held = pipeline.peekServerEntry('a');
  await delta();
  assert.equal(urls.length, 1, 'one request: the patch fitted');
  assert.ok(urls[0].includes('since=50') && urls[0].includes('known=r1') && urls[0].includes('facets=1'));
  const expected = { Type: 'Movie', Genres: ['Drama'], StreamData: { RunTimeTicks: 5 }, LastUpdated: 80, Ratings: { imdb: 8.1 }, Logos: [{ kind: 'studio', name: 'New' }] };
  assert.deepEqual(JSON.parse(JSON.stringify(pipeline.peekServerEntry('a'))), expected, 'other fields kept, facets replaced, a facet the patch leaves out removed');
  assert.deepEqual(held.Logos, [{ kind: 'studio', name: 'Old' }], 'the held entry is never changed in place');
  assert.equal(pipeline.peekServerEntry('b').Genres[0], 'Changed');
  assert.ok(refreshed.some(ids => ids?.includes('a') && ids.includes('b')));
  await written(applied);
  assert.equal(applied.length, 1);
  assert.equal(applied[0].timestamp, 90);
  assert.deepEqual(Object.fromEntries(applied[0].entries).a, expected, 'the stored copy gets the whole entry');
});

test('a facet patch also replaces the latest-episode and Status facts with the ones the user may see now', async t => {
  // The copy got the episode with its finale index and the season with none of its facts (a sibling was hidden
  // then); the user's access now hides the episode's facts and shows the season's.
  const full = {
    ...FULL,
    e: { Type: 'Episode', Genres: ['Drama'], EpisodeIndex: { Season: 1, Episode: 9, IsLast: true }, LastUpdated: 40 },
    s: { Type: 'Season', AudioLanguages: ['ja'], LastUpdated: 42 },
  };
  const seasonFacts = { LatestEpisodeAdded: 5, LatestEpisodeAired: 6, LatestEpisodeIndex: { Season: 1, Episode: 9 }, SeasonPremiere: { Season: 1, Aired: 6 }, SeasonAddedSpan: { First: 5, Last: 5, Count: 9 } };
  const { urls, pipeline, delta } = await memoryHarness(t, () => answer({
    facetFloor: 75,
    facets: {
      e: { LastUpdated: 80, ContentStamp: 40, Logos: [{ kind: 'network', name: 'Net' }] },
      s: { LastUpdated: 81, ContentStamp: 42, Logos: [{ kind: 'network', name: 'Net' }], ...seasonFacts },
    },
  }), '', full);
  await delta();
  assert.equal(urls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(pipeline.peekServerEntry('e'))), { Type: 'Episode', Genres: ['Drama'], LastUpdated: 80, Logos: [{ kind: 'network', name: 'Net' }] }, 'facts the patch leaves out are removed');
  assert.deepEqual(JSON.parse(JSON.stringify(pipeline.peekServerEntry('s'))), { Type: 'Season', AudioLanguages: ['ja'], LastUpdated: 81, Logos: [{ kind: 'network', name: 'Net' }], ...seasonFacts }, 'facts the patch carries are set');
});

test('the fields a facet patch replaces are exactly the server patch\'s', () => {
  const pipelineSource = readFileSync(`${jsRoot}/tags/tag-pipeline.js`, 'utf8');
  const keys = [...pipelineSource.match(/const FACET_PATCH_KEYS = \[([^\]]*)\]/)[1].matchAll(/'(\w+)'/g)].map(m => m[1]);
  const server = readFileSync(`${jsRoot}/../Model/TagCacheFacetPatch.cs`, 'utf8');
  const body = server.slice(server.indexOf('public sealed class TagCacheFacetPatch'), server.indexOf('public static TagCacheFacetPatch From('));
  const properties = [...body.matchAll(/public\s+[\w?<>\[\]]+\s+(\w+)\s*\{\s*get;\s*init;\s*\}/g)].map(m => m[1])
    .filter(name => name !== 'LastUpdated' && name !== 'ContentStamp');
  assert.ok(properties.length >= 11);
  assert.deepEqual([...keys].sort(), [...properties].sort());
});

for (const [name, stamp, contentStamp, floor, expectPatch] of [
  ['the version its other fields date from', 40, 40, 75, true],
  ['a later version from the server\'s current run', 40, 30, 35, true],
  ['a later version from before the server\'s last restart', 40, 30, 75, false],
  ['a version older than its other fields', 40, 45, 75, false],
  ['a version newer than the patch', 40, 30, 20, false],
  ['a later version with no floor in the answer', 40, 30, undefined, false],
]) test(`a facet patch on ${name} is ${expectPatch ? 'applied' : 'asked again in full'}`, async t => {
  const patchStamp = name.includes('newer') ? 39 : 80;
  const whole = { Type: 'Movie', Genres: ['Drama'], Logos: [{ kind: 'studio', name: 'Whole' }], LastUpdated: patchStamp };
  const { urls, pipeline, delta } = await memoryHarness(t, url => url.includes('facets=1')
    ? answer({ facetFloor: floor, facets: { a: { LastUpdated: patchStamp, ContentStamp: contentStamp, Logos: [{ kind: 'studio', name: 'Patched' }] } } })
    : answer({ items: { a: whole } }));
  assert.equal(pipeline.peekServerEntry('a').LastUpdated, stamp);
  await delta();
  assert.equal(urls.length, expectPatch ? 1 : 2);
  if (!expectPatch) assert.ok(!urls[1].includes('facets=') && urls[1].includes('since=50') && urls[1].includes('known=r1'), 'the same delta without patches');
  assert.equal(pipeline.peekServerEntry('a').Logos[0].name, expectPatch ? 'Patched' : 'Whole');
  assert.equal(pipeline.peekServerEntry('a').Genres[0], 'Drama');
});

test('a facet patch for an entry a complete copy does not hold asks for the delta in full', async t => {
  const { urls, pipeline, delta } = await memoryHarness(t, url => url.includes('facets=1')
    ? answer({ facetFloor: 75, facets: { c: { LastUpdated: 80, ContentStamp: 40 } } })
    : answer({ items: { c: { Type: 'Movie', LastUpdated: 80 } } }));
  await delta();
  assert.equal(urls.length, 2);
  assert.equal(pipeline.peekServerEntry('c').Type, 'Movie');
});

test('a card is redrawn for a patched entry, and not again when the same version comes back whole', async t => {
  const card = '<div class="card" data-id="a"><div class="cardScalable"><div class="cardImageContainer"></div></div></div>';
  const merged = { Type: 'Movie', Genres: ['Drama'], Logos: [{ kind: 'studio', name: 'New' }], StreamData: { RunTimeTicks: 5 }, LastUpdated: 80 };
  const { cleared, pipeline, delta } = await memoryHarness(t, (url, n) => n === 0
    ? answer({ timestamp: 70, facetFloor: 75, facets: { a: { LastUpdated: 80, ContentStamp: 40, Logos: [{ kind: 'studio', name: 'New' }] } } })
    // The server's field order, which the rebuilt entry does not keep.
    : answer({ items: { a: merged } }), card);
  await delta();
  assert.deepEqual(cleared, ['a']);
  await delta();
  assert.equal(pipeline.peekServerEntry('a').LastUpdated, 80);
  assert.deepEqual(cleared, ['a'], 'the same version, whatever its field order, is not a change');
});

/**
 * A copy restored from the stub store (meta + entries), awaiting the delta that confirms it. `getMany` may be
 * replaced per test; `answer(url, n)` gives the n-th delta response.
 */
function restoredHarness(t, answer, { getMany, isCurrent = () => true } = {}) {
  const urls = [];
  const applied = [];
  const reads = [];
  const stored = new Map([
    ['x', { Type: 'Movie', Genres: ['Drama'], Scenes: { PostCredits: true, MidCredits: false }, LastUpdated: 30 }],
    ['y', { Type: 'Movie', Genres: ['Comedy'], LastUpdated: 35 }],
  ]);
  const meta = { scope: 'server-a:user-a', version: 3, timestamp: 40, filterRevision: 'all', count: 2, clearStamp: 0, servedAt: 45, savedAt: 1, schema: SCHEMA };
  let deltas = 0;
  const h = createHarness({
    globals: { requestIdleCallback: () => {} },
    apiClient: {
      getCurrentUserId: () => 'user-a',
      ajax: async ({ url }) => { urls.push(url); return answer(url, deltas++); },
    },
    JE: {
      pluginConfig: { TagCacheServerMode: true }, currentSettings: { qualityTagsEnabled: true },
      helpers: { onBodyMutation() {}, onNavigate() {}, addCSS() {} },
      core: { tagRenderer: { applyCornerStacking() {}, scheduleCornerStacking() {} } },
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: epoch => isCurrent(epoch), onUserChange() {} },
      tagCacheStore: {
        available: () => true,
        getMeta: async () => ({ ...meta }),
        getMany: getMany ? (scope, ids) => { reads.push(ids); return getMany(stored, meta, ids); }
          : async (scope, ids) => { reads.push(ids); return { entries: new Map(ids.filter(id => stored.has(id)).map(id => [id, structuredClone(stored.get(id))])), meta: { ...meta } }; },
        clearScope: async () => {}, clearOtherScopes: async () => {},
        beginFullWrite: async () => false, putManyIfOwner: async () => false, commitFullWrite: async () => false,
        applyDelta: async (scope, base, entries, timestamp) => { applied.push({ entries: structuredClone(entries), timestamp }); return true; },
      },
    },
  });
  t.after(() => h.close());
  h.load('tags/tag-pipeline.js');
  h.JE.tagPipeline.initialize();
  return { h, urls, applied, reads, pipeline: h.JE.tagPipeline };
}

const confirm = (fields) => ({ items: {}, count: 0, version: 3, timestamp: 70, filterRevision: 'all', servedAt: 80, ...fields });

test('the delta confirming a restored copy reads patch bases from the stored copy without waiting on its own confirmation', async t => {
  const { urls, applied, reads, pipeline } = restoredHarness(t, () => confirm({
    facetFloor: 65, facets: { x: { LastUpdated: 70, ContentStamp: 30, Logos: [{ kind: 'network', name: 'Net' }] } },
  }));
  await pipeline.getReviewRatings();
  assert.equal(urls.length, 1);
  assert.ok(urls[0].includes('since=40') && urls[0].includes('facets=1'));
  assert.deepEqual(plain(reads), [['x']], 'the base is read directly from the stored copy');
  const found = await pipeline.lookupServerEntries(['x', 'y']);
  assert.deepEqual(JSON.parse(JSON.stringify(found.get('x'))), { Type: 'Movie', Genres: ['Drama'], LastUpdated: 70, Logos: [{ kind: 'network', name: 'Net' }] }, 'Scenes left out by the patch is removed');
  assert.equal(found.get('y').Genres[0], 'Comedy', 'cards render from the confirmed copy');
  assert.deepEqual(plain(applied.map(a => a.entries.map(e => e[0]))), [['x']]);
});

test('a stored copy another tab is rewriting is no base: the delta is asked in full', async t => {
  const { urls, pipeline } = restoredHarness(t, url => url.includes('facets=1')
    ? confirm({ facetFloor: 65, facets: { x: { LastUpdated: 70, ContentStamp: 30 } } })
    : confirm({ items: { x: { Type: 'Movie', Genres: ['Whole'], LastUpdated: 70 } } }), {
    getMany: async (stored, meta, ids) => ({ entries: new Map(ids.map(id => [id, stored.get(id)])), meta: { scope: meta.scope, pending: 'other-tab', servedAt: 90 } }),
  });
  await pipeline.getReviewRatings();
  assert.equal(urls.length, 2);
  assert.ok(!urls[1].includes('facets='));
  assert.equal((await pipeline.lookupServerEntries(['x'])).get('x').Genres[0], 'Whole');
});

test('a user switch while patch bases are read drops the answer and the unconfirmed copy', async t => {
  const read = deferred();
  let current = true;
  const { applied, reads, pipeline } = restoredHarness(t, () => confirm({
    facetFloor: 65, facets: { x: { LastUpdated: 70, ContentStamp: 30, Logos: [{ kind: 'network', name: 'Net' }] } },
  }), { getMany: () => read.promise, isCurrent: () => current });
  for (let i = 0; i < 50 && reads.length === 0; i++) await settle();
  assert.deepEqual(plain(reads), [['x']]);
  current = false;
  read.resolve({ entries: new Map([['x', { Type: 'Movie', LastUpdated: 30 }]]), meta: { version: 3, filterRevision: 'all', servedAt: 45 } });
  await pipeline.getReviewRatings();
  assert.equal(pipeline.peekServerEntry('x'), null);
  assert.deepEqual(applied, []);
});
