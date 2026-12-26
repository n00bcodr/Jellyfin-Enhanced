import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

// What a window opened from is given the focus back when it closes, on every layout (Seerr's dialogs and More Info use it).
function setup(t, tv) {
  const h = createHarness({ html: '<button id="card">Card</button><input id="search"><div id="window" tabindex="-1"></div>', JE: {} });
  t.after(() => h.close());
  if (tv) h.document.documentElement.classList.add('layout-tv');
  h.load('core/ui-kit.js');
  const get = id => h.document.getElementById(id);
  return { h, get, closed(opener) { get(opener).focus(); const back = h.JE.core.ui.rememberFocus(); get('window').focus(); back(); return h.document.activeElement.id; } };
}

test('the control that opened a window has the focus again after it, on a desktop as on a TV', t => {
  for (const tv of [false, true]) assert.equal(setup(t, tv).closed('card'), 'card', String(tv));
});

test('a text field gets it back only on a TV: elsewhere the keyboard of a phone would open', t => {
  assert.equal(setup(t, false).closed('search'), 'window');
  assert.equal(setup(t, true).closed('search'), 'search');
});

test('giving focus back stops a key still held until it is let go', t => {
  for (const tv of [false, true]) {
    const { h, get, closed } = setup(t, tv);
    assert.equal(closed('card'), 'card');
    const held = () => {
      const event = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
      get('card').dispatchEvent(event);
      return event.defaultPrevented;
    };
    assert.equal(held(), true, `tv=${tv}: held Enter is stopped`);
    get('card').dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    assert.equal(held(), false, `tv=${tv}: free again after keyup`);
  }
});
