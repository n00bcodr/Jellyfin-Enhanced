// A page opened while Jellyfin is still starting gets 503 for the plugin's script. The tag (JellyfinEnhanced.cs, AskAgain)
// asks again until the server answers, and the page then starts as any other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, jsRoot } from '../helpers/harness.mjs';

const source = readFileSync(resolve(jsRoot, '../JellyfinEnhanced.cs'), 'utf8');
const askAgain = [...source.slice(source.indexOf('string AskAgain ='), source.indexOf(';\n', source.indexOf('string AskAgain ='))).matchAll(/"(.*)"/g)].map(([, line]) => line).join('');
const wait = ms => new Promise(done => { setTimeout(done, ms); });
const SOURCE = '../JellyfinEnhanced/script?v=1.2.3-build123';

/** A page whose tag the server refuses `refused` times. Browsers run the handler for each; jsdom is told to. */
function page(t, refused) {
  const h = createHarness({ url: 'http://jellyfin.test/web/index.html', html: `<main id="mainAnimatedPage"></main><script plugin="Jellyfin Enhanced" version="1.2.3-build123" dev="false" src="${SOURCE}" onerror="${askAgain}" defer></script>` });
  t.after(() => h.close());
  const asked = [], start = Date.now(), tag = () => h.document.querySelector('script[plugin]');
  const ask = script => {
    asked.push(Math.round((Date.now() - start) / 1000));
    if (asked.length <= refused) new h.window.Function(script.getAttribute('onerror')).call(script);
    else h.load('plugin.js');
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

test('a script that never comes (an ad blocker, a plugin that is gone) is not asked for for ever', async t => {
  const h = page(t, Infinity);
  await wait(3600_000);
  assert.equal(h.asked.length, 21);
  assert.ok(h.asked.at(-1) > 420 && h.asked.at(-1) < 600);
});
