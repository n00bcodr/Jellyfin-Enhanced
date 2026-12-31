// je-test: with admin-bare-2
// Upstream b0a8a963 on the generated configuration page: an icon on every setting the usage report carries (the list
// comes from GET usage/fields), and the page's address keeping the tab and card shown, so a reload or a shared link
// returns there. The page runs as the host runs it (bootGenerated): engine, sections, page script.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootGenerated, settle, sharePage } from '../../helpers/admin-config-page.mjs';
import { linksIn, markdownFiles } from '../../helpers/markdown-links.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';
import { sameElements } from '../../helpers/same-elements.mjs';

const ICON_HREF = '#/configurationpage?name=Jellyfin%20Enhanced&tab=admin&card=usage-statistics';

/** The sections of the Media Tags tab, as its source lists them (features/media-tags/admin/admin-tags.ts). */
const MEDIA_TAGS_TABS = [.../const TABS: readonly TabDef\[\] = \[([\s\S]*?)\n\];/.exec(readFileSync(new URL('../../../../client/src/features/media-tags/admin/admin-tags.ts', import.meta.url), 'utf8'))[1].matchAll(/\bid: '(\w+)'/g)].map(m => m[1]);

const params = window => new URLSearchParams(window.location.hash.split('?')[1] || '');
const labelOf = (document, id) => document.getElementById(id).closest('label') || document.querySelector(`label[for="${id}"]`);
const tabButton = (document, id) => document.querySelector(`.jea-nav .jellyfin-tab-button[data-tab="${id}"]`);
const activeTab = document => document.querySelector('.jellyfin-tab-content.active')?.id ?? null;
/** The card(s) shown alone, by their legend. */
const focusedCards = document => [...document.querySelectorAll('.jellyfin-tab-content.active.jea-focused > fieldset.jea-focus > legend')]
  .map(legend => [...legend.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim());
const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function reporting(names) {
  return request => (/\/JellyfinEnhanced\/usage\/fields$/.test(request.url) ? names : undefined);
}

const shown = sharePage();
/** A page whose list of reported settings, read when it starts, names these. */
const shownWithIcons = sharePage({ ajax: reporting(['ShowWatchProgress', 'IconStyle', 'NotASettingOnThisPage']) });

test('settings the usage report carries get an icon that opens the Usage Statistics card, without changing the setting', async t => {
  const h = await shownWithIcons(t);
  const { document, window } = h;
  const { ajax } = h.started;
  assert.equal([...ajax, ...h.calls.ajax].filter(r => /\/JellyfinEnhanced\/usage\/fields$/.test(r.url)).length, 1, 'the list is read once');
  assert.equal(ajax.find(r => /usage\/fields$/.test(r.url)).type, 'GET');

  const badges = [...document.querySelectorAll('.jea-analytics')];
  sameElements(badges.map(b => b.closest('label')).sort((a, b) => a.compareDocumentPosition(b) & 2 ? 1 : -1),
    [labelOf(document, 'showWatchProgress'), labelOf(document, 'iconStyle')], 'a toggle and a select, each once');
  for (const badge of badges) {
    assert.equal(badge.tagName, 'A');
    assert.equal(badge.getAttribute('href'), ICON_HREF);
    assert.equal(badge.textContent, 'insights');
    assert.equal(badge.getAttribute('title'), 'Shared in Analytics if opted in');
    assert.equal(badge.getAttribute('aria-label'), 'Shared in Analytics if opted in');
  }
  assert.equal(labelOf(document, 'showFileSizes').querySelector('.jea-analytics'), null, 'a setting the report does not carry has none');

  tabButton(document, 'display').click();
  await settle(window);
  const toggle = document.getElementById('showWatchProgress');
  const was = toggle.checked;
  labelOf(document, 'showWatchProgress').querySelector('.jea-analytics').click();
  await settle(window);
  assert.equal(toggle.checked, was, 'the setting beside the icon is not changed');
  assert.equal(activeTab(document), 'admin');
  assert.deepEqual(focusedCards(document), ['Usage Statistics']);
  assert.equal(params(window).get('tab'), 'admin');
  assert.equal(params(window).get('card'), 'usage-statistics');
});

test('no icon, and no error, when the list cannot be read or is not a list', async t => {
  for (const answer of [() => Promise.reject(new Error('offline')), () => ({}), () => null]) {
    const h = bootGenerated({ ajax: request => (/usage\/fields$/.test(request.url) ? answer() : undefined) });
    t.after(h.close);
    await h.ready();
    assert.equal(h.document.querySelectorAll('.jea-analytics').length, 0);
    assert.ok(h.document.querySelector('.jea-layout'), 'the page still starts');
    assert.deepEqual(h.logged.filter(line => /usage|analytics/i.test(line)), []);
  }
});

test('the address names the tab and the card shown, and loses the card when a whole tab is shown', async t => {
  const h = await shown(t);
  const { document, window } = h;

  tabButton(document, 'seerr').click();
  await settle(window);
  assert.equal(params(window).get('name'), 'Jellyfin Enhanced');
  assert.equal(params(window).get('tab'), 'seerr');
  assert.equal(params(window).get('card'), null);
  assert.equal(params(window).get('jeSection'), null);

  const leaves = [...tabButton(document, 'seerr').nextElementSibling.querySelectorAll(':scope > .jea-nav-leaf')];
  assert.ok(leaves.length >= 2);
  leaves[1].click();
  await settle(window);
  assert.deepEqual(focusedCards(document), [leaves[1].textContent.trim()]);
  assert.equal(params(window).get('card'), slug(leaves[1].textContent));
  assert.equal(params(window).get('tab'), 'seerr');

  // A group inside a card: the address names that card.
  const sub = [...document.querySelectorAll('.jea-nav-subtree')].find(s => s.closest('.jea-nav-tree') === tabButton(document, 'seerr').nextElementSibling)
    ?? document.querySelector('.jea-nav-subtree');
  const subButton = sub.closest('.jea-nav-tree').previousElementSibling;
  subButton.click();
  await settle(window);
  sub.querySelector('.jea-nav-leaf').click();
  await settle(window);
  assert.equal(params(window).get('tab'), subButton.dataset.tab);
  assert.equal(params(window).get('card'), slug(sub.previousElementSibling.textContent));

  tabButton(document, 'display').click();
  await settle(window);
  assert.equal(params(window).get('tab'), 'display');
  assert.equal(params(window).get('card'), null);
  assert.deepEqual(focusedCards(document), []);
});

test('an address with a tab and a card opens that card, also when the session kept another tab', async t => {
  for (const session of [{}, { jellyfinEnhancedActiveTab: 'display' }]) {
    const h = bootGenerated({ hash: '#/configurationpage?name=Jellyfin%20Enhanced&tab=admin&card=usage-statistics', session });
    t.after(h.close);
    await h.ready();
    assert.equal(activeTab(h.document), 'admin', JSON.stringify(session));
    assert.deepEqual(focusedCards(h.document), ['Usage Statistics'], JSON.stringify(session));
    assert.equal(params(h.window).get('tab'), 'admin');
    assert.equal(params(h.window).get('card'), 'usage-statistics');
  }
  // A card is looked for on the tab the address names only; that tab opens, marked in the menu.
  const other = bootGenerated({ hash: '#/configurationpage?name=Jellyfin%20Enhanced&tab=seerr&card=usage-statistics' });
  t.after(other.close);
  await other.ready();
  assert.equal(activeTab(other.document), 'seerr');
  sameElements([...other.document.querySelectorAll('.jea-nav .jellyfin-tab-button.active')], [tabButton(other.document, 'seerr')]);
  assert.deepEqual(focusedCards(other.document), []);
});

/** The cards of a tab as an address names them. A tab with one card has no list of them in the menu: opening the tab shows it. */
const cardsOf = (document, tab) => [...document.querySelectorAll(`#${tab} > fieldset > legend`)].map(legend => slug([...legend.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('')));

test('every "Open in Jellyfin" link of the documentation names a tab and a card this page has', async t => {
  const { document } = await shown(t);
  const wrong = [], seen = new Map();
  for (const { file, line, target } of markdownFiles().filter(f => f.startsWith('docs/')).flatMap(linksIn)) {
    const query = /\bopen-in-jellyfin\.md\?([^#]*)/.exec(target)?.[1];
    if (!query) continue;
    if (!seen.has(query)) {
      const link = new URLSearchParams(query), tab = link.get('tab'), card = link.get('card');
      seen.set(query, link.get('jeSection') === 'media-tags' ? !card && (!tab || MEDIA_TAGS_TABS.includes(tab))
        : !link.has('jeSection') && !!tabButton(document, tab) && (!card || cardsOf(document, tab).includes(card)));
    }
    if (!seen.get(query)) wrong.push(`${file}:${line} ${query}`);
  }
  assert.ok(seen.size > 40, `the links are found (${seen.size})`);
  assert.deepEqual(wrong, [], 'a card is named by its title: after a new title the links to it change too');
});

test('a link to a setting opens its tab, not the tab the session kept', async t => {
  const h = bootGenerated({ hash: '#/configurationpage?name=Jellyfin%20Enhanced&jeSection=TMDB_API_KEY', session: { jellyfinEnhancedActiveTab: 'display' } });
  t.after(h.close);
  await h.ready();
  const holder = h.document.getElementById('TMDB_API_KEY').closest('.jellyfin-tab-content').id;
  assert.notEqual(holder, 'display');
  assert.equal(activeTab(h.document), holder);
  assert.equal(params(h.window).get('tab'), holder, 'the address now names the tab shown');
});

// Upstream 5201d47b: the address the page writes spells the page's name as Jellyfin's own links do (%20, not the `+`
// URLSearchParams writes), so it stays the address the dashboard links to and the page compares with.
test('the address the page writes keeps the page name as Jellyfin writes it', async t => {
  const h = await shown(t);
  const { document, window } = h;
  tabButton(document, 'seerr').click();
  await settle(window);
  assert.equal(window.location.hash, '#/configurationpage?name=Jellyfin%20Enhanced&tab=seerr');
  const leaf = tabButton(document, 'seerr').nextElementSibling.querySelector(':scope > .jea-nav-leaf');
  leaf.click();
  await settle(window);
  assert.equal(window.location.hash, `#/configurationpage?name=Jellyfin%20Enhanced&tab=seerr&card=${slug(leaf.textContent)}`);
});

// Upstream 1952fa31: right after a reload the first read of the list can fail before the session is ready, which left
// the page without icons. The page asks once more two seconds later, and only once.
const RETRY_MS = 2000;
const fieldsReads = h => h.calls.ajax.filter(r => /\/JellyfinEnhanced\/usage\/fields$/.test(r.url)).length;

test('a failed read of the list is tried once more, and its answer still draws the icons', async t => {
  const boot = async (...answers) => {
    const h = bootGenerated({ ajax: request => (/usage\/fields$/.test(request.url) ? (answers.shift() ?? (() => Promise.reject(new Error('offline'))))() : undefined) });
    t.after(h.close);
    await h.ready();
    assert.equal(fieldsReads(h), 1, 'one read as the page starts');
    assert.equal(h.document.querySelectorAll('.jea-analytics').length, 0);
    await advance(RETRY_MS - 500);
    assert.equal(fieldsReads(h), 1, 'not asked again right away');
    await advance(600);
    assert.equal(fieldsReads(h), 2, 'the second read');
    await advance(2 * RETRY_MS);
    assert.equal(fieldsReads(h), 2, 'no third read, whatever the second one answers');
    return h;
  };
  const recovers = await boot(() => Promise.reject(new Error('session not ready')), () => ['ShowWatchProgress']);
  sameElements([...recovers.document.querySelectorAll('.jea-analytics')].map(b => b.closest('label')), [labelOf(recovers.document, 'showWatchProgress')]);
  const stays = await boot();
  assert.equal(stays.document.querySelectorAll('.jea-analytics').length, 0);
  assert.deepEqual(stays.logged.filter(line => /usage|analytics/i.test(line)), []);
});

test('the list is kept: a setting whose icon is gone gets it back when its card next changes', async t => {
  const h = await shownWithIcons(t);
  const { document, window } = h;
  const label = labelOf(document, 'showWatchProgress');
  label.querySelector('.jea-analytics').remove();
  const toggle = document.getElementById('showWatchProgress');
  toggle.checked = !toggle.checked;
  toggle.dispatchEvent(new window.Event('change', { bubbles: true }));
  await settle(window);
  assert.equal(label.querySelectorAll('.jea-analytics').length, 1, 'drawn again, once');
});
