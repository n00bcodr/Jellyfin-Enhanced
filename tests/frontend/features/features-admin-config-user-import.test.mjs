// "Import Users Now" on the configuration page: what the administrator is told when the server refuses the import.
// ApiClient.fetch rejects with the Response itself, so the reasons have to be read from its body.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootConfigPage } from '../helpers/config-page.mjs';

const stored = JSON.parse(readFileSync(new URL('../fixtures/plugin-configuration.json', import.meta.url), 'utf8'));
const GENERIC = 'Import failed. Check Seerr configuration and API key permissions.';

for (const [name, failure, shown] of [
    ['Seerr cannot be reached', () => Response.json({ error: 'Import failed on all configured Jellyseerr URLs.', errors: ['Connection error at http://seerr.test: refused'] }, { status: 502 }), 'Import failed:Connection error at http://seerr.test: refused'],
    ['an import ran a moment ago', () => Response.json({ error: 'Import was run recently. Please wait before retrying.' }, { status: 429 }), 'Import failed:Import was run recently. Please wait before retrying.'],
    ['a proxy answers with a page', () => new Response('<html></html>', { status: 502 }), GENERIC],
    ['the server does not answer', () => new TypeError('Failed to fetch'), GENERIC],
]) {
    test(`a refused user import says why: ${name}`, async (t) => {
        const page = await bootConfigPage(t, stored);
        page.window.ApiClient.fetch = async () => { throw failure(); };
        const button = page.document.getElementById('btnImportJellyseerrUsers');
        button.disabled = false; // greyed out until Seerr is set up
        button.click();
        for (let i = 0; i < 50 && button.textContent !== 'Import Users Now'; i++) await page.settle();
        await page.settle();
        assert.equal(page.document.getElementById('importUsersResult').textContent, shown);
        assert.equal(button.disabled, false);
    });
}
