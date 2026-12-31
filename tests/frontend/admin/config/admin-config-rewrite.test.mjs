import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createRequire } from 'node:module';
import { bootGenerated, config, pageHtml, repo, servedEngine, settle, sharePage, shareSections } from '../../helpers/admin-config-page.mjs';
import { atRest } from '../../helpers/config-page.mjs';
import { advance, until } from '../../helpers/runtime/clock.mjs';

const require = createRequire(import.meta.url);
const baseline = JSON.parse(readFileSync(join(repo, 'tests/fixtures/admin-config-baseline.json'), 'utf8'));

/** A domain module, bundled from its TypeScript source, as the page bundles it. All are built together, once. */
const DOMAIN = ['custom-tabs.ts', 'shortcuts.ts', 'config-values.ts', 'http.ts', 'whats-new.ts', 'write-scope.ts'];
let built;
async function domain(path) {
  built ??= require('esbuild').buildSync({
    entryPoints: DOMAIN.map(name => join(repo, 'client/src/admin/config/domain', name)), outdir: join(repo, 'client'), bundle: true, write: false, format: 'esm', platform: 'neutral',
  }).outputFiles;
  const file = built.find(output => basename(output.path) === path.replace('.ts', '.js'));
  assert.ok(file, `${path} is in the list above`);
  return import('data:text/javascript;base64,' + Buffer.from(file.text).toString('base64'));
}

/** Past the 400 ms a change waits for the next one, and the save itself. */
const savedNow = async h => { await advance(600); await settle(h.window); await atRest(h.window); };

/**
 * A new page, for tests of its start or of its first load. The runner keeps every after hook until the file ends, so
 * this one lets go of its closed page (about 30 MB each).
 */
function boot(t, options) {
  let page = bootGenerated(options);
  t.after(() => { page.close(); page = null; });
  return page;
}
/** The page this file's tests hand on, shown with the test's settings. */
const shown = sharePage();
/** A new page that starts with the test's answers and is then shown: for what the page asks only when it starts, or for settings that come late. */
const started = async (t, { wait = 40, ...options }) => { const h = boot(t, options); await h.ready(); h.show(); await settle(h.window, wait); return h; };
const sections = shareSections();

test('ADMIN-CONFIG-01: the page never blocks on a synchronous request and starts when the engine arrives', async t => {
  const h = boot(t, { engine: 'hold', saved: { ShowFileSizes: true } });
  await settle(h.window);
  assert.equal(h.calls.xhr, 0, 'no XMLHttpRequest at all');
  assert.equal(h.calls.engineRequests, 1, 'one request for the engine');
  assert.equal(h.page().getAttribute('aria-busy'), 'true', 'the wait is announced');
  assert.equal(h.document.querySelector('[data-role="content"]').style.display, 'none', 'no half-built page is shown');
  assert.ok(h.document.querySelector('[data-je-section]'), 'not mounted yet');
  h.held.release();
  await h.ready();
  assert.equal(h.document.querySelector('[data-je-section]'), null, 'every section is mounted');
  assert.equal(h.page().hasAttribute('aria-busy'), false);
  assert.equal(h.document.querySelector('[data-role="content"]').style.display, '');
  assert.ok(h.document.getElementById('showFileSizes'), 'controls exist');
});

test('ADMIN-CONFIG-01: an engine kept in memory from before a plugin update is replaced, not reused (#1150)', async t => {
  let staleMounts = 0;
  const stale = { sections: { old: {} }, mount() { staleMounts++; } };
  const h = boot(t, { globals: { JEAdmin: stale, jeAdminEngineKey: '12.18.0.0-1' }, saved: { ShowFileSizes: true } });
  h.show();
  await h.ready();
  assert.equal(h.calls.engineRequests, 1, "the running build's engine was asked for");
  assert.equal(staleMounts, 0, 'the old engine drew nothing');
  assert.notEqual(h.window.JEAdmin, stale);
  assert.ok(h.document.querySelector('.jea-layout'), 'the page started on the new engine');
  assert.equal(h.document.getElementById('showFileSizes').checked, true);
});

test('ADMIN-CONFIG-01: a page shown before the engine arrives still loads its settings', async t => {
  const h = boot(t, { engine: 'hold', saved: { ShowFileSizes: true, TMDB_API_KEY: 'k' } });
  await settle(h.window);
  h.show();
  await settle(h.window);
  assert.equal(h.calls.gets, 1, 'the settings are asked for while the engine is still on its way');
  h.held.release();
  await h.ready();
  assert.equal(h.calls.gets, 1, 'the show is replayed once, with what was asked for');
  assert.equal(h.document.getElementById('showFileSizes').checked, true);
  assert.equal(h.document.getElementById('TMDB_API_KEY').value, 'k');
});

for (const [engine, what] of [['missing', 'a failed request'], ['empty', 'an empty answer'], ['partial', 'an engine with no sections']]) {
  test(`ADMIN-CONFIG-01: ${what} for the engine says so, with Retry, and writes nothing`, async t => {
    const h = boot(t, { engine, saved: { ShowFileSizes: true } });
    const reports = [];
    h.window.console.error = (...args) => reports.push(args.map(String).join(' '));
    // As the startup script leaves it where a What's New card was seen before; this page is parsed, so it ran before the card was there.
    const room = () => h.document.querySelector('[data-je-room]').style;
    Object.assign(room(), { display: '', minHeight: '583px' });
    h.show();
    await h.ready();
    assert.equal(room().display, 'none', 'no empty card below the message');
    if (engine === 'partial') assert.match(reports.join(' '), /defined no sections/, 'refused before mounting anything');
    const banner = h.document.querySelector('.je-admin-load-error');
    assert.ok(banner, 'the failure is visible');
    assert.equal(banner.getAttribute('role'), 'alert');
    assert.match(banner.textContent, /Saved settings are not affected/);
    assert.equal(h.document.querySelector('[data-role="content"]').style.display, '', 'the message is not hidden with the page');
    h.document.querySelector('#JellyfinEnhancedForm').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
    await settle(h.window);
    assert.equal(h.calls.puts.length, 0);
    // The next attempt works.
    h.state.engine = 'ok';
    banner.querySelector('button').click();
    await h.ready();
    await settle(h.window);
    assert.equal(h.document.querySelector('.je-admin-load-error'), null);
    assert.ok(h.document.querySelector('.jea-layout'), 'the page started');
    assert.equal(h.document.getElementById('showFileSizes').checked, true, 'with the saved settings, as it was shown before');
  });
}

test('ADMIN-CONFIG-01: a view dropped during the wait does not start', async t => {
  const h = boot(t, { engine: 'hold' });
  await settle(h.window);
  const view = h.page();
  view.remove();
  const reports = [];
  h.window.console.error = (...args) => reports.push(args);
  h.held.release();
  await settle(h.window, 80);
  assert.equal(h.calls.gets, 1, 'only what was asked for as the view opened');
  assert.equal(h.document.querySelector('.jea-layout'), null);
  assert.deepEqual(reports, [], 'a dropped view is not a failure');
  assert.equal(view.querySelector('.je-admin-load-error'), null);
});

test('ADMIN-CONFIG-02: a failed read hides the spinner, says so, and a change cannot write the empty form over the saved settings', async t => {
  let fail = true;
  const stored = { ShowFileSizes: true, TMDB_API_KEY: 'keep-me', Unknown: 1 };
  const h = boot(t, { saved: stored, getConfig: async () => { if (fail) throw new Error('offline'); return { ...stored }; } });
  await h.ready();
  h.window.console.error = () => {};
  h.show();
  await settle(h.window);
  assert.equal(h.calls.hidden, h.calls.loading, 'the spinner is not left running');
  const warning = h.document.getElementById('je-probe-warning');
  assert.notEqual(warning.style.display, 'none', 'the failure is visible');
  assert.match(h.document.getElementById('je-probe-warning-msg').textContent, /changes are not saved/);
  h.document.getElementById('showFileSizes').click();
  await savedNow(h);
  assert.equal(h.calls.puts.length, 0, 'nothing was written');
  assert.match(h.document.getElementById('jeChangesText').textContent, /did not load, so changes are not saved/, 'the administrator is told why');
  // Retry reads again, and a change saves.
  fail = false;
  h.document.getElementById('je-probe-retry-btn').click();
  await settle(h.window);
  assert.equal(h.document.getElementById('TMDB_API_KEY').value, 'keep-me');
  assert.equal(warning.style.display, 'none');
  assert.equal(h.document.getElementById('jeChangesBar').hidden, true, 'the warning goes with it');
  h.document.getElementById('showFileSizes').click();
  await savedNow(h);
  assert.deepEqual(h.calls.patches, [{ Changes: { ShowFileSizes: false }, Expected: { ShowFileSizes: true } }]);
  assert.equal(h.calls.puts[0].TMDB_API_KEY, 'keep-me');
  assert.equal(h.calls.puts[0].Unknown, 1, 'fields this page does not know survive a save');
});

test('ADMIN-CONFIG-02: settings the server cannot read itself are not shown as empty ones: it says why as the page opens', async t => {
  const why = 'Jellyfin Enhanced could not read its settings file (access denied).';
  const stored = { ShowFileSizes: true, TMDB_API_KEY: 'keep-me' };
  let readable = false;
  const h = boot(t, {
    getConfig: async () => (readable ? { ...stored } : { ShowFileSizes: true, SpoilerBlurEnabled: true, ClearTranslationCacheTimestamp: -1 }),
    ajax: ({ type, url, data }) => {
      if (readable || type !== 'POST' || !/admin\/settings$/.test(url)) return undefined;
      assert.deepEqual(JSON.parse(data).Changes, {}, 'nothing is changed by asking');
      throw Object.assign(new Error('400'), { status: 400, json: async () => ({ error: why }) });
    },
  });
  await h.ready();
  h.window.console.error = () => {};
  h.show();
  await settle(h.window);
  const warning = h.document.getElementById('je-probe-warning');
  assert.notEqual(warning.style.display, 'none');
  assert.equal(h.document.getElementById('je-probe-warning-msg').textContent, ': ' + why);
  assert.equal(h.document.getElementById('spoilerBlurEnabled').checked, false, 'what stands in for the settings is not shown as stored');
  assert.match(h.document.getElementById('jeChangesText').textContent, /did not load, so changes are not saved/);
  readable = true;
  h.document.getElementById('je-probe-retry-btn').click();
  await settle(h.window);
  assert.equal(h.document.getElementById('TMDB_API_KEY').value, 'keep-me');
  assert.equal(warning.style.display, 'none');
});

test('ADMIN-CONFIG-02: Apply all plugin settings cannot write the empty form either', async t => {
  const h = boot(t, { getConfig: async n => { if (n <= 2) throw new Error('offline'); return { TMDB_API_KEY: 'keep-me' }; } });
  await h.ready();
  h.window.console.error = () => {};
  h.show();
  await settle(h.window);
  h.window.JEAdmin.confirm = async () => true;
  h.document.getElementById('resetAllUserSettingsBtn').click();
  await settle(h.window, 80);
  assert.equal(h.calls.puts.length, 0);
  assert.equal(h.calls.ajax.filter(r => /reset-all-users-settings/.test(r.url)).length, 0);
});

test('ADMIN-CONFIG-03: showing the page again does not stack handlers on its own controls', async t => {
  const h = await shown(t);
  for (let i = 0; i < 3; i++) { h.show(); await settle(h.window); }
  const previews = () => h.calls.ajax.filter(r => /usage\/preview/.test(r.url)).length;
  h.document.getElementById('analyticsPreviewBtn').click();
  await settle(h.window);
  assert.equal(previews(), 1, 'one click, one preview request');
});

for (const [what, answered, flip, on] of [
  ['switched off', { AnalyticsHasBeenConfigured: true }, 'analyticsShareUsageCounts', false],
  ['switched on by turning statistics on for the first time', { AnalyticsHasBeenConfigured: false, AnalyticsShareUsageCounts: false }, 'analyticsEnabled', true],
]) test(`the first preview of the usage report goes by the switches as they are when it shows: counts ${what} meanwhile`, async t => {
  const waiting = [];
  const h = await shown(t, { saved: answered, ajax: request => (/usage\/preview/.test(request.url) ? new Promise(resolve => {
    const { shareUsageCounts } = JSON.parse(request.data);
    waiting.push(() => resolve({ Payload: shareUsageCounts ? { UsageCounts: { users: 7 } } : {} }));
  }) : undefined) });
  h.document.getElementById('analyticsPreviewBtn').click();
  await settle(h.window);
  h.document.getElementById(flip).click();
  await settle(h.window);
  while (waiting.length) { waiting.shift()(); await settle(h.window); }
  assert.equal(h.document.getElementById('analyticsShareUsageCounts').checked, on);
  assert.equal(h.document.getElementById('analyticsPreviewContainer').style.display, '');
  assert.equal(h.document.getElementById('analyticsPreviewJson').textContent.includes('UsageCounts'), on);
  assert.equal(h.document.getElementById('analyticsPreviewBtn').disabled, false);
});

test('a preview of the usage report on screen follows the switches when their change is discarded', async t => {
  const h = await shown(t, { saved: { AnalyticsHasBeenConfigured: true }, ajax: request => (/usage\/preview/.test(request.url) ? { Payload: JSON.parse(request.data).shareUsageCounts ? { UsageCounts: { users: 7 } } : {} } : undefined) });
  const counts = h.document.getElementById('analyticsShareUsageCounts');
  const previewed = () => h.document.getElementById('analyticsPreviewJson').textContent.includes('UsageCounts');
  const seen = [];
  for (const id of ['analyticsPreviewBtn', 'analyticsShareUsageCounts', 'jeDiscardBtn']) {
    h.document.getElementById(id).click();
    await advance(700);
    await settle(h.window);
    seen.push([counts.checked, previewed()]);
  }
  assert.deepEqual(seen, [[true, true], [false, false], [true, true]], '[switch, in the preview]');
});

test('ADMIN-CONFIG-04: dropping the view releases what it registered outside its own elements', async t => {
  const h = boot(t, { saved: { ShowFileSizes: false } });
  await h.ready();
  h.show();
  await settle(h.window);
  const unload = () => { const e = new h.window.Event('beforeunload', { cancelable: true }); h.window.dispatchEvent(e); return e.defaultPrevented; };
  h.document.getElementById('showFileSizes').checked = true;
  assert.equal(unload(), true, 'unsaved changes warn while the view is live');
  h.page().dispatchEvent(new h.window.Event('viewdestroy'));
  assert.equal(unload(), false, 'a dropped view no longer blocks leaving');
  // The in-page link handler is gone with it: a link is left to the browser.
  const a = h.document.createElement('a');
  a.href = '#/configurationpage?name=Jellyfin%20Enhanced&tab=display';
  h.document.body.appendChild(a);
  const click = new h.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  a.dispatchEvent(click);
  assert.equal(click.defaultPrevented, false);
});

test('dropping the view also releases the scroll listeners of the elements around its header', async t => {
  const h = boot(t);
  const around = h.page();
  around.style.overflowY = 'auto';
  await h.ready();
  h.show();
  await settle(h.window);
  const scrolled = async top => {
    around.scrollTop = top;
    around.dispatchEvent(new h.window.Event('scroll'));
    await settle(h.window);
    return h.document.querySelector('.je-sticky-header').classList.contains('je-is-scrolled');
  };
  assert.equal(await scrolled(50), true);
  assert.equal(await scrolled(0), false);
  around.dispatchEvent(new h.window.Event('viewdestroy'));
  assert.equal(await scrolled(50), false, 'nothing of the dropped view listens any more');
});

test('reading the settings again adds no scroll listener to the blocked users list, and its hint still follows', async t => {
  const h = boot(t, { getUsers: async () => [{ Id: 'a'.repeat(32), Name: 'Pat' }] });
  await h.ready();
  const list = h.document.getElementById('blockedUsersContainer');
  const hint = h.document.getElementById('blockedUsersScrollHint');
  let added = 0;
  const add = list.addEventListener;
  list.addEventListener = function(type, ...rest) { if (type === 'scroll') added++; return add.call(this, type, ...rest); };
  Object.defineProperties(list, { scrollHeight: { value: 300 }, clientHeight: { value: 100 } });
  for (let i = 0; i < 3; i++) { h.show(); await settle(h.window); }
  assert.equal(added, 0);
  assert.equal(hint.style.display, 'block');
  list.scrollTop = 200;
  list.dispatchEvent(new h.window.Event('scroll'));
  assert.equal(hint.style.display, 'none');
});

test('ADMIN-CONFIG-08: an older read finishing last does not overwrite a newer one', async t => {
  const answers = [];
  const h = await started(t, { getConfig: () => new Promise(resolve => answers.push(resolve)) });
  h.show();
  await settle(h.window);
  assert.equal(answers.length, 2);
  answers[1]({ TMDB_API_KEY: 'newer' });
  await settle(h.window);
  answers[0]({ TMDB_API_KEY: 'older' });
  await settle(h.window);
  assert.equal(h.document.getElementById('TMDB_API_KEY').value, 'newer');
});

test('ADMIN-CONFIG-05: a failing service sorts first on the status dashboard', async t => {
  const h = await shown(t, { wait: 120, saved: { MdblistRatingsEnabled: true, MdblistApiKey: 'k' }, ajax: r => { if (/mdblist-ratings\/account-status/.test(r.url)) throw Object.assign(new Error('x'), { status: 502 }); return undefined; } });
  const cards = [...h.document.querySelectorAll('#je-service-dashboard .je-service-card')];
  assert.ok(cards.length > 1, 'other services are listed too');
  assert.ok(cards[0].classList.contains('je-state-error'), cards.map(c => c.className).join(' | '));
  assert.match(cards[0].textContent, /Could not reach MDBList/);
});

test('ADMIN-CONFIG-06: Seerr import errors from the server reach the page', async t => {
  const h = await shown(t, { saved: { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k' } });
  h.window.console.error = () => {};
  h.window.ApiClient.fetch = async () => { throw { status: 502, responseText: JSON.stringify({ errors: ['seerr answered 500'] }) }; };
  h.document.getElementById('btnImportJellyseerrUsers').click();
  const result = h.document.getElementById('importUsersResult');
  await until(() => /seerr answered/.test(result.textContent), 'the failure was shown');
  assert.match(result.textContent, /Import failed/);
  assert.match(result.textContent, /seerr answered 500/);
});

test('an import of users that was refused or not answered is told in the words of the server', async t => {
  const h = await shown(t, { saved: { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k' } });
  h.window.console.error = () => {};
  const result = h.document.getElementById('importUsersResult');
  for (const [status, body] of [[502, { error: 'Seerr gave no clear answer.', errors: ['No usable answer'] }], [429, { error: 'Please wait before retrying.' }]]) {
    h.window.ApiClient.fetch = async () => { throw { status, responseText: JSON.stringify(body) }; };
    h.document.getElementById('btnImportJellyseerrUsers').click();
    await until(() => result.textContent.includes(body.error), `status ${status} was told`);
    assert.equal(result.textContent, [body.error, ...(body.errors ?? [])].join(''), 'and nothing about the configuration');
  }
  // The connection broke, or a proxy in front of Jellyfin gave up: the server goes on with the import.
  const gone = new Response('<html>524</html>', { status: 524 });
  const told = new Response('{"error":"Seerr gave no clear answer.","errors":[]}', { status: 502, headers: { 'content-type': 'application/json' } });
  for (const [failure, expected] of [[told, /^Seerr gave no clear answer\.$/], [new TypeError('Failed to fetch'), /^Jellyfin's answer did not arrive\. The import may still be running.*If they do not appear, check the Seerr configuration and the API key\.$/], [gone, /^Jellyfin's answer did not arrive/],
    [{ status: 504, responseText: '<html>504</html>' }, /^Jellyfin's answer did not arrive/], [{ status: 504, responseText: '{"message":"upstream timed out"}' }, /^Jellyfin's answer did not arrive/],
    [{ status: 502, responseText: '{"error":"Bad Gateway"}' }, /^Jellyfin's answer did not arrive/], [{ status: 408, responseText: '' }, /^Jellyfin's answer did not arrive/], [{ status: 500, responseText: 'Error processing request.' }, /^Import failed\. Check Seerr configuration/]]) {
    h.window.ApiClient.fetch = async () => { throw failure; };
    result.textContent = '';
    h.document.getElementById('btnImportJellyseerrUsers').click();
    await until(() => result.textContent, `${failure.status ?? failure} was told`);
    assert.match(result.textContent, expected);
  }
});

test('the older Media Tags address forwards with its tab and group, and other addresses stay', async t => {
  const html = readFileSync(join(config, 'mediaTagsPage.html'), 'utf8');
  const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  const { JSDOM } = require('jsdom');
  // The real address and the real location.replace: a change of hash is a navigation jsdom performs.
  const run = hash => {
    const dom = new JSDOM('<!doctype html>', { runScripts: 'outside-only', url: 'http://jf.test/web/' + hash });
    t.after(() => dom.window.close());
    dom.window.eval(script);
    return dom.window.location.hash;
  };
  // What ApiMediaTagsPageTests reads from the embedded page.
  assert.ok(html.includes('jeSection=media-tags'));
  assert.ok(html.includes('window.location.replace('));
  assert.equal(run('#/configurationpage?name=JellyfinEnhancedMediaTags&tab=groups&group=rating'), '#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags&tab=groups&group=rating');
  assert.equal(run('#/configurationpage?name=JellyfinEnhancedMediaTags'), '#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags');
  assert.equal(run('#/configurationpage?name=Jellyfin%20Enhanced'), '#/configurationpage?name=Jellyfin%20Enhanced', 'other addresses stay');
});

test('preservation: the page keeps every control, section, per-user flag and setting id of the baseline', () => {
  const { document: doc, JEAdmin } = sections();
  const ids = [...doc.querySelectorAll('[id]')].map(e => e.id).filter(id => id !== 'jeAdminCss').sort();
  assert.deepEqual(ids, baseline.renderedIds);
  assert.deepEqual(Object.keys(JEAdmin.sections), baseline.sections);
  assert.deepEqual([...doc.querySelectorAll('.jea-badge')].map(b => b.closest('.jea-row').querySelector('input,select,textarea')?.id).sort(), baseline.perUserBadges);
  assert.deepEqual([...doc.querySelectorAll('.je-main-feature input')].map(e => e.id).sort(), baseline.mainToggles);
});

test('preservation: defaults, conversions and field order survive collect', () => {
  const { document, JEAdmin } = sections();
  JEAdmin.load({});
  const out = JEAdmin.collect({ Kept: 'x' });
  assert.deepEqual(JSON.parse(JSON.stringify(out)), baseline.collectedFromEmpty);
  // A cleared number takes its default, not zero.
  const fields = [];
  const walk = items => items.forEach(i => (i.type === 'group' ? walk(i.items) : fields.push(i)));
  Object.values(JEAdmin.sections).forEach(s => walk(s.items || s.fields || []));
  const numbers = fields.filter(f => f.type === 'number' && f.prop && !f.manual && f.default && !f.toConfig);
  assert.ok(numbers.length > 0);
  numbers.forEach(f => { document.getElementById(f.id).value = ''; });
  const cleared = JEAdmin.collect({});
  numbers.forEach(f => assert.equal(cleared[f.prop], f.default, f.prop));
  // That is what a new server has, and what the field's own text says.
  const server = JSON.parse(readFileSync(join(repo, 'tests/frontend/fixtures/plugin-configuration.json'), 'utf8'));
  assert.deepEqual(Object.fromEntries(numbers.map(f => [f.prop, f.default])), Object.fromEntries(numbers.map(f => [f.prop, server[f.prop]])));
  const named = numbers.flatMap(f => (/Default: (\d+)/.exec(f.desc)?.[1] ? [[f.prop, Number(/Default: (\d+)/.exec(f.desc)[1])]] : []));
  assert.ok(named.some(([prop]) => prop === 'ToastDuration'), 'the texts are read');
  for (const [prop, number] of named) assert.equal(number, server[prop], `the text of ${prop}`);
});

test('an emptied arr Tag Prefix stores the prefix the field suggests, which is the server default', () => {
  const serverDefault = /ArrTagsPrefix = "([^"]*)";/.exec(readFileSync(join(repo, 'Jellyfin.Plugin.JellyfinEnhanced/Configuration/PluginConfiguration.cs'), 'utf8'))[1];
  const { document, JEAdmin } = sections();
  JEAdmin.load({ ArrTagsPrefix: 'Mine: ' });
  const field = document.getElementById('arrTagsPrefix');
  assert.equal(field.value, 'Mine: ');
  field.value = '';
  assert.equal(JEAdmin.collect({}).ArrTagsPrefix, field.placeholder);
  assert.equal(field.placeholder, serverDefault);
  JEAdmin.load({ ArrTagsPrefix: '' });
  assert.equal(field.value, serverDefault, 'a stored empty prefix shows as the default it is saved as');
});

// Whichever code reads the box: the engine for most of them, form-values.ts for the others.
test('an emptied number box stores what a new server has, whatever it held before', async t => {
  const server = JSON.parse(readFileSync(join(repo, 'tests/frontend/fixtures/plugin-configuration.json'), 'utf8'));
  const names = new Map(Object.keys(server).map(name => [name.toLowerCase(), name]));
  const h = await loadedPage(t, { saved: server });
  const boxes = new Map([...h.document.querySelectorAll('#JellyfinEnhancedForm input[type="number"]')]
    .flatMap(box => (names.has(box.id.toLowerCase()) ? [[names.get(box.id.toLowerCase()), box]] : [])));
  assert.ok(boxes.has('SpoilerBlurIntensity') && boxes.has('ToastDuration'), 'boxes of both kinds are on the page');
  const type = (box, value) => { box.value = value; for (const event of ['input', 'change']) box.dispatchEvent(new h.window.Event(event, { bubbles: true })); };
  // Two of them wait for Apply.
  const saved = async () => { await savedNow(h); await h.apply(); await savedNow(h); };
  const stored = () => { const last = h.calls.puts.at(-1); return Object.fromEntries([...boxes.keys()].map(name => [name, last[name]])); };
  for (const [name, box] of boxes) type(box, String(server[name] + 1));
  await saved();
  assert.deepEqual(stored(), Object.fromEntries([...boxes.keys()].map(name => [name, server[name] + 1])));
  for (const box of boxes.values()) type(box, '');
  await saved();
  assert.deepEqual(stored(), Object.fromEntries([...boxes.keys()].map(name => [name, server[name]])));
});

test('the generated page has no handwritten script, no synchronous load and no literal the host would rewrite', () => {
  const html = pageHtml();
  assert.equal((html.match(/<script>/g) || []).length, 2, 'startup and page');
  assert.equal(/XMLHttpRequest/.test(html), false);
  assert.equal(/<script[^>]+type=/.test(html), false);
  assert.equal(/\son[a-z]+="/.test(html.replace(/<script>[\s\S]*?<\/script>/g, '')), false);
  assert.match(html.slice(0, html.indexOf('<div class="je-sticky-header">')), /<style>/, 'the page keeps its own style block');
});

test('Custom Tabs sync plan: adds, keeps, removes only what JE owns', async () => {
  const { planCustomTabsSync, CUSTOM_TAB_MANAGED_ENTRIES: E, anyCustomTabIntent, isCustomTabsConfigShapeOk } = await domain('custom-tabs.ts');
  const e = E[0];
  const on = { [e.masterKey]: true, [e.parentKey]: true, [e.autoKey]: true };
  // Unknown fields on tabs and on the document are the plugin's and stay.
  const cfg = { Other: 1, Tabs: [{ Title: 'Mine', ContentHtml: '<b/>', Extra: true }] };
  let r = planCustomTabsSync(cfg, on);
  assert.equal(r.changed, true);
  assert.deepEqual(cfg.Tabs.map(x => x.Title), ['Mine', e.title]);
  assert.deepEqual(r.ownedUpdates.find(u => u.ownedKey === e.ownedKey), { ownedKey: e.ownedKey, value: true });
  // Existing entry the administrator made: not claimed.
  r = planCustomTabsSync(cfg, on);
  assert.equal(r.changed, false);
  assert.equal(r.ownedUpdates.find(u => u.ownedKey === e.ownedKey).value, false);
  // Not owned: never removed.
  r = planCustomTabsSync(cfg, {});
  assert.equal(cfg.Tabs.length, 2);
  // Owned and no longer wanted: removed; the master flag alone turns it off.
  r = planCustomTabsSync(cfg, { [e.parentKey]: true, [e.autoKey]: true, [e.ownedKey]: true });
  assert.equal(r.changed, true);
  assert.deepEqual(cfg.Tabs.map(x => x.Title), ['Mine']);
  assert.equal(cfg.Tabs[0].Extra, true);
  assert.equal(anyCustomTabIntent(on), true);
  assert.equal(anyCustomTabIntent({ [e.autoKey]: true }), false);
  assert.equal(isCustomTabsConfigShapeOk({ Tabs: [{ Title: 'a', ContentHtml: 'b' }] }), true);
  for (const bad of [null, 'x', {}, { Tabs: 'x' }, { Tabs: [null] }, { Tabs: [{ Title: 1, ContentHtml: 'b' }] }]) {
    const warn = console.warn; console.warn = () => {};
    try { assert.equal(isCustomTabsConfigShapeOk(bad), false); } finally { console.warn = warn; }
  }
});

test('shortcut rules: stored names, taken keys and clashes', async () => {
  const { shortcutCombo: c, shortcutClash, shortcutEntries, DEFAULT_SHORTCUTS: all } = await domain('shortcuts.ts');
  const k = (key, more = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more });
  assert.equal(c(k('a')), 'A');
  assert.equal(c(k('H', { shiftKey: true })), 'Shift+H');
  assert.equal(c(k('?', { shiftKey: true })), '?', 'a symbol already says Shift');
  assert.equal(c(k('a', { ctrlKey: true, altKey: true, metaKey: true })), 'Meta+Ctrl+Alt+A');
  const keyOf = e => e.Key;
  const speed = all.find(e => e.Name === 'ShowPlaybackInfo');
  assert.equal(shortcutClash(speed, speed.Key, all, keyOf), null, 'its own key');
  assert.match(shortcutClash(speed, 'K', all, keyOf), /Jellyfin player/);
  assert.match(shortcutClash(speed, '/', all, keyOf), /Open Search/);
  assert.equal(shortcutClash(all.find(e => e.Name === 'OpenSearch'), 'K', all, keyOf), null, 'player keys stay free for global shortcuts');
  for (const mark of ['?', '\u061f', 'Ctrl+\uff1f']) assert.match(shortcutClash(speed, mark, all, keyOf), /opens the Enhanced panel/);
  assert.match(shortcutClash(speed, '5', all, keyOf), /Jump to % of video/);
  assert.equal(shortcutClash(speed, '5', all, e => (e.Name === 'JumpToPercentage' ? '' : e.Key)), null, 'free while the jump is off');
  assert.match(shortcutClash(speed, speed.Key, all, e => (e.Name === 'OpenSearch' ? speed.Key : e.Key)), /Open Search/, 'its own default, taken meanwhile');
  assert.equal(shortcutClash(all.find(e => e.Name === 'ResetPlaybackSpeed'), 'R', all, keyOf), null, 'the one default two shortcuts share');
  assert.deepEqual(shortcutEntries([{ Name: 'a', Key: 'b', Extra: 1 }, { Name: 1 }, null]), [{ Name: 'a', Key: 'b', Extra: 1 }]);
  assert.deepEqual(shortcutEntries('nope'), []);
});

test('the shortcut grid does not restore a default key that another action took meanwhile', async t => {
  const h = await shown(t, { saved: { Shortcuts: [{ Name: 'GoToDashboard', Key: 'X', Category: 'Global' }, { Name: 'OpenSearch', Key: 'D', Category: 'Global' }] } });
  const row = () => [...h.document.querySelectorAll('#shortcut-grid .je-sc-row')].find(r => /Go to Dashboard/.test(r.textContent));
  const key = () => row().querySelector('.je-sc-key').textContent;
  const press = name => row().querySelector('.je-sc-key').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  assert.equal(key(), 'X');
  press('Backspace');
  assert.equal(key(), 'X');
  assert.match(h.document.getElementById('shortcut-error-comment').textContent, /'D' is already used by 'Open Search'/);
  press('Delete');
  assert.equal(key(), 'Disabled');
  row().querySelector('.je-sc-btn').click();
  assert.equal(key(), 'Disabled', 'the enable button asks the same');
});

// The page of 12.0 to 12.11 could turn it off. The grid has no row for it, so nobody could turn it on again.
test('Jump to % of video has a row in the shortcut grid while it is off for everybody, and can be turned on there', async t => {
  const off = { Name: 'JumpToPercentage', Key: '', Label: 'Jump to % of video', Category: 'Player' };
  const h = await shown(t, { saved: { Shortcuts: [off, { Name: 'CycleAudioTracks', Key: '5', Category: 'Player' }] } });
  const row = name => [...h.document.querySelectorAll('#shortcut-grid .je-sc-row')].find(r => r.textContent.includes(name));
  const press = (name, key) => row(name).querySelector('.je-sc-key').dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  assert.equal(row('Jump to %')?.querySelector('.je-sc-key').textContent, 'Disabled');
  press('Jump to %', 'x');
  assert.equal(row('Jump to %').querySelector('.je-sc-key').textContent, 'Disabled', 'it has the number keys or none');
  row('Jump to %').querySelector('.je-sc-btn').click();
  assert.match(h.document.getElementById('shortcut-error-comment').textContent, /already used by 'Cycle Audio Tracks'/, 'a number key has another action');
  press('Cycle Audio Tracks', 'Backspace');
  row('Jump to %').querySelector('.je-sc-btn').click();
  await savedNow(h);
  assert.equal(h.calls.patches.at(-1).Changes.Shortcuts.find(s => s.Name === off.Name).Key, '0-9');
  assert.equal(row('Jump to %'), undefined, 'as on every other page');
});

// Upstream 0a221cbc, over the list that 12.20.0.0 stored: it has no row for this shortcut.
test('Turn Subtitles Off is in the shortcut grid without a key, also when the stored list does not know it, and gets the key set there', async t => {
  const { DEFAULT_SHORTCUTS: all } = await domain('shortcuts.ts');
  const stored = all.filter(s => s.Name !== 'TurnSubtitlesOff').map(s => (s.Name === 'CycleSubtitleTracks' ? { ...s, Key: 'X' } : { ...s }));
  const h = await shown(t, { saved: { Shortcuts: stored } });
  const rows = () => [...h.document.querySelectorAll('#shortcut-grid .je-sc-row')].map(r => r.lastElementChild.textContent);
  const row = () => [...h.document.querySelectorAll('#shortcut-grid .je-sc-row')].find(r => /Turn Subtitles Off/.test(r.textContent));
  const press = key => row().querySelector('.je-sc-key').dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const at = rows().indexOf('Turn Subtitles Off');
  assert.deepEqual(rows().slice(at - 1, at + 2), ['\u2022Cycle Subtitle Tracks', 'Turn Subtitles Off', 'Cycle Audio Tracks'], 'where it belongs, and not marked as changed');
  assert.equal(row().querySelector('.je-sc-key').textContent, 'Disabled');
  press('k');
  assert.match(h.document.getElementById('shortcut-error-comment').textContent, /'K' is already used by the Jellyfin player/);
  press('u');
  await savedNow(h);
  const sent = h.calls.patches.at(-1).Changes.Shortcuts;
  assert.deepEqual(sent.find(s => s.Name === 'TurnSubtitlesOff'), { Name: 'TurnSubtitlesOff', Key: 'U', Label: 'Turn Subtitles Off', Category: 'Player' });
  assert.deepEqual(sent.filter(s => s.Name !== 'TurnSubtitlesOff'), stored, 'the others stay as they were stored');
});

test('Escape leaves a key of the shortcut grid as it is', async t => {
  const h = await shown(t, {});
  const chip = () => [...h.document.querySelectorAll('#shortcut-grid .je-sc-row')].find(r => /Open Search/.test(r.textContent)).querySelector('.je-sc-key');
  const pressed = chip();
  pressed.focus();
  assert.match(pressed.textContent, /Press a key/);
  pressed.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(chip().textContent, '/');
  assert.notEqual(h.document.activeElement, pressed);
});

test('configuration values keep their mapping and bounds', async () => {
  const { autoMovieTrigger: t, clampedInt: n, httpUrls, lines, maintenanceAction: a } = await domain('config-values.ts');
  assert.deepEqual([a(true, true), a(true, false), a(false, true), a(false, false)], ['both', 'disable_accounts', 'disable_remote', 'none']);
  assert.deepEqual([t(true, true), t(true, false), t(false, true), t(false, false)], ['Both', 'OnStart', 'OnMinutesWatched', 'OnMinutesWatched']);
  assert.deepEqual(httpUrls(lines(' http://a\n\nseerr.local\nftp://b\nhttps://c ')), { valid: ['http://a', 'https://c'], invalid: ['seerr.local', 'ftp://b'] });
  assert.deepEqual([n('', 20, 1, 180), n('0', 20, 1, 180), n('999', 20, 1, 180), n('30', 20, 1, 180)], [20, 20, 180, 30]);
});

test('request failures read only what is there', async () => {
  const { requestFailure, failureDescription, failureMessage } = await domain('http.ts');
  assert.deepEqual(requestFailure(null), {});
  assert.deepEqual(requestFailure('text'), {});
  assert.equal(requestFailure({ status: 'x' }).status, undefined);
  assert.deepEqual(requestFailure({ status: 502, responseText: '{"code":"Cloudflare5xx","message":"m"}' }).body, { code: 'Cloudflare5xx', message: 'm' });
  assert.equal(requestFailure({ responseText: '{broken' }).body, undefined);
  assert.equal(requestFailure({ response: { text: '{"a":1}' } }).body.a, 1);
  assert.equal(failureMessage({ message: 'boom' }, 'f'), 'boom');
  assert.equal(failureMessage(undefined, 'f'), 'f');
  assert.equal(failureDescription({ status: 503 }, 'f'), 'HTTP 503');
  assert.equal(failureDescription({}, 'f'), 'f');
});

test('What\'s New lists new Media Tags settings with a link to their tab', async () => {
  const { humanizeSettingId, mediaTagsWhatsNewEntries, mediaTagsLocations } = await domain('whats-new.ts');
  const page0 = 'JellyfinEnhancedMediaTags';
  const where = mediaTagsLocations({
    tagLayout: { page: page0, tab: 'layout', group: null },
    tagsHideOnHover: { page: page0, tab: 'layout', group: null },
    ratingTagsOnNextUp: { page: page0, tab: 'groups', group: 'rating' },
    ageRatingTagsEnabled: { page: page0, tab: 'groups', group: 'ageRating' },
    // A setting new in a later release, on a tab this build has no name for.
    tagFutureThing: { page: page0, tab: 'extras', group: null },
    broken: 'not a place',
  });
  assert.equal(where.broken, undefined);
  const base = '#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags&tab=';
  assert.deepEqual(mediaTagsWhatsNewEntries(Object.keys(where).concat('notOnAnyPage'), where), [
    { tab: 'media-tags', tabLabel: 'Media Tags', title: 'Layout defaults', href: `${base}layout`, mediaTags: { section: 'layout', group: null }, ids: ['tagLayout', 'tagsHideOnHover'] },
    { tab: 'media-tags', tabLabel: 'Media Tags', title: 'Groups \u203a Rating', href: `${base}groups&group=rating`, mediaTags: { section: 'groups', group: 'rating' }, ids: ['ratingTagsOnNextUp'] },
    { tab: 'media-tags', tabLabel: 'Media Tags', title: 'Groups \u203a Age Rating', href: `${base}groups&group=ageRating`, mediaTags: { section: 'groups', group: 'ageRating' }, ids: ['ageRatingTagsEnabled'] },
    { tab: 'media-tags', tabLabel: 'Media Tags', title: 'Extras', href: `${base}extras`, mediaTags: { section: 'extras', group: null }, ids: ['tagFutureThing'] },
  ]);
  assert.equal(typeof humanizeSettingId('tagLayout'), 'string');
});

test('What\'s New on the live page routes Media Tags settings through the tab', async t => {
  const h = await shown(t, { wait: 100, ajax: r => {
    if (/whats-new/.test(r.url) && r.type === 'GET') return { pluginVersion: '1.2', newSettings: { showFileSizes: '1.2', tagLayout: '1.2' }, mediaTags: { tagLayout: { page: 'x', tab: 'layout', group: null } } };
    if (/\/Plugins$/.test(r.url)) return [];
    return undefined;
  } });
  const banner = h.document.getElementById('je-whats-new-banner');
  assert.ok(banner, 'the banner is drawn');
  assert.match(banner.textContent, /Layout defaults/);
  assert.ok(h.document.querySelector('.je-new-badge'), 'the setting on the main page gets its badge');
});

test('What\'s New: the server\'s text readers find exactly the baseline ids in the generated files', () => {
  // Features/Admin/Services/WhatsNewService.cs, SchemaIdRegex and SettingIdRegex, unchanged: renaming a declaration here would re-announce or lose a setting.
  const type = 'toggle|text|password|number|textarea|select|position|button';
  const schema = new RegExp(`\\bid:\\s*'([^']+)'(?=[^{}]*\\btype:\\s*'(?:${type})')`
    + `|\\btype:\\s*'(?:${type})'[^{}]*?\\bid:\\s*'([^']+)'`
    + `|\\b(?:tog|sel|pos|T)\\('([^']+)'`, 'g');
  const found = new Set();
  for (const file of ['admin/per-user.js', 'admin/sections.js']) {
    for (const m of readFileSync(join(config, file), 'utf8').matchAll(schema)) found.add(m[1] || m[2] || m[3]);
  }
  assert.deepEqual([...found].sort(), baseline.whatsNewSchemaIds);
  const markup = [...pageHtml().matchAll(/<(?:input|select|textarea|button)\b[^>]*\bid="([^"]+)"/gi)].map(m => m[1]);
  assert.deepEqual([...new Set(markup)].sort(), baseline.whatsNewHtmlIds);
});

test('the served script is the engine, then the per-user list, then the sections, and says so in its text', () => {
  const served = servedEngine();
  const engine = served.indexOf('window.JEAdmin = ');
  const perUser = served.indexOf('JEAdmin.setPerUser(');
  const sections = served.indexOf('JEAdmin.define(');
  assert.ok(engine >= 0 && engine < perUser && perUser < sections, `${engine} ${perUser} ${sections}`);
});

test('What\'s New: a new schema setting has to join the lexical index', () => {
  const { JEAdmin } = sections();
  const ids = [];
  const walk = items => items.forEach(item => { if (item.type === 'group') walk(item.items); else if (item.id) ids.push(item.id); });
  Object.values(JEAdmin.sections).forEach(section => walk(section.items || section.fields || []));
  const known = new Set([...baseline.whatsNewSchemaIds, ...baseline.schemaIdsNeverAnnounced]);
  assert.deepEqual(ids.filter(id => !id.endsWith('--mirror') && !known.has(id)), [], 'add these to the index in client/src/admin/config/sections-entry.ts');
});

/** A page whose settings are loaded, with Seerr usable and confirmations held open by the test. */
async function loadedPage(t, options = {}, page = shown) {
  const h = await page(t, { saved: { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k', TMDB_API_KEY: 'stored' }, ...options });
  h.confirmations = [];
  h.realConfirm = h.window.JEAdmin.confirm;
  h.window.JEAdmin.confirm = () => new Promise(resolve => h.confirmations.push(resolve));
  h.writes = () => ({ puts: h.calls.puts.length, posts: h.calls.ajax.filter(r => r.type === 'POST').map(r => new URL(r.url).pathname).filter(p => p !== '/JellyfinEnhanced/admin/settings') });
  h.dialogs = () => [...h.document.querySelectorAll('.jea-dialog')].map(d => d.textContent);
  h.submit = () => h.document.querySelector('#JellyfinEnhancedForm').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
  /** Apply what waits for it, and confirm. */
  h.apply = async () => {
    h.document.getElementById('jeApplyBtn').click();
    await settle(h.window);
    assert.equal(h.confirmations.length, 1, 'the confirmation is open');
    h.confirmations.shift()(true);
  };
  return h;
}

/** The Media Tags tab's own module, as the page finds it. */
const mediaTags = adminTags => window => { window.JellyfinEnhanced = { adminTags }; };

const SWITCHES = {
  token: h => { h.identity.token = 'token-b'; },
  user: h => { h.identity.userId = 'user-b'; },
  'server id': h => { h.identity.serverId = 'server-b'; },
  'server address': h => { h.identity.serverAddress = 'http://other.test'; },
  'replaced client': h => { h.window.ApiClient = { ...h.window.ApiClient }; },
};

test('ATB-R2-001: Apply all plugin settings resumed after a change of token, user, server or client sends nothing and says nothing', async t => {
  const h = await loadedPage(t);
  const identity = { ...h.identity }, client = h.window.ApiClient;
  const askThenConfirm = async (name, change) => {
    const asked = h.confirmations.length;
    h.document.getElementById('resetAllUserSettingsBtn').click();
    await settle(h.window);
    assert.equal(h.confirmations.length, asked + 1, `${name}: the confirmation is open`);
    change(h);
    h.confirmations.at(-1)(true);
    await settle(h.window, 60);
  };
  for (const [name, change] of Object.entries(SWITCHES)) {
    await askThenConfirm(name, change);
    assert.deepEqual(h.writes(), { puts: 0, posts: [] }, `${name}: nothing is sent`);
    assert.deepEqual(h.dialogs(), [], `${name}: no notice for the old account`);
    assert.equal(h.calls.hidden, h.calls.loading, `${name}: no spinner left behind`);
    Object.assign(h.identity, identity);
    h.window.ApiClient = client;
  }
  // Each change alone kept the page silent: with the first account back, it still applies.
  await askThenConfirm('no change', () => {});
  assert.deepEqual(h.writes(), { puts: 0, posts: ['/JellyfinEnhanced/reset-all-users-settings'] });
});

/** "Apply to existing titles now", with an answer to its count. */
async function applyExisting(t, answers = given => given) {
  const count = { SeriesArmed: 1, MoviesArmed: 0, UsersAffected: 1, SeriesInScope: 1, MoviesInScope: 0, PerUser: [] };
  const h = await loadedPage(t, { saved: { ...SEERR, TMDB_API_KEY: 'stored', SpoilerBlurEnabled: true }, ...answers({
    getJSON: async url => (/apply-existing\/preview/.test(url) ? count : /apply-existing\/status/.test(url) ? { completedRuns: 1, lastRun: { ElapsedMs: 0 } } : []),
    ajax: r => (/spoiler-blur\/apply-existing/.test(r.url) ? { completedRuns: 0 } : undefined),
  }) });
  const button = h.document.getElementById('spoilerApplyExistingBtn'), status = h.document.getElementById('spoilerApplyExistingStatus');
  return Object.assign(h, { ask: async () => { button.click(); await settle(h.window, 60); }, left: () => [status.textContent, button.disabled] });
}
const APPLY_EXISTING = '/JellyfinEnhanced/spoiler-blur/apply-existing';

test('"Apply to existing titles now" confirmed after a change of token, user, server or client starts nothing and says nothing', async t => {
  const h = await applyExisting(t);
  const identity = { ...h.identity }, client = h.window.ApiClient;
  for (const [name, change] of [...Object.entries(SWITCHES), ['no change', () => {}]]) {
    await h.ask();
    assert.equal(h.confirmations.length, 1, `${name}: the question is open`);
    change(h);
    h.confirmations.pop()(true);
    await settle(h.window, 60);
    // Each change alone kept it from starting: with the first account back, it still does.
    assert.deepEqual(h.writes(), { puts: 0, posts: name === 'no change' ? [APPLY_EXISTING] : [] }, `${name}: what is sent`);
    if (name !== 'no change') assert.deepEqual([...h.left(), ...h.dialogs()], ['', false], `${name}: no word for the new account, and the button is usable`);
    Object.assign(h.identity, identity);
    h.window.ApiClient = client;
  }
  assert.match(h.left()[0], /^Done in /);
});

for (const [when, part, questions, answer] of [
  ['titles were counted', /apply-existing\/preview/, 0, { SeriesArmed: 1, PerUser: [] }], ['count failed', /apply-existing\/preview/, 0, null],
  ['run was started', /apply-existing\?/, 1, { completedRuns: 0 }], ['start failed', /apply-existing\?/, 1, null],
]) {
  test(`"Apply to existing titles now" tells the next account nothing when the account changed while the ${when}`, async t => {
    let h;
    const switching = usual => async asked => {
      if (!part.test(asked.url ?? asked)) return usual(asked);
      h.identity.token = 'token-b';
      if (!answer) throw { status: 403 };
      return answer;
    };
    h = await applyExisting(t, given => ({ getJSON: switching(given.getJSON), ajax: switching(given.ajax) }));
    await h.ask();
    const asked = h.confirmations.length;
    h.confirmations.pop()?.(true);
    await settle(h.window, 60);
    assert.deepEqual([asked, ...h.left(), ...h.dialogs()], [questions, '', false]);
  });
}

for (const [when, answer] of [['between two questions', null], ['while it is asked', { completedRuns: 0, state: 'Running', progress: 5 }], ['while it is asked, and the question fails', 'none']]) {
  test(`"Apply to existing titles now" stops following its run once another account signed in ${when}`, async t => {
    let h, asked = 0;
    h = await applyExisting(t, given => ({ ...given, getJSON: async url => {
      if (!/apply-existing\/status/.test(url)) return given.getJSON(url);
      if (++asked === 2) h.identity.token = 'token-b';
      if (asked === 2 && answer === 'none') throw { status: 403 };
      return answer && asked === 2 ? answer : { completedRuns: 0, state: 'Running', progress: 5 };
    } }));
    await h.ask();
    h.confirmations.pop()(true);
    await settle(h.window, 60);
    assert.deepEqual([asked, ...h.left()], [1, 'Applying… 5%', true], 'the run is followed');
    if (!answer) h.identity.token = 'token-b';
    await advance(5000);
    assert.deepEqual([asked, ...h.left(), ...h.dialogs()], [answer ? 2 : 1, '', false], 'no question and no word for the new account');
  });
}

test('ATB-R2-001 control: the same account confirming Apply all plugin settings still saves, resets and reports', async t => {
  const h = await loadedPage(t);
  h.window.JEAdmin.confirm = h.realConfirm;
  h.document.getElementById('showFileSizes').click();
  h.document.getElementById('resetAllUserSettingsBtn').click();
  await settle(h.window);
  assert.match(h.dialogs().join(), /Are you sure/);
  assert.deepEqual(h.writes().posts, [], 'nothing for the users before the answer');
  h.document.querySelector('.jea-dialog [data-r="1"]').click();
  await settle(h.window, 80);
  assert.equal(h.writes().puts, 1);
  assert.deepEqual(h.writes().posts, ['/JellyfinEnhanced/reset-all-users-settings']);
  const order = h.calls.ajax.filter(r => r.type === 'POST').map(r => new URL(r.url).pathname);
  assert.deepEqual(order, ['/JellyfinEnhanced/admin/settings', '/JellyfinEnhanced/reset-all-users-settings'], 'saved first, so the users get what is on screen');
  assert.match(h.dialogs().join(), /Applied to all users/);
});

test('Apply all plugin settings and Apply the above say how many users could not be updated', async t => {
  const h = await loadedPage(t, { ajax: r => (/reset-all-users-settings$/.test(r.url)
    ? { success: true, userCount: 1, totalUsers: 3, skippedSettingsUserIds: ['a'], skippedHcUserIds: ['a', 'b'], skippedSpoilerGuardUserIds: ['b'] }
    : /apply-user-settings$/.test(r.url) ? { success: true, userCount: 2, applied: 1, unsupported: [], skippedUserIds: ['a'] } : undefined) });
  h.document.getElementById('resetAllUserSettingsBtn').click();
  await settle(h.window);
  h.confirmations[0](true);
  await settle(h.window, 80);
  assert.match(h.dialogs().at(-1), /updated for 2 users/);
  assert.doesNotMatch(h.dialogs().at(-1), /to all users/);
  h.document.dispatchEvent(new h.window.CustomEvent('jea-apply-selected', { detail: { props: ['ShowFileSizes'], labels: ['Show file sizes'] } }));
  await settle(h.window);
  h.confirmations[1](true);
  await settle(h.window, 80);
  assert.match(h.dialogs().at(-1), /to 2 user\(s\).*updated for 1 user\./s);
});

test('Apply the above says that the subtitle style also replaces colours users picked, and only when it is among the settings', async t => {
  const h = await loadedPage(t);
  const asked = [];
  h.window.JEAdmin.confirm = message => { asked.push(String(message)); return Promise.resolve(false); };
  for (const props of [['ShowFileSizes'], ['ShowFileSizes', 'DefaultSubtitleStyle']]) {
    h.document.dispatchEvent(new h.window.CustomEvent('jea-apply-selected', { detail: { props, labels: props } }));
    await settle(h.window);
  }
  assert.equal(asked.length, 2);
  assert.doesNotMatch(asked[0], /subtitle/i);
  assert.match(asked[1], /also for users who picked subtitle colours of their own/);
});

test('Apply all plugin settings and Apply the above send nothing when the settings on screen could not be saved', async t => {
  const h = await loadedPage(t, { ajax: r => { if (/admin\/settings$/.test(r.url)) throw Object.assign(new Error('400'), { status: 400, json: async () => ({ error: 'not accepted here' }) }); return undefined; } });
  h.document.getElementById('showFileSizes').click();
  h.document.getElementById('resetAllUserSettingsBtn').click();
  await settle(h.window);
  h.confirmations[0](true);
  await settle(h.window, 80);
  h.document.dispatchEvent(new h.window.CustomEvent('jea-apply-selected', { detail: { props: ['ShowFileSizes'], labels: ['Show file sizes'] } }));
  await settle(h.window);
  h.confirmations[1](true);
  await settle(h.window, 80);
  assert.deepEqual(h.writes(), { puts: 0, posts: [] });
  assert.equal(h.dialogs().filter(d => /Show file sizes was not saved: not accepted here/.test(d)).length, 2, h.dialogs().join(' | '));
});

test('ATB-R2-001: Apply the above resumed after an account change sends nothing and says nothing; the same account applies', async t => {
  const apply = h => h.document.dispatchEvent(new h.window.CustomEvent('jea-apply-selected', { detail: { props: ['ShowFileSizes'], labels: ['Show file sizes'] } }));
  const h = await loadedPage(t);
  apply(h);
  await settle(h.window);
  h.identity.token = 'token-b';
  h.confirmations[0](true);
  await settle(h.window, 60);
  assert.deepEqual(h.writes(), { puts: 0, posts: [] });
  assert.deepEqual(h.dialogs(), []);
  // Control.
  h.identity.token = 'token-a';
  h.show();
  await settle(h.window);
  h.document.getElementById('showFileSizes').click();
  apply(h);
  await settle(h.window);
  h.confirmations[1](true);
  await settle(h.window, 80);
  assert.equal(h.writes().puts, 1);
  assert.deepEqual(h.writes().posts.filter(p => /apply-user-settings/.test(p)).length, 1);
  assert.match(h.dialogs().join(), /Applied/);
});

for (const [action, start] of [
  ['Apply all plugin settings', h => h.document.getElementById('resetAllUserSettingsBtn').click()],
  ['Apply the above', h => h.document.dispatchEvent(new h.window.CustomEvent('jea-apply-selected', { detail: { props: ['ShowFileSizes'], labels: ['x'] } }))],
]) {
  test(`ATB-R2-001: an account change while ${action} saves what is on screen stays silent`, async t => {
    let release;
    const h = await loadedPage(t, { ajax: async r => { if (/admin\/settings$/.test(r.url)) await new Promise(resolve => { release = resolve; }); return undefined; } });
    h.document.getElementById('showFileSizes').click();
    start(h);
    await settle(h.window);
    h.confirmations[0](true);
    await settle(h.window);
    h.identity.token = 'token-b';
    release();
    await settle(h.window, 60);
    assert.deepEqual(h.writes(), { puts: 1, posts: [] }, 'only the save that was already sent');
    assert.deepEqual(h.dialogs(), [], 'no error notice for the old account');
    assert.equal(h.calls.hidden, h.calls.loading, 'the spinner is cleared');
  });
}

test('ATB-R2-001: an account change while a save reads the configuration writes nothing', async t => {
  let current;
  const h = await loadedPage(t, { getConfig: async n => { if (n === 2) { await new Promise(r => { current = r; }); } return { TMDB_API_KEY: 'stored' }; } });
  h.document.getElementById('showFileSizes').click();
  // Waits for Apply, so what the server holds is read before anything is sent.
  h.document.getElementById('maintenanceModeMessage').value = 'typed';
  h.submit();
  await settle(h.window);
  h.identity.token = 'token-b';
  current();
  await settle(h.window, 60);
  assert.deepEqual(h.writes(), { puts: 0, posts: [] });
  assert.deepEqual(h.dialogs(), []);
  // The page is read again for whoever is signed in, and saves for them.
  assert.equal(h.document.getElementById('showFileSizes').checked, false, 'the old account\'s change is gone');
  assert.equal(h.document.getElementById('jeChangesBar').hidden, true);
  h.document.getElementById('showFileSizes').click();
  await savedNow(h);
  assert.deepEqual(h.calls.patches.map(p => p.Changes), [{ ShowFileSizes: true }]);
});

test('ATB-R2-001: a change made for one account is not saved as the next one', async t => {
  const h = await loadedPage(t);
  h.document.getElementById('showFileSizes').click();
  h.identity.userId = 'user-b';
  await savedNow(h);
  assert.deepEqual(h.calls.patches, []);
  assert.equal(h.document.getElementById('showFileSizes').checked, false, 'the page shows what is stored');
});

test('ATB-R2-001: an account change after the configuration write stops every follow-on write and notice', async t => {
  let h;
  h = await loadedPage(t, { onPut: () => { h.identity.token = 'token-b'; } });
  h.document.getElementById('maintenanceModeEnabled').click();
  h.document.body.classList.add('je-has-customtabs-compat');
  await savedNow(h);
  await h.apply();
  await settle(h.window, 80);
  assert.equal(h.writes().puts, 1, 'the write that was already sent');
  assert.deepEqual(h.writes().posts, [], 'no Custom Tabs write, no maintenance switch or broadcast');
  assert.deepEqual(h.dialogs(), []);
  assert.equal(h.document.getElementById('jeChangesBar').hidden, true, 'nothing is said to the next account');
  assert.equal(h.calls.ajax.filter(r => /\/Plugins\/fbacd0b6/.test(r.url)).length, 0, 'not even the Custom Tabs read');
});

test('ATB-R2-001: an account change during the maintenance switch stops its broadcast', async t => {
  let h;
  h = await loadedPage(t, { ajax: r => { if (/MaintenanceMode\/Enable/.test(r.url)) h.identity.token = 'token-b'; return undefined; } });
  h.document.getElementById('maintenanceModeEnabled').click();
  await savedNow(h);
  await h.apply();
  await settle(h.window, 80);
  assert.deepEqual(h.writes().posts, ['/JellyfinEnhanced/MaintenanceMode/Enable']);
  assert.deepEqual(h.dialogs(), []);
});

test('ATB-R2-001: work waiting in the save queue keeps the account that asked for it', async t => {
  let start;
  const queue = new Promise(resolve => { start = resolve; });
  const h = await loadedPage(t, { prepare: mediaTags({ holdSaves: async fn => { await queue; return fn(); } }) });
  h.document.getElementById('showFileSizes').click();
  h.submit();
  await settle(h.window);
  h.identity.token = 'token-b';
  start();
  await settle(h.window, 60);
  assert.deepEqual(h.writes(), { puts: 0, posts: [] });
  assert.deepEqual(h.dialogs(), []);
});

test('ATB-R2-001 control: the same account applying maintenance mode still reaches every follow-on write', async t => {
  const h = await loadedPage(t);
  h.document.getElementById('maintenanceModeEnabled').click();
  await savedNow(h);
  assert.deepEqual(h.writes(), { puts: 0, posts: [] }, 'it waits for Apply');
  await h.apply();
  await settle(h.window, 120);
  assert.equal(h.writes().puts, 1);
  assert.deepEqual(h.writes().posts, ['/JellyfinEnhanced/MaintenanceMode/Enable', '/JellyfinEnhanced/MaintenanceMode/Broadcast']);
});

test('ATB-R2-001: an account change during the Custom Tabs read leaves the tab list alone', async t => {
  let h;
  const tabs = { Tabs: [] };
  h = await loadedPage(t, { ajax: r => { if (/\/Plugins\/fbacd0b6/.test(r.url) && r.type === 'GET' && h?.armed) { h.identity.token = 'token-b'; return tabs; } return undefined; } });
  h.document.body.classList.add('je-has-customtabs-compat');
  h.document.getElementById('calendarPageEnabled').click();
  h.document.getElementById('calendarUseCustomTabs').click();
  h.document.getElementById('calendarAutoCreateCustomTab').click();
  h.armed = true;
  h.submit();
  await settle(h.window, 80);
  assert.deepEqual(h.writes().posts.filter(p => /fbacd0b6/.test(p)), []);
  assert.deepEqual(h.writes().posts.filter(p => /MaintenanceMode/.test(p)), []);
  assert.deepEqual(h.dialogs(), [], 'not reported as a Custom Tabs failure');
});

test('ATB-R2-001: clearing client caches resumed after an account change writes nothing', async t => {
  const h = await loadedPage(t);
  h.document.getElementById('clearTagCachesQuickBtn').click();
  await settle(h.window);
  h.identity.token = 'token-b';
  h.confirmations[0](true);
  await settle(h.window, 60);
  assert.deepEqual(h.writes(), { puts: 0, posts: [] });
  assert.deepEqual(h.dialogs(), []);
});

test('ATB-R2-001: the Seerr import after a save does not run as the next account, and shows it nothing', async t => {
  let h;
  h = await loadedPage(t, { onPut: () => { h.identity.token = 'token-b'; } });
  let imports = 0;
  h.window.ApiClient.fetch = async () => { imports++; return {}; };
  h.document.getElementById('showFileSizes').click();
  const result = h.document.getElementById('importUsersResult');
  const button = h.document.getElementById('btnImportJellyseerrUsers');
  button.click();
  await settle(h.window, 100);
  assert.equal(imports, 0);
  assert.equal(result.textContent, '');
  assert.equal(button.textContent, 'Import Users Now', 'the button is usable again');
  assert.equal(button.disabled, false);
});

test('ATB-R2-001: the Seerr import stops when the account changes while its save asks the server', async t => {
  let h;
  h = await loadedPage(t, { getConfig: async n => { if (n === 2) h.identity.token = 'token-b'; return { TMDB_API_KEY: 'stored' }; } });
  let imports = 0;
  h.window.ApiClient.fetch = async () => { imports++; return {}; };
  h.document.getElementById('btnImportJellyseerrUsers').click();
  await settle(h.window, 100);
  assert.equal(imports, 0);
  assert.equal(h.document.getElementById('importUsersResult').textContent, '');
  assert.equal(h.document.getElementById('btnImportJellyseerrUsers').textContent, 'Import Users Now');
});

for (const [name, answer] of [['answer', async h => { h.identity.token = 'token-b'; return { usersImported: 3, totalUsers: 3 }; }], ['failure', async h => { h.identity.token = 'token-b'; throw { status: 502 }; }]]) {
  test(`ATB-R2-001: an import ${name} that arrives for the previous account is not shown`, async t => {
    const h = await loadedPage(t);
    h.window.ApiClient.fetch = () => answer(h);
    h.window.console.error = () => {};
    const result = h.document.getElementById('importUsersResult');
    h.document.getElementById('btnImportJellyseerrUsers').click();
    await settle(h.window, 100);
    assert.equal(result.textContent, '');
    assert.equal(result.style.display, 'none');
  });
}

test('ATB-R2-001 control: the same account still sees its import result', async t => {
  const h = await loadedPage(t);
  h.window.ApiClient.fetch = async () => ({ usersImported: 3, totalUsers: 4, errors: [] });
  const result = h.document.getElementById('importUsersResult');
  h.document.getElementById('btnImportJellyseerrUsers').click();
  await until(() => result.textContent, 'the result was shown');
  assert.match(result.textContent, /Imported 3 new user\(s\) out of 4/);
});

test('a scope from the Media Tags tab decides too, and no-argument tabs still get the page\'s own check', async t => {
  let stale = false;
  const scope = { isCurrent: () => !stale, throwIfStale() { if (stale) throw Object.assign(new Error('old'), { name: 'AbortError' }); } };
  const h = await loadedPage(t, { prepare: mediaTags({ holdSaves: fn => fn(scope) }) });
  h.document.getElementById('resetAllUserSettingsBtn').click();
  await settle(h.window);
  stale = true;
  h.confirmations[0](true);
  await settle(h.window, 60);
  assert.deepEqual(h.writes(), { puts: 0, posts: [] }, 'the tab\'s scope alone expired');
  assert.deepEqual(h.dialogs(), []);
  // A tab that passes no scope.
  const old = await loadedPage(t, { prepare: mediaTags({ holdSaves: fn => fn() }) });
  old.document.getElementById('resetAllUserSettingsBtn').click();
  await settle(old.window);
  old.identity.userId = 'user-b';
  old.confirmations[0](true);
  await settle(old.window, 60);
  assert.deepEqual(old.writes(), { puts: 0, posts: [] });
});

test('work the Media Tags tab refuses before it starts ends silently and writes nothing', async t => {
  const refused = async () => { throw Object.assign(new Error('Media Tags action belongs to a previous session'), { name: 'AbortError' }); };
  const h = await loadedPage(t, { prepare: mediaTags({ holdSaves: refused }) });
  h.document.getElementById('showFileSizes').click();
  h.submit();
  await settle(h.window);
  h.document.getElementById('resetAllUserSettingsBtn').click();
  await settle(h.window);
  h.document.dispatchEvent(new h.window.CustomEvent('jea-apply-selected', { detail: { props: ['ShowFileSizes'], labels: ['x'] } }));
  await settle(h.window);
  assert.deepEqual(h.writes(), { puts: 0, posts: [] });
  assert.deepEqual(h.dialogs(), []);
});

test('a write scope expires with its origin, with the tab\'s scope, and on completion', async () => {
  const { createWriteScope, sameWriteOrigin } = await domain('write-scope.ts');
  const client = {};
  const origin = { client, serverAddress: 'a', serverId: 's', userId: 'u', token: 't' };
  for (const field of Object.keys(origin)) assert.equal(sameWriteOrigin(origin, { ...origin, [field]: field === 'client' ? {} : 'other' }), false, field);
  assert.equal(sameWriteOrigin(origin, { ...origin }), true);
  let now = origin;
  const scope = createWriteScope(origin, () => now);
  assert.equal(scope.isCurrent(), true);
  assert.doesNotThrow(() => scope.throwIfStale());
  now = { ...origin, token: 'b' };
  assert.equal(scope.isCurrent(), false);
  assert.throws(() => scope.throwIfStale(), { name: 'AbortError' });
  now = origin;
  assert.equal(scope.isCurrent(), true, 'the same account again');
  scope.finish();
  assert.equal(scope.isCurrent(), false);
  assert.throws(() => scope.throwIfStale(), { name: 'AbortError' });
  const held = createWriteScope(origin, () => origin, { isCurrent: () => false, throwIfStale() { throw Object.assign(new Error('x'), { name: 'AbortError' }); } });
  assert.equal(held.isCurrent(), false);
  assert.throws(() => held.throwIfStale(), { name: 'AbortError' });
});

test('a failure that is not a refusal is not reported as one', async () => {
  const { isAbortError } = await domain('http.ts');
  assert.equal(isAbortError(Object.assign(new Error('x'), { name: 'AbortError' })), true);
  for (const other of [new Error('x'), { name: 'TypeError' }, null, 'AbortError', undefined]) assert.equal(isAbortError(other), false);
});

// Upstream af5f9678: the preview follows the real toast: 0 means off, any other value is used as typed.
test('the toast preview uses the typed duration, and says toasts are off at 0', async t => {
  const h = await loadedPage(t);
  const preview = value => {
    h.document.getElementById('ToastDuration').value = value;
    h.document.getElementById('jeTestToast').click();
    const shown = h.document.querySelectorAll('.je-preview-toast');
    assert.equal(shown.length, 1, 'one preview at a time');
    return shown[0].textContent;
  };
  assert.equal(preview('0'), 'Toasts are turned off (0 ms). Nothing will pop up.');
  assert.equal(preview('50'), 'Example toast, disappears in 0.1s');
  assert.equal(preview('4000'), 'Example toast, disappears in 4.0s');
  assert.equal(preview(''), 'Example toast, disappears in 1.5s', 'as an emptied box is stored');
  assert.equal(preview('-20'), 'Example toast, disappears in 1.5s');
  assert.equal(preview('999999'), 'Example toast, disappears in 120.0s');
  assert.match(h.document.querySelector('[data-desc-for="ToastDuration"]').textContent, /Set to 0 to turn toasts off\./);
});

test('the preview of the shortcuts panel lasts as long as the panel does with the typed delay', async t => {
  const h = await shown(t);
  const preview = value => {
    h.document.getElementById('HelpPanelAutocloseDelay').value = value;
    h.document.getElementById('jeTestShortcutsPanel').click();
    return h.document.querySelector('.je-preview-panel-countdown').textContent;
  };
  // 15 is meant as seconds: the panel closes after one second then, not after 15.
  assert.deepEqual(['15', '100', '5000', '150000', '0', ''].map(preview), ['1.0s', '1.0s', '5.0s', '150.0s', '15.0s', '15.0s']);
});

// As in the users' own settings: with neither the dice has nothing to draw from.
test('one of "Include movies" and "Include shows" of the Random button stays on, and the page says why', async t => {
  const h = await loadedPage(t, { saved: { RandomButtonEnabled: true, RandomIncludeMovies: true, RandomIncludeShows: true } });
  const [movies, shows] = ['randomIncludeMovies', 'randomIncludeShows'].map(id => h.document.getElementById(id));
  const alerts = [], { alert } = h.window.JEAdmin;
  h.window.JEAdmin.alert = async said => { alerts.push(said.message); };
  t.after(() => { h.window.JEAdmin.alert = alert; });
  const stored = () => { const { RandomIncludeMovies, RandomIncludeShows } = h.calls.puts.at(-1); return [RandomIncludeMovies, RandomIncludeShows]; };
  movies.click();
  await savedNow(h);
  assert.deepEqual([movies.checked, shows.checked, alerts, stored()], [false, true, [], [false, true]]);
  shows.click();
  await savedNow(h);
  assert.deepEqual([movies.checked, shows.checked, alerts, stored()], [false, true, ['At least one item type must be selected'], [false, true]]);
  movies.click();
  shows.click();
  await savedNow(h);
  assert.deepEqual([movies.checked, shows.checked, alerts.length, stored()], [true, false, 1, [true, false]]);
});

// Upstream 2e1f123d (#1032): "Don't re-add" and its days only apply when removals are Seerr decides or Never.
test('the watchlist re-add rows follow the removal mode and the toggle, and stay that way through other dependency passes', async t => {
  const h = await loadedPage(t);
  const doc = h.document;
  const mode = doc.getElementById('watchlistRemovalSync'), toggle = doc.getElementById('preventWatchlistReAddition'), days = doc.getElementById('watchlistMemoryRetentionDays');
  const hidden = el => el.classList.contains('jea-dep-hidden') || el.style.display === 'none';
  const state = () => ({
    toggleRow: !hidden(toggle.closest('.checkboxContainer, .inputContainer, .selectContainer') || toggle.closest('label')),
    daysRow: !hidden(days.closest('.inputContainer')),
    daysDescription: !hidden(doc.querySelector('.je-setting-description[data-desc-for="watchlistMemoryRetentionDays"]')),
  });
  const set = (el, change) => { change(el); el.dispatchEvent(new h.window.Event('change', { bubbles: true })); };
  assert.equal(mode.value, 'jellyfin', 'the default mode');
  assert.deepEqual([...mode.options].map(o => o.value), ['jellyfin', 'seerr', 'both', 'off']);
  assert.deepEqual(state(), { toggleRow: false, daysRow: false, daysDescription: false }, 'Jellyfin decides: nothing to re-add');
  // Any other parent toggle reruns every dependency rule; the rows must not come back.
  set(doc.getElementById('syncJellyseerrWatchlist'), el => { el.checked = !el.checked; });
  assert.deepEqual(state(), { toggleRow: false, daysRow: false, daysDescription: false }, 'after an unrelated dependency pass');
  for (const [value, shown] of [['seerr', true], ['both', false], ['off', true], ['jellyfin', false]]) {
    set(mode, el => { el.value = value; });
    assert.deepEqual(state(), { toggleRow: shown, daysRow: shown, daysDescription: shown }, value);
  }
  set(mode, el => { el.value = 'seerr'; });
  set(toggle, el => { el.checked = false; });
  assert.deepEqual(state(), { toggleRow: true, daysRow: false, daysDescription: false }, 'toggle off hides only the days');
  set(toggle, el => { el.checked = true; });
  assert.deepEqual(state(), { toggleRow: true, daysRow: true, daysDescription: true });
});

test('a dependency pass and a refresh read the setting descriptions together, not with one search of the page per setting', async t => {
  const h = await loadedPage(t);
  const searches = [];
  for (const name of ['querySelector', 'querySelectorAll']) {
    const query = h.window.Document.prototype[name];
    h.window.Document.prototype[name] = function (selector) { if (/data-desc-for/.test(selector)) searches.push(selector); return query.call(this, selector); };
  }
  const toggle = h.document.getElementById('spoilerBlurEnabled');
  const description = h.document.querySelector('.je-setting-description[data-desc-for="spoilerBlurIntensity"]');
  searches.length = 0;
  for (const on of [true, false]) {
    toggle.checked = on;
    toggle.dispatchEvent(new h.window.Event('change', { bubbles: true }));
    assert.equal(description.classList.contains('jea-dep-hidden'), !on, 'the description follows its parent toggle');
  }
  assert.ok(searches.length > 0, 'the passes ran');
  assert.deepEqual(searches.filter(selector => /data-desc-for=/.test(selector)), []);
});

test('a pass over the dependent settings writes only what it changes', async t => {
  const h = await loadedPage(t);
  const names = ['class', 'style', 'title', 'disabled', 'hidden', 'data-dep-disabled', 'data-lock'];
  const watch = new h.window.MutationObserver(() => {});
  watch.observe(h.page(), { subtree: true, attributeFilter: names, attributeOldValue: true });
  const toggle = h.document.getElementById('spoilerBlurEnabled'), child = h.document.getElementById('spoilerBlurIntensity');
  for (const on of [true, false, true]) {
    toggle.checked = on;
    toggle.dispatchEvent(new h.window.Event('change', { bubbles: true }));
    const records = watch.takeRecords();
    assert.equal(child.disabled, !on, 'the settings under the toggle follow it');
    assert.ok(records.some(({ target }) => target === child), 'which is written');
    // What a record wrote is what the next one of the same attribute found, or what the element has now.
    const again = records.filter(({ target, attributeName, oldValue }, i) => {
      const next = records.slice(i + 1).find(later => later.target === target && later.attributeName === attributeName);
      const wrote = next ? next.oldValue : target.getAttribute(attributeName);
      return oldValue === wrote || !['disabled', 'hidden'].includes(attributeName) && !oldValue && !wrote;   // an empty class or style is none
    });
    assert.deepEqual(again.map(({ target, attributeName }) => `${attributeName} of ${target.id || target.className || target.tagName}`), []);
  }
});

test('the list of installed plugins locks the settings that need a missing one, and nothing else is gone over again', async t => {
  let answer;
  const list = new Promise(resolve => { answer = resolve; });
  const h = await started(t, { saved: { ...SEERR, BookmarksEnabled: true }, ajax: request => (request.url.endsWith('/Plugins') ? list : undefined) });
  const locked = () => Object.fromEntries(['bookmarksUsePluginPages', 'bookmarksUseCustomTabs', 'autoSkipIntro'].map(id => [id, depHint(h, id).hint]));
  assert.deepEqual(locked(), { bookmarksUsePluginPages: null, bookmarksUseCustomTabs: null, autoSkipIntro: null }, 'nobody knows yet');
  const passes = [], query = h.window.Document.prototype.querySelectorAll;
  h.window.Document.prototype.querySelectorAll = function (selector) { if (/\[data-desc-for\]/.test(selector)) passes.push(selector); return query.call(this, selector); };
  answer([{ Name: 'Plugin Pages', Status: 'Active' }]);
  await settle(h.window);
  assert.deepEqual(locked(), { bookmarksUsePluginPages: null, bookmarksUseCustomTabs: 'Install Custom Tabs plugin to enable', autoSkipIntro: 'Install Intro Skipper or TheIntroDB plugin to enable' });
  assert.match(h.document.getElementById('je-optional-plugins').textContent, /Plugin Pages/);
  assert.deepEqual(passes, [], 'the settings under a parent do not depend on plugins');
  // Going over everything after all changes nothing.
  const cards = () => [...h.document.querySelectorAll('#JellyfinEnhancedForm fieldset')].map(card => card.outerHTML);
  const before = cards(), icons = h.document.getElementById('metadataIconsEnabled');
  icons.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  assert.ok(passes.length > 0, 'which this does');
  assert.deepEqual(cards().filter((card, i) => card !== before[i]), []);
});

test('the list of installed plugins that comes when the settings cannot be read still locks what is not set up', async t => {
  const h = await started(t, { getConfig: () => Promise.reject(new Error('offline')), ajax: request => (request.url.endsWith('/Plugins') ? [] : undefined) });
  assert.ok(h.document.getElementById('dep-banner-jellyseerr-tab'), 'the Seerr tab says what it waits for');
  assert.equal(h.document.getElementById('spoilerBlurIntensity').disabled, true, 'a setting waits for its parent');
  assert.equal(depHint(h, 'bookmarksUseCustomTabs').hint, 'Install Custom Tabs plugin to enable');
});

test('the harness answers an id selector with the element the page has under that id', async t => {
  const h = await loadedPage(t);
  const elements = [...h.document.querySelectorAll('[id]')];
  assert.ok(elements.length > 500);
  // Every element answers to its own id, so no id is there twice and the id map cannot pick another one than a search would.
  assert.deepEqual(elements.filter(element => h.document.querySelector('#' + element.id) !== element).map(element => element.id), []);
  assert.equal(h.document.querySelector('#noSuchId'), null);
});

test('the removal mode is saved as chosen and loaded back', async t => {
  const h = await loadedPage(t, { saved: { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k', TMDB_API_KEY: 'stored', WatchlistRemovalSync: 'both' } });
  assert.equal(h.document.getElementById('watchlistRemovalSync').value, 'both');
  const mode = h.document.getElementById('watchlistRemovalSync');
  mode.value = 'off';
  mode.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  h.submit();
  await settle(h.window, 80);
  assert.equal(h.calls.puts.length, 1);
  assert.equal(h.calls.puts[0].WatchlistRemovalSync, 'off');
});

// Upstream 19cfe99a (#1036): the Custom Tabs copy snippet escapes quotes as well as angle brackets.
test('the Custom Tabs copy snippets escape their quotes in the markup and still copy the plain HTML', async t => {
  const h = await loadedPage(t);
  const markup = [];
  const walk = value => {
    if (typeof value === 'string') { if (value.includes('je-copy-html-btn')) markup.push(value); return; }
    if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(h.window.JEAdmin.sections);
  const snippets = markup.flatMap(html => [...html.matchAll(/data-copy-text='([^']*)'/g)].map(m => m[1]));
  assert.ok(snippets.length >= 5, `found ${snippets.length} snippets`);
  for (const snippet of snippets) {
    assert.match(snippet, /^&lt;div class=&quot;[a-z0-9 -]+&quot;&gt;&lt;\/div&gt;$/, snippet);
  }
  const buttons = [...h.document.querySelectorAll('.je-copy-html-btn')];
  assert.equal(buttons.length, snippets.length);
  for (const button of buttons) {
    assert.match(button.dataset.copyText, /^<div class="[a-z0-9 -]+"><\/div>$/);
    assert.equal(button.parentElement.querySelector('code').textContent, button.dataset.copyText);
  }
});

// Upstream 189a0a26: Maintainerr's address and key are fields of the Media Tags tab, so its Services card only explains and links.
// Upstream 481a10ee: Maintainerr's card moves to the *arr tab with its fields (address, key, the item-menu actions and
// home row switches, the refresh interval) saved by the page's Save, a linked copy under Services, a live status line
// with Refresh now, and a Maintainerr card in the Overview's Service Status.
test('the *arr tab has the Maintainerr, Reclaimerr and Leaving soon cards, Services has their linked copies, and Refresh reads the server', async t => {
  const status = { Configured: true, Maintainerr: true, Actions: true, HomeRow: 'hss-missing', Items: 4, Dated: 3, LastSuccess: Date.UTC(2026, 9, 30, 9), NextRefresh: Date.UTC(2026, 9, 30, 15), LastError: null };
  const refreshed = { ...status, Items: 5, HomeRow: 'registered' };
  const h = await loadedPage(t, {
    saved: { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k', TMDB_API_KEY: 'stored', LeavingSoonMaintainerrUrl: 'http://maintainerr:6246', LeavingSoonMaintainerrApiKey: 'stored-key' },
    ajax: (request) => request.url.includes('/admin/leaving-soon') ? (request.url.endsWith('/refresh') ? refreshed : status) : undefined,
  }, started);
  await settle(h.window, 20);
  // A card's title without its icon (an icon card's legend holds the icon's ligature text).
  const title = c => [...c.querySelector('legend').childNodes].filter(node => !node.classList?.contains('material-icons')).map(node => node.textContent).join('').trim();
  const arrCards = [...h.document.querySelectorAll('#arr fieldset.jea-section')].map(title);
  const shoko = arrCards.indexOf('Shoko');
  assert.deepEqual(arrCards.slice(shoko + 1, shoko + 4), ['Maintainerr', 'Reclaimerr', 'Leaving soon'], arrCards.join(', '));
  const services = [...h.document.querySelectorAll('#services fieldset.jea-section')];
  assert.deepEqual(services.map(title), ['TMDB', 'AniList', 'MDBList Ratings', 'Content Warnings (DoesTheDogDie)', 'Maintainerr', 'Reclaimerr', 'Leaving soon']);
  assert.ok(services.slice(-3).every(c => c.classList.contains('jea-mirror')), 'the Services cards are the linked copies');
  // No Sonarr or Radarr is set up: the *arr tab locks its feature cards, but the removal tools' are setup cards like Shoko's.
  for (const name of ['Maintainerr', 'Reclaimerr', 'Leaving soon']) {
    const card = [...h.document.querySelectorAll('#arr fieldset.jea-section')].find(c => title(c) === name);
    assert.ok(card.hasAttribute('data-dep-setup'), name);
    assert.equal(card.classList.contains('jea-locked'), false, name);
  }
  assert.equal(h.document.getElementById('LeavingSoonMaintainerrEnabled').checked, true, 'Maintainerr is the tool by default');
  assert.equal(h.document.getElementById('ReclaimerrEnabled').checked, false);
  assert.equal(h.document.getElementById('LeavingSoonMaintainerrUrl').disabled, false);
  assert.equal(h.document.getElementById('LeavingSoonMaintainerrUrl').value, 'http://maintainerr:6246');
  assert.equal(h.document.getElementById('LeavingSoonMaintainerrApiKey').value, 'stored-key');
  assert.equal(h.document.getElementById('LeavingSoonMaintainerrActions').checked, true, 'on by default');
  assert.equal(h.document.getElementById('LeavingSoonHomeRow').checked, true, 'on by default');
  assert.equal(h.document.getElementById('LeavingSoonRefreshHours').value, '6');
  // The page asked for the status once and shows it, with the home row's state.
  assert.deepEqual(h.calls.ajax.filter(r => r.url.includes('leaving-soon')).map(r => r.type + ' ' + new URL(r.url).pathname), ['GET /JellyfinEnhanced/admin/leaving-soon']);
  assert.match(h.document.getElementById('maintainerrStatusLine').textContent, /^4 item\(s\) leaving \(3 with a date\)\. Last read /);
  assert.equal(h.document.getElementById('maintainerrRowLine').textContent, 'Home row: Home Screen Sections is not installed, so there is no row.');
  const dashboard = h.document.querySelector('#je-service-dashboard [data-status-id="maintainerr"]');
  assert.ok(dashboard, 'the Overview lists Maintainerr');
  assert.match(dashboard.textContent, /4 item\(s\) leaving/);
  // Refresh now (here through the Services copy, whose button presses the original) reads Maintainerr again.
  h.document.getElementById('maintainerrRefreshBtn--mirror').click();
  await settle(h.window, 20);
  assert.deepEqual(h.calls.ajax.filter(r => r.url.includes('leaving-soon')).map(r => r.type + ' ' + new URL(r.url).pathname).at(-1), 'POST /JellyfinEnhanced/admin/leaving-soon/refresh');
  assert.match(h.document.getElementById('maintainerrStatusLine').textContent, /^5 item\(s\) leaving/);
  assert.equal(h.document.getElementById('maintainerrRowLine').textContent, 'Home row: registered with Home Screen Sections.');
  // The fields are the page's own: Save writes them with the rest of the configuration.
  h.document.getElementById('LeavingSoonMaintainerrActions').checked = false;
  h.document.getElementById('LeavingSoonRefreshHours').value = '12';
  h.submit();
  await settle(h.window, 40);
  const saved = h.calls.puts.at(-1);
  assert.equal(saved.LeavingSoonMaintainerrActions, false);
  assert.equal(saved.LeavingSoonRefreshHours, 12);
  assert.equal(saved.LeavingSoonMaintainerrUrl, 'http://maintainerr:6246');
});

test('applying a removal tool address, saving its switch and undoing it read the state again, also while a read is on its way', async t => {
  let configured = false, answer = null;
  const status = () => ({ Configured: configured, Maintainerr: configured, HomeRow: 'off', Items: 2, Dated: 0, LastSuccess: 1, LastError: null });
  const h = await loadedPage(t, { ajax: (request) => (!request.url.includes('/admin/leaving-soon') ? undefined
    : answer ? new Promise(resolve => { answer = resolve; }) : status()) }, started);
  const line = () => h.document.getElementById('maintainerrStatusLine').textContent;
  const reads = () => h.calls.ajax.filter(r => /leaving-soon$/.test(r.url)).length;
  // The button and its linked copy on the Services tab.
  const locked = () => ['', '--mirror'].map(end => h.document.getElementById('maintainerrRefreshBtn' + end).disabled);
  await settle(h.window, 20);
  assert.match(line(), /No source set/);
  assert.deepEqual(locked(), [true, true]);
  // The read answers with what was stored before the apply.
  answer = () => {};
  h.document.querySelector('.jellyfin-tab-button[data-tab="services"]').click();
  await settle(h.window, 20);
  const before = answer, stale = status();
  const url = h.document.getElementById('LeavingSoonMaintainerrUrl');
  url.value = 'http://maintainerr:6246';
  url.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  h.submit();
  await settle(h.window, 60);
  await h.apply();
  configured = true;
  await settle(h.window, 60);
  answer = null;
  assert.equal(h.server.config.LeavingSoonMaintainerrUrl, 'http://maintainerr:6246');
  before(stale);
  await settle(h.window, 20);
  assert.match(line(), /^2 item\(s\) leaving/);
  assert.deepEqual(locked(), [false, false]);
  // A setting that saves by itself, and its undo.
  const known = reads();
  h.document.getElementById('LeavingSoonHomeRow').click();
  h.submit();
  await settle(h.window, 60);
  assert.equal(reads(), known + 1);
  h.document.getElementById('jeUndoBtn').click();
  await settle(h.window, 60);
  assert.ok(reads() > known + 1, 'after the undo');
  // Another setting does not.
  const now = reads();
  h.document.getElementById('showFileSizes').click();
  h.submit();
  await settle(h.window, 60);
  assert.equal(reads(), now);
});

test('Clear all client caches holds no other save while it asks, and does nothing for the next account', async t => {
  let held = 0;
  const h = await loadedPage(t, { prepare: mediaTags({ holdSaves: fn => { held++; return fn({ isCurrent: () => true, throwIfStale: () => {} }); } }) });
  const clear = () => h.document.getElementById('clearTagCachesQuickBtn').click();
  const sent = () => h.calls.ajax.filter(r => r.type === 'POST' && /ClearLocalStorageTimestamp/.test(r.data)).length;
  held = 0;
  clear();
  await settle(h.window);
  assert.equal(h.confirmations.length, 1);
  assert.equal(held, 0, 'the question holds nothing');
  h.identity.token = 'token-b';
  h.confirmations[0](true);
  await settle(h.window, 60);
  assert.equal(sent(), 0);
  h.identity.token = 'token-a';
  clear();
  await settle(h.window);
  h.confirmations[1](true);
  await settle(h.window, 60);
  assert.equal(held, 1);
  assert.equal(sent(), 1);
});

test('the Overview lists Maintainerr as not set up without an address, and the card says what is missing', async t => {
  const h = await loadedPage(t, { ajax: (request) => request.url.includes('/admin/leaving-soon') ? { Configured: false, Maintainerr: false, HomeRow: 'off', Items: 0, Dated: 0 } : undefined }, started);
  await settle(h.window, 20);
  const dashboard = h.document.querySelector('#je-service-dashboard [data-status-id="maintainerr"]');
  assert.ok(dashboard);
  assert.match(dashboard.textContent, /Not set up/);
  assert.equal(h.document.getElementById('maintainerrStatusLine').textContent, 'No source set. Turn on Maintainerr or Reclaimerr, enter its address and click Apply.');
  assert.equal(h.document.getElementById('maintainerrRefreshBtn').disabled, true);
});

test('Maintainerr and Reclaimerr are one choice: turning one on turns the other off, and the one that is off folds its settings', async t => {
  const h = await loadedPage(t, {
    saved: { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k', TMDB_API_KEY: 'stored', LeavingSoonMaintainerrUrl: 'http://maintainerr:6246', ReclaimerrUrl: 'http://reclaimerr:8000', ReclaimerrToken: 'rcl_x' },
    ajax: (request) => request.url.includes('/admin/leaving-soon') ? { Configured: true, Maintainerr: true, Provider: 'maintainerr', HomeRow: 'off', Items: 0, Dated: 0 } : undefined,
  }, started);
  await settle(h.window, 20);
  const $ = id => h.document.getElementById(id);
  const hidden = id => !!$(id).closest('.jea-dep-hidden');
  const flip = (id, on) => { $(id).checked = on; $(id).dispatchEvent(new h.window.Event('change', { bubbles: true })); };
  assert.equal(hidden('LeavingSoonMaintainerrUrl'), false);
  assert.equal(hidden('ReclaimerrUrl'), true, 'the settings of the tool that is off fold away');
  assert.equal(hidden('ReclaimerrUserHeader'), true, 'and so do the ones that depend on a folded setting');
  flip('ReclaimerrEnabled', true);
  await settle(h.window, 5);
  assert.equal($('LeavingSoonMaintainerrEnabled').checked, false, 'turning Reclaimerr on turns Maintainerr off');
  assert.equal(hidden('ReclaimerrUrl'), false);
  // Upstream da3d9ee9: Let users request removals is off by default, and the header is only for it.
  assert.equal($('ReclaimerrUserRequests').checked, false, 'Let users request removals is off by default');
  assert.equal(hidden('ReclaimerrUserHeader'), true, 'the user header folds while requests are off');
  flip('ReclaimerrUserRequests', true);
  await settle(h.window, 5);
  assert.equal(hidden('ReclaimerrUserHeader'), false);
  for (const gone of ['ReclaimerrActAsUser', 'ReclaimerrUserMap', 'ReclaimerrUsername', 'ReclaimerrPassword', 'reclaimerrCreateAccountBtn']) assert.equal($(gone), null, gone + ' is gone with the service account');
  assert.equal(hidden('LeavingSoonMaintainerrUrl'), true);
  assert.equal($('ReclaimerrUrl').value, 'http://reclaimerr:8000');
  assert.equal($('LeavingSoonMaintainerrUrl').value, 'http://maintainerr:6246', 'the other tool keeps its settings');
  // The Overview card follows the tool that is on.
  const dashboard = () => h.document.querySelector('#je-service-dashboard [data-status-id="maintainerr"]');
  flip('LeavingSoonMaintainerrEnabled', true);
  await settle(h.window, 5);
  assert.equal($('ReclaimerrEnabled').checked, false, 'and the other way round');
  flip('ReclaimerrEnabled', true);
  await savedNow(h);
  assert.equal(h.server.config.LeavingSoonMaintainerrEnabled, false, 'both switches are saved');
  assert.equal(h.server.config.ReclaimerrEnabled, true);
  flip('LeavingSoonMaintainerrEnabled', true);
  await savedNow(h);
  assert.deepEqual(h.calls.patches.at(-1).Changes, { LeavingSoonMaintainerrEnabled: true, ReclaimerrEnabled: false });
  for (const [id, value] of [['ReclaimerrApiKey', 'rcl_y'], ['ReclaimerrUserHeader', 'Remote-Name']]) {
    $(id).value = value;
    $(id).dispatchEvent(new h.window.Event('change', { bubbles: true }));
  }
  h.submit();
  await settle(h.window, 40);
  assert.equal(h.server.config.ReclaimerrToken, 'rcl_x', 'the token waits for Apply');
  await h.apply();
  await settle(h.window, 40);
  assert.equal(h.server.config.ReclaimerrToken, 'rcl_y', 'the token field writes ReclaimerrToken');
  assert.equal(h.server.config.ReclaimerrUserHeader, 'Remote-Name');
  assert.ok(dashboard(), 'the Overview lists the removal tool');
});

const RECLAIMERR_STATUS = { Configured: true, Maintainerr: true, Provider: 'reclaimerr', HomeRow: 'off', Items: 0, Dated: 0 };
/** A shared page whose removal tool, asked for when the page starts, is Reclaimerr. */
const withReclaimerr = sharePage({ ajax: request => (request.url.includes('/admin/leaving-soon') ? RECLAIMERR_STATUS : undefined) });

// Upstream da3d9ee9: Import Jellyfin users runs Reclaimerr's own import through the token; nothing goes into the form.
test('Import Jellyfin users sends the ticked permissions and pages, from either copy of the card, and says what Reclaimerr did', async t => {
  let answer = { created: ['Sam'], alreadyLinked: 2, needsReview: ['Pat'], skipped: ['Lee: no email'] };
  const h = await loadedPage(t, {
    saved: { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k', TMDB_API_KEY: 'stored', ReclaimerrEnabled: true, LeavingSoonMaintainerrEnabled: false, ReclaimerrUrl: 'http://reclaimerr:8000', ReclaimerrToken: 'rcl_x' },
    ajax: (request) => {
      if (request.url.includes('/admin/leaving-soon')) return RECLAIMERR_STATUS;
      if (request.url.includes('/reclaimerr/import-users')) {
        if (answer instanceof Error) throw answer;
        return answer;
      }
      return undefined;
    },
  }, withReclaimerr);
  await settle(h.window, 20);
  const $ = id => h.document.getElementById(id);
  const ticks = (id) => [...h.document.querySelectorAll('#' + id + ' input')].filter(box => box.checked).map(box => box.value);
  const sent = () => h.calls.ajax.filter(r => r.url.includes('/reclaimerr/import-users'));
  const box = (id, value) => [...h.document.querySelectorAll('#' + id + ' input')].find(input => input.value === value);
  const set = (id, value, on) => { const input = box(id, value); input.checked = on; input.dispatchEvent(new h.window.Event('change', { bubbles: true })); };
  assert.equal($('reclaimerrImportUsersBtn').closest('details').querySelector('summary').textContent, 'Import Jellyfin users into Reclaimerr');
  assert.deepEqual([...h.document.querySelectorAll('#reclaimerrNewPerms input')].map(box => box.value), ['request', 'auto_approve', 'manage_requests', 'manage_protection', 'manage_reclaim']);
  assert.deepEqual([...h.document.querySelectorAll('#reclaimerrNewPerms input, #reclaimerrNewPages input')].filter(input => input.id), [], 'the boxes are not settings, so they have no ids');
  assert.deepEqual(ticks('reclaimerrNewPerms'), ['request']);
  assert.deepEqual(ticks('reclaimerrNewPages'), ['requests', 'candidates', 'settings']);

  // No page ticked: nothing is asked or sent.
  for (const page of ['requests', 'candidates', 'settings']) set('reclaimerrNewPages', page, false);
  let asked = 0;
  let yes = false;
  h.window.JEAdmin.confirm = async () => { asked++; return yes; };
  $('reclaimerrImportUsersBtn').click();
  await settle(h.window, 10);
  assert.equal($('reclaimerrImportUsersLine').textContent, 'Pick at least one page.');
  assert.equal(asked, 0);
  // A page ticked but the confirmation declined: still nothing sent.
  set('reclaimerrNewPages', 'requests', true);
  $('reclaimerrImportUsersBtn').click();
  await settle(h.window, 10);
  assert.equal(asked, 1);
  assert.equal(sent().length, 0);

  yes = true;
  $('reclaimerrImportUsersBtn').click();
  await settle(h.window, 20);
  assert.equal(sent().length, 1);
  assert.equal(sent()[0].type, 'POST');
  assert.deepEqual(JSON.parse(sent()[0].data), { permissions: ['request'], pages: ['requests'] });
  assert.equal($('reclaimerrImportUsersLine').textContent, 'Created 1, already linked 2, to confirm in Reclaimerr: Pat, not imported: Lee: no email.');
  assert.equal($('reclaimerrImportUsersBtn').disabled, false);

  // The Services tab's copy of the card shows the same ticks, and what is ticked there is what is sent.
  h.document.querySelector('.jellyfin-tab-button[data-tab="services"]').click();
  await settle(h.window, 10);
  assert.deepEqual(ticks('reclaimerrNewPerms--mirror'), ['request']);
  assert.deepEqual(ticks('reclaimerrNewPages--mirror'), ['requests']);
  set('reclaimerrNewPerms--mirror', 'auto_approve', true);
  set('reclaimerrNewPages--mirror', 'history', true);
  assert.deepEqual(ticks('reclaimerrNewPerms'), ['request', 'auto_approve']);
  assert.deepEqual(ticks('reclaimerrNewPages'), ['requests', 'history']);
  answer = Object.assign(new Error('Bad Request'), { status: 400, responseText: '{"error":"Turn on Use Reclaimerr and save its URL and API token first."}' });
  $('reclaimerrImportUsersBtn--mirror').click();
  await settle(h.window, 20);
  assert.deepEqual(JSON.parse(sent().at(-1).data), { permissions: ['request', 'auto_approve'], pages: ['requests', 'history'] });
  assert.equal($('reclaimerrImportUsersLine').textContent, 'Could not import the users: Turn on Use Reclaimerr and save its URL and API token first.');
});

// Upstream da3d9ee9: the User audit lists setup issues, each user with issues, the users the check did not reach and the rest,
// into the card and its Services-tab copy alike, as text (names and reasons come from Jellyfin and Reclaimerr).
test('the User audit draws its answer as text into both copies of the Reclaimerr card, and a refusal as the server words it', async t => {
  let answer = {
    version: '0.6.15', requestsEnabled: true,
    issues: ['The API token lacks users:manage: Request removal, Import Jellyfin users and this audit cannot read Reclaimerr\'s accounts.'],
    users: [
      { jellyfinUsername: '<b>Ana</b>', jellyfinUserId: 'a', admin: false, linked: false, reclaimerrUsername: null, issues: ['No Reclaimerr account is linked to this user.'], checked: true },
      { jellyfinUsername: 'Bo', jellyfinUserId: 'b', admin: false, linked: true, reclaimerrUsername: 'bo_user', issues: [], checked: false },
      { jellyfinUsername: 'Cy', jellyfinUserId: 'c', admin: true, linked: true, reclaimerrUsername: 'cy', issues: [], checked: true },
    ],
  };
  const h = await loadedPage(t, {
    saved: { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k', TMDB_API_KEY: 'stored', ReclaimerrEnabled: true, LeavingSoonMaintainerrEnabled: false, ReclaimerrUrl: 'http://reclaimerr:8000', ReclaimerrToken: 'rcl_x' },
    ajax: (request) => {
      if (request.url.includes('/admin/leaving-soon')) return RECLAIMERR_STATUS;
      if (request.url.includes('/reclaimerr/user-audit')) {
        if (answer instanceof Error) throw answer;
        return answer;
      }
      return undefined;
    },
  }, withReclaimerr);
  await settle(h.window, 20);
  const $ = id => h.document.getElementById(id);
  assert.equal($('reclaimerrAuditBtn').closest('details').querySelector('summary').textContent, 'User audit');
  assert.equal($('reclaimerrAuditResult').style.display, 'none');
  $('reclaimerrAuditBtn').click();
  await settle(h.window, 20);
  const call = h.calls.ajax.find(r => r.url.includes('/reclaimerr/user-audit'));
  assert.equal(call.type, 'GET');
  for (const id of ['reclaimerrAuditResult', 'reclaimerrAuditResult--mirror']) {
    const out = $(id);
    assert.equal(out.style.display, 'block', id);
    assert.equal(out.querySelector('.je-audit-summary-title').textContent, 'Audit complete (Reclaimerr 0.6.15), review the items below.');
    // Upstream 7762f8e1: the administrator is not checked, so not counted as OK but apart.
    assert.deepEqual([...out.querySelectorAll('.je-audit-summary-chips .je-audit-chip')].map(c => c.textContent), ['settings1 setup', 'warning1 with issues', 'help1 not checked', 'admin_panel_settings1 administrator(s)']);
    const cards = [...out.querySelectorAll('.je-audit-card')];
    assert.equal(cards.length, 2);
    assert.match(cards[0].textContent, /lacks users:manage/);
    assert.equal(cards[1].querySelector('.je-audit-card-user').textContent, 'person_off<b>Ana</b>', 'a name is text, never markup');
    assert.equal(out.querySelector('b'), null);
    assert.deepEqual([...out.querySelectorAll('.je-audit-ok-section summary')].map(s => s.textContent), ['Show 1 linked user(s) whose Request permission was not checked (see Setup)', 'Show 1 administrator(s), not checked: they mark with the API token']);
    assert.deepEqual([...out.querySelectorAll('.je-audit-ok-names li')].map(li => li.textContent), ['Bo \u2192 bo_user', 'Cy \u2192 cy']);
  }
  assert.equal($('reclaimerrAuditBtn').textContent, 'Run Audit');
  assert.equal($('reclaimerrAuditBtn').disabled, false);

  let refuse;
  answer = new Promise((_, reject) => { refuse = reject; });
  const buttons = () => ['reclaimerrAuditBtn', 'reclaimerrAuditBtn--mirror'].map(id => `${$(id).textContent} ${$(id).disabled}`);
  $('reclaimerrAuditBtn--mirror').click();
  await settle(h.window, 20);
  assert.deepEqual(buttons(), ['Running\u2026 true', 'Running\u2026 true']);
  refuse(Object.assign(new Error('Bad Request'), { status: 400, responseText: '{"error":"Turn on Use Reclaimerr and save its URL and API token first."}' }));
  await settle(h.window, 20);
  assert.deepEqual(buttons(), ['Run Audit false', 'Run Audit false']);
  for (const id of ['reclaimerrAuditResult', 'reclaimerrAuditResult--mirror']) {
    assert.equal($(id).textContent, 'Audit failed: Turn on Use Reclaimerr and save its URL and API token first.', id);
  }
});

// The Custom Tabs link stays inside the web client, so it keeps a reverse proxy's base path.
test('the Custom Tabs configuration link is relative to the current web client', async t => {
  const h = await shown(t);
  const links = [...h.document.querySelectorAll('a.je-custom-tabs-link')];
  assert.ok(links.length > 0);
  for (const link of links) assert.equal(link.getAttribute('href'), '#/configurationpage?name=Custom%20Tabs');
});

// Upstream 79a90422 (#1058): Elsewhere and the poster icons run on Seerr's provider data when there is no
// TMDB key; a new option makes the country each user's Seerr streaming region.
const depHint = (h, id) => {
  const box = h.document.getElementById(id);
  return { disabled: box.disabled, hint: box.closest('label')?.querySelector('.dep-hint-text')?.textContent ?? null };
};
const regionNotes = h => [...h.document.querySelectorAll('.je-region-source-note')].map(note => note.style.display);
const elsewhereCard = h => [...h.document.querySelectorAll('#je-features-dashboard *')].map(el => el.textContent).find(text => /^Elsewhere \(streaming providers\)/.test(text)) ?? '';
const SEERR = { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k' };
test('without a TMDB key, Seerr unlocks Elsewhere and the poster icons; per-season providers still need TMDB', async t => {
  const h = await shown(t, { saved: { ...SEERR, TMDB_API_KEY: '', ElsewhereEnabled: true } });
  assert.deepEqual(depHint(h, 'elsewhereEnabled'), { disabled: false, hint: null });
  assert.deepEqual(depHint(h, 'showElsewhereOnJellyseerr'), { disabled: false, hint: null });
  assert.deepEqual(depHint(h, 'ElsewhereUseSeerrRegion'), { disabled: false, hint: null });
  assert.deepEqual(depHint(h, 'ElsewhereSeasonProviders'), { disabled: true, hint: 'Add a TMDB API Key to enable' });
  // Under Default Region (the TMDB section and its mirror on the services tab) and at the top of Elsewhere.
  assert.deepEqual(regionNotes(h), ['flex', 'flex', 'flex'], 'every note says providers come from Seerr');
  assert.doesNotMatch(elsewhereCard(h), /missing|neither/i);
});
test('with neither a TMDB key nor Seerr, Elsewhere asks for one of them and the Seerr region asks for Seerr', async t => {
  const h = await shown(t, { saved: { TMDB_API_KEY: '', ElsewhereEnabled: true } });
  assert.deepEqual(depHint(h, 'elsewhereEnabled'), { disabled: true, hint: 'Add a TMDB API Key or enable Seerr to use' });
  assert.deepEqual(depHint(h, 'showElsewhereOnJellyseerr'), { disabled: true, hint: 'Add a TMDB API Key or enable Seerr to use' });
  assert.deepEqual(depHint(h, 'ElsewhereUseSeerrRegion'), { disabled: true, hint: 'Enable Seerr to use' });
  assert.deepEqual(regionNotes(h), ['none', 'none', 'none']);
  assert.match(elsewhereCard(h), /Enabled but neither a TMDB API key nor Seerr is configured/);
  // A TMDB key alone: everything TMDB-backed unlocks and the notes stay hidden.
  const k = await shown(t, { saved: { ...SEERR, TMDB_API_KEY: 'key', ElsewhereEnabled: true } });
  assert.deepEqual(depHint(k, 'ElsewhereSeasonProviders'), { disabled: false, hint: null });
  assert.deepEqual(regionNotes(k), ['none', 'none', 'none']);
});
test('the Seerr region switch is off by default, saved with the form, and announced as new', async t => {
  const h = await shown(t, { saved: { ...SEERR, TMDB_API_KEY: 'key', ElsewhereEnabled: true } });
  const box = h.document.getElementById('ElsewhereUseSeerrRegion');
  assert.equal(box.checked, false);
  assert.match(box.closest('label').textContent, /Use each user's Seerr streaming region/);
});

test('a changed per-user setting offers Apply the above, which posts just that setting and then goes', async t => {
  const h = await loadedPage(t);
  h.window.JEAdmin.confirm = h.realConfirm;
  h.document.getElementById('showFileSizes').click();
  await settle(h.window);
  const banner = h.document.getElementById('showFileSizes').closest('fieldset').querySelector('.jea-apply');
  const offered = () => h.window.getComputedStyle(banner).display !== 'none' && !banner.hidden;
  assert.ok(offered());
  assert.match(banner.textContent, /Show file sizes/);
  banner.querySelector('.jea-apply-sel').click();
  await settle(h.window);
  h.document.querySelector('.jea-dialog [data-r="1"]').click();
  await settle(h.window, 80);
  assert.deepEqual(h.calls.ajax.filter(r => /apply-user-settings/.test(r.url)).map(r => JSON.parse(r.data)), [{ properties: ['ShowFileSizes'] }]);
  assert.equal(offered(), false);
});

test('Apply the above on one card leaves the offer of another card, and applying everything takes it away', async t => {
  const h = await loadedPage(t, { saved: { ShowWatchProgress: false, RandomButtonEnabled: false } });
  h.window.JEAdmin.confirm = async () => true;
  const banner = id => h.document.getElementById(id).closest('fieldset').querySelector('.jea-apply');
  const offered = () => ['showWatchProgress', 'randomButtonEnabled'].filter(id => !banner(id).hidden);
  for (const id of ['showWatchProgress', 'randomButtonEnabled']) h.document.getElementById(id).click();
  await settle(h.window, 80);
  assert.deepEqual(offered(), ['showWatchProgress', 'randomButtonEnabled']);
  banner('showWatchProgress').querySelector('.jea-apply-sel').click();
  await settle(h.window, 80);
  assert.deepEqual(h.calls.ajax.filter(r => /apply-user-settings/.test(r.url)).map(r => JSON.parse(r.data)), [{ properties: ['ShowWatchProgress'] }]);
  assert.deepEqual(offered(), ['randomButtonEnabled'], 'users still have their own value of this one');
  h.document.getElementById('resetAllUserSettingsBtn').click();
  await settle(h.window, 80);
  assert.deepEqual(offered(), []);
});

test('a Sonarr instance added on the page is saved as an instance document', async t => {
  const h = await loadedPage(t);
  h.document.getElementById('addSonarrInstance').click();
  await settle(h.window);
  const card = h.document.querySelector('#sonarrInstancesList .arr-instance-card');
  for (const [field, value] of [['url', 'http://sonarr.test:8989'], ['apikey', 'abc']]) {
    const input = card.querySelector(`.arr-instance-${field}`);
    input.value = value;
    input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  }
  h.submit();
  await settle(h.window, 80);
  assert.equal(h.calls.puts.length, 0, 'an address and its key wait for Apply');
  await h.apply();
  await settle(h.window, 80);
  assert.equal(h.calls.puts.length, 1);
  const [{ Url, ApiKey }] = JSON.parse(h.calls.puts[0].SonarrInstances);
  assert.deepEqual({ Url, ApiKey }, { Url: 'http://sonarr.test:8989', ApiKey: 'abc' });
});

// Upstream 03875081 (#1101): the scale of the item-details ratings row; unknown stored values read as 0-100.
test('the MDBList rating scale loads as stored, unknown values as 0-100, and is saved as chosen', async t => {
  const h = await loadedPage(t, { saved: { MdblistRatingsEnabled: true, MdblistRatingsScale: '5' } });
  const scale = h.document.getElementById('mdblistRatingsScale');
  assert.deepEqual([...scale.options].map(o => o.value), ['100', '10', '5', 'source']);
  assert.equal(scale.value, '5');
  scale.value = '10';
  scale.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  h.submit();
  await settle(h.window, 80);
  assert.equal(h.calls.puts.length, 1);
  assert.equal(h.calls.puts[0].MdblistRatingsScale, '10');
  const load = async stored => { h.server.config = { MdblistRatingsEnabled: true, MdblistRatingsScale: stored }; h.show(); await settle(h.window); return scale.value; };
  assert.equal(await load('7'), '100');
  // Upstream b18e5a18: each source's own scale.
  assert.equal(await load('source'), 'source');
});

test('MDBList rows under switches that are off stay hidden after pressing Test beside the TMDB key', async t => {
  const allRows = [
    'mdblistCommunityRatingSource', 'mdblistCommunityRatingFallbackSource',
    'mdblistCriticRatingSource', 'mdblistCriticRatingFallbackSource',
    'mdblistRatingsOverwriteExisting',
  ];
  const h = await loadedPage(t, {
    saved: {
      TMDB_API_KEY: 'stored',
      MdblistRatingsEnabled: true,
      MdblistRatingsAutoSyncEnabled: false,
    },
  });
  const doc = h.document;
  const rowOf = id => {
    const control = doc.getElementById(id);
    return control.closest('.checkboxContainer, .inputContainer, .selectContainer') || control.closest('label');
  };
  const descOf = id => doc.querySelector(`.je-setting-description[data-desc-for="${id}"]`);
  const visible = ids => ids.filter(id => !rowOf(id).classList.contains('jea-dep-hidden') || !descOf(id).classList.contains('jea-dep-hidden'));
  const disabled = ids => ids.filter(id => doc.getElementById(id).disabled);
  const testTmdb = async () => {
    const before = h.calls.ajax.filter(r => r.url.includes('/tmdb/validate')).length;
    doc.querySelector('.testTmdbBtn').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle(h.window, 60);
    assert.equal(h.calls.ajax.filter(r => r.url.includes('/tmdb/validate')).length, before + 1, 'the TMDB test ran');
  };
  const flip = (id, on) => {
    const el = doc.getElementById(id);
    el.checked = on;
    el.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  };

  assert.deepEqual(visible(allRows), [], 'the five rows start hidden while Sync is off');
  await testTmdb();
  assert.deepEqual(visible(allRows), [], 'pressing Test beside the TMDB key keeps them hidden');
  assert.deepEqual(disabled(allRows), allRows, 'and disabled');

  flip('mdblistRatingsAutoSyncEnabled', true);
  await testTmdb();
  assert.deepEqual(visible(allRows), allRows, 'they show while Sync is on');
  assert.deepEqual(disabled(allRows), []);

  // Turning the main switch off holds them hidden and disabled even while Sync is on.
  flip('mdblistRatingsEnabled', false);
  assert.deepEqual(visible(allRows), [], 'turning the main switch off hides the five rows even with Sync on');
  assert.deepEqual(disabled(allRows), allRows, 'turning the main switch off disables the five controls');
  await testTmdb();
  assert.deepEqual(visible(allRows), [], 'pressing Test with the main switch off keeps the five rows hidden');
  assert.deepEqual(disabled(allRows), allRows, 'pressing Test with the main switch off keeps the five controls disabled');

  // Switching the main switch back on frees them again, but not once Sync was turned off in between.
  flip('mdblistRatingsEnabled', true);
  assert.deepEqual(visible(allRows), allRows, 'switching the main switch back on frees the five rows');
  assert.deepEqual(disabled(allRows), []);

  flip('mdblistRatingsEnabled', false);
  flip('mdblistRatingsAutoSyncEnabled', false);
  assert.deepEqual(visible(allRows), [], 'main off and Sync off still holds the five rows hidden');
  assert.deepEqual(disabled(allRows), allRows);
  flip('mdblistRatingsEnabled', true);
  assert.deepEqual(visible(allRows), [], 'with Sync turned off while main was off, they stay hidden when main returns');
  assert.deepEqual(disabled(allRows), allRows);
  flip('mdblistRatingsAutoSyncEnabled', true);
  assert.deepEqual(visible(allRows), allRows, 'turning Sync on after main frees them');
  assert.deepEqual(disabled(allRows), []);

  // Opening the page directly with the main switch off and Sync on.
  const off = await loadedPage(t, {
    saved: {
      TMDB_API_KEY: 'stored',
      MdblistRatingsEnabled: false,
      MdblistRatingsAutoSyncEnabled: true,
    },
  });
  const offRowOf = id => {
    const control = off.document.getElementById(id);
    return control.closest('.checkboxContainer, .inputContainer, .selectContainer') || control.closest('label');
  };
  const offDescOf = id => off.document.querySelector(`.je-setting-description[data-desc-for="${id}"]`);
  const offVisible = ids => ids.filter(id => !offRowOf(id).classList.contains('jea-dep-hidden') || !offDescOf(id).classList.contains('jea-dep-hidden'));
  const offDisabled = ids => ids.filter(id => off.document.getElementById(id).disabled);
  const offTestTmdb = async () => {
    const before = off.calls.ajax.filter(r => r.url.includes('/tmdb/validate')).length;
    off.document.querySelector('.testTmdbBtn').dispatchEvent(new off.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle(off.window, 60);
    assert.equal(off.calls.ajax.filter(r => r.url.includes('/tmdb/validate')).length, before + 1, 'the TMDB test ran');
  };
  const offFlip = (id, on) => {
    const el = off.document.getElementById(id);
    el.checked = on;
    el.dispatchEvent(new off.window.Event('change', { bubbles: true }));
  };

  assert.deepEqual(offVisible(allRows), [], 'at page open with main off and Sync on, the five rows are hidden');
  assert.deepEqual(offDisabled(allRows), allRows, 'at page open with main off and Sync on, the five controls are disabled');
  await offTestTmdb();
  assert.deepEqual(offVisible(allRows), [], 'after pressing Test on that page, the five rows stay hidden');
  assert.deepEqual(offDisabled(allRows), allRows, 'after pressing Test on that page, the five controls stay disabled');
  offFlip('mdblistRatingsEnabled', true);
  assert.deepEqual(offVisible(allRows), allRows, 'turning main on frees the five rows when Sync was already on');
  assert.deepEqual(offDisabled(allRows), []);
  offFlip('mdblistRatingsEnabled', false);
  assert.deepEqual(offVisible(allRows), [], 'turning main off again hides the five rows');
  assert.deepEqual(offDisabled(allRows), allRows, 'turning main off again disables the five controls');
  await offTestTmdb();
  assert.deepEqual(offVisible(allRows), [], 'after pressing Test again, the five rows stay hidden');
  assert.deepEqual(offDisabled(allRows), allRows, 'after pressing Test again, the five controls stay disabled');
});

// #5638: [switch, its name, a switch under it, the name of that one, the settings under both].
const TWO_SWITCHES = [
  ['mdblistRatingsEnabled', 'Enable MDBList Ratings', 'mdblistRatingsAutoSyncEnabled', 'Sync Ratings from MDBList to Jellyfin',
    ['mdblistCommunityRatingSource', 'mdblistCommunityRatingFallbackSource', 'mdblistCriticRatingSource', 'mdblistCriticRatingFallbackSource', 'mdblistRatingsOverwriteExisting']],
  ['downloadsPageEnabled', 'Enable Requests Page', 'downloadsTabBadgeEnabled', 'Show Pending Count on the Requests Tab', ['downloadsTabBadgeAccent']],
  ['downloadsPageEnabled', 'Enable Requests Page', 'downloadsStatusBadgeEnabled', 'Show Request Updates on the Requests Tab', ['downloadsStatusBadgeAccent']],
  ['downloadsPageEnabled', 'Enable Requests Page', 'downloadsShowHistory', 'Show Download History Section', ['downloadsHistoryAdminOnly']],
  // The history is a part of the downloads on that page.
  ['downloadsPageEnabled', 'Enable Requests Page', 'showDownloadsInRequests', 'Show Downloads in Requests Page', ['downloadsShowHistory']],
  ['showDownloadsInRequests', 'Show Downloads in Requests Page', 'downloadsShowHistory', 'Show Download History Section', ['downloadsHistoryAdminOnly']],
  ['spoilerBlurEnabled', 'Enable Spoiler Guard', 'spoilerStripCast', 'Hide cast on unwatched episodes', ['spoilerStripCastMode']],
  ['spoilerBlurEnabled', 'Enable Spoiler Guard', 'spoilerAdvancedMode', 'Enable advanced per-category reveals',
    ['spoilerNextEpisodeStripTitle', 'spoilerNextEpisodeStripOverview', 'spoilerNextEpisodeStripRatings', 'spoilerNextEpisodeStripImage',
      'spoilerCurrentSeasonStripTitle', 'spoilerCurrentSeasonStripOverview', 'spoilerCurrentSeasonStripRatings']],
];

test('a setting two switches down is held while either switch is off, and names the one that is', async t => {
  const h = await loadedPage(t, { saved: { ...SEERR, TMDB_API_KEY: 'stored', MdblistApiKey: 'k', SonarrInstances: JSON.stringify([{ Name: 'TV', Url: 'http://sonarr.test', ApiKey: 'k', Enabled: true }]) } });
  const byId = id => h.document.getElementById(id);
  const set = (id, on) => { byId(id).checked = on; byId(id).dispatchEvent(new h.window.Event('change', { bubbles: true })); };
  /** Whether each of `ids` can be used, and what its row asks for. */
  const state = ids => ids.map(id => {
    const row = byId(id).closest('.checkboxContainer, .inputContainer, .selectContainer') ?? byId(id).closest('label');
    return [id, !byId(id).disabled, ...[...row.querySelectorAll('.dep-hint-text')].map(hint => hint.textContent)];
  });
  const held = (ids, name) => ids.map(id => [id, false, `Enable "${name}" to configure`]);
  const wrong = [];
  const check = (when, ids, expected) => { if (JSON.stringify(state(ids)) !== JSON.stringify(expected)) wrong.push(`${when}: ${JSON.stringify(state(ids))}`); };
  for (const [main, mainName, sub, subName, ids] of TWO_SWITCHES) {
    set(main, false);
    set(sub, true);
    check(`${main} off, ${sub} on`, ids, held(ids, mainName));
    set(main, true);
    check(`${main} on, ${sub} on`, ids, ids.map(id => [id, true]));
    set(sub, false);
    check(`${main} on, ${sub} off`, ids, held(ids, subName));
  }
  assert.deepEqual(wrong, []);
});

const copied = ids => ids.flatMap(id => [id, `${id}--mirror`]);
const MDBLIST_SCALES = copied(['mdblistRatingsScale', 'mdblistRatingsShowPercentSymbol', 'mdblistRatingsSourcesAdmin']);
const MDBLIST_OWN = copied(['mdblistRatingsShowOnItemDetails', 'mdblistRatingsFetchEnabled', 'mdblistRatingsAutoSyncEnabled', 'mdblistCommunityRatingSource', 'mdblistRatingsOverwriteExisting']);
const ELSEWHERE_OWN = ['ElsewhereSeasonProviders', 'ElsewhereCustomBrandingText', 'ElsewhereCustomBrandingImageUrl', 'elsewhereIconInput'];
// "Remove from Continue Watching" hides titles without Hidden Content: a user's first one stores all of these for that user (#5704).
const HIDDEN_BY_REMOVE = ['hiddenContentDefaultEnabled', 'hiddenContentDefaultExperimentalHideCollections',
  ...['HideButtons', 'HideConfirmation', 'ButtonJellyseerr', 'ButtonDetails', 'ButtonLibrary', 'ButtonCast'].map(name => `hiddenContentDefaultShow${name}`),
  ...['Library', 'Search', 'ContinueWatching', 'NextUp', 'Upcoming', 'Recommendations', 'Discovery', 'Calendar', 'Requests'].map(name => `hiddenContentDefaultFilter${name}`)];
const HIDDEN_OWN = ['hiddenContentUseNativeTab', 'hiddenContentAdmin'];
// #5638: [switches that are off, switches that are on, what still acts then, what does nothing then].
const ACTS_WHILE_OFF = [
  // TMDB reviews are shown without Elsewhere, and Seerr's pages and the release dates follow the Seerr region.
  [['elsewhereEnabled', 'showElsewhereOnJellyseerr'], ['showReviews'], ['showReviews', 'reviewsExpandedByDefault', 'ElsewhereUseSeerrRegion'], ['DEFAULT_PROVIDERS', 'IGNORE_PROVIDERS', ...ELSEWHERE_OWN]],
  // The streaming icons on Seerr posters use the same two lists of services.
  [['elsewhereEnabled'], ['showElsewhereOnJellyseerr'], ['DEFAULT_PROVIDERS', 'IGNORE_PROVIDERS'], ELSEWHERE_OWN],
  // Rating tags on posters and award tags read MDBList without the ratings row, down to the reserve.
  [['mdblistRatingsEnabled', 'mdblistRatingsScaleOnPosters'], ['mdblistRatingsFetchEnabled', 'mdblistRatingsAutoSyncEnabled'],
    copied(['mdblistApiKey', 'mdblistFetchReserve', 'mdblistRatingsScaleOnPosters']), [...MDBLIST_SCALES, ...MDBLIST_OWN]],
  [['mdblistRatingsEnabled'], ['mdblistRatingsScaleOnPosters'], [...copied(['mdblistFetchReserve']), ...MDBLIST_SCALES], MDBLIST_OWN],
  [['mdblistRatingsFetchEnabled'], ['mdblistRatingsEnabled'], copied(['mdblistFetchReserve']), []],
  // #5704: the row on item details and the poster tags read the scales, nothing else does.
  [['mdblistRatingsShowOnItemDetails', 'mdblistRatingsScaleOnPosters'], ['mdblistRatingsEnabled'], copied(['mdblistRatingsScaleOnPosters', 'mdblistRatingsAutoSyncEnabled']), MDBLIST_SCALES],
  [['mdblistRatingsShowOnItemDetails'], ['mdblistRatingsEnabled', 'mdblistRatingsScaleOnPosters'], MDBLIST_SCALES, []],
  // Tags synced earlier stay, and stay links.
  [['arrTagsSyncEnabled'], ['arrTagsShowAsLinks'], ['arrTagsShowAsLinks', 'arrTagsPrefix', 'arrTagsLinksFilter', 'arrTagsLinksHideFilter'], ['arrTagsClearOldTags', 'arrTagsSyncFilter']],
  [['arrTagsSyncEnabled', 'arrTagsShowAsLinks'], [], ['arrTagsShowAsLinks'], ['arrTagsPrefix', 'arrTagsLinksFilter', 'arrTagsLinksHideFilter', 'arrTagsClearOldTags', 'arrTagsSyncFilter']],
  // Whose requests people see, and how long the answers of Sonarr and Radarr are kept.
  [['showDownloadsInRequests', 'downloadsPagePollingEnabled'], ['downloadsPageEnabled'], ['downloadsFilterByUserRequests', 'downloadsPollIntervalSeconds'], []],
  [['downloadsPageEnabled'], ['showDownloadsInRequests', 'downloadsPagePollingEnabled'], [], ['downloadsFilterByUserRequests', 'downloadsPollIntervalSeconds']],
  // Everyone can turn these two on for themselves, and then starts with the choices below them.
  [['randomButtonEnabled'], [], ['randomUnwatchedOnly', 'randomIncludeMovies', 'randomIncludeShows', 'randomScopeCurrentContainer'], []],
  [['showWatchProgress'], [], ['watchProgressDefaultMode', 'watchProgressTimeFormat'], []],
  // The daily window reminds too, and shows this banner when it has no text of its own.
  [['maintenanceModeEnabled'], ['maintenanceScheduleEnabled'], ['maintenanceModeMessage', 'maintenanceModeRemindOnPlayback'], ['maintenanceModeNotificationMessage', 'maintenanceModeDurationMinutes', 'mmAction_accounts']],
  [['maintenanceModeEnabled', 'maintenanceScheduleEnabled'], [], [], ['maintenanceModeMessage', 'maintenanceModeRemindOnPlayback', 'maintenanceModeNotificationMessage']],
  // The activity feed leaves out deleted accounts by these two.
  [['showUserReviews'], ['activityFeedEnabled'], ['hideReviewsFromHiddenUsers', 'hideReviewsFromDisabledUsers'], ['mirrorReviewRatingsToJellyfin', 'showUserRatingDash', 'showUserRatingOnPosters']],
  [['showUserReviews', 'activityFeedEnabled'], [], [], ['hideReviewsFromHiddenUsers', 'hideReviewsFromDisabledUsers', 'mirrorReviewRatingsToJellyfin']],
  // #5693
  [['hiddenContentEnabled'], ['removeContinueWatchingEnabled'], HIDDEN_BY_REMOVE, HIDDEN_OWN],
  [['removeContinueWatchingEnabled'], ['hiddenContentEnabled'], [...HIDDEN_BY_REMOVE, ...HIDDEN_OWN], []],
];

test('a setting that acts while a switch above it is off can be reached and changed then, and one that does nothing cannot', async t => {
  const h = await loadedPage(t, { saved: { ...SEERR, TMDB_API_KEY: 'stored', MdblistApiKey: 'k', SonarrInstances: JSON.stringify([{ Name: 'TV', Url: 'http://sonarr.test', ApiKey: 'k', Enabled: true }]) } });
  const byId = id => h.document.getElementById(id);
  const set = (id, on) => { byId(id).checked = on; byId(id).dispatchEvent(new h.window.Event('change', { bubbles: true })); };
  /** On screen in its card with its description, and not greyed out. */
  const usable = id => [byId(id), h.document.querySelector(`[data-desc-for="${id}"]`)]
    .every(el => !el?.disabled && !el?.closest('.jea-dep-hidden') && !(el?.closest('.jea-off') && el.closest('.jea-sub')));
  const wrong = [];
  for (const [off, on, free, held] of ACTS_WHILE_OFF) {
    on.forEach(id => set(id, true));
    off.forEach(id => set(id, false));
    await settle(h.window);
    const when = `${off.join(' and ')} off${on.length ? `, ${on.join(' and ')} on` : ''}`;
    for (const id of free) if (!usable(id)) wrong.push(`${when}: ${id} acts and cannot be changed`);
    for (const id of held) if (usable(id)) wrong.push(`${when}: ${id} does nothing and can be changed`);
  }
  assert.deepEqual(wrong, []);
});

// #5693: the settings search shows a card that is folded up too: [switches that are off, their names, what they hold].
const HELD_IN_SEARCH = [
  [['spoilerBlurEnabled'], 'Enable Spoiler Guard', ['spoilerStripReviews', 'spoilerBlurMode', 'spoilerApplyExistingSkipStarted']],
  [['hiddenContentEnabled'], 'Enable Hidden Content', HIDDEN_OWN],
  [['hiddenContentEnabled', 'removeContinueWatchingEnabled'], 'Enable Hidden Content" / "Remove from Continue Watching', HIDDEN_BY_REMOVE],
  [['activeStreamsEnabled'], 'Active Streams Header Widget', ['activeStreamsAllUsers']],
  [['analyticsEnabled'], 'Share Anonymous Usage Statistics', ['analyticsReportIntervalDays']],
  // #5704
  [['downloadsPageEnabled', 'arrStatusArtworkProgressEnabled', 'arrArrivalEnabled'],
    'Enable Requests Page" / "Show download progress on artwork" / "Pick up Sonarr/Radarr imports right away and refresh open pages', ['downloadsPollIntervalSeconds', 'downloadsPollIntervalSeconds--mirror']],
  [['arrArrivalEnabled'], 'Pick up Sonarr/Radarr imports right away and refresh open pages', ['arrBridgeStableSeconds', 'arrBridgeMetadataWaitMinutes']],
  [['mdblistRatingsShowOnItemDetails', 'mdblistRatingsScaleOnPosters'], 'Show Ratings Row on Item Details" / "Use These Scales on Poster Tags', copied(['mdblistRatingsScale', 'mdblistRatingsShowPercentSymbol'])],
  [['jellyseerrEnabled'], 'Enable Seerr integration', ['jellyseerrUrls', 'JellyseerrApiKey', 'testJellyseerrBtn', 'jellyseerrUrlMappings', 'validateSeerrMappingsBtn']],
  [['spoilerBlurEnabled'], 'Enable Spoiler Guard', ['spoilerApplyExistingBtn']],
  [['LeavingSoonMaintainerrEnabled'], 'Use Maintainerr', ['LeavingSoonMaintainerrUrl', 'LeavingSoonMaintainerrApiKey']],
  [['ReclaimerrEnabled'], 'Use Reclaimerr', ['ReclaimerrUrl', 'ReclaimerrApiKey', 'ReclaimerrUserRequests']],
  [['bookmarksEnabled'], 'Enable Bookmarks', ['bookmarksAutoCreateCustomTab']],
  [['hiddenContentEnabled'], 'Enable Hidden Content', ['hiddenContentAutoCreateCustomTab']],
  [['downloadsPageEnabled'], 'Enable Requests Page', ['downloadsAutoCreateCustomTab']],
  [['calendarPageEnabled'], 'Enable Calendar Page', ['calendarAutoCreateCustomTab']],
  [['maintenanceModeEnabled'], 'Enable Maintenance Mode', ['maintenanceModeDurationMinutes', 'maintenanceModeNotificationMessage', 'mmAction_accounts', 'mmAction_remote']],
  [['maintenanceModeEnabled', 'maintenanceScheduleEnabled'], 'Enable Maintenance Mode" / "Enable daily maintenance window', ['maintenanceModeMessage', 'maintenanceModeRemindOnPlayback']],
  [['maintenanceScheduleEnabled'], 'Enable daily maintenance window', ['maintenanceScheduleStart', 'maintenanceScheduleEnd', 'maintenanceScheduleMessage',
    'maintenanceScheduleNotificationMessage', 'mmSchedAction_accounts', 'mmSchedAction_remote']],
];

test('the settings search shows what a switch holds as held, and names the switch', async t => {
  const h = await loadedPage(t, { saved: { ...SEERR, TMDB_API_KEY: 'stored', ArrSearchEnabled: true, SonarrInstances: JSON.stringify([{ Name: 'TV', Url: 'http://sonarr.test', ApiKey: 'k', Enabled: true }]) } });
  const byId = id => h.document.getElementById(id);
  const set = (id, on) => { byId(id).checked = on; byId(id).dispatchEvent(new h.window.Event('change', { bubbles: true })); };
  const wrong = [];
  const check = (when, ids, disabled, asked) => {
    for (const id of ids) {
      const says = byId(id).closest('.jea-row, .checkboxContainer, .jea-actions')?.querySelector('.dep-hint-text')?.textContent;
      if (byId(id).disabled !== disabled || (says !== asked && !id.endsWith('--mirror'))) wrong.push(`${when}: ${id} ${byId(id).disabled ? 'is held' : 'can be changed'} and says ${says}`);
    }
  };
  for (const [off, name, ids] of HELD_IN_SEARCH) {
    off.forEach(id => set(id, true));
    check(`${off} on`, ids, false);
    off.forEach(id => set(id, false));
    check(`${off} off`, ids, true, `Enable "${name}" to configure`);
  }
  assert.deepEqual(wrong, []);
});

// The list of libraries is drawn when the server has answered, and the button gives itself back when its work is done.
test('the libraries of Spoiler Guard and "Apply to existing titles now" stay held while Spoiler Guard is off', async t => {
  const answers = [];
  const h = await loadedPage(t, { saved: { SpoilerBlurEnabled: true, SpoilerAutoEnableLibraryIds: 'l1' },
    getJSON: async url => (/apply-existing\/preview/.test(url) ? { SeriesArmed: 0, MoviesArmed: 0 }
      : /VirtualFolders/.test(url) ? new Promise(resolve => answers.push(() => resolve([{ ItemId: 'l1', Name: 'Films', CollectionType: 'movies' }]))) : []) }, started);
  const byId = id => h.document.getElementById(id), button = byId('spoilerApplyExistingBtn');
  const guard = on => { byId('spoilerBlurEnabled').checked = on; byId('spoilerBlurEnabled').dispatchEvent(new h.window.Event('change', { bubbles: true })); };
  const library = () => { const box = h.document.querySelector('.spoilerAutoEnableLibrary'); return [box.checked, box.disabled, box.closest('.checkboxContainer').querySelector('.dep-hint-text')?.textContent]; };
  button.click();
  guard(false);
  answers.forEach(answer => answer());
  await settle(h.window, 60);
  const HELD = [true, true, 'Enable "Enable Spoiler Guard" to configure'];
  assert.deepEqual(library(), HELD, 'drawn while Spoiler Guard is off');
  assert.equal(button.disabled, true, 'the count that was on its way leaves the button held');
  guard(true);
  assert.deepEqual([library(), button.disabled], [[true, false, undefined], false]);
  guard(false);
  assert.deepEqual(library(), HELD);
  // Counting again is not cut short by another switch.
  guard(true);
  button.click();
  byId('showFileSizes').dispatchEvent(new h.window.Event('change', { bubbles: true }));
  byId('downloadsPageEnabled').dispatchEvent(new h.window.Event('change', { bubbles: true }));
  assert.equal(button.disabled, true, 'a button at work stays off when the rules are gone over');
});

// #5704: without its key a switch that is on does nothing: [what the page asks for, what is stored, what hangs on the switch].
const ON_WITHOUT_KEY = [
  ['Add a TMDB API Key or enable Seerr to use', { ElsewhereEnabled: true, DEFAULT_PROVIDERS: 'Stored', ElsewhereCustomBrandingText: 'Stored' },
    ['DEFAULT_PROVIDERS', 'IGNORE_PROVIDERS', ...ELSEWHERE_OWN]],
  ['Add a TMDB API Key to enable', { ShowReviews: true, ReviewsExpandedByDefault: true }, ['reviewsExpandedByDefault']],
  ['Add a TMDB API Key to enable', { ...SEERR, AutoMovieRequestEnabled: true, AutoMovieRequestQualityMode: 'original' },
    ['autoMovieRequestTriggerOnStart', 'autoMovieRequestTriggerOnMinutesWatched', 'autoMovieRequestMinutesWatched', 'autoMovieRequestCheckReleaseDate',
      'autoMovieRequestQualityMode', 'autoMovieRequestFallbackOn4k', 'autoMovieRequestSkipIf4k', 'autoMovieRequestServer', 'autoMovieRequestProfile', 'autoMovieRequestRootFolder']],
];

test('what hangs on a switch that is on without its key is held and asks for the key, until there is one', async t => {
  const wrong = [];
  for (const [asksFor, stored, ids] of ON_WITHOUT_KEY) {
    const h = await loadedPage(t, { saved: { ...stored, TMDB_API_KEY: '' } });
    const byId = id => h.document.getElementById(id);
    const asks = id => [...byId(id).closest('.jea-row, .checkboxContainer, .je-branding-card').querySelectorAll('.dep-hint-text')].some(hint => hint.textContent === asksFor);
    const values = () => ids.map(id => (byId(id).type === 'checkbox' ? byId(id).checked : byId(id).value));
    // A fold whose every setting is held is not left standing empty.
    const foldShown = () => !byId('ElsewhereCustomBrandingText').closest('[data-jea-showif]').classList.contains('jea-dep-hidden');
    const before = values();
    for (const id of ids) if (!byId(id).disabled || !asks(id)) wrong.push(`${id} ${byId(id).disabled ? 'does not say what is missing' : 'can be changed without a key'}`);
    if (foldShown()) wrong.push('the fold of the branding is shown without a key');
    byId('TMDB_API_KEY').value = 'typed';
    byId('TMDB_API_KEY').dispatchEvent(new h.window.Event('input', { bubbles: true }));
    await advance(200);
    for (const id of ids) if (byId(id).disabled || asks(id)) wrong.push(`${id} is still held with a key`);
    if (foldShown() !== !!stored.ElsewhereEnabled) wrong.push(`the fold of the branding is ${foldShown() ? 'shown' : 'hidden'} with a key`);
    assert.deepEqual(values(), before, 'nothing that is stored is lost');
  }
  assert.deepEqual(wrong, []);
});

/** The *arr tab: what it says at its top, its locked cards, and which of `ids` can be used. */
function arrTab(h) {
  const banner = h.document.querySelector('#arr > .je-dep-banner');
  const card = id => h.document.getElementById(id).closest('fieldset');
  return {
    says: banner && !banner.classList.contains('je-hidden') ? banner.querySelector('.je-dep-banner-text').textContent : null,
    locked: ['arrLinksEnabled', 'arrSearchEnabled', 'arrTagsSyncEnabled'].filter(id => card(id).classList.contains('jea-locked')),
    held: ['arrLinksEnabled', 'showArrLinksAsText', 'arrLinksShowStatusSingle', 'arrSearchEnabled', 'arrSearchManageEnabled',
      'arrTagsSyncEnabled', 'arrTagsPrefix', 'arrTagsClearOldTags', 'arrTagsShowAsLinks', 'arrTagsSyncFilter', 'arrTagsLinksFilter', 'arrTagsLinksHideFilter']
      .filter(id => h.document.getElementById(id).disabled || h.document.getElementById(id).closest('.jea-dep-hidden')),
  };
}
const NO_ARR = 'Enable a *arr service to configureAdd a URL and API key to a Sonarr or Radarr instance to use these features.';
const ARR_ON = { ArrLinksEnabled: true, ArrSearchEnabled: true, ArrTagsSyncEnabled: true, ArrTagsShowAsLinks: true };
const ARR_SEARCH = ['arrSearchEnabled', 'arrSearchManageEnabled'];

test('without Sonarr and Radarr the *arr tab says so and leaves open what still acts: the synced tags, and links to Bazarr', async t => {
  const h = await loadedPage(t, { saved: { ...ARR_ON, DownloadsPageEnabled: false } });
  // A sync without a service takes the tags of earlier ones away, and tags that stay are shown as links.
  assert.deepEqual(arrTab(h), { says: NO_ARR, locked: ['arrLinksEnabled', 'arrSearchEnabled'],
    held: ['arrLinksEnabled', 'showArrLinksAsText', 'arrLinksShowStatusSingle', ...ARR_SEARCH, 'arrTagsSyncFilter'] });
  const hint = id => h.document.getElementById(id).closest('.jea-row').querySelector('.dep-hint-text')?.textContent;
  assert.match(hint('arrTagsSyncFilter'), /Sonarr or Radarr instance/);
  // Without the Requests page only the ring and the pickup go by it, and they wait for Sonarr or Radarr (#5704).
  assert.equal(h.document.getElementById('downloadsPollIntervalSeconds').disabled, true);
  assert.match(hint('downloadsPollIntervalSeconds'), /Sonarr or Radarr instance/);
  const bazarr = h.document.getElementById('bazarrUrl');
  bazarr.value = 'http://bazarr.test';
  bazarr.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  await advance(200);
  assert.deepEqual(arrTab(h), { says: NO_ARR, locked: ['arrSearchEnabled'], held: ['arrLinksShowStatusSingle', ...ARR_SEARCH, 'arrTagsSyncFilter'] });
  assert.match(hint('arrLinksShowStatusSingle'), /Sonarr or Radarr instance/);
});

test('with a Sonarr or Radarr nothing of the *arr tab is held for want of one', async t => {
  const h = await loadedPage(t, { saved: { ...ARR_ON, SonarrInstances: JSON.stringify([{ Name: 'TV', Url: 'http://sonarr.test', ApiKey: 'k', Enabled: true }]) } });
  assert.deepEqual(arrTab(h), { says: null, locked: [], held: [] });
});

test('Escape and Enter that belong to an input method neither empty the search nor go to a match', async t => {
  const h = await shown(t);
  const input = h.document.getElementById('settingsSearchInput');
  const count = () => h.document.getElementById('settingsSearchCount').textContent;
  input.focus();
  input.value = 'seerr';
  input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  await advance(700);
  const before = count();
  for (const key of ['Escape', 'Enter']) {
    input.dispatchEvent(new h.window.KeyboardEvent('keydown', { key, keyCode: 229, isComposing: true, bubbles: true, cancelable: true }));
    await advance(700);
    assert.deepEqual([input.value, count(), h.document.activeElement.id], ['seerr', before, 'settingsSearchInput'], key);
  }
});

for (const [how, empty] of [
  ['Escape', (h, input) => input.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
  ['the cross', h => h.document.getElementById('settingsSearchClear').click()],
  ['the keyboard', (h, input) => { input.value = ''; input.dispatchEvent(new h.window.Event('input', { bubbles: true })); }],
]) test(`a search emptied with ${how} after two letters shows neither the hint nor the cross`, async t => {
  const h = await shown(t);
  const input = h.document.getElementById('settingsSearchInput');
  const beside = () => ['settingsSearchCount', 'settingsSearchClear'].map(id => h.document.getElementById(id).style.display);
  input.value = 'ab';
  input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  await advance(700);
  assert.deepEqual(beside(), ['block', 'block']);
  empty(h, input);
  await advance(700);
  assert.deepEqual([input.value, ...beside()], ['', 'none', 'none']);
});
