// Upstream c6cb1fda (#1121): auto-skip reads Jellyfin's media segments, so TheIntroDB is as good a provider as Intro
// Skipper. Either plugin unlocks the Auto-Skip toggles; with neither, they stay locked and the hint names both.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootGenerated, settle } from '../../helpers/admin-config-page.mjs';

const boot = (t, plugins) => {
  const h = bootGenerated({ saved: {}, ajax: r => (/\/Plugins$/.test(r.url) ? plugins : undefined) });
  t.after(() => h.close());
  return h;
};
const plugin = name => ({ Name: name, Status: 'Active', Version: '1.0.0.0', Id: name.replace(/\W/g, '').toLowerCase() });
const AUTO_SKIP = ['autoSkipIntro', 'autoSkipOutro', 'autoSkipRecap', 'autoSkipPreview', 'autoSkipCommercial'];

test('TheIntroDB alone unlocks the Auto-Skip toggles', async t => {
  const h = boot(t, [plugin('TheIntroDB')]);
  await h.ready();
  h.show();
  await settle(h.window, 100);
  for (const id of AUTO_SKIP) assert.equal(h.document.getElementById(id).disabled, false, `${id} is unlocked`);
});

test('with neither segment provider the Auto-Skip toggles stay locked, and the hint names both plugins', async t => {
  const h = boot(t, [plugin('Playback Reporting')]);
  await h.ready();
  h.show();
  await settle(h.window, 100);
  for (const id of AUTO_SKIP) assert.equal(h.document.getElementById(id).disabled, true, `${id} is locked`);
  const label = h.document.getElementById('autoSkipIntro').closest('label');
  assert.match(label.textContent, /Install Intro Skipper or TheIntroDB plugin to enable/);
});
