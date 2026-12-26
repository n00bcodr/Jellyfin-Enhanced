// What the configuration page shows: shortened descriptions, the Seerr cards before Seerr is connected, and What's New.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootConfigPage } from '../helpers/config-page.mjs';

const defaults = JSON.parse(readFileSync(new URL('../fixtures/plugin-configuration.json', import.meta.url), 'utf8'));
const whatsNew = {
    pluginVersion: '12.19.0.0',
    newSettings: { randomButtonEnabled: '12.19.0.0', spoilerBlurEnabled: '12.19.0.0', jellyseerrShowSearchResults: '12.19.0.0' },
};
const boot = (t, answer = whatsNew) => bootConfigPage(t, { ...defaults, JellyseerrEnabled: false }, { respond: (url) => (url.includes('whats-new') ? Promise.resolve(answer) : undefined) });

test('a long description shows its first sentence, and More shows the rest of the same text', async (t) => {
    const { document } = await boot(t);
    const text = document.querySelector('[data-desc-for="spoilerBlurEnabled"] > .fieldDescription');
    const rest = text.querySelector('.je-more-rest');
    assert.equal(text.firstChild.textContent, 'Turns the whole feature on.');
    assert.match(rest.textContent, /While it's off.*their own detail pages\./);
    const more = text.querySelector('.je-more');
    more.click();
    assert.ok(text.classList.contains('je-more-open'));
    assert.equal(more.textContent, 'Less');
});

test('no description is cut inside a key name, and warnings are shown whole', async (t) => {
    const { document } = await boot(t);
    for (const rest of document.querySelectorAll('.je-more-rest')) assert.ok(rest.textContent.trim().length >= 40, rest.textContent);
    for (const rest of document.querySelectorAll('.je-more-rest')) assert.doesNotMatch(rest.textContent, /^\s*key\)/);
    assert.equal(document.querySelector('.jea-note-warn .je-more'), null);
});

test('each card with descriptions has an icon that shows them, without changing the card name', async (t) => {
    const { window, document } = await boot(t);
    const card = document.getElementById('spoilerBlurEnabled').closest('fieldset');
    const info = card.querySelector(':scope > legend .je-card-info');
    assert.equal(info.textContent, '');
    assert.equal(window.JEAdmin.sectionTitle(card), 'Spoiler Guard');
    info.click();
    assert.ok(card.classList.contains('je-desc-open'));
});

test('before Seerr is connected its cards are listed by name, and come back once it is', async (t) => {
    const { window, document } = await boot(t);
    const tab = document.getElementById('seerr');
    const cards = [...tab.querySelectorAll(':scope > fieldset')].filter((card) => !card.hasAttribute('data-dep-setup'));
    const names = [...tab.querySelectorAll(':scope > .je-locked-list li')].map((item) => item.lastChild.textContent);
    assert.deepEqual(names, cards.map((card) => window.JEAdmin.sectionTitle(card)));
    assert.ok(cards.every((card) => card.classList.contains('jea-listed')));

    const set = (id, value) => {
        const field = document.getElementById(id);
        if (field.type === 'checkbox') field.checked = value; else field.value = value;
        field.dispatchEvent(new window.Event('input', { bubbles: true }));
        field.dispatchEvent(new window.Event('change', { bubbles: true }));
    };
    set('jellyseerrEnabled', true);
    set('jellyseerrUrls', 'http://seerr.test');
    set('JellyseerrApiKey', 'key');
    await new Promise((resolve) => window.setTimeout(resolve, 400)); // typing is debounced
    assert.equal(tab.querySelector(':scope > .je-locked-list'), null);
    assert.ok(cards.every((card) => !card.classList.contains('jea-listed')));
});

test("What's New groups the new settings by tab and stays collapsed once hidden", async (t) => {
    const { window, document } = await boot(t);
    const banner = document.getElementById('je-whats-new-banner');
    assert.deepEqual([...banner.querySelectorAll('.je-whats-new-tab')].map((name) => name.textContent), ['Display', 'Seerr']);
    assert.equal(banner.querySelectorAll('.je-whats-new-row')[0].querySelectorAll('.je-whats-new-chip').length, 2);
    banner.querySelector('.je-whats-new-toggle').click();
    assert.ok(banner.querySelector('.je-whats-new-list').hidden);
    assert.equal(banner.querySelector('.je-whats-new-summary').textContent, '3 areas have new settings');
    assert.equal(window.localStorage.getItem('je-whats-new-collapsed'), '12.19.0.0');
});

test("What's New has a dropdown per release, newest first, and says what is not released yet", async (t) => {
    const { document } = await boot(t, {
        pluginVersion: '12.20.0.0',
        newSettings: { randomButtonEnabled: '12.9.0.0', spoilerBlurEnabled: '12.20.0.0', jellyseerrShowSearchResults: '' },
        releaseDates: { '12.9.0.0': '2026-09-26', '12.20.0.0': '2026-12-26' },
    });
    const banner = document.getElementById('je-whats-new-banner');
    assert.equal(banner.querySelector('.je-whats-new-heading-row strong').textContent, 'New since you last checked');
    const releases = [...banner.querySelectorAll('.je-whats-new-release')];
    assert.deepEqual(releases.map((release) => release.querySelector('strong').textContent), ['Not released yet', 'v12.20.0.0', 'v12.9.0.0']);
    assert.deepEqual(releases.map((release) => release.querySelector('.je-whats-new-date')?.textContent), [undefined, '26-Dec-2026', '26-Sep-2026']);
    assert.deepEqual(releases.map((release) => release.open), [true, false, false]);
    assert.deepEqual(releases.map((release) => release.querySelector('a')?.href.split('/').pop()), [undefined, '12.20.0.0', '12.9.0.0']);
    assert.deepEqual(releases.map((release) => release.querySelector('.je-whats-new-tab').textContent), ['Seerr', 'Display', 'Display']);
    const badge = (id) => document.getElementById(id).closest('fieldset').querySelector('.je-new-badge').lastChild.textContent;
    assert.equal(badge('jellyseerrShowSearchResults'), 'New, not released yet');
    assert.equal(badge('randomButtonEnabled'), 'New in v12.9.0.0');
});
