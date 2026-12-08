// The admin settings of download progress and arrival pickup on the real configuration page (configPage.html, jeAdmin.js,
// Configuration/admin/*.js): the two switches on the Search & Manage card (ArrStatusArtworkProgressEnabled,
// ArrArrivalEnabled), which an older configuration without them reads as on, and the Path Mappings textarea on each
// Sonarr/Radarr instance card (PathMappings, "jellyfin_path|arr_path" per line), with its validation, loaded and saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';

import { jsRoot } from '../helpers/harness.mjs';
import { pageScript } from '../helpers/config-page.mjs';

const config = resolve(jsRoot, '../Configuration');
const html = readFileSync(join(config, 'configPage.html'), 'utf8');
const DEFAULTS = JSON.parse(readFileSync(resolve(jsRoot, '../../docs/advanced/config-flag-groups.json'), 'utf8')).defaults;
const clone = v => JSON.parse(JSON.stringify(v));

async function settle(window, rounds = 30) {
  for (let i = 0; i < rounds; i++) await new Promise(r => window.setTimeout(r, 0));
}

/** The configuration page over a server holding `stored` (on top of the stock defaults, minus `drop`). */
async function bootPage(t, stored = {}, drop = []) {
  const virtualConsole = new VirtualConsole();
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url: 'http://jf.test/web/#/configurationpage?name=Jellyfin%20Enhanced' });
  t.after(() => dom.window.close());
  const { window } = dom;
  const server = { config: { ...clone(DEFAULTS), ...clone(stored) } };
  for (const key of drop) delete server.config[key];
  const puts = [];
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.scrollTo = () => {};
  window.jeCdnUrl = subpath => 'http://jf.test/JellyfinEnhanced/cdn/' + subpath;
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
  window.ApiClient = {
    getUrl: (path, query) => 'http://jf.test' + (path.startsWith('/') ? '' : '/') + path + (query ? '?' + new URLSearchParams(query) : ''),
    getPluginConfiguration: async () => clone(server.config),
    updatePluginConfiguration: async (id, body) => { puts.push(clone(body)); server.config = clone(body); return {}; },
    ajax: async o => {
      if (o.type === 'GET' || !o.type) return [];
      if (!o.url.includes('/admin/settings')) return {};
      const { Changes } = JSON.parse(o.data);
      Object.assign(server.config, Changes);
      puts.push(clone(server.config));
      return { values: Changes };
    },
    getJSON: async () => [],
    fetch: async () => ({}),
    getCurrentUserId: () => 'admin',
    accessToken: () => 'token',
    serverAddress: () => 'http://jf.test',
    serverId: () => 'server',
    getCurrentUser: async () => ({ Id: 'admin', Policy: { IsAdministrator: true } }),
    getUsers: async () => [],
    getServerConfiguration: async () => ({}),
    getInstalledPlugins: async () => [],
    getPluginConfigurationPages: async () => [],
    getPlugins: async () => [],
  };
  window.Dashboard = { showLoadingMsg() {}, hideLoadingMsg() {}, processPluginConfigurationUpdateResult() {}, alert() {}, confirm() {}, navigate() {} };
  window.eval(readFileSync(join(config, 'jeAdmin.js'), 'utf8'));
  for (const name of readdirSync(join(config, 'admin')).filter(f => f.endsWith('.js')).sort()) window.eval(readFileSync(join(config, 'admin', name), 'utf8'));
  window.JEAdmin.confirm = async () => true;
  window.JEAdmin.alert = async () => {};
  const script = pageScript();
  window.eval(script);
  const document = window.document;
  document.getElementById('JellyfinEnhancedPage').dispatchEvent(new window.Event('pageshow'));
  await settle(window);
  // Saves what was changed, applying what waits for Apply, and returns what the server then holds.
  const save = async () => {
    document.getElementById('JellyfinEnhancedForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await settle(window);
    if (!document.getElementById('jeHeld').hidden) {
      document.getElementById('jeApplyBtn').click();
      await settle(window);
    }
    return clone(server.config);
  };
  // The page's own dialogs (jeAdmin.js replaces Dashboard.alert with them).
  const dialogs = () => [...document.querySelectorAll('.jea-dialog')].map(d => ({ title: d.querySelector('.jea-dialog-title').textContent, message: d.querySelector('.jea-dialog-body').textContent }));
  return { window, document, server, puts, dialogs, save };
}

const instance = (extra = {}) => ({ Name: 'TV', Url: 'http://sonarr:8989', ApiKey: 'k', UrlMappings: '', Enabled: true, ...extra });

test('the two switches sit on the Search & Manage card, and a configuration saved before they existed reads them as on', async t => {
  const h = await bootPage(t, { ArrSearchEnabled: true }, ['ArrStatusArtworkProgressEnabled', 'ArrArrivalEnabled']);
  const ring = h.document.getElementById('arrStatusArtworkProgressEnabled');
  const arrival = h.document.getElementById('arrArrivalEnabled');
  assert.equal(ring.type, 'checkbox');
  assert.equal(arrival.type, 'checkbox');
  assert.ok(ring.closest('fieldset, .jea-card, [data-je-section="arr-search"], section')?.textContent.includes('Enable Search in the item menu'), 'on the Search & Manage card');
  assert.match(ring.closest('label, .jea-field, .checkboxContainer, div').textContent, /Show download progress on artwork/);
  assert.match(arrival.closest('label, .jea-field, .checkboxContainer, div').textContent, /Pick up Sonarr\/Radarr imports right away and refresh open pages/);
  assert.equal(ring.checked, true, 'missing reads as on');
  assert.equal(arrival.checked, true);
  await h.save();
  assert.equal(h.puts.length, 0, 'showing the defaults changes nothing');
});

test('the switches load what is stored and save what the administrator chose', async t => {
  const h = await bootPage(t, { ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: false, ArrArrivalEnabled: true });
  const ring = h.document.getElementById('arrStatusArtworkProgressEnabled');
  const arrival = h.document.getElementById('arrArrivalEnabled');
  assert.equal(ring.checked, false, 'an explicit off stays off');
  assert.equal(arrival.checked, true);
  ring.checked = true;
  ring.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  arrival.checked = false;
  arrival.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  const sent = await h.save();
  assert.equal(sent.ArrStatusArtworkProgressEnabled, true);
  assert.equal(sent.ArrArrivalEnabled, false);
});

test('each Sonarr/Radarr card has Path Mappings next to URL Mappings, loaded from and saved to the instance', async t => {
  const h = await bootPage(t, {
    SonarrInstances: JSON.stringify([instance({ PathMappings: '/media/tv|/data/tv' }), instance({ Name: 'Anime', Url: 'http://anime:8989' })]),
    RadarrInstances: JSON.stringify([instance({ Name: 'Movies', Url: 'http://radarr:7878', PathMappings: 'D:\\Movies|/movies' })]),
  });
  const cards = [...h.document.querySelectorAll('#sonarrInstancesList .arr-instance-card')];
  assert.equal(cards.length, 2);
  const area = cards[0].querySelector('.arr-instance-pathmappings');
  assert.ok(area, 'a Path Mappings textarea');
  assert.equal(area.tagName, 'TEXTAREA');
  assert.equal(area.closest('.inputContainer').previousElementSibling.querySelector('.arr-instance-urlmappings') !== null, true, 'right after URL Mappings');
  assert.equal(area.value, '/media/tv|/data/tv');
  assert.equal(area.placeholder, 'jellyfin_path|arr_path (one per line)');
  assert.match(area.closest('.inputContainer').textContent, /for example \/media\/tv\|\/data\/tv/, 'with an example');
  assert.equal(cards[1].querySelector('.arr-instance-pathmappings').value, '', 'an instance without the field reads empty');
  assert.match(h.document.querySelector('#radarrInstancesList .arr-instance-pathmappings').closest('.inputContainer').textContent, /\/media\/movies\|\/data\/movies/);
  // Edited: blank lines and outer spaces go; each instance keeps its own.
  cards[1].querySelector('.arr-instance-pathmappings').value = '  /media/anime | /data/anime \n\n/mnt/a|/b  ';
  const sent = await h.save();
  const sonarr = JSON.parse(sent.SonarrInstances);
  assert.equal(sonarr[0].PathMappings, '/media/tv|/data/tv');
  assert.equal(sonarr[1].PathMappings, '/media/anime | /data/anime\n/mnt/a|/b');
  assert.equal(JSON.parse(sent.RadarrInstances)[0].PathMappings, 'D:\\Movies|/movies');
  assert.deepEqual(h.dialogs(), [], 'valid lines raise nothing');
});

test('Path Mappings are checked as they are typed and on Save: one |, both paths absolute, no ".."', async t => {
  const h = await bootPage(t, { SonarrInstances: JSON.stringify([instance()]) });
  const card = h.document.querySelector('#sonarrInstancesList .arr-instance-card');
  const area = card.querySelector('.arr-instance-pathmappings');
  const error = card.querySelector('.arr-instance-pathmappings-error');
  const type = value => { area.value = value; area.dispatchEvent(new h.window.Event('input', { bubbles: true })); };
  assert.equal(error.style.display, 'none');
  type('/media/tv|/data/tv\n\\\\nas\\tv|/tv\nC:/TV|/tv');
  assert.equal(error.style.display, 'none', 'Unix, UNC and drive paths are fine');
  assert.equal(area.hasAttribute('aria-invalid'), false);
  type('/media/tv');
  assert.match(error.textContent, /Line 1 \(\/media\/tv\): put exactly one \|/);
  assert.equal(area.getAttribute('aria-invalid'), 'true');
  type('/a|/b|/c');
  assert.match(error.textContent, /exactly one \|/);
  type('/a|');
  assert.match(error.textContent, /both paths are needed/);
  type('media/tv|/data/tv');
  assert.match(error.textContent, /both paths must be absolute/);
  type('/ok|/fine\n/media/../etc|/data');
  assert.match(error.textContent, /^Line 2 \(\/media\/\.\.\/etc\|\/data\): a path may not contain "\.\."\.$/);
  // Saved as written (the server ignores the bad line); the administrator is told which line.
  const sent = await h.save();
  assert.equal(JSON.parse(sent.SonarrInstances)[0].PathMappings, '/ok|/fine\n/media/../etc|/data');
  const shown = h.dialogs();
  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, '⚠ Check your Sonarr/Radarr instances');
  assert.match(shown[0].message, /Sonarr instance "TV", Path Mappings: Line 2 .* ignore that line until it is fixed\./);
  // The message is text, never markup.
  type('<img src=x onerror=alert(1)>|/x');
  assert.equal(error.querySelector('img'), null);
});

test('regression R1-10: Path Mappings flag every line the server\'s parse drops, "." segments included, before saving', async t => {
  const h = await bootPage(t, { SonarrInstances: JSON.stringify([instance()]) });
  const card = h.document.querySelector('#sonarrInstancesList .arr-instance-card');
  const area = card.querySelector('.arr-instance-pathmappings');
  const error = card.querySelector('.arr-instance-pathmappings-error');
  const type = value => { area.value = value; area.dispatchEvent(new h.window.Event('input', { bubbles: true })); };
  // Kept by ArrPathMapping.Parse: dot-prefixed folder names, trailing separators.
  type('/media/.hidden|/data/..tv\n/media/tv/|/data/tv/\nD:\\Media\\TV.|/tv');
  assert.equal(error.style.display, 'none', 'names that merely start or end with dots are folders');
  // Dropped by BridgePaths.IsAbsoluteSafe: a "." segment anywhere, a control character inside a path, and a side
  // the server's Trim() leaves non-absolute (U+FEFF is not whitespace to .NET).
  const dropped = ['/mnt/media/./tv|/data/tv', '/media/tv|/data/tv/.', 'D:\\Media\\.\\TV|/tv', '/media/t\tv|/data/tv', '/media/tv|\uFEFF/data/tv'];
  type(dropped.join('\n'));
  const lines = error.textContent.split('\n');
  assert.equal(lines.length, dropped.length, 'one warning per dropped line');
  assert.match(lines[0], /^Line 1 \(\/mnt\/media\/\.\/tv\|\/data\/tv\): a path may not contain "\." as a folder name\.$/);
  assert.match(lines[1], /^Line 2 .*: a path may not contain "\." as a folder name\.$/);
  assert.match(lines[2], /^Line 3 .*: a path may not contain "\." as a folder name\.$/);
  assert.match(lines[3], /^Line 4 .*: a path may not contain control characters such as a tab\.$/);
  assert.match(lines[4], /^Line 5 .*: both paths must be absolute/);
  assert.equal(area.getAttribute('aria-invalid'), 'true');
  // On Save the administrator is told, as for "..".
  type('/mnt/media/./tv|/data/tv');
  await h.save();
  const shown = h.dialogs();
  assert.equal(shown.length, 1);
  assert.match(shown[0].message, /Sonarr instance "TV", Path Mappings: Line 1 \(\/mnt\/media\/\.\/tv\|\/data\/tv\): a path may not contain "\." as a folder name\..* ignore that line until it is fixed\./);
});

test('regression R2-19: Path Mappings accept exactly the absolute paths the server accepts, root-relative backslash paths included', async t => {
  const h = await bootPage(t, { SonarrInstances: JSON.stringify([instance()]) });
  const card = h.document.querySelector('#sonarrInstancesList .arr-instance-card');
  const area = card.querySelector('.arr-instance-pathmappings');
  const error = card.querySelector('.arr-instance-pathmappings-error');
  const type = value => { area.value = value; area.dispatchEvent(new h.window.Event('input', { bubbles: true })); };
  // BridgePaths.IsAbsoluteSafe turns every "\" into "/" before its absolute check, so ArrPathMapping.Parse keeps these.
  type('\\media\\tv|/data/tv\n\\/media/tv|/data/tv\n/data/tv|\\media\\tv\nD:/Media|\\\\nas\\tv');
  assert.equal(error.style.display, 'none', error.textContent);
  assert.equal(area.hasAttribute('aria-invalid'), false);
  await h.save();
  assert.deepEqual(h.dialogs(), [], 'Save does not warn that a kept line is ignored');
  // Still not absolute to the server: a relative path, a bare drive, a drive-relative path.
  for (const bad of ['media\\tv|/data/tv', 'D:|/data/tv', 'D:Media|/data/tv']) {
    type(bad);
    assert.match(error.textContent, /both paths must be absolute/, bad);
  }
});

test('regression R2-20: the Path Mappings docs name every rule the form and the server apply', () => {
  const docs = resolve(jsRoot, '../../docs/arr');
  const settings = readFileSync(join(docs, 'arr-settings.md'), 'utf8');
  const rules = settings.slice(settings.indexOf('??? info "Path mapping rules"'));
  const rulesText = rules.slice(0, rules.indexOf('\n\n'));
  const trouble = readFileSync(join(docs, 'troubleshooting-support.md'), 'utf8').split('\n').find(line => line.includes('**Path Mappings** shows a line in red'));
  for (const [name, text] of [['arr-settings.md', rulesText], ['troubleshooting-support.md', trouble]]) {
    assert.match(text, /`\.`/, `${name}: "." as a folder name`);
    assert.match(text, /`\.\.`/, `${name}: ".." as a folder name`);
    assert.match(text, /control character/, `${name}: control characters`);
  }
  assert.match(rulesText, /`\\media\\tv`/, 'arr-settings.md: a root-relative backslash path is absolute too');
});

/** The Poll Interval controls an administrator can see and edit now (the Requests card's, or a linked copy). */
function reachableIntervals(h) {
  return ['downloadsPollIntervalSeconds', 'downloadsPollIntervalSeconds--mirror']
    .map(id => h.document.getElementById(id))
    .filter(el => el && !el.disabled && !el.closest('.jea-dep-hidden') && !(el.closest('.jea-off') && el.closest('.jea-sub')));
}

test('regression R4-12: the Poll Interval that paces the ring and pickup stays editable with Auto-Refresh or the Requests page off', async t => {
  for (const [name, stored] of [
    ['auto-refresh off, ring on', { DownloadsPagePollingEnabled: false, ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: true, ArrArrivalEnabled: false }],
    ['Requests page off, pickup on', { DownloadsPageEnabled: false, DownloadsPagePollingEnabled: true, ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: false, ArrArrivalEnabled: true }],
  ]) {
    await t.test(name, async st => {
      const h = await bootPage(st, { ...stored, DownloadsPollIntervalSeconds: 300 });
      const shown = reachableIntervals(h);
      assert.equal(shown.length, 1, 'one Poll Interval is shown and editable');
      const field = shown[0];
      assert.equal(field.value, '300', 'it shows the stored value');
      assert.ok(field.closest('fieldset').textContent.includes('Enable Search in the item menu'), 'on the Search & Manage card');
      const desc = h.document.querySelector(`.je-setting-description[data-desc-for="${field.id}"]`).textContent;
      assert.doesNotMatch(desc, /only when auto-refresh/i);
      assert.match(desc, /ring/i);
      assert.match(desc, /pickup|imports/i);
      assert.match(desc, /Sonarr\/Radarr/);
      field.value = '60';
      field.dispatchEvent(new h.window.Event('input', { bubbles: true }));
      field.dispatchEvent(new h.window.Event('change', { bubbles: true }));
      const sent = await h.save();
      assert.equal(sent.DownloadsPollIntervalSeconds, 60, 'and saves what the administrator typed');
    });
  }
});

test('regression R4-12: the Requests card\'s Poll Interval says it also paces the ring and pickup; it hides only when nothing uses it', async t => {
  const h = await bootPage(t, { DownloadsPagePollingEnabled: true, ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: true, ArrArrivalEnabled: true });
  const desc = h.document.querySelector('.je-setting-description[data-desc-for="downloadsPollIntervalSeconds"]').textContent;
  assert.doesNotMatch(desc, /only when auto-refresh/i);
  assert.match(desc, /ring/i);
  assert.match(desc, /Sonarr\/Radarr/);
  assert.ok(reachableIntervals(h).length >= 1);
  // Nothing uses it: Auto-Refresh off, and the ring and pickup off (or Search off).
  for (const stored of [
    { DownloadsPagePollingEnabled: false, ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: false, ArrArrivalEnabled: false },
    { DownloadsPagePollingEnabled: false, ArrSearchEnabled: false, ArrStatusArtworkProgressEnabled: true, ArrArrivalEnabled: true },
  ]) {
    const off = await bootPage(t, stored);
    assert.deepEqual(reachableIntervals(off), [], JSON.stringify(stored));
  }
  // Turning the ring on shows it at once.
  const live = await bootPage(t, { DownloadsPagePollingEnabled: false, ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: false, ArrArrivalEnabled: false });
  const ring = live.document.getElementById('arrStatusArtworkProgressEnabled');
  ring.checked = true;
  ring.dispatchEvent(new live.window.Event('change', { bubbles: true }));
  assert.equal(reachableIntervals(live).length, 1);
});
