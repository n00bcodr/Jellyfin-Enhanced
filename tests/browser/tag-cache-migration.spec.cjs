const { test, expect, BLANK } = require('./helpers/tag-page.cjs');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const root = path.resolve(__dirname, '../..');
const currentSource = readFileSync(path.join(root, 'Jellyfin.Plugin.JellyfinEnhanced/js/tags/tag-cache-store.js'), 'utf8');

for (const oldVersion of [1, 2, 3]) test(`a v${oldVersion} database is used in place: the old copy of the library's tags is emptied, colours, direct-play answers and preferences stay`, async ({ page }) => {
  await page.goto(BLANK);
  await page.evaluate(async oldVersion => {
    localStorage.setItem('personal-settings-sentinel', JSON.stringify({ tagScale: 'largest', tagGap: 'roomy', languageTagsPriority: 'French' }));
    // Version 1, exactly the integration branch's stores and key formats.
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('JellyfinEnhanced', oldVersion);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('tagCacheMeta', { keyPath: 'scope' });
        r.result.createObjectStore('tagCacheItems');
        if (oldVersion >= 2) r.result.createObjectStore('posterColours');
        if (oldVersion === 3) r.result.createObjectStore('directPlay');
      };
      r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    const tx = db.transaction([...db.objectStoreNames], 'readwrite');
    tx.objectStore('tagCacheMeta').put({ scope: 'server:A', version: 42, timestamp: 20, servedAt: 10 });
    tx.objectStore('tagCacheItems').put({ Type: 'Movie', CustomTags: ['tag:oracle'] }, 'server:A|item');
    if (oldVersion >= 2) tx.objectStore('posterColours').put({ d: [1, 2, 3], t: 1 }, 'server:A|7|kept');
    if (oldVersion === 3) tx.objectStore('directPlay').put({ r: { kind: 'direct' }, t: 1 }, 'server:A|kept|item');
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    db.close();
  }, oldVersion);
  await page.reload(); // Closes the baseline connection, as a new plugin page would.
  await page.evaluate(() => { window.JellyfinEnhanced = {}; }); await page.addScriptTag({ url: '/tests/browser/shared-modules.js' }); await page.evaluate(source => { (0, eval)(source); }, currentSource); // canopy K1b: /tests/browser/shared-modules.js publishes what tag-cache-store.js reads (client/shared-modules.json)
  const result = await page.evaluate(async () => {
    const s = JellyfinEnhanced.tagCacheStore;
    const keptColours = [...await s.getPosterColours('server:A', 7)], keptDirectPlay = [...await s.getDirectPlay('server:A', 'kept')];
    await s.putPosterColours('server:A', 1, new Map(Array.from({ length: 2005 }, (_, i) => ['art' + i, [100, 50, 20]])), 2000);
    await s.putPosterColours('server:B', 1, new Map([['other', [20, 50, 100]]]), 2000);
    await s.putDirectPlay('server:A', 'profile1', new Map([['item', {r:{kind:'transcode'},t:100}]]), 2000);
    await s.putDirectPlay('server:A', 'profile2', new Map([['item', {r:{kind:'direct'},t:101}]]), 2000);
    await s.putDirectPlay('server:B', 'profile1', new Map([['item', {r:{kind:'remux'},t:102}]]), 2000);
    await s.clearOtherScopes('server:A');
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('JellyfinEnhanced'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const rows = name => new Promise((resolve, reject) => { const r = db.transaction(name).objectStore(name).count(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const result = { version: db.version, stores: [...db.objectStoreNames], oldCopy: [await rows('tagCacheMeta'), await rows('tagCacheItems')], keptColours, keptDirectPlay,
      own: (await s.getPosterColours('server:A', 1)).size, other: (await s.getPosterColours('server:B', 1)).size,
      directPlay: (await s.getDirectPlay('server:A', 'profile1')).get('item'), directPlay2: (await s.getDirectPlay('server:A', 'profile2')).get('item'), otherDirectPlay: (await s.getDirectPlay('server:B','profile1')).size,
      personal: JSON.parse(localStorage.getItem('personal-settings-sentinel')) };
    db.close();
    return result;
  });
  // The version and the stores of 12.19: a browser opens no lower version than it has, so going back would cost every tag.
  expect(result.version).toBe(3);
  expect(result.stores).toEqual(['directPlay', 'posterColours', 'tagCacheItems', 'tagCacheMeta']);
  expect(result.oldCopy).toEqual([0, 0]);
  expect(result.keptColours).toEqual(oldVersion >= 2 ? [['kept', [1, 2, 3]]] : []);
  expect(result.keptDirectPlay).toEqual(oldVersion === 3 ? [['item', { r: { kind: 'direct' }, t: 1 }]] : []);
  expect(result.directPlay).toEqual({r:{kind:'transcode'},t:100});
  expect(result.directPlay2).toEqual({r:{kind:'direct'},t:101});
  expect(result.otherDirectPlay).toBe(0);
  expect(result.personal).toEqual({ tagScale: 'largest', tagGap: 'roomy', languageTagsPriority: 'French' });
  expect([result.own, result.other]).toEqual([2000, 0]);
});
