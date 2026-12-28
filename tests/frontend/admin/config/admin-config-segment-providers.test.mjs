// je-test: with admin-bare-1
// Upstream c6cb1fda (#1121): auto-skip reads Jellyfin's media segments, so TheIntroDB is as good a provider as Intro
// Skipper. Either plugin unlocks the Auto-Skip toggles; with neither, they stay locked and the hint names both.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sharePage } from '../../helpers/admin-config-page.mjs';

const shown = sharePage();
const boot = (t, plugins) => shown(t, { wait: 100, ajax: r => (/\/Plugins$/.test(r.url) ? plugins : undefined) });
const plugin = name => ({ Name: name, Status: 'Active', Version: '1.0.0.0', Id: name.replace(/\W/g, '').toLowerCase() });
const AUTO_SKIP = ['autoSkipIntro', 'autoSkipOutro', 'autoSkipRecap', 'autoSkipPreview', 'autoSkipCommercial'];

test('TheIntroDB alone unlocks the Auto-Skip toggles', async t => {
  const h = await boot(t, [plugin('TheIntroDB')]);
  for (const id of AUTO_SKIP) assert.equal(h.document.getElementById(id).disabled, false, `${id} is unlocked`);
});

test('with neither segment provider the Auto-Skip toggles stay locked, and the hint names both plugins', async t => {
  const h = await boot(t, [plugin('Playback Reporting')]);
  for (const id of AUTO_SKIP) assert.equal(h.document.getElementById(id).disabled, true, `${id} is locked`);
  const label = h.document.getElementById('autoSkipIntro').closest('label');
  assert.match(label.textContent, /Install Intro Skipper or TheIntroDB plugin to enable/);
});
