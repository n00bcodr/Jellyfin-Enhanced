// The requests-tab-badge group (the pending count on the Requests tab) loads at boot, and only while the administrator
// has the count on for a Requests page with a native or Custom Tabs tab. By default nothing of it is downloaded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { manifestModules, rawGroups } from '../helpers/eval-reads.mjs';
import { TAB_MODULES, bootLoader } from '../helpers/loader-harness.mjs';

const ON = { DownloadsPageEnabled: true, DownloadsTabBadgeEnabled: true, DownloadsUseNativeTab: true };
const UPDATES_ON = { DownloadsPageEnabled: true, DownloadsStatusBadgeEnabled: true, DownloadsUseNativeTab: true };

async function loadedAtBoot(t, publicConfig, hasCustomTabs = true) {
  const boot = bootLoader(t, { manifest: manifestModules(), groups: rawGroups(), real: TAB_MODULES, publicConfig, hasCustomTabs });
  await boot.booted();
  return boot.asked.flatMap(list => list.split(','));
}

test('the count loads at boot, without the Requests page', async t => {
  for (const config of [
    ON,
    { ...ON, DownloadsUseNativeTab: false, DownloadsUseCustomTabs: true },
    UPDATES_ON,
    { ...UPDATES_ON, DownloadsUseNativeTab: false, DownloadsUseCustomTabs: true },
  ]) {
    const loaded = await loadedAtBoot(t, config);
    assert.ok(loaded.includes('requests-tab-badge'), JSON.stringify(config));
    assert.ok(!loaded.includes('requests-page'), JSON.stringify(config));
  }
});

test('it is not loaded by default, nor with both counts, the page or both tabs off', async t => {
  for (const config of [
    {},
    { ...ON, DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: false },
    { ...ON, DownloadsPageEnabled: false },
    { ...ON, DownloadsUseNativeTab: false },
    { ...UPDATES_ON, DownloadsPageEnabled: false },
    { ...UPDATES_ON, DownloadsUseNativeTab: false },
  ]) {
    assert.ok(!(await loadedAtBoot(t, config)).includes('requests-tab-badge'), JSON.stringify(config));
  }
});

test('a Custom Tabs tab counts only while that plugin is installed', async t => {
  for (const base of [ON, UPDATES_ON]) {
    const config = { ...base, DownloadsUseNativeTab: false, DownloadsUseCustomTabs: true };
    assert.ok(!(await loadedAtBoot(t, config, false)).includes('requests-tab-badge'), JSON.stringify(config));
  }
});
