// je-test: with admin-cfg-2
// The admin settings of download progress and arrival pickup on the real configuration page (client/src/admin/config,
// client/html/admin-config): the two switches on the Search & Manage card (ArrStatusArtworkProgressEnabled,
// ArrArrivalEnabled), which an older configuration without them reads as on, and the Path Mappings textarea on each
// Sonarr/Radarr instance card (PathMappings, "jellyfin_path|arr_path" per line), with its validation, loaded and saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { shareConfigPage, change } from '../../helpers/config-page.mjs';
import { repo } from '../../helpers/admin-config-page.mjs';

const openPage = shareConfigPage();

const DEFAULTS = JSON.parse(readFileSync(resolve(repo, 'docs/advanced/config-flag-groups.json'), 'utf8')).defaults;

/** The configuration page over a server holding `stored` (on top of the stock defaults, minus `drop`). */
async function bootPage(t, stored = {}, drop = []) {
  const saved = { ...DEFAULTS, ...stored };
  for (const key of drop) delete saved[key];
  const h = await openPage(t, saved, { alerts: 'shown' });
  // The page's own dialogs (the engine's alert replaces Dashboard.alert).
  const dialogs = () => [...h.document.querySelectorAll('.jea-dialog')].map(d => ({ title: d.querySelector('.jea-dialog-title').textContent, message: d.querySelector('.jea-dialog-body').textContent }));
  return { ...h, dialogs };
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
  change(h.window, cards[1].querySelector('.arr-instance-pathmappings'), '  /media/anime | /data/anime \n\n/mnt/a|/b  ');
  const sent = await h.save();
  const sonarr = JSON.parse(sent.SonarrInstances);
  assert.equal(sonarr[0].PathMappings, '/media/tv|/data/tv');
  assert.equal(sonarr[1].PathMappings, '/media/anime | /data/anime\n/mnt/a|/b');
  assert.equal(JSON.parse(sent.RadarrInstances)[0].PathMappings, 'D:\\Movies|/movies');
  assert.deepEqual(h.dialogs(), [], 'valid lines raise nothing');
});

test('an instance stored before Path Mappings existed is saved as it was until it gets one; a cleared one is saved empty', async t => {
  const stored = JSON.stringify([instance(), instance({ Name: 'Anime', Url: 'http://anime:8989' })]);
  const h = await bootPage(t, { SonarrInstances: stored, RadarrInstances: JSON.stringify([instance({ Name: 'Movies', Url: 'http://radarr:7878', PathMappings: '/a|/b' })]) });
  assert.equal((await h.save()).SonarrInstances, stored, 'nothing was edited, so nothing counts as changed');
  change(h.window, h.document.querySelectorAll('#sonarrInstancesList .arr-instance-pathmappings')[1], '/m|/d');
  change(h.window, h.document.querySelector('#radarrInstancesList .arr-instance-pathmappings'), '');
  const sent = await h.save();
  assert.deepEqual(JSON.parse(sent.SonarrInstances).map(i => i.PathMappings), [undefined, '/m|/d']);
  assert.equal(JSON.parse(sent.RadarrInstances)[0].PathMappings, '');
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
  const docs = resolve(repo, 'docs/arr');
  const settings = readFileSync(resolve(docs, 'arr-settings.md'), 'utf8');
  const rules = settings.slice(settings.indexOf('??? info "Path mapping rules"'));
  const rulesText = rules.slice(0, rules.indexOf('\n\n'));
  const trouble = readFileSync(resolve(docs, 'troubleshooting-support.md'), 'utf8').split('\n').find(line => line.includes('**Path Mappings** shows a line in red'));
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

/** The ring and the pickup do nothing without a Sonarr or Radarr. */
const ONE_SONARR = { SonarrInstances: JSON.stringify([instance()]) };

test('regression R4-12: the Poll Interval that paces the ring and pickup stays editable with Auto-Refresh or the Requests page off', async t => {
  for (const [name, stored] of [
    ['auto-refresh off, ring on', { DownloadsPagePollingEnabled: false, ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: true, ArrArrivalEnabled: false }],
    ['Requests page off, pickup on', { DownloadsPageEnabled: false, DownloadsPagePollingEnabled: true, ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: false, ArrArrivalEnabled: true }],
  ]) {
    await t.test(name, async st => {
      const h = await bootPage(st, { ...ONE_SONARR, ...stored, DownloadsPollIntervalSeconds: 300 });
      const field = reachableIntervals(h).find(el => el.id === 'downloadsPollIntervalSeconds--mirror');
      assert.ok(field, 'a Poll Interval is shown and editable there');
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
  const h = await bootPage(t, { ...ONE_SONARR, DownloadsPagePollingEnabled: true, ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: true, ArrArrivalEnabled: true });
  const desc = h.document.querySelector('.je-setting-description[data-desc-for="downloadsPollIntervalSeconds"]').textContent;
  assert.doesNotMatch(desc, /only when auto-refresh/i);
  assert.match(desc, /ring/i);
  assert.match(desc, /Sonarr\/Radarr/);
  assert.ok(reachableIntervals(h).length >= 1);
  // Nothing uses it: the Requests page off (its answers and its count badges keep to it with Auto-Refresh off too), and the ring and pickup off (or Search off).
  for (const stored of [
    { DownloadsPageEnabled: false, ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: false, ArrArrivalEnabled: false },
    { DownloadsPageEnabled: false, ArrSearchEnabled: false, ArrStatusArtworkProgressEnabled: true, ArrArrivalEnabled: true },
  ]) {
    const off = await bootPage(t, { ...ONE_SONARR, ...stored });
    assert.deepEqual(reachableIntervals(off), [], JSON.stringify(stored));
  }
  // Turning the ring on shows it at once.
  const live = await bootPage(t, { ...ONE_SONARR, DownloadsPageEnabled: false, ArrSearchEnabled: true, ArrStatusArtworkProgressEnabled: false, ArrArrivalEnabled: false });
  const ring = live.document.getElementById('arrStatusArtworkProgressEnabled');
  ring.checked = true;
  ring.dispatchEvent(new live.window.Event('change', { bubbles: true }));
  assert.equal(reachableIntervals(live).length, 1);
});
