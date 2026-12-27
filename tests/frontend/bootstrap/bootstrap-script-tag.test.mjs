// A page opened while Jellyfin is still starting gets 503 for the plugin's script, or a proxy's own "back soon" with success. The tag
// (JellyfinEnhanced.cs, BuildScriptTag) asks again until the server answers, and the page then starts as any other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, jsRoot } from '../helpers/harness.mjs';

const source = readFileSync(resolve(jsRoot, '../JellyfinEnhanced.cs'), 'utf8');
/** The text of a constant there. */
const constant = name => [...source.slice(source.indexOf(`string ${name} =`), source.indexOf(';\n', source.indexOf(`string ${name} =`))).matchAll(/"(.*)"/g)].map(([, line]) => line).join('');
/** What comes in the script's place with success: to the browser a script that has loaded, or ('nosniff') one that failed. */
const PLACED = { page: '\n<!DOCTYPE html><title>Back soon</title>', nosniff: '<!DOCTYPE html><title>Back soon</title>', text: 'Service is starting (function unavailable)', json: '{"status":"starting","path":"/JellyfinEnhanced/script"}', nothing: '' };
/** What the server sends at that address: the script, the readable one, and what a page of another build gets. */
const SENT = {
  'the script': readFileSync(resolve(jsRoot, '../min/js/plugin.js'), 'utf8'), 'the readable script': readFileSync(resolve(jsRoot, 'plugin.js'), 'utf8'),
  'the script for a page of another build': /Script = """\s*([^]*?)"""/.exec(readFileSync(resolve(jsRoot, '../Features/Platform/Services/OtherBuildScript.cs'), 'utf8'))[1]
};
const wait = ms => new Promise(done => { setTimeout(done, ms); });
const SOURCE = '../JellyfinEnhanced/script?v=1.2.3-build123';
const values = { Name: 'Jellyfin Enhanced', cacheKey: '1.2.3-build123', address: '1.2.3-build123', splash: '', '(devMode ? "true" : "false")': 'false' };
/** The tag as the server writes it. */
const TAG = /return \$"(<script plugin=.*<\/script>)";/.exec(source)[1].replaceAll('\\"', '"').replace(/\{(.+?)\}/g, (_, name) => values[name] ?? constant(name));

/**
 * A page whose tag the server does not answer with the script `refused` times, but with `instead`: a refusal, or one of PLACED, which the browser may
 * have `kept` for the next time. 'unable': a browser that cannot run the script, which comes as `sent`.
 */
function page(t, refused, instead = 'refusal', { kept = false, sent = SENT['the script'] } = {}) {
  const web = () => new Response(PLACED[instead]);
  const asked = [], start = Date.now(), tag = () => h.document.querySelector('script[plugin]');
  let copy = kept;
  const h = createHarness({ url: 'http://jellyfin.test/web/index.html', apiClient: { ajax: async () => { throw new Error('no other answer here'); } }, html: `<main id="mainAnimatedPage"></main>${TAG}`, fetch: async (address, options) => {
    assert.equal(new URL(address, h.document.baseURI).href, tag().src);
    if (options?.cache !== 'reload' && copy) return web();
    if (asked.length >= refused || instead === 'unable') { copy = false; return new Response(sent); }
    return instead in PLACED ? web() : new Response('', { status: 503 });
  } });
  t.after(() => h.close());
  delete h.window.JellyfinEnhanced;
  // Browsers run the handlers of each tag; jsdom is told to.
  const says = (script, what) => {
    script.onerror = new h.window.Function(script.getAttribute('onerror'));
    new h.window.Function(script.getAttribute(`on${what}`) ?? '').call(script);
  };
  const ask = script => {
    asked.push(Math.round((Date.now() - start) / 1000));
    if (copy || asked.length <= refused) says(script, ['refusal', 'nosniff'].includes(instead) ? 'error' : 'load');
    else { h.load('plugin.js'); says(script, 'load'); }
  };
  new h.window.MutationObserver(changes => { for (const { addedNodes } of changes) for (const node of addedNodes) if (node.tagName === 'SCRIPT' && node.hasAttribute('plugin')) ask(node); }).observe(h.document.body, { childList: true });
  ask(tag());
  return Object.assign(h, { asked, tag });
}

test('a refused script is asked for again after a growing pause, with everything its tag says, and starts the plugin', async t => {
  const h = page(t, 3);
  await wait(60_000);
  assert.deepEqual(h.asked, [0, 1, 3, 7]);
  assert.ok(h.window.JellyfinEnhanced?.live);
  assert.equal(h.document.querySelectorAll('script[plugin]').length, 1);
  assert.deepEqual(['version', 'dev', 'src'].map(name => h.tag().getAttribute(name)), ['1.2.3-build123', 'false', SOURCE]);
  assert.equal(h.document.querySelectorAll('script[src*="splashscreen.js"]').length, 0, 'no splash screen over a page that is there already');
});

test('a page given out old gets the tag of the running build, which asks again as well when a proxy answers for it', async t => {
  const h = page(t, 3, 'page');
  h.window.eval(`${SENT['the script for a page of another build']}("1.2.4-build124", true)`);
  await wait(60_000);
  assert.equal(h.tag().getAttribute('version'), '1.2.4-build124');
  assert.ok(h.window.JellyfinEnhanced?.live, `asked after ${h.asked} seconds`);
  assert.equal(h.document.querySelectorAll('script[plugin]').length, 1);
});

test('a script that never comes (an ad blocker, a plugin that is gone) is not asked for for ever', async t => {
  const h = page(t, Infinity);
  await wait(3600_000);
  assert.equal(h.asked.length, 21);
  assert.ok(h.asked.at(-1) > 420 && h.asked.at(-1) < 600);
});

for (const [what, instead, kept] of [
  ['a web page of a proxy', 'page', false], ['a web page of a proxy, kept by the browser,', 'page', true], ['a web page that the browser takes for a failure, and has kept,', 'nosniff', true],
  ['plain text of a proxy', 'text', false], ['JSON of a proxy, kept by the browser,', 'json', true], ['an empty answer of a proxy', 'nothing', false]
])
  test(`${what} comes in place of the script: it is asked for again as after a refusal, and then the plugin starts`, async t => {
    const h = page(t, 3, instead, { kept });
    await wait(60_000);
    assert.deepEqual(h.asked, [0, 1, 3, 7]);
    assert.ok(h.window.JellyfinEnhanced?.live);
    assert.equal(h.document.querySelectorAll('script[plugin]').length, 1);
  });

for (const [what, sent] of Object.entries(SENT)) test(`a browser too old to run ${what} is not made to load it again and again`, async t => {
  const h = page(t, Infinity, 'unable', { sent });
  await wait(3600_000);
  assert.ok(h.asked.length <= 2, `asked ${h.asked.length} times`);
});
