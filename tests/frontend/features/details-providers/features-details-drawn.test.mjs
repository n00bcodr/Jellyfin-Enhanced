// What JE adds to an item's page comes with Jellyfin's own content: nothing before Jellyfin has drawn the page, and
// everything that is known by then in the same run of promise callbacks, which the browser finishes before it paints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { deferred, jsonResponse } from '../../helpers/harness.mjs';
import { CHIPS, ITEMS, PARTS, answerTo, detailsPage as setup, everything } from '../../helpers/details-page.mjs';
import { nameless } from '../../helpers/names.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';

test('all that is known about an item is on its page before the browser paints Jellyfin\'s own content, and stays put', async t => {
  const h = setup(t, everything); await settle(); // the page is shown, still empty
  const untouched = h.page.innerHTML;
  assert.equal(h.page.querySelectorAll(`${CHIPS.join()}, ${PARTS.map(part => part[2]).join()}`).length, 0, 'nothing on a page that is not drawn');
  h.draw(); await h.beforePaint();
  assert.notEqual(h.page.innerHTML, untouched);
  for (const selector of [...CHIPS, ...PARTS.map(part => part[2])]) assert.ok(h.page.querySelector(selector), selector);
  assert.match(h.row.textContent, /50%/); assert.match(h.page.querySelector('.streaming-lookup-container').textContent, /Netflix/);
  assert.equal(h.page.querySelectorAll('.tmdb-review-card').length, 2, 'both the users\' reviews and TMDB\'s');
  let later = 0; new h.window.MutationObserver(records => { later += records.length; }).observe(h.page, { childList: true, subtree: true });
  await settle(5000);
  assert.equal(later, 0, 'changes of the page after its first paint');
});
test('every control the parts add to the page has a name', async t => {
  const h = setup(t, everything); await settle(); h.draw(); await settle(5000);
  assert.ok(h.page.querySelector('.elsewhere-settings-button'));
  for (const own of h.page.querySelectorAll('.btnMoreCommands, .selectSource')) own.remove(); // Jellyfin's, bare in this page
  assert.deepEqual(nameless(h.page), []);
});
test('JE\'s links are flat among Jellyfin\'s while the metadata icons are on, and keep the theme\'s pill otherwise', async t => {
  const h = setup(t, everything), root = h.document.documentElement; h.draw(); await settle();
  const flat = () => ['.letterboxd-link', '.arr-link', '.arr-tag-link', '.seerr-link'].filter(link => [...h.document.styleSheets].some(({ cssRules }) =>
    [...cssRules].some(({ selectorText, cssText }) => /padding: 0(px)? !important/.test(cssText) && h.page.querySelector(`.itemExternalLinks > ${link}`).matches(selectorText))));
  assert.deepEqual(flat(), []);
  root.toggleAttribute('data-je-metadata-icons', true); assert.deepEqual(flat(), ['.letterboxd-link', '.arr-link', '.arr-tag-link', '.seerr-link']);
  root.toggleAttribute('data-je-metadata-icons', false); assert.deepEqual(flat(), []);
});
test('a page shown again from Jellyfin\'s cache is complete before it is painted', async t => {
  const h = setup(t, everything); h.draw(); await settle();
  for (const element of h.page.querySelectorAll(`.mediaInfoItem:not(:first-child), ${PARTS.map(part => part[2]).join()}`)) element.remove();
  h.show(); await h.beforePaint();
  for (const selector of [...CHIPS, ...PARTS.map(part => part[2])]) assert.ok(h.page.querySelector(selector), selector);
});
test('the features of an item\'s page listen to what changes only while such a page is open: a library and Home change with every row of cards', async t => {
  const h = setup(t, everything), listening = () => h.waiting().filter(name => !/ (?:views|users)$/.test(name));
  const all = ['arr-links', 'arr-tag-links', 'elsewhere', 'item-details-info', 'letterboxd-links', 'seerr-detail-link'];
  h.draw(); await settle();
  assert.deepEqual(listening(), all);
  for (const other of ['#/movies?topParentId=1', '#/home', '#/details-of-a-plugin']) {
    h.navigate(other); assert.deepEqual(listening(), [], other);
    h.navigate('#/details?id=film'); assert.deepEqual(listening(), all, 'and again on the next one');
  }
});
test('a slow outside service holds nothing else back, and its place is there from the start', async t => {
  const slow = deferred(), outside = path => /\/tmdb\//.test(path);
  // As TMDB has it: with a link, which has the title lower than plain text.
  const linked = path => { const said = answerTo(path); return path.endsWith('/watch/providers') ? { results: { US: { ...said.results.US, link: 'https://www.themoviedb.org/movie/42/watch' } } } : said; };
  const h = setup(t, { ...everything, answer: path => outside(path) ? slow.promise.then(() => linked(path)) : Promise.resolve(answerTo(path)) });
  await settle(2000); h.draw(); await h.beforePaint();
  for (const selector of ['.je-awards-section', '.je-mdblist-ratings-section', '.je-ddd-section', '.arr-link', '.letterboxd-link', '.seerr-link', '.mediaInfoItem-fileSize']) assert.ok(h.page.querySelector(selector), selector);
  const dates = () => [...h.row.querySelectorAll('.mediaInfoItem-releaseDate')].map(chip => `${chip.style.visibility || 'seen'} ${chip.style.minWidth}`.trim());
  assert.deepEqual(dates(), ['hidden 7em', 'hidden 7em'], 'room for a film\'s two dates');
  const panel = h.page.querySelector('.streaming-lookup-container'), reviews = h.page.querySelector('.tmdb-reviews-section');
  assert.equal(panel.firstElementChild.style.visibility, 'hidden', 'the panel\'s place, empty');
  // As high as an answer that names services under any theme, for it is built like one; and nothing of it outlives the answer.
  const build = () => [...new Set([...panel.querySelectorAll('*')].map(part => `${part.localName} ${part.style.padding} ${part.style.margin} ${part.style.display}`))], room = build();
  assert.ok(panel.querySelector('img')); await advance(20); assert.equal(panel.style.minHeight, '', 'no height that is left when a lower answer comes');
  assert.equal(reviews.querySelectorAll('.tmdb-review-card').length, 1, 'the users\' reviews do not wait for TMDB\'s');
  slow.resolve(); await settle();
  assert.equal(h.page.querySelector('.streaming-lookup-container'), panel); assert.notEqual(panel.firstElementChild.style.visibility, 'hidden');
  assert.match(panel.textContent, /Netflix/); assert.equal(panel.children.length, 1);
  assert.deepEqual(build(), room, 'nothing below it moves');
  assert.ok(h.row.querySelector('.je-release-date-digital')); assert.deepEqual(dates(), ['seen', 'hidden 7em'], 'the one it has, and nothing moves up');
  assert.equal(h.page.querySelector('.tmdb-reviews-section'), reviews, 'the same section'); assert.equal(reviews.querySelectorAll('.tmdb-review-card').length, 2);
});
test('ratings and content warnings that take their time have their place too, awards come with their answer; no room stays when there are none', async t => {
  const OUTSIDE = /^\/(awards|mdblist-ratings|ddd)\//, SECTIONS = ['.je-awards-section', '.je-mdblist-ratings-section', '.je-ddd-section'];
  for (const [found, late] of [[true, true], [false, true], [false, false]]) {
    const slow = deferred(), give = path => OUTSIDE.test(path) && !found ? { Found: false, Confirmed: true } : answerTo(path);
    const h = setup(t, { ...everything, answer: path => OUTSIDE.test(path) && late ? slow.promise.then(() => give(path)) : Promise.resolve(give(path)) });
    const parts = () => SECTIONS.map(selector => h.page.querySelector(selector)), look = () => parts().map(part => part && (part.style.visibility || 'seen'));
    const order = () => [...h.page.querySelector('.itemExternalLinks').parentElement.children].map(element => element.className);
    await settle(2000); h.draw(); await h.beforePaint();
    if (!late) { assert.deepEqual(look(), [null, null, null], 'known before the browser paints: no room is left'); continue; }
    assert.deepEqual(look(), [null, 'hidden', 'seen'], 'no blank space for awards'); const before = order().filter(name => found || !/je-ddd|je-mdblist/.test(name));
    await advance(20); slow.resolve(); await settle();
    assert.deepEqual(look(), found ? ['seen', 'seen', 'seen'] : [null, null, null]); assert.deepEqual(order().filter(name => !/je-awards/.test(name)).map(name => name.replace(' je-ddd-waiting', '')), before.map(name => name.replace(' je-ddd-waiting', '')));
  }
});
test('awards that fail or never answer leave no blank space, and those on the page stay while they are asked about again', async t => {
  for (const ends of ['found', 'none', 'error', 'never']) {
    const slow = deferred(), h = setup(t, { ...everything, answer: path => path.startsWith('/awards/') ? slow.promise.then(() => {
      if (ends === 'error') throw new Error('no answer');
      return ends === 'none' ? { Found: false, Confirmed: false } : answerTo(path);
    }) : Promise.resolve(answerTo(path)) });
    const banner = () => h.page.querySelector('.je-awards-section');
    h.draw(); await settle(2000); assert.equal(banner(), null, 'nothing while it is asked');
    if (ends !== 'never') slow.resolve();
    await settle(20_000); assert.equal(!!banner(), ends === 'found', ends);
    if (banner()) assert.ok(banner().previousElementSibling.matches('.tmdb-reviews-section'), 'below the reviews');
  }
  const slow = deferred(); let asked = 0;
  const h = setup(t, { ...everything, answer: path => path.startsWith('/awards/') && asked++ ? slow.promise.then(() => answerTo(path)) : Promise.resolve(answerTo(path)) });
  h.draw(); await settle(); const shown = h.page.querySelector('.je-awards-section'); assert.ok(shown);
  h.show(); await settle(5000); assert.equal(asked, 2); assert.equal(h.page.querySelector('.je-awards-section'), shown);
  slow.resolve(); await settle(); assert.equal(h.page.querySelectorAll('.je-awards-section').length, 1);
});
test('ratings that fail, or that a title does not have, leave no blank space', async t => {
  for (const ends of ['none', 'error']) {
    const slow = deferred(), h = setup(t, { ...everything, answer: path => path.startsWith('/mdblist-ratings/') ? slow.promise.then(() => {
      if (ends === 'error') throw new Error('no answer');
      return { Found: false, Confirmed: false };
    }) : Promise.resolve(answerTo(path)) });
    const row = () => h.page.querySelector('.je-mdblist-ratings-section');
    h.draw(); await settle(2000); assert.equal(row().style.visibility, 'hidden', 'room while it is asked');
    h.show(); await settle(); slow.resolve(); await settle(); assert.equal(row(), null, ends);
  }
});
test('content warnings that take their time show their heading from the start, which says nothing yet, and leave when there are none', async t => {
  // `late`: on a page that is open already as the feature starts, as the first one after JE's start can be.
  for (const late of [false, true]) for (const contentWarningsExpanded of [false, true]) for (const answer of [answerTo('/ddd/'), { Found: false, Confirmed: true }, new Error('no answer')]) {
    const slow = deferred(), h = setup(t, { ...everything, config: { ...everything.config, DoesTheDogDieEnabled: !late }, settings: { ...everything.settings, contentWarningsExpanded },
      answer: path => path.startsWith('/ddd/') ? slow.promise.then(() => { if (answer instanceof Error) throw answer; return answer; }) : Promise.resolve(answerTo(path)) });
    const section = () => h.page.querySelector('.je-ddd-section'), order = () => [...section().parentElement.children].indexOf(section());
    h.draw(); await settle(2000);
    if (late) { assert.equal(section(), null); h.JE.initialized = true; h.change({ config: { DoesTheDogDieEnabled: true } }); await settle(); }
    const waiting = section(), place = order();
    assert.notEqual(waiting.style.visibility, 'hidden', 'an empty space'); assert.match(waiting.querySelector('summary').textContent, /ddd_title|Content Warnings/);
    assert.equal(waiting.open, contentWarningsExpanded);
    assert.equal(waiting.querySelector('.je-ddd-sum, .je-ddd-foot, a[href], .focusable'), null, 'neither "no warnings" nor anything to press'); assert.ok(waiting.hasAttribute('inert'));
    slow.resolve(); await settle(20_000);
    if (!answer.Found) { assert.equal(section(), null); continue; }
    assert.equal(h.page.querySelectorAll('.je-ddd-section').length, 1); assert.equal(order(), place); assert.equal(section().hasAttribute('inert'), false);
    assert.match(section().textContent, /Dog dies/); assert.equal(section().open, contentWarningsExpanded);
  }
});
test('the room for the ratings has a link wherever the answer has one: a link is higher than plain text', async t => {
  const slow = deferred(), Ratings = ['tmdb', 'imdb', 'trakt', 'metacritic', 'master'].map(Source => ({ Source, Score: 72 }));
  const h = setup(t, { ...everything, config: { ...everything.config, MdblistRatingsSources: 'tmdb,imdb,trakt,metacritic,master' },
    answer: path => path.startsWith('/mdblist-ratings/') ? slow.promise.then(() => ({ Found: true, Confirmed: true, Ids: { tmdb: '42', imdb: 'tt1', trakt: '9' }, Ratings })) : Promise.resolve(answerTo(path)) });
  const badges = () => [...h.page.querySelector('.je-mdblist-ratings-section').children].map(badge => badge.localName);
  h.draw(); await settle(2000); const room = badges();
  slow.resolve(); await settle();
  assert.deepEqual(room, ['a', 'a', 'a', 'a', 'span']); assert.deepEqual(badges(), room);
});
test('the room for what has yet to come has no link: on a TV, where Jellyfin has none, Elsewhere took the ratings\' for the title\'s', async t => {
  const slow = deferred(), OUTSIDE = /^\/(awards|mdblist-ratings|ddd)\//, ratings = { Found: true, Confirmed: true, Ids: { tmdb: '42' }, Ratings: [{ Source: 'tmdb', Score: 72 }] };
  const h = setup(t, { ...everything, answer: path => OUTSIDE.test(path) ? slow.promise.then(() => path.startsWith('/mdblist-ratings/') ? ratings : answerTo(path)) : Promise.resolve(answerTo(path)) });
  const panel = () => h.page.querySelector('.streaming-lookup-container'), rooms = () => ['.je-mdblist-ratings-section', '.je-ddd-section'].map(part => h.page.querySelector(part));
  h.draw(); h.page.querySelector('.itemExternalLinks').replaceChildren(); await settle(); h.show(); await settle();
  assert.deepEqual(rooms().map(room => room.style.visibility), ['hidden', '']);
  assert.deepEqual(h.asked.filter(path => /\/(movie|tv)\/0\b/.test(path)), [], 'what is asked about a title nobody has');
  assert.equal(panel(), null, 'no panel about another title');
  assert.deepEqual(rooms().flatMap(room => [...room.querySelectorAll('a[href]')].map(link => link.href)), []);
  slow.resolve(); await settle(); h.show(); await settle();
  assert.equal(h.page.querySelector('.je-mdblist-ratings-section a').href, 'https://www.themoviedb.org/movie/42');
  assert.match(panel().textContent, /Netflix/); assert.ok(h.asked.some(path => path.endsWith('/tmdb/movie/42/watch/providers')));
});
test('an episode\'s parts do not wait for its series when the page\'s one answer names it', async t => {
  const h = setup(t, { ...everything, id: 'episode' }); // the series itself never comes
  h.JE.internals.features.knownAhead = async (itemId, name) => itemId === 'episode' && name === 'seriesTmdb' ? '77' : null;
  h.draw(); await h.beforePaint();
  for (const selector of ['.je-awards-section', '.je-mdblist-ratings-section', '.je-ddd-section', '.tmdb-review-card', '.je-release-date-episode']) assert.ok(h.page.querySelector(selector), selector);
  assert.ok(h.asked.includes('/awards/tv/77')); assert.ok(h.asked.includes('/reviews/tv/77:s1:e2'));
});
test('a rating\'s logo has its width before it has loaded, so that the badges stay where they are', async t => {
  const h = setup(t, everything); h.draw(); await settle();
  const css = h.document.getElementById('je-mdblist-ratings-styles').textContent, folder = new URL('../../../../images/mdblist-logos/', import.meta.url);
  assert.match(css, /aspect-ratio: auto 1;/);
  for (const file of readdirSync(folder)) {
    const png = readFileSync(new URL(file, folder)), ratio = png.readUInt32BE(16) / png.readUInt32BE(20); // the image's own width and height
    const [, width, height] = css.match(new RegExp(`/${file.replace('png', '')}"\\] { aspect-ratio: auto (\\d+) / (\\d+)`)) ?? [0, 1, 1];
    assert.ok(Math.abs(ratio - width / height) < 0.03, `${file} is ${ratio}`);
  }
});
test('reviews that take their time have their place on the page, and a guard set meanwhile empties it', async t => {
  const slow = deferred(), h = setup(t, { ...everything, answer: path => path.startsWith('/reviews/') ? slow.promise.then(() => answerTo(path)) : Promise.resolve(answerTo(path)) });
  h.draw(); await settle(2000);
  const order = () => [...h.page.querySelector('.itemExternalLinks').parentElement.children].map(element => element.className), before = order();
  assert.ok(before.includes('detailSection tmdb-reviews-section')); assert.equal(h.page.querySelector('.tmdb-review-card, .je-review-write-btn'), null);
  slow.resolve(); await settle();
  assert.deepEqual(order(), before); assert.equal(h.page.querySelectorAll('.tmdb-review-card').length, 2);

  const never = setup(t, { ...everything, answer: path => path.startsWith('/reviews/') ? new Promise(() => {}) : Promise.resolve(answerTo(path)) });
  never.draw(); await settle(); assert.ok(never.page.querySelector('.tmdb-reviews-section'));
  never.JE.spoilerBlur = { whenLoaded: async () => {}, isLoadOk: () => true, getUserPrefs: () => ({ HideReviews: true }), isMovieInScope: async () => true };
  never.JE.pluginConfig.SpoilerBlurEnabled = true; never.window.dispatchEvent(new never.window.Event('je:spoiler-state-changed')); await settle();
  assert.equal(never.page.querySelector('.tmdb-reviews-section'), null);
});
test('a page left before Jellyfin drew it gets nothing', async t => {
  const h = setup(t, everything); await settle();
  h.page.classList.add('hide'); h.draw(); await settle();
  assert.equal(h.page.querySelectorAll(`${CHIPS.join()}, .je-awards-section, .streaming-lookup-container`).length, 0);
});
test('the chips ask with their own source and item gates', async t => {
  const stats = h => h.asked.filter(path => path.startsWith('/item-stats/')), tmdb = h => h.asked.filter(path => path.includes('/tmdb/'));
  const open = async options => { const h = setup(t, options); h.draw(); await settle(); return h; };
  assert.deepEqual(stats(await open()), ['/item-stats/user-a/movie?mediaSourceId=src1'], 'one request for both chips');
  const series = await open({ id: 'series' }); assert.deepEqual(stats(series), ['/item-stats/user-a/series']); assert.match(tmdb(series)[0], /\/tmdb\/tv\/7$/);
  const person = await open({ id: 'person' }); assert.equal(person.asked.length, 0);
  assert.equal(tmdb(await open({ config: { TmdbEnabled: false } })).length, 0);
  assert.equal(stats(await open({ settings: {} })).length, 0);
});
test('what Jellyfin draws again in place gets its chips again, without another request', async t => {
  const h = setup(t); h.draw(); await settle(); const asked = h.asked.length;
  h.row.replaceChildren(); h.placeAgain(); await settle();
  assert.ok(h.row.querySelector('.mediaInfoItem-fileSize')); assert.ok(h.row.querySelector('.je-release-date-digital')); assert.equal(h.asked.length, asked);
});

/** People tags' entry points, recording their calls. */
function peopleSpy() { const calls = []; return { calls, prefetch: (...args) => calls.push(['prefetch', ...args]), leave: itemId => calls.push(['leave', itemId]) }; }
test('the cast is asked about once per visit, with the item, and dropped when the page is left', async t => {
  const people = peopleSpy(), h = setup(t, { settings: { peopleTagsEnabled: true }, people });
  await settle(); assert.deepEqual(people.calls, [], 'the page is still empty');
  h.draw(); await settle(); h.placeAgain(); h.show(); await settle();
  assert.deepEqual(people.calls.map(([kind, itemId, item, view, epoch]) => [kind, itemId, item?.Id, view, epoch]), [['prefetch', 'movie', 'movie', h.page, 0]]);
  h.navigate('#/home'); assert.deepEqual(people.calls[1], ['leave', 'movie']);
  const off = peopleSpy(), without = setup(t, { people: off }); without.draw(); await settle(); assert.deepEqual(off.calls, []);
});
test('the audio-language setting still gates real detail-page links', async t => {
  const original = ITEMS.movie; ITEMS.movie = { ...original, Tags: ['English'] }; t.after(() => { ITEMS.movie = original; });
  for (const enabled of [false, true]) {
    const h = setup(t, { settings: { showAudioLanguages: enabled }, config: { AudioLanguageTagSyncEnabled: true, AudioLanguageTagShowAsLinks: true } });
    h.draw(); await settle();
    const links = h.row.querySelectorAll('.mediaInfoItem-audioLanguage .audio-language-link');
    assert.equal(links.length, enabled ? 1 : 0);
    if (enabled) assert.match(links[0].href, /English/);
  }
});
test('the Spoiler Guard button learns the ids of every version of the film', async t => {
  for (const [id, versions] of [['multi', ['a', 'b']], ['movie', ['src1']], ['series', []]]) {
    const calls = [], h = setup(t, { id }); h.JE.spoilerBlur = { addSpoilerBlurButton: (...args) => calls.push(args) };
    h.draw(); await settle();
    assert.deepEqual(calls.map(([itemId, , type, ids]) => [itemId, type, [...ids]]).at(-1), [id, ITEMS[id].Type, versions]);
  }
});
test('a show opened again asks for nothing it was told in the last half hour, and later says what its seasons are on by then', async t => {
  let second = 'Hulu'; const on = name => ({ results: { US: { flatrate: [{ provider_id: name.length, provider_name: name, logo_path: `/${name}.png` }] } } }), asked = [];
  const h = setup(t, { id: 'series' }), panel = () => h.page.querySelector('.streaming-lookup-container');
  h.window.fetch = async url => {
    const path = String(url).replace(/^.*?JellyfinEnhanced/, ''), season = /\/season\/(\d)\//.exec(path)?.[1];
    if (!path.startsWith('/tmdb/')) return path.startsWith('/cdn/') ? new Response('US\tUnited States') : jsonResponse(path.includes('/Seasons') ? { Items: [{ IndexNumber: 1 }, { IndexNumber: 2 }] } : answerTo(path));
    asked.push(path);
    return jsonResponse(path === '/tmdb/tv/7' ? { seasons: [{ season_number: 1 }, { season_number: 2 }] } : on(season === '2' ? second : 'Netflix'));
  };
  // The real ones: what is kept, and for how long, is theirs.
  delete h.JE.session; delete h.JE.core.api;
  for (const file of ['core/session.js', 'core/api-client.js', 'elsewhere/elsewhere.js']) h.load(file);
  Object.assign(h.JE.pluginConfig, PARTS[0][3]); h.JE.initializeElsewhereScript();
  const visit = async () => {
    // Jellyfin draws the page anew each time.
    h.navigate('#/home'); panel()?.remove(); h.page.querySelector('.itemMiscInfo-primary').replaceChildren();
    h.navigate('#/details?id=series'); h.draw(); h.page.querySelector('.itemExternalLinks a').href = 'https://www.themoviedb.org/tv/7'; h.show(); await settle(3000);
    return [...panel().querySelectorAll('img')].map(logo => logo.alt);
  };
  const all = ['/tmdb/tv/7', '/tmdb/tv/7/season/1/watch/providers', '/tmdb/tv/7/season/2/watch/providers', '/tmdb/tv/7/watch/providers'];
  assert.deepEqual(await visit(), ['Netflix', 'Hulu']); assert.deepEqual(asked.splice(0).sort(), all);
  second = 'Disney Plus'; await advance(20 * 60_000);
  assert.deepEqual(await visit(), ['Netflix', 'Hulu']); assert.deepEqual(asked, []);
  await advance(12 * 3600_000);
  assert.deepEqual(await visit(), ['Netflix', 'Disney Plus']); assert.deepEqual(asked.sort(), all);
});
