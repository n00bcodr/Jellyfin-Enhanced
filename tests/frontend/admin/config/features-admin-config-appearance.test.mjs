// What the configuration page shows: shortened descriptions, the Seerr cards before Seerr is connected, and What's New.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shareConfigPage } from '../../helpers/config-page.mjs';
import { flip, saved } from '../../helpers/config-page-autosave.mjs';

const openPage = shareConfigPage();

const defaults = JSON.parse(readFileSync(new URL('../../fixtures/plugin-configuration.json', import.meta.url), 'utf8'));
const whatsNew = {
    pluginVersion: '12.19.0.0',
    newSettings: { randomButtonEnabled: '12.19.0.0', spoilerBlurEnabled: '12.19.0.0', jellyseerrShowSearchResults: '12.19.0.0' },
};
const boot = (t) => openPage(t, { ...defaults, JellyseerrEnabled: false }, { respond: (url) => (url.includes('whats-new') ? Promise.resolve(whatsNew) : undefined) });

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

test('a card or setting that is new is called by its own name, without the badge it has got', async (t) => {
    const news = { ...whatsNew, newSettings: { showAnilistReviews: '12.19.0.0', spoilerAutoEnableSeries: '12.19.0.0' } };
    const page = await openPage(t, { ...defaults, SpoilerBlurEnabled: true }, { respond: (url) => (url.includes('whats-new') ? Promise.resolve(news) : undefined) });
    const { window, document, settle } = page;
    const names = () => [...document.querySelectorAll('#je-whats-new-banner .je-whats-new-chip')].map((chip) => chip.textContent);
    assert.deepEqual(names(), ['AniList', 'Spoiler Guard']);
    assert.ok(document.querySelector('legend > .je-new-badge') && document.getElementById('spoilerAutoEnableSeries').closest('label').querySelector('.je-new-badge'), 'both have one');
    // jellyfin-web keeps the page; coming back to it asks again.
    document.querySelector('#JellyfinEnhancedPage').dispatchEvent(new window.Event('pageshow'));
    await settle();
    assert.deepEqual(names(), ['AniList', 'Spoiler Guard']);
    flip(page, 'spoilerAutoEnableSeries');
    await saved(page);
    assert.match(document.getElementById('jeChangesText').textContent, /TV shows/);
    assert.doesNotMatch(document.getElementById('jeChangesText').textContent, /New in/);
});

test("What's New and its badges go when the page is shown again after the news was dismissed elsewhere", async (t) => {
    let news = { ...whatsNew, newSettings: { ...whatsNew.newSettings, tagLayout: '12.19.0.0' } };
    const { window, document, settle } = await openPage(t, defaults, { respond: (url) => (url.includes('whats-new') ? Promise.resolve(news) : undefined) });
    document.querySelector('.jellyfin-tab-button[data-tab="media-tags"]').click();
    await settle();
    const shown = () => [document.querySelectorAll('.je-whats-new-banner').length, document.querySelectorAll('.je-new-badge').length > 0];
    assert.deepEqual(shown(), [1, true]);
    window.localStorage.setItem('je-whats-new-height', '583');
    news = { pluginVersion: null, newSettings: {} };
    document.querySelector('#JellyfinEnhancedPage').dispatchEvent(new window.Event('pageshow'));
    await settle();
    assert.deepEqual(shown(), [0, false]);
    assert.equal(window.localStorage.getItem('je-whats-new-height'), null, 'and no room is kept for it');
});

test("What's New stays away when it was dismissed while the page was still asking what is new", async (t) => {
    let answer = Promise.resolve(whatsNew);
    const { window, document, settle } = await openPage(t, defaults, { respond: (url) => (/whats-new$/.test(url) ? answer : undefined) });
    let say;
    answer = new Promise((done) => { say = () => done(whatsNew); });
    document.querySelector('#JellyfinEnhancedPage').dispatchEvent(new window.Event('pageshow'));
    await settle();
    document.querySelector('.je-whats-new-close').click();
    say();
    await settle();
    assert.equal(document.querySelectorAll('.je-whats-new-banner, .je-new-badge').length, 0);
});

// Upstream fd183fb53: the instance list goes on with the way to add one, and the other two actions stand beside that.
test('Sonarr and Radarr offer adding, importing and validating in one row, in that order', async (t) => {
    const { document } = await boot(t);
    for (const name of ['Sonarr', 'Radarr']) {
        const row = document.getElementById(`add${name}Instance`).parentElement;
        assert.deepEqual([...row.children].map((button) => button.id), [`add${name}Instance`, `import${name}FromSeerr`, `validate${name}MappingsBtn`]);
        assert.ok(row.matches('.je-arr-instance-actions'));
    }
});
