// je-test: with admin-cfg-1
// The configuration page's server warning, driven by the GET host-compat answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shareConfigPage } from '../../helpers/config-page.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

const defaults = JSON.parse(readFileSync(new URL('../../fixtures/plugin-configuration.json', import.meta.url), 'utf8'));

const configPage = shareConfigPage();
async function banner(t, answer) {
    const { document } = await configPage(t, defaults, { respond: (url) => (url.includes('host-compat') ? Promise.resolve(answer) : undefined) });
    await advance(100);
    const element = (id) => document.getElementById(id);
    return {
        shown: element('je-host-mismatch-warning').style.display !== 'none',
        title: element('je-host-mismatch-title').textContent,
        message: element('je-host-mismatch-msg').textContent.trim(),
        unsupportedCheck: element('je-host-unsupported-check').style.display !== 'none',
        line: element('je-host-unsupported-line').textContent,
    };
}

test('an unsupported server is named', async (t) => {
    const shown = await banner(t, { unsupported: true, stale: false, hostVersion: '13.0.0', message: 'Not supported.' });
    assert.deepEqual(shown, { shown: true, title: 'This Jellyfin version is not supported yet', message: 'Not supported.', unsupportedCheck: true, line: 'Jellyfin 13' });
});

test('a replaced plugin file asks for a restart', async (t) => {
    const shown = await banner(t, { unsupported: false, stale: true, hostVersion: '12.4.0', message: 'Restart.' });
    assert.equal(shown.shown, true);
    assert.equal(shown.title, 'Plugin restart required');
    assert.equal(shown.unsupportedCheck, false);
});

test('a supported server with the loaded file shows nothing', async (t) => {
    const shown = await banner(t, { unsupported: false, stale: false, hostVersion: '12.4.0' });
    assert.equal(shown.shown, false);
});
