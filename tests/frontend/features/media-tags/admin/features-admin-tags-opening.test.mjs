// What the Media Tags tab draws when it opens, and what waits: a section's own content for its tab, a phone's preview for the first frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred } from '../../../helpers/harness.mjs';
import { boot, BASE } from '../../../helpers/admin-tags-page.mjs';
import { advance } from '../../../helpers/runtime/clock.mjs';

/** The page as it opens in a window of this width, with the whole preview. */
function open(t, { config = {}, width = 1280, target, routes } = {}) {
  const server = { ...structuredClone(BASE), ...config };
  const h = boot(t, { server, asOpened: true, routes, modules: ['enhanced/settingspanel/ui-panel-tag-preview.js'] });
  h.window.matchMedia = query => ({ matches: width <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? 0), addEventListener() {}, removeEventListener() {} });
  const root = h.document.getElementById('jeTaRoot');
  const ctx = h.A.createPage(root, server, target ? { target } : {});
  h.cleanup.push(() => ctx.dispose());
  /** The sections that drew something of their own, by tab. */
  const drawn = () => [...new Set([...root.querySelectorAll('.je-ta-section-body')].filter(body => body.childElementCount).map(body => body.closest('.je-ta-panel').dataset.tab))].sort();
  return { ...h, root, ctx, server, drawn };
}

test('a section draws its own content when its tab is first opened, once', t => {
  const h = open(t);
  assert.ok(h.root.querySelector('.je-ta-ov-groups').childElementCount, 'the section shown');
  assert.deepEqual(h.drawn(), []);
  assert.ok(h.root.querySelectorAll('[data-field-row]').length > 40, 'every declared setting is there for the search');
  h.ctx.openTab('layout');
  assert.deepEqual(h.drawn(), ['layout']);
  const tile = h.root.querySelector('input[name="jeTaLayout"]');
  h.ctx.openTab('overview');
  h.ctx.openTab('layout');
  assert.equal(h.root.querySelector('input[name="jeTaLayout"]'), tile, 'not drawn again');
});

test('a tab opened after its settings were changed elsewhere on the page shows them as they are now', t => {
  const h = open(t, { config: { TagLayout: 'corners' } });
  h.ctx.reload({ ...h.server, TagLayout: 'bands' });
  h.ctx.openTab('layout');
  assert.equal(h.root.querySelector('input[name="jeTaLayout"]:checked').value, 'bands');
});

test('a link to a place in another section finds it there', t => {
  const h = open(t, { target: { tab: 'layout', group: 'placement-quality' } });
  assert.deepEqual(h.drawn(), ['layout']);
  assert.ok(h.root.querySelector('[data-je-anchor="placement-quality"]'));
});

test('the link from a group to its tags opens them, also when it is what draws that section and the list of tags is still on its way', async t => {
  const TAGS = { presets: ['default'], age: [], groups: { genre: [{ key: 'action', name: 'Action' }, { key: 'drama', name: 'Drama' }], status: [{ key: 'trending', name: 'Trending' }] } };
  for (const [group, landsOn] of [['genre', 'drama'], ['status', '*']]) {
    const list = deferred();
    const h = open(t, { target: { tab: 'groups' }, config: { TagHiddenValues: { Genre: ['drama'] } }, routes: { '/tag-styles/catalog': () => list.promise } });
    const link = h.root.querySelector(`[data-je-colours-group="${group}"]`), tag = () => h.document.activeElement.dataset.label;
    link.click();
    await advance(0);
    assert.equal(h.ctx.currentTab(), 'colours');
    list.resolve(TAGS);
    await advance(0);
    assert.equal(h.root.querySelector('#tagStyleTabs .je-ts-tab.active').dataset.group, group);
    assert.ok(h.root.querySelector('#tagStyleTargets').contains(h.document.activeElement), 'on the list of its tags');
    const first = tag();
    h.ctx.openTab('groups');
    link.click();
    await advance(0);
    assert.deepEqual([first, tag()], [first, first], 'the second click leads to the same place');
    assert.equal(first ?? '*', landsOn);
  }
});

test('on a phone the closed preview is drawn after the first frame, or as soon as it is opened or asked for', async t => {
  const samples = h => h.root.querySelectorAll('#jeTaPreview .je-mtp-card').length;
  const wide = open(t);
  assert.ok(samples(wide) > 0, 'beside the settings: with them');
  const waits = open(t, { width: 412 });
  assert.equal(samples(waits), 0);
  await advance(50);
  assert.equal(samples(waits), samples(wide));
  const opened = open(t, { width: 412 });
  opened.root.querySelector('.je-ta-preview-toggle').click();
  assert.equal(samples(opened), samples(wide));
  const drawn = opened.root.querySelector('.je-mtp');
  await advance(50);
  assert.equal(opened.root.querySelector('.je-mtp'), drawn, 'once');
  const left = open(t, { width: 412 });
  left.ctx.dispose();
  await advance(50);
  assert.equal(samples(left), 0, 'a page that is gone draws nothing');
});
