// The title row every JE page shows (features/shared/page-chrome.ts), on its own and on each page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHarness, deferred } from '../helpers/harness.mjs';
import { advance, settle } from '../helpers/runtime/clock.mjs';

const source = createRequire(import.meta.url)('esbuild').buildSync({
  absWorkingDir: fileURLToPath(new URL('../../../', import.meta.url)), bundle: true, write: false, format: 'iife', globalName: 'pageChrome', target: 'es2020', logLevel: 'silent',
  entryPoints: ['client/src/features/shared/page-chrome.ts'],
}).outputFiles[0].text;

/** The module in a document of its own. */
function open(t) {
  const h = createHarness({ html: '<main></main>' });
  t.after(() => h.close());
  h.window.eval(`${source}; window.pageChrome = pageChrome;`);
  return { ...h, chrome: h.window.pageChrome, host: h.document.querySelector('main') };
}

test('the title row shows the icon, the name and the count, all of it as text', t => {
  const { chrome, host, document } = open(t), own = document.createElement('select');
  host.append(chrome.pageHeader({ title: '<img src=x>', icon: '<b>bookmark</b>', count: '<i>3</i>' }, own));
  const title = host.querySelector('h1.je-page-title');
  assert.deepEqual(['.je-page-icon', '.je-page-name', '.je-page-count'].map(part => title.querySelector(part).textContent), ['<b>bookmark</b>', '<img src=x>', '<i>3</i>']);
  assert.equal(title.querySelector('.je-page-icon').getAttribute('aria-hidden'), 'true', 'a screen reader says the name only');
  assert.equal(host.querySelector('img, b, i'), null);
  assert.equal(own.parentElement.className, 'je-page-actions', "the page's own controls are on the right");
  assert.ok(document.getElementById('je-page-chrome-css'));
});

test('a page without a count shows none, and 0 is a count', t => {
  const { chrome } = open(t);
  const count = title => chrome.pageTitle(title).querySelector('.je-page-count')?.textContent;
  assert.deepEqual([count({ title: 'Activity' }), count({ title: 'Hidden', count: 0 })], [undefined, '0']);
  assert.equal(chrome.pageTitle({ title: 'Plain' }).querySelector('.je-page-icon'), null);
});

test('a page whose link shows a logo has the logo in place of the icon', t => {
  const { chrome } = open(t);
  const title = chrome.pageTitle({ title: 'Seerr', image: 'http://jellyfin.test/a.svg?x="1"', icon: 'ignored' }), logo = title.querySelector('img.je-page-icon');
  assert.deepEqual([logo.getAttribute('src'), logo.getAttribute('alt'), title.textContent], ['http://jellyfin.test/a.svg?x="1"', '', 'Seerr']);
});

test('the row as markup is the same row, with the name and the label escaped', t => {
  const { chrome, host } = open(t);
  host.innerHTML = chrome.pageHeaderHtml({ title: '"><script>x</script>', icon: 'download', count: 1 }, chrome.refreshButtonHtml('Re"load', 'data-action="refresh"'));
  assert.equal(host.querySelector('script'), null);
  assert.equal(host.querySelector('.je-page-name').textContent, '"><script>x</script>');
  assert.equal(host.querySelector('.je-page-actions > .je-page-refresh[data-action="refresh"]').getAttribute('aria-label'), 'Re"load');
});

for (const works of [true, false]) test(`Refresh turns and takes no second press while the page is read, and works again after it (${works ? 'read' : 'failed'})`, async t => {
  const { chrome, host } = open(t), reads = [];
  const button = chrome.refreshButton('Refresh', () => { reads.push(deferred()); return reads.at(-1).promise; });
  host.append(button); button.focus(); button.click(); button.click();
  assert.equal(reads.length, 1);
  assert.deepEqual([button.disabled, button.getAttribute('aria-disabled'), button.classList.contains('je-page-refresh-spin')], [false, 'true', true]);
  if (works) reads[0].resolve(); else reads[0].reject(new Error('offline'));
  await settle();
  assert.equal(button.getAttribute('aria-disabled'), null);
  await advance(800);
  assert.equal(button.classList.contains('je-page-refresh-spin'), false, 'it has finished its turn');
  button.click();
  assert.equal(reads.length, 2);
});
