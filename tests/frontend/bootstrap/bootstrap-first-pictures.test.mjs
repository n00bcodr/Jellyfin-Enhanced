import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapFixture, USER_A } from '../contracts/fixtures.mjs';
import { BOOT_MODULES, bootLoader, until } from '../helpers/loader-harness.mjs';

// The posters of the first screen have their pictures in the frame that shows them, and JE's own work comes after them
// (client/src/bootstrap/loader/first-pictures.ts, first-view.ts).

const START = 'fake/start.js';
/** jsdom has none. */
class MessageChannel {
  port1 = {};
  port2 = { postMessage: data => { setTimeout(() => this.port1.onmessage({ data }), 0); } };
}
const turns = count => new Promise(resolve => { const next = left => (left ? setTimeout(next, 0, left - 1) : resolve()); next(count); });

/** Home on a device that is never idle, with Jellyfin's markup of a poster; jsdom loads no picture: the test says when one has come. */
function home(t, options = {}) {
  const started = [], asked = [], opened = Date.now();
  const page = bootLoader(t, { url: 'http://jellyfin.test/web/index.html#/home', html: '<main></main>', MessageChannel, manifest: [...BOOT_MODULES, START],
    modules: { [START]: JE => { JE.initializeEnhancedScript = () => { started.push('enhanced'); }; } }, ...options });
  page.window.requestIdleCallback = (run, limit) => { if (limit?.timeout) queueMicrotask(() => run({ didTimeout: true, timeRemaining: () => 0 })); return 1; };
  page.window.Image = class { set src(address) { asked.push({ address, priority: this.fetchPriority, came: () => this.onload(), failed: () => this.onerror() }); } };
  const frame = () => new Promise(resolve => { page.window.requestAnimationFrame(resolve); });
  /** Draws a poster as Jellyfin does; `top` is where it is on the screen of 768 points. */
  const poster = (name, { top = 100, blur = false, begun = false, into = 'main' } = {}) => {
    const card = page.document.createElement('div');
    card.className = 'card';
    card.innerHTML = `<div class="cardScalable"><div class="cardPadder"><span class="cardImageIcon"></span></div><a class="cardImageContainer coveredImage cardContent itemAction lazy${begun ? ' lazy-hidden' : ''}" data-src="${name}"${blur ? ' data-blurhash="LK"' : ''}></a></div>`;
    const picture = card.querySelector('.cardImageContainer');
    picture.getBoundingClientRect = () => ({ left: 10, right: 110, width: 100, top, bottom: top + 150, height: 150 });
    page.document.querySelector(into).append(card);
    return picture;
  };
  const shows = picture => [/url\(["']?([^"')]+)/.exec(picture.style.backgroundImage)?.[1] ?? null, picture.dataset.src ?? null];
  return Object.assign(page, { frame, poster, shows, started, askedFor: asked,
    /** The server has answered, and JE's code is there and waits. In small steps: `until` lets the tests' clock jump past JE's own limits. */
    async bundled() { while (!page.arrivals.length && Date.now() - opened < 1000) await turns(1); await turns(5); } });
}

test('a poster on the first screen has its picture in the frame that shows it, and nothing is left for Jellyfin to load; the others are Jellyfin\'s', async t => {
  const page = home(t);
  await page.bundled();
  const seen = page.poster('/Items/a/Images/Primary'), below = page.poster('/Items/b/Images/Primary', { top: 768 }), above = page.poster('/Items/c/Images/Primary', { top: -150 });
  await page.frame();
  assert.deepEqual(page.shows(seen), ['/Items/a/Images/Primary', null]);
  assert.deepEqual([below, above].map(page.shows), [[null, '/Items/b/Images/Primary'], [null, '/Items/c/Images/Primary']]);
  assert.deepEqual(page.askedFor.map(({ address, priority }) => [address, priority]), [['/Items/a/Images/Primary', 'high']]);
});

test('JE waits for the pictures of the first posters, also of those drawn a little later', async t => {
  const page = home(t);
  await page.bundled();
  page.poster('/a');
  await page.frame();
  page.poster('/b');
  await page.frame();
  await turns(10);
  page.askedFor[0].came();
  await page.frame();
  await turns(10);
  assert.deepEqual(page.askedFor.map(({ address }) => address), ['/a', '/b']);
  assert.deepEqual(page.log, [], 'one of the pictures is still on its way');
  page.askedFor[1].came();
  await page.booted();
  assert.deepEqual([page.log.at(-1), ...page.started], [START, 'enhanced']);
});

test('the TV layout and the older ones draw their pages elsewhere: JE waits there too', async t => {
  const page = home(t, { html: '<div id="reactRoot"><div class="mainAnimatedPages skinBody"></div><div class="skinBody"></div></div>' });
  await page.bundled();
  assert.deepEqual(page.log, []);
  const picture = page.poster('/a', { into: '.mainAnimatedPages' });
  await page.frame();
  assert.deepEqual(page.shows(picture), ['/a', null]);
  page.askedFor[0].came();
  await page.booted();
  assert.equal(page.log.at(-1), START);
});

/** A row of Home as Jellyfin makes it: empty until `answer` brings its cards (jellyfin-web's onDataFetched). */
function row(page, bottom = 0) {
  const element = page.document.createElement('div'), html = items => items.map(name => `<div class="card">${name}</div>`).join('');
  Object.assign(element, { className: 'itemsContainer', fetchData: () => {}, getItemsHtml: html });
  element.getBoundingClientRect = () => ({ bottom, height: element.childElementCount ? 200 : 0 });
  page.document.querySelector('main').append(element);
  return Object.assign(element, { own: () => element.getItemsHtml === html, answer(...items) { element.innerHTML = element.getItemsHtml(items); } });
}

test('JE waits for the other rows of the first screen, also for one that turns out to be empty, not for those below it', async t => {
  const page = home(t);
  await page.bundled();
  const [libraries, resume, next, latest, below] = [200, 0, 0, 900, 0].map(bottom => row(page, bottom));
  libraries.answer('films');
  await page.frame();
  await turns(10);
  resume.answer('a film');
  await page.frame();
  await turns(10);
  latest.answer('a new film');
  await page.frame();
  await turns(10);
  assert.deepEqual(page.log, [], 'one row of the screen has no answer yet');
  next.answer();
  await page.frame();
  await turns(20);
  assert.equal(page.log.at(-1), START);
  assert.deepEqual([libraries, resume, next, latest, below].map(({ own }) => own()), [true, true, true, true, false], 'Jellyfin has its own function back with the answer');
  below.answer('another');
  assert.deepEqual([below.own(), below.textContent], [true, 'another']);
});

test('a row that was answered with nothing before the first poster came does not hold JE up', async t => {
  const page = home(t);
  await page.bundled();
  const [resume, libraries] = [row(page), row(page)];
  await turns(2);
  resume.answer();
  await turns(5);
  libraries.answer('films');
  page.poster('/a');
  await page.frame();
  const drawn = Date.now();
  page.askedFor[0].came();
  await page.booted();
  assert.ok(Date.now() - drawn < 500, `${Date.now() - drawn} ms after the last posters`);
});

test('a row whose answer takes long holds JE up for a fifth of a second after the first posters, and is drawn by Jellyfin when it comes', async t => {
  const page = home(t);
  await page.bundled();
  const next = row(page);
  page.poster('/a');
  await page.frame();
  const drawn = Date.now();
  page.askedFor[0].came();
  await turns(100);
  assert.deepEqual(page.log, []);
  await page.booted();
  assert.ok(Date.now() - drawn < 500, `${Date.now() - drawn} ms after the first posters`);
  next.answer('an episode');
  assert.deepEqual([next.own(), next.textContent], [true, 'an episode']);
});

/** Somebody goes on before the first screen has all its pictures: Jellyfin fetches the next page while Home still stands there. */
async function goesOn(t, address, options, before = () => {}) {
  const page = home(t, { html: '<main><div class="page" id="indexPage"></div></main>', ...options });
  await page.bundled();
  before(page);
  page.poster('/a', { into: '#indexPage' });
  await page.frame();
  await turns(10);
  assert.deepEqual(page.log, []);
  page.window.location.hash = address;
  const opened = Date.now(), view = page.document.createElement('div');
  view.className = 'page';
  page.document.querySelector('main').append(view);
  await turns(30);
  return Object.assign(page, { view, since: () => Date.now() - opened, show(name) { view.append(Object.assign(page.document.createElement('div'), { className: name })); } });
}

for (const [address, content] of [['#/details?id=a', 'itemName'], ['#/movies?topParentId=a', 'card']])
test(`whoever opens ${address} before the first screen is complete: JE starts once that page shows its first ${content}, not while it is built`, async t => {
  const page = await goesOn(t, address);
  page.askedFor[0].came();
  await turns(30);
  assert.deepEqual([page.log, page.started], [[], []], 'nor for the pictures of the page before');
  page.show(content);
  await page.booted();
  assert.deepEqual([page.log.at(-1), page.started], [START, ['enhanced']]);
  assert.ok(page.since() < 900, `${page.since()} ms`);
});

for (const [address, content] of [['#/details?id=a', 'itemName'], ['#/movies?topParentId=a', 'card']])
test(`${address} is not held up by what Home still lacks: the picture of a poster, a row without an answer`, async t => {
  const page = await goesOn(t, address, {}, row);
  page.show(content);
  await page.booted();
  assert.ok(page.since() < 900, `${page.since()} ms`);
});

test('a title that does not come holds JE up for three seconds at most', async t => {
  const page = await goesOn(t, '#/details?id=a');
  await page.booted();
  assert.ok(page.since() >= 2900 && page.since() < 4500, `${page.since()} ms`);
});

test('whoever goes back before the title was there has JE as soon as the posters are complete', async t => {
  const page = await goesOn(t, '#/details?id=a');
  page.window.location.hash = '#/home';
  page.view.remove();
  page.askedFor[0].came();
  await page.booted();
  assert.ok(page.since() < 900, `${page.since()} ms`);
});

test('a page JE knows no first content of is not waited for', async t => {
  const page = await goesOn(t, '#/search');
  assert.equal(page.log.at(-1), START);
  assert.ok(page.since() < 200, `${page.since()} ms`);
});

/** Home waits for its last picture; `press` is what a finger does on a poster. */
async function nearlyComplete(t, options) {
  const page = home(t, { html: '<main><div class="page" id="indexPage"></div></main>', ...options });
  await page.bundled();
  const poster = page.poster('/a', { into: '#indexPage' });
  await page.frame();
  await turns(10);
  assert.deepEqual(page.log, []);
  return Object.assign(page, { press: type => { poster.dispatchEvent(new page.window.Event(type, { bubbles: true })); }, complete() { page.askedFor[0].came(); } });
}

test('a finger on a poster as the first screen becomes complete: JE\'s start waits for what it opens, and for its first content', async t => {
  const page = await nearlyComplete(t);
  page.press('pointerdown');
  page.complete();
  await turns(20);
  assert.deepEqual(page.log, [], 'the finger is down');
  page.press('click');
  await turns(20);
  assert.deepEqual(page.log, [], 'Jellyfin is about to open the title');
  page.window.location.hash = '#/details?id=a';
  await turns(20);
  assert.deepEqual(page.log, [], 'the title is on its way');
  page.document.querySelector('main').append(Object.assign(page.document.createElement('div'), { className: 'itemName' }));
  await page.frame();
  await turns(20);
  assert.deepEqual([page.log.at(-1), page.started], [START, ['enhanced']], 'at once when it stands there');
  await page.booted();
});

test('a finger that comes while JE is starting: the rest waits for the title it opens', async t => {
  let finger = () => {};
  const started = [], page = await nearlyComplete(t, { modules: { [START]: JE => { JE.initializeEnhancedScript = () => { started.push('enhanced'); }; finger(); } } });
  finger = () => { page.press('pointerdown'); page.press('click'); page.window.location.hash = '#/details?id=a'; };
  page.complete();
  await turns(60);
  assert.deepEqual([page.log.at(-1), started], [START, []], 'no feature starts while the title is built');
  page.document.querySelector('main').append(Object.assign(page.document.createElement('div'), { className: 'itemName' }));
  await page.booted();
  assert.deepEqual(started, ['enhanced']);
  page.press('pointerdown');
  await page.navigate('#/home');
  assert.equal(page.plugin.loader.firstView(), null, 'once JE has started nothing waits for a press or a page any more');
});

test('a finger on another title as the first one is there: JE\'s start waits for the title that opens', async t => {
  const page = home(t, { url: 'http://jellyfin.test/web/index.html#/details?id=a' }), main = page.document.querySelector('main');
  const title = () => main.appendChild(Object.assign(page.document.createElement('div'), { className: 'page', innerHTML: '<h1 class="itemName"></h1>' }));
  await page.bundled();
  const first = title(), press = type => { first.dispatchEvent(new page.window.Event(type, { bubbles: true })); };
  press('pointerdown');
  await page.frame();
  press('click');
  page.window.location.hash = '#/details?id=b';
  const opened = Date.now();
  while (Date.now() - opened < 900) await turns(1);
  assert.deepEqual(page.started, [], 'the first title still stands there');
  title();
  await page.booted();
  assert.ok(Date.now() - opened < 1500, `${Date.now() - opened} ms`);
});

const asked = (page, what) => page.hostRequests.filter(path => path.endsWith(what)).length;
for (const [label, options, over, meanwhile = () => {}] of [
  ['the server is away', { ajax: () => { throw new Error('502 Bad Gateway'); }, expectedConsoleErrors: ['Failed to fetch public config', 'Failed to fetch version'] }, page => asked(page, '/public-config') > 1],
  ['somebody else signs in while the server answers', {}, page => asked(page, '/bootstrap') > 1, page => { page.setUser('user-b'); }],
  ['JE cannot start', { modules: { 'enhanced/config.js': JE => { JE.loadSettings = () => { throw new Error('broken'); }; } }, expectedConsoleErrors: ['CRITICAL INITIALIZATION FAILURE'] }, page => page.log.includes('enhanced/config.js')]
]) test(`a start that is given up leaves nothing behind that a press wakes: ${label}`, async t => {
  const page = home(t, options), { document, window } = page, watched = [], { observe } = window.MutationObserver.prototype;
  meanwhile(page);
  await until(() => over(page));
  await new Promise(resolve => { setTimeout(resolve, 5000); });
  window.MutationObserver.prototype.observe = function (...args) { watched.push(args[0].localName); return observe.apply(this, args); };
  document.querySelector('main').dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  assert.deepEqual(watched, []);
});

for (const [label, end] of [['a press that opens nothing', 'click'], ['a finger that only scrolls', 'pointercancel']]) test(`${label} does not hold JE up for long`, async t => {
  const page = await nearlyComplete(t);
  page.press('pointerdown');
  page.press(end);
  page.complete();
  const over = Date.now();
  await page.booted();
  assert.ok(Date.now() - over < (end === 'click' ? 700 : 200), `${Date.now() - over} ms`);
});

test('a picture that does not come holds JE up for a second at most', async t => {
  const page = home(t);
  await page.bundled();
  page.poster('/a');
  await page.frame();
  const drawn = Date.now();
  await page.booted();
  assert.ok(Date.now() - drawn >= 900, 'it was waited for');
  assert.ok(Date.now() - drawn < 2500, 'not as long as for the first poster');
});

test('somebody who goes on scrolling on a slow line, with new posters all the time, has JE after one second', async t => {
  const page = home(t);
  await page.bundled();
  page.poster('/0');
  await page.frame();
  let drawn = 0;
  while (drawn < 40 && !page.started.length) {
    page.poster(`/${++drawn}`);
    await new Promise(resolve => { setTimeout(resolve, 200); });
  }
  assert.ok(drawn >= 4 && drawn <= 7, `${drawn} posters, one every 200 ms, before JE's parts began`);
});

test('a picture that cannot be loaded is left as Jellyfin leaves it, to be tried again when the poster is scrolled back', async t => {
  const page = home(t);
  await page.bundled();
  const picture = page.poster('/a');
  await page.frame();
  assert.deepEqual(page.shows(picture), ['/a', null]);
  page.askedFor[0].failed();
  assert.deepEqual([page.shows(picture), picture.classList.contains('lazy-hidden')], [[null, '/a'], true]);
  await page.booted();
  assert.equal(page.askedFor.length, 1, 'asked for once');
});

test('one that Jellyfin has begun with stays its own, and is waited for', async t => {
  const page = home(t);
  await page.bundled();
  const picture = page.poster('/a', { begun: true });
  await page.frame();
  await turns(10);
  assert.deepEqual([page.shows(picture), page.log], [[null, '/a'], []]);
  page.askedFor[0].came();
  await page.booted();
  assert.deepEqual([page.shows(picture), picture.classList.contains('lazy-hidden')], [[null, '/a'], true], 'only Jellyfin changes it');
});

test('what stands in for a picture goes when it has come, also the blurred one that is made later; not from a poster without its picture', async t => {
  const page = home(t);
  await page.bundled();
  const blurOf = picture => { const blur = page.document.createElement('canvas'); picture.before(blur); return blur; };
  const [early, late, gone] = ['/a', '/b', '/c'].map(name => page.poster(name, { blur: true }));
  await page.frame();
  const first = blurOf(early), icon = picture => picture.parentElement.querySelector('.cardPadder').classList.contains('lazy-hidden-children');
  assert.deepEqual([first.className, icon(early)], ['', false], 'seen until the picture is there');
  for (const { came } of page.askedFor) came();
  gone.dataset.src = '/c'; // Jellyfin has taken the picture of a poster that was scrolled away
  const [second, third] = [blurOf(late), blurOf(gone)];
  await turns(1);
  assert.deepEqual([first, second, third].map(blur => blur.className), ['lazy-hidden', 'lazy-hidden', '']);
  assert.deepEqual([early, late].map(icon), [true, true]);
});

test('no picture is touched before the server has said what this user hides or guards', async t => {
  let answer;
  const page = home(t, { data: () => new Promise(resolve => { answer = resolve; }) });
  const picture = page.poster('/a');
  while (!answer) await turns(1);
  await page.frame();
  await turns(10);
  assert.deepEqual([page.shows(picture), page.askedFor.length], [[null, '/a'], 0]);
  answer(bootstrapFixture({ UserId: USER_A, ComponentScripts: [...BOOT_MODULES, START] }));
  await page.bundled();
  await page.frame();
  assert.equal(page.askedFor.length, 1, 'once the answer is there');
  assert.deepEqual(page.shows(picture), ['/a', null]);
});

const title = { a: { ItemId: 'a' } };
for (const [who, answer] of [
  ['hides a title', { PublicConfig: { HiddenContentEnabled: true }, UserSettings: { HiddenContent: { Items: title } } }],
  ['guards a series', { PublicConfig: { SpoilerBlurEnabled: true }, Prefetched: { SpoilerBlurSeries: { Series: { a: { SeriesId: 'a' } } } } }],
  ['guards titles that could not be read', { PublicConfig: { SpoilerBlurEnabled: true }, Prefetched: { SpoilerBlurSeries: null } }]
]) {
  test(`for a user who ${who} no picture is touched: JE has to have seen a poster before that`, async t => {
    const page = home(t, { data: () => bootstrapFixture({ UserId: USER_A, ComponentScripts: [...BOOT_MODULES, START], ...answer }) });
    await page.bundled();
    const picture = page.poster('/a');
    await page.booted();
    await page.frame();
    await turns(5);
    assert.deepEqual([page.shows(picture), page.askedFor.length], [[null, '/a'], 0]);
  });
}

test('nor for a user who comes while JE is starting: they may guard titles', async t => {
  const page = home(t, { modules: { [START]: JE => { JE.initializeEnhancedScript = () => {}; page.setUser('user-b'); } } });
  await page.bundled();
  page.poster('/a');
  await page.frame();
  page.askedFor[0].came();
  await page.booted();
  const picture = page.poster('/b');
  await page.frame();
  await turns(5);
  assert.deepEqual([page.shows(picture), page.askedFor.length], [[null, '/b'], 1]);
});
