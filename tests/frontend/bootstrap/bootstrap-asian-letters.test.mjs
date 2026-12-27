import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, jsRoot } from '../helpers/harness.mjs';
import { advance, settle } from '../helpers/runtime/clock.mjs';

// Jellyfin loads a small font sheet in place of its own, without the rules for Chinese, Japanese and Korean, and an empty font stands in for them
// (tests/backend/Features/Platform/WebFontSheetTests.cs). The browser loads that one when it draws such a letter, and then a script that the server
// writes into the page brings Jellyfin's own sheet. For signs (→ ★ ✓) stands another one in: for it a small sheet with their rules comes.
// What the browsers do is in tests/browser/asian-letters.spec.cjs.
const SCRIPT = /Script = """\s*([^]*?)"""/.exec(readFileSync(resolve(jsRoot, '../Features/Platform/Services/WebFontScript.cs'), 'utf8'))[1];
const NAME = '73560.49e7c92878ed0bb4fad6.css', SLIM = `${NAME}?je-slim`, SIGNS = `${NAME}?je-signs`;
const FAMILIES = ['Noto Sans Asian', ...['HK', 'JP', 'KR', 'SC', 'TC'].map(name => `Noto Sans ${name}`)];

/** A page whose web client starts behind the script. `says`: the name the server has given it. `now()`: what the server sends for the page itself later on. */
async function page(t, { says = NAME, languages = ['en-US', 'de'], quoted = false, silent = false, bundler = true, named = true, now = () => { throw new TypeError('Failed to fetch'); } } = {}) {
  const wanted = {};
  const face = family => ({ family: quoted ? `"${family}"` : family, loaded: new Promise((resolve, reject) => { wanted[family] = { resolve, reject }; }) });
  const fonts = ['JE Material Symbols Rounded'].map(face);
  const boot = createHarness({ html: `<script fonts="${says}"></script>`, fetch: async address => { assert.equal(address, ''); return new Response(now()); } });
  t.after(() => boot.close());
  const { window } = boot, { head } = window.document;
  const set = Object.assign(new window.EventTarget(), { forEach: run => fonts.forEach(run) });
  if (!silent) Object.defineProperty(window.document, 'fonts', { value: set });
  Object.defineProperty(window.navigator, 'languages', { value: languages });
  head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="first.css">');
  window.eval(SCRIPT);
  // As webpack has it: what waits is handed its parts, and the address is made when the sheet is asked for.
  const modules = named ? { miniCssF: part => ({ 73560: NAME, 25348: '25348.d6cb8e34ec01da6d8bf7.css' })[part] } : {};
  if (bundler) for (const [, , use] of window.webpackChunk ?? []) use(modules);
  await settle();
  const sheets = () => [...head.querySelectorAll('link[rel=stylesheet]')];
  const addresses = () => sheets().map(sheet => sheet.href.replace(/^http:\/\/[^/]*\/(web\/)?/, ''));
  /** The browser is done with a sheet: with this many rules in it, or with an error. */
  const answer = async (sheet, rules) => {
    Object.defineProperty(sheet, 'sheet', { configurable: true, value: rules === undefined ? null : { cssRules: { length: rules } } });
    sheet.dispatchEvent(new boot.window.Event(rules === undefined ? 'error' : 'load'));
    await settle(0);
  };
  const asked = modules.miniCssF?.('73560') ?? NAME;
  head.insertAdjacentHTML('beforeend', `<link rel="stylesheet" type="text/css" href="${asked}">`);
  const [, jellyfins] = sheets();
  head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="somebodys-own.css">');
  fonts.push(...['Noto Sans', 'JE Signs', ...FAMILIES].map(face));
  /** Jellyfin's own, as often as it is there. */
  const whole = () => sheets().filter(sheet => sheet.getAttribute('href').endsWith(NAME));
  return {
    asked, modules, wanted, addresses, whole, answer, sheets,
    /** The small sheet has come. */
    arrives: () => answer(jellyfins, 24),
    /** Webpack takes a sheet away that did not come. */
    async fails() { jellyfins.addEventListener('error', () => jellyfins.remove()); await answer(jellyfins); },
    answers: rules => answer(whole().at(-1), rules),
    /** The browser has other objects for the same fonts. */
    renew() { fonts.splice(0, Infinity, ...fonts.map(old => face(old.family.replaceAll('"', '')))); },
    async says(event) { set.dispatchEvent(new boot.window.Event(event)); await settle(); },
  };
}

/** A page in which the first Japanese letter has just been drawn. */
async function drawn(t, options) {
  const p = await page(t, options);
  await p.arrives();
  p.wanted['Noto Sans Asian'].resolve();
  await settle();
  return p;
}

for (const family of FAMILIES) test(`Jellyfin loads the small sheet, and the first letter of ${family} brings its own once, in front of what a person or a theme has set`, async t => {
  const { wanted, addresses, arrives, answers } = await page(t, { quoted: family.endsWith('JP') });
  await arrives();
  wanted['Noto Sans'].resolve();
  await settle();
  assert.deepEqual(addresses(), ['first.css', SLIM, 'somebodys-own.css'], 'other letters do not');
  wanted[family].resolve();
  await settle();
  for (const other of FAMILIES) wanted[other].resolve();
  await answers(1102);
  await advance(60_000);
  assert.deepEqual(addresses(), ['first.css', SLIM, NAME, 'somebodys-own.css']);
});

/** A page in which the first arrow has just been drawn: the sheet that came for it. */
async function signDrawn(t, options) {
  const p = await page(t, options);
  await p.arrives();
  p.wanted['JE Signs'].resolve();
  await settle();
  return { ...p, signs: p.sheets().find(sheet => sheet.getAttribute('href').endsWith(SIGNS)) };
}

test('the first arrow or star brings the rules of the signs once, and not Jellyfin\'s own sheet', async t => {
  const { addresses, answer, signs, renew, says, wanted } = await signDrawn(t, { quoted: true });
  assert.deepEqual(addresses(), ['first.css', SLIM, 'somebodys-own.css', SIGNS]);
  await answer(signs, 60);
  renew();
  await says('loading');
  wanted['JE Signs'].resolve();
  await says('loadingdone');
  await advance(60_000);
  assert.deepEqual(addresses(), ['first.css', SLIM, 'somebodys-own.css', SIGNS]);
});

test('a Japanese letter after an arrow brings Jellyfin\'s own sheet, and an arrow after it nothing more', async t => {
  const { addresses, answer, signs, wanted } = await signDrawn(t);
  await answer(signs, 60);
  wanted['Noto Sans Asian'].resolve();
  await settle();
  assert.deepEqual(addresses(), ['first.css', SLIM, NAME, 'somebodys-own.css', SIGNS]);
  const other = await drawn(t);
  other.wanted['JE Signs'].resolve();
  await settle();
  assert.deepEqual(other.addresses(), ['first.css', SLIM, NAME, 'somebodys-own.css']);
});

for (const [what, rules] of [['do not come', undefined], ['are a web page of a proxy', 0]]) test(`when the rules of the signs ${what}, Jellyfin's own sheet comes`, async t => {
  const { answer, signs, whole } = await signDrawn(t);
  await answer(signs, rules);
  assert.equal(whole().length, 1);
});

test('the web client\'s other sheets stay as they are', async t => {
  assert.equal((await page(t)).modules.miniCssF('25348'), '25348.d6cb8e34ec01da6d8bf7.css');
});

for (const [who, options] of [
  ['whose server names another one than the page loads', { says: '73560.0000c92878ed0bb4fad6.css' }],
  ['in Japanese', { languages: ['ja'] }],
  ['with Korean among its languages', { languages: ['en-US', 'ko-KR'] }],
  ['with Chinese among its languages', { languages: ['en-US', 'zh-Hant-TW'] }],
  ['that says nothing about its fonts', { silent: true }],
  ['whose web client has no webpack', { bundler: false }],
  ['whose webpack brings sheets another way', { named: false }],
]) test(`a browser ${who} loads Jellyfin's own sheet`, async t => {
  const { asked, wanted, addresses, arrives } = await page(t, options);
  assert.equal(asked, NAME);
  await arrives();
  wanted['Noto Sans JP'].resolve();
  await settle();
  assert.deepEqual(addresses(), ['first.css', NAME, 'somebodys-own.css']);
});

test('where the page may not load the font that stands in, Jellyfin\'s own sheet comes as well', async t => {
  const { wanted, whole, arrives } = await page(t);
  await arrives();
  wanted['Noto Sans Asian'].reject(new Error('NetworkError'));
  await settle();
  assert.equal(whole().length, 1);
});

test('when the small sheet does not come, Jellyfin\'s own does', async t => {
  const { addresses, fails, answers, whole } = await page(t);
  await fails();
  assert.deepEqual(addresses(), ['first.css', NAME, 'somebodys-own.css']);
  await answers();
  await advance(1000);
  assert.equal(whole().length, 1);
  await answers(1102);
  assert.deepEqual(addresses(), ['first.css', NAME, 'somebodys-own.css']);
});

test('when Jellyfin\'s own sheet does not come, or a proxy sends a web page, it is asked for again until it is there', async t => {
  const { whole, answers, addresses } = await drawn(t);
  for (const [rules, wait] of [[undefined, 1000], [0, 2000], [undefined, 4000]]) {
    const [first] = whole();
    await answers(rules);
    await advance(wait / 2);
    assert.equal(whole()[0], first);
    await advance(wait / 2);
    assert.notEqual(whole()[0], first);
    assert.deepEqual(addresses(), ['first.css', SLIM, NAME, 'somebodys-own.css']);
  }
  const [last] = whole();
  await answers(1102);
  await advance(60_000);
  assert.deepEqual(whole(), [last]);
});

test('a server that is away for long is asked again when the page draws with another font', async t => {
  const { whole, answers, says } = await drawn(t);
  const asked = new Set();
  while (!asked.has(whole()[0])) { asked.add(whole()[0]); await answers(); await advance(200_000); }
  assert.equal(asked.size, 8, 'not for ever');
  await says('loading');
  assert.equal(asked.has(whole()[0]), false);
});

const NEW = '73560.0000c92878ed0bb4fad6.css';
for (const [how, away] of [['', false], [', and the server was away for long', true]]) test(`Jellyfin was updated while the page was open${how}: its own sheet comes under the name it has now`, async t => {
  let page = '<title>Bad gateway</title>';
  const { addresses, answer, answers, says, sheets, whole } = await drawn(t, { now: () => page });
  const asked = new Set();
  while (away && !asked.has(whole()[0])) { asked.add(whole()[0]); await answers(); await advance(200_000); }
  page = `<!DOCTYPE html><script fonts="${NEW}">${SCRIPT}</script><script plugin="Jellyfin Enhanced" src="../JellyfinEnhanced/script" defer></script>`;
  if (away) await says('loading');
  await answers();
  await advance(1000);
  assert.deepEqual(addresses(), ['first.css', SLIM, NEW, 'somebodys-own.css']);
  await answer(sheets()[2], 1102);
  await advance(600_000);
  assert.deepEqual(addresses(), ['first.css', SLIM, NEW, 'somebodys-own.css']);
});

test('the browser has made its fonts anew, and a letter is wanted while another font is on its way', async t => {
  const { wanted, whole, renew, arrives, says } = await page(t);
  await arrives();
  const old = wanted['Noto Sans Asian'];
  renew();
  await says('loading');
  assert.equal(whole().length, 0);
  assert.notEqual(old, wanted['Noto Sans Asian']);
  renew();
  wanted['Noto Sans Asian'].resolve();
  await says('loadingdone');
  assert.equal(whole().length, 1);
});
