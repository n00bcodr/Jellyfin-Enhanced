const { test, expect } = require('@playwright/test');
const { randomUUID } = require('node:crypto');
const { openPage, runScripts } = require('./helpers/shared-page.cjs');

async function prepare(page) {
    await openPage(page, '');
    await page.evaluate(() => {
        window.JellyfinEnhanced = {};
        window.ApiClient = {
            getCurrentUserId: () => 'a',
            accessToken: () => 'a-token',
            serverId: () => 'server-one',
            getUrl: pathname => location.origin + pathname
        };
    });
    await runScripts(page, ['navigation', 'session', 'lifecycle', 'api-client'].map(module => `core/${module}.js`));
}

// The connection is the engine's: one Chromium and Firefox, for both ways to fetch.
for (const legacy of [false, true]) test(`aborting a ${legacy ? 'legacy' : 'core'} response body closes the real HTTP stream`, { tag: '@desktop-only' }, async ({ page, request }) => {
    await prepare(page);
    const id = randomUUID();
    await page.evaluate(({ id, legacy }) => {
        const api = window.JellyfinEnhanced.core.api;
        window.streamAbort = new AbortController();
        const url = '/tests/browser/stream?id=' + encodeURIComponent(id);
        const pending = legacy
            ? api.manager.fetchWithRetry(url, { signal: window.streamAbort.signal }).then(response => response.text())
            : api.fetch(url, { signal: window.streamAbort.signal });
        window.streamResult = pending.then(() => 'unexpected-success', error => error.name);
    }, { id, legacy });
    const status = async () => (await request.get('/tests/browser/stream-status?id=' + encodeURIComponent(id))).json();
    await expect.poll(status).toEqual({ closed: false, completed: false });
    await page.evaluate(() => window.streamAbort.abort());
    expect(await page.evaluate(() => window.streamResult)).toBe('AbortError');
    await expect.poll(status).toEqual({ closed: true, completed: false });
});
