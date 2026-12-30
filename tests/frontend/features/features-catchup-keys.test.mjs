// The Catch Up deck's rewind keys, over the real core and deck modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

// 'Z' is what the key gives with caps lock on.
for (const [key, rewinds] of [['z', true], ['Z', true], ['Backspace', true], ['x', false]]) {
  test(`${key} ${rewinds ? 'rewinds the last swipe' : 'does nothing'} on the Catch Up deck`, async (t) => {
    const h = createHarness({
      html: '<div id="root"><div id="main"></div></div>',
      JE: { pluginConfig: { CatchUpEnabled: true }, currentSettings: {}, internals: {}, core: { ui: {}, api: { plugin: async () => ({}), jf: async () => ({}) } } },
    });
    t.after(() => h.close());
    h.JE.core.ui.pageTitle = () => h.document.createElement('h1');
    h.load('enhanced/catchup/catchup-core.js');
    h.load('enhanced/catchup/catchup-deck.js');
    const S = h.JE.internals.catchUp;
    const undone = [];
    S.ACTIONS.right.undo = async (item) => { undone.push(item.Id); };
    S.deck.mount(h.document.getElementById('root'), h.document.getElementById('main'));
    Object.assign(S.state, { queue: [], seen: new Set(), undoStack: [{ item: { Id: 'a', Name: 'Film', ImageTags: { Primary: 'p' } }, dir: 'right', opts: {} }] });
    h.document.body.dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(undone, rewinds ? ['a'] : []);
  });
}
