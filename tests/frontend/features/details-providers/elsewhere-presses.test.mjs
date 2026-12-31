// Elsewhere answers a press in the press: its settings open with what is known, a choice shows before the server has it, a
// search asks nobody, and a show's page says what the show is on before every season has answered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, plain } from '../../helpers/harness.mjs';
import { settle } from '../../helpers/runtime/clock.mjs';
import { pressEnter } from '../../helpers/window-keys.mjs';

const service = (id, name) => ({ provider_id: id, provider_name: name, logo_path: '/x.png' });
const NETFLIX = service(8, 'Netflix'), HULU = service(15, 'Hulu'), DISNEY = service(337, 'Disney Plus');
const offers = (gb, de = []) => ({ results: { GB: { link: 'https://www.justwatch.com/gb', flatrate: gb }, DE: { link: 'https://www.justwatch.com/de', flatrate: de } } });
const SAVED = { Region: 'GB', Regions: [], Services: [], SeasonProviders: true };
const flush = () => settle(12);

/** A title's page with the panel on it. `answer`: what the plugin's and Jellyfin's addresses say; `stored`: what the server has of the user's choices. */
async function page(t, { series = false, config = {}, answer = async () => offers([NETFLIX], [HULU]), saved = { ...SAVED }, stored = async () => ({ ...SAVED }), save = async () => {}, names = async () => 'GB\tUnited Kingdom\nDE\tGermany\nUS\tUnited States' } = {}) {
  let epoch = 0;
  const asked = [], reads = [], posts = [], toasts = [], frames = [], users = [], events = [];
  const h = createHarness({
    url: 'http://jellyfin.test/web/index.html#!/details?id=one',
    html: `<div id="itemDetailPage"><div class="detailSectionContent"><div class="itemExternalLinks"><a href="https://www.themoviedb.org/${series ? 'tv' : 'movie'}/7">TMDB</a></div></div></div>`,
    apiClient: { ajax: async ({ url }) => { reads.push(url); return stored(); } },
    fetch: async url => new Response(String(url).endsWith('regions.txt') ? await names() : 'Netflix\nHulu'),
    globals: { requestIdleCallback: () => 0, requestAnimationFrame: fn => frames.push(fn) },
    JE: {
      pluginConfig: { ElsewhereEnabled: true, TmdbEnabled: true, DEFAULT_REGION: 'US', ...config }, userConfig: { elsewhere: saved },
      session: { getEpoch: () => epoch, isCurrent: then => then === epoch, onUserChange: (_name, fn) => { users.push(fn); } },
      saveUserSettings: async (_file, document) => { posts.push(plain(document)); await save(); }, toast: words => { toasts.push(words); },
      t: (key, params) => params ? `${key}:${Object.values(params).join(',')}` : key, cdn: { url: (source, file) => `/cdn/${source}/${file}` },
      helpers: { createObserver() {}, onViewPage(fn, options) { if (options?.immediate) fn(); }, getItemCached: async () => series ? { Id: 'one', Type: 'Series', ProviderIds: { Tmdb: '7' } } : null },
      core: { api: { fetch: async url => { const path = String(url).replace(/^.*?(?=\/(?:tmdb|Shows)\/)/, ''); asked.push(path); return answer(path); } } },
    },
  });
  t.after(() => h.close());
  h.window.addEventListener('je:elsewhere-region-changed', () => events.push(h.JE.userConfig.elsewhere.Region));
  h.load('elsewhere/elsewhere.js'); h.JE.initializeElsewhereScript();
  await flush();
  const find = selector => h.document.querySelector(selector), modal = () => find('#streaming-settings-modal');
  return {
    ...h, asked, reads, posts, toasts, events, find, modal,
    panel: () => find('.streaming-lookup-container').textContent,
    // Those somebody sees: the panel's place has some too, until the answer is there.
    logos: () => [...h.document.querySelectorAll('.streaming-lookup-container img')].filter(logo => !logo.closest('[style*="visibility: hidden"]')).map(logo => logo.alt),
    isOpen: () => modal()?.style.display === 'flex' && !!modal().querySelector('#save-settings'),
    open() { find('.elsewhere-settings-button').click(); },
    country: () => modal().querySelector('#region-select').value,
    choose(code) { modal().querySelector('#region-select').value = code; },
    save() { modal().querySelector('#save-settings').click(); },
    async paint() { for (const frame of frames.splice(0)) frame(); await flush(); },
    signIn() { epoch++; for (const fn of users) fn(); },
  };
}

test('the settings open in the press with the choices known here, and nothing on the page is asked for again', async t => {
  const read = deferred(), h = await page(t, { stored: () => read.promise }), before = h.asked.length, panel = h.find('.streaming-lookup-container').firstElementChild;
  h.open();
  assert.ok(h.isOpen(), 'before any answer');
  assert.equal(h.country(), 'GB');
  read.resolve({ ...SAVED }); await flush();
  assert.equal(h.asked.length, before, 'the panel asks again though nothing is different');
  assert.equal(h.find('.streaming-lookup-container').firstElementChild, panel, 'the panel is not drawn anew');
  assert.equal(h.reads.length, 1);
});

test('what another device chose meanwhile goes into the fields nobody touched', async t => {
  const read = deferred(), h = await page(t, { stored: () => read.promise });
  h.open(); h.choose('US');
  read.resolve({ Region: 'DE', Regions: ['GB'], Services: ['Hulu'], SeasonProviders: false, Future: 'kept' }); await flush();
  assert.equal(h.country(), 'US', 'the choice being made stays');
  assert.deepEqual([...h.modal().querySelectorAll('.selected-tag')].map(tag => tag.dataset.value), ['United Kingdom (GB)', 'Hulu']);
  assert.equal(h.find('#season-providers-checkbox').checked, false);
  h.save(); await flush();
  assert.deepEqual(h.posts, [{ Region: 'US', Regions: ['GB'], Services: ['Hulu'], SeasonProviders: false, Future: 'kept' }]);
});

test('a choice is on the page before the server has it', async t => {
  const answer = deferred(), h = await page(t, { save: () => answer.promise }), before = h.asked.length;
  h.open(); await flush(); h.choose('DE'); h.save();
  assert.equal(h.modal().style.display, 'none');
  await flush();
  assert.match(h.panel(), /available_in:Germany/); assert.deepEqual(h.logos(), ['Hulu']);
  assert.equal(h.JE.userConfig.elsewhere.Region, 'GB', 'for everybody else it is what the server has');
  assert.deepEqual(h.events, []);
  answer.resolve(); await flush();
  assert.equal(h.JE.userConfig.elsewhere.Region, 'DE'); assert.deepEqual(h.events, ['DE']);
  assert.equal(h.asked.length, before, 'the answer the panel is drawn from has every country');
});

test('a choice the server refuses goes away again, is said, and is there when the settings open again', async t => {
  let answer = deferred(), stored = { ...SAVED };
  const h = await page(t, { stored: async () => stored, save: async () => { await answer.promise; stored = h.posts.at(-1); } });
  h.open(); await flush(); h.choose('DE'); h.save(); await flush();
  answer.reject(new Error('no')); await flush();
  assert.match(h.panel(), /available_in:United Kingdom/); assert.deepEqual(h.toasts, ['Could not save your choices. Try again.']);
  assert.equal(h.modal().style.display, 'none', 'no window comes up by itself');
  h.open(); await flush();
  assert.equal(h.country(), 'DE');
  answer = deferred(); answer.resolve(); h.save(); await flush();
  assert.equal(h.posts.length, 2); assert.equal(h.posts[1].Region, 'DE'); assert.match(h.panel(), /Germany/);
  h.open(); await flush(); h.choose('US'); h.find('#cancel-settings').click(); h.open(); await flush();
  assert.equal(h.country(), 'DE', 'what was cancelled is gone');
});

test('nothing is saved over settings that could not be read', async t => {
  const h = await page(t, { stored: async () => { throw new Error('offline'); } });
  h.open(); await flush(); assert.ok(h.isOpen());
  h.choose('DE'); h.save(); await flush();
  assert.deepEqual(h.posts, []); assert.equal(h.toasts.length, 1); assert.match(h.panel(), /United Kingdom/);
});

test('choices that did not come with the page\'s start are asked for once: the title says the user\'s country, and the administrator\'s until then', async t => {
  assert.deepEqual((await page(t)).reads, [], 'they came: nobody is asked');
  for (const missing of [{}, null]) {
    const slow = deferred(), h = await page(t, { saved: missing, stored: () => slow.promise });
    assert.match(h.panel(), /United States/); assert.equal(h.reads.length, 1);
    slow.resolve({ ...SAVED }); await flush();
    assert.match(h.panel(), /United Kingdom/); assert.deepEqual(h.events, ['GB'], 'who else goes by the country hears of it');
    h.open(); await flush(); assert.equal(h.country(), 'GB');
  }
  // Damaged for good, or somebody else is there by now.
  const refused = await page(t, { saved: null, stored: async () => { throw new Error('unreadable'); } });
  assert.match(refused.panel(), /United States/); assert.equal(refused.reads.length, 1);
  const late = deferred(), left = await page(t, { saved: null, stored: () => late.promise });
  left.JE.userConfig = { elsewhere: { ...SAVED, Region: 'DE' } }; left.signIn(); late.resolve({ ...SAVED }); await flush();
  assert.equal(left.JE.userConfig.elsewhere.Region, 'DE');
});

test('a second choice made while the first is being saved is saved on top of it', async t => {
  const first = deferred(), stored = { ...SAVED };
  let turn = 0;
  const h = await page(t, { stored: async () => ({ ...stored }), save: async () => { if (turn++ === 0) await first.promise; Object.assign(stored, h.posts.at(-1)); } });
  h.open(); await flush(); h.choose('DE'); h.save(); await flush();
  h.open(); await flush();
  assert.equal(h.country(), 'DE', 'the form has the choice that is on its way');
  h.find('#season-providers-checkbox').checked = false; h.save(); await flush();
  assert.equal(h.posts.length, 1);
  first.resolve(); await flush();
  assert.deepEqual(h.posts[1], { ...SAVED, Region: 'DE', SeasonProviders: false });
});

test('the old country chosen again while the new one is being saved is saved, also when the server\'s answer comes in between', async t => {
  const first = deferred(), read = deferred(), stored = { ...SAVED };
  let turn = 0, reads = 0;
  const h = await page(t, { stored: async () => { if (++reads === 2) await read.promise; return { ...stored }; }, save: async () => { if (turn++ === 0) await first.promise; Object.assign(stored, h.posts.at(-1)); } });
  h.open(); await flush(); h.choose('DE'); h.save(); await flush();
  h.open(); assert.equal(h.country(), 'DE'); h.choose('GB');
  first.resolve(); await flush(); read.resolve(); await flush();
  assert.equal(h.country(), 'GB', 'what was chosen here stays');
  h.save(); await flush();
  assert.deepEqual([h.posts.map(post => post.Region), h.JE.userConfig.elsewhere.Region], [['DE', 'GB'], 'GB']);
});

test('settings read before a save had ended, and told after it, do not bring the old country back', async t => {
  const first = deferred(), read = deferred(), stored = { ...SAVED };
  let reads = 0;
  const h = await page(t, { stored: async () => { const then = { ...stored }; if (++reads === 2) await read.promise; return then; }, save: async () => { await first.promise; Object.assign(stored, h.posts.at(-1)); } });
  h.open(); await flush(); h.choose('DE'); h.save(); await flush();
  h.open(); first.resolve(); await flush(); read.resolve(); await flush();
  assert.deepEqual([h.country(), h.JE.userConfig.elsewhere.Region], ['DE', 'DE']); assert.match(h.panel(), /Germany/);
});

test('a first choice the server refuses is not spoken of when a second one follows it', async t => {
  const first = deferred(), stored = { ...SAVED };
  let turn = 0;
  const h = await page(t, { stored: async () => ({ ...stored }), save: async () => { if (turn++ === 0) await first.promise; Object.assign(stored, h.posts.at(-1)); } });
  h.open(); await flush(); h.choose('DE'); h.save(); await flush();
  h.open(); await flush(); h.choose('US'); h.save(); await flush();
  first.reject(new Error('no')); await flush();
  assert.deepEqual([h.posts.map(post => post.Region), h.toasts], [['DE', 'US'], []]);
  h.open(); await flush();
  assert.equal(h.country(), 'US');
});

test('a choice of the user before is neither saved nor spoken of once somebody else has signed in', async t => {
  const read = deferred(), h = await page(t, { stored: () => read.promise });
  h.open(); h.choose('DE'); h.save();
  h.signIn(); h.JE.userConfig.elsewhere = { ...SAVED };
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded'));
  read.resolve({ ...SAVED }); await flush();
  assert.deepEqual(h.posts, []); assert.deepEqual(h.toasts, []); assert.match(h.panel(), /United Kingdom/);
});

test('a search shows the other countries in the press and asks nobody', async t => {
  const h = await page(t, { saved: { ...SAVED, Regions: ['DE', 'US'] } }), before = h.asked.length;
  h.find('.elsewhere-search-button').click();
  assert.match(h.find('#streaming-result-container').textContent, /not_available_in_regions:United States.*available_in_region:Germany/);
  assert.equal(h.asked.length, before);
});

test('a result that is closed leaves the focus on the next one, and the last one on the button of the search', async t => {
  const h = await page(t, { saved: { ...SAVED, Regions: ['GB', 'DE', 'US'] } }), closes = () => [...h.document.querySelectorAll('#streaming-result-container button')];
  h.find('.elsewhere-search-button').click();
  assert.equal(closes().length, 3);
  for (const [at, next] of [[1, 1], [1, 0], [0, null]]) {
    const button = closes()[at];
    button.focus(); pressEnter(h); pressEnter(h, true);
    assert.equal(button.isConnected, false);
    assert.equal(h.document.activeElement, next === null ? h.find('.elsewhere-search-button') : closes()[next]);
  }
});

const SEASONS = { Items: [{ IndexNumber: 1 }, { IndexNumber: 2 }] };
const show = (seasons, whole = [NETFLIX, DISNEY]) => path => {
  const season = /\/season\/(\d+)\//.exec(path)?.[1];
  if (season) return seasons(season);
  if (path.includes('/Seasons')) return SEASONS;
  return path.endsWith('/watch/providers') ? offers(whole) : { seasons: [{ season_number: 1 }, { season_number: 2 }] };
};
test('a show\'s page says what the show is on while its seasons are asked about, then where they differ', async t => {
  const slow = deferred(), h = await page(t, { series: true, answer: async path => show(async season => { await slow.promise; return offers(season === '1' ? [NETFLIX] : [DISNEY]); })(path) });
  assert.deepEqual(h.logos(), [], 'an answer that comes before the browser draws is shown in one go');
  await h.paint();
  assert.deepEqual(h.logos(), ['Netflix', 'Disney Plus']); assert.doesNotMatch(h.panel(), /season/);
  h.find('.elsewhere-search-button').click(); h.find('.streaming-lookup-container a').focus();
  slow.resolve(); await flush();
  assert.equal(h.document.activeElement, h.find('.streaming-lookup-container a'), 'a remote stays on the link');
  assert.match(h.panel(), /season_label:1Netflix.*season_label:2Disney Plus/);
  assert.ok(h.find('#streaming-result-container').childElementCount, 'what was searched for meanwhile stays');
  assert.equal(new Set(h.asked).size, h.asked.length, `asked twice: ${h.asked}`);
});

for (const [name, selector] of [['link', 'a'], ['close button', 'button']]) {
  test(`a remote on the ${name} of a search result stays there when the seasons turn out to differ`, async t => {
    const slow = deferred(), h = await page(t, { series: true, answer: async path => show(async season => { await slow.promise; return offers(season === '1' ? [NETFLIX] : [DISNEY]); })(path) });
    await h.paint();
    h.find('.elsewhere-search-button').click();
    const control = h.find(`#streaming-result-container ${selector}`), before = h.find('.streaming-lookup-container').firstElementChild;
    control.focus(); slow.resolve(); await flush();
    assert.notEqual(h.find('.streaming-lookup-container').firstElementChild, before, 'the panel is drawn anew');
    assert.equal(h.document.activeElement, control);
  });
}

for (const differ of [true, false]) {
  test(`the countries' names that come while the seasons are asked about leave what was searched for, and the focus on it, when the seasons ${differ ? 'differ' : 'are all the same'}`, async t => {
    const slow = deferred(), names = deferred();
    const h = await page(t, { series: true, names: () => names.promise, answer: async path => show(async season => { await slow.promise; return offers(!differ ? [NETFLIX, DISNEY] : season === '1' ? [NETFLIX] : [DISNEY]); })(path) });
    await h.paint();
    h.find('.elsewhere-search-button').click();
    const close = h.find('#streaming-result-container button');
    close.focus();
    names.resolve('GB\tBritain\nDE\tGermany'); await flush();
    slow.resolve(); await flush();
    assert.match(h.panel(), /Britain/, 'drawn anew with the name');
    assert.equal(h.document.activeElement, close);
  });
}

test('other choices bring nothing back of what was searched for before them, also when the names come right after', async t => {
  const slow = deferred(), names = deferred();
  const h = await page(t, { series: true, names: () => names.promise, answer: async path => show(async () => { await slow.promise; return offers([NETFLIX]); })(path) });
  await h.paint();
  h.find('.elsewhere-search-button').click();
  assert.ok(h.find('#streaming-result-container').childElementCount);
  h.JE.userConfig.elsewhere = { ...SAVED, Region: 'DE' };
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded'));
  names.resolve('GB\tBritain\nDE\tDeutschland'); await flush();
  slow.resolve(); await flush();
  assert.match(h.panel(), /Deutschland/); assert.equal(h.find('#streaming-result-container').childElementCount, 0);
});

test('a show whose seasons are all on the same services is drawn once', async t => {
  const slow = deferred(), h = await page(t, { series: true, answer: async path => show(async () => { await slow.promise; return offers([NETFLIX, DISNEY]); })(path) });
  await h.paint();
  const panel = h.find('.streaming-lookup-container').firstElementChild;
  slow.resolve(); await flush();
  assert.equal(h.find('.streaming-lookup-container').firstElementChild, panel);
});

test('a show the seasons of which cannot be asked about says what the show is on', async t => {
  const h = await page(t, { series: true, answer: async path => show(() => Promise.reject(new Error('HTTP 503')))(path) });
  await h.paint();
  assert.deepEqual(h.logos(), ['Netflix', 'Disney Plus']);
});

test('the lists of the seasons do not wait for the answer about the show', async t => {
  const slow = deferred(), h = await page(t, { series: true, answer: async path => { if (path.endsWith('/tv/7/watch/providers')) await slow.promise; return show(async () => offers([NETFLIX]))(path); } });
  assert.deepEqual(h.asked.map(path => path.replace(/\?.*/, '')).sort(), ['/Shows/one/Seasons', '/tmdb/tv/7', '/tmdb/tv/7/watch/providers']);
  slow.resolve(); await flush();
  assert.equal(h.asked.filter(path => path.includes('/season/')).length, 2);
});

test('beside the administrator\'s own words the buttons show while the pointer or the focus is in the panel', async t => {
  const h = await page(t, { answer: async () => offers([]), config: { ElsewhereCustomBrandingText: 'Only here' } });
  assert.match(h.panel(), /Only here/);
  const box = h.find('.streaming-lookup-container > *'), buttons = ['.elsewhere-search-button', '.elsewhere-settings-button'].map(h.find);
  const shown = () => buttons.map(button => button.style.opacity).join(), pointer = type => box.dispatchEvent(new h.window.MouseEvent(type));
  assert.equal(shown(), '0,0');
  pointer('mouseenter'); assert.equal(shown(), '1,1');
  pointer('mouseleave'); assert.equal(shown(), '0,0');
  for (const button of buttons) { button.focus(); assert.equal(shown(), '1,1', button.className); }
  pointer('mouseenter'); pointer('mouseleave'); assert.equal(shown(), '1,1', 'the pointer goes, the focus is still there');
  buttons[1].blur(); assert.equal(shown(), '0,0');
  pointer('mouseenter'); buttons[0].focus(); buttons[0].blur(); assert.equal(shown(), '1,1', 'the focus goes, the pointer is still there');
});

test('suggestions do not open over the other fields once somebody has gone on from the one they typed in', async t => {
  for (const shared of [true, false]) {
    const h = await page(t);
    if (shared) h.JE.helpers.debounce = (fn, ms) => { let timer; return () => { h.window.clearTimeout(timer); timer = h.window.setTimeout(fn, ms); }; };
    h.open(); await flush();
    const field = [...h.modal().querySelectorAll('input[role="combobox"]')].at(-1), isOpen = () => field.getAttribute('aria-expanded');
    const type = text => { field.focus(); field.value = text; field.dispatchEvent(new h.window.Event('input', { bubbles: true })); };
    type('Net'); await settle(30); h.find('#save-settings').focus();
    await settle(1000); assert.equal(isOpen(), 'false', 'left at once');
    type('Net'); await settle(1000); assert.equal(isOpen(), 'true', 'still there');
  }
});

test('suggestions stay closed when Enter or Escape was quicker than the letters typed last', async t => {
  for (const shared of [true, false]) {
    const h = await page(t); h.window.Element.prototype.scrollIntoView = () => {};
    if (shared) h.JE.helpers.debounce = (fn, ms) => { let timer; return () => { h.window.clearTimeout(timer); timer = h.window.setTimeout(fn, ms); }; };
    h.open(); await flush();
    const field = [...h.modal().querySelectorAll('input[role="combobox"]')].at(-1), isOpen = () => field.getAttribute('aria-expanded');
    const type = text => { field.focus(); field.value = text; field.dispatchEvent(new h.window.Event('input', { bubbles: true })); };
    const press = key => field.dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    type('Hu'); await settle(1000); assert.equal(isOpen(), 'true');
    type('Hul'); press('Escape'); assert.equal(isOpen(), 'false');
    await settle(1000); assert.equal(isOpen(), 'false', 'after Escape');
    type('Net'); await settle(1000); assert.equal(isOpen(), 'true', 'typed on, it opens again');
    type('Netf'); press('ArrowDown'); press('Enter');
    assert.deepEqual([field.value, h.modal().querySelectorAll('.selected-tag').length], ['', 1]);
    await settle(1000); assert.equal(isOpen(), 'false', 'after Enter');
  }
});
