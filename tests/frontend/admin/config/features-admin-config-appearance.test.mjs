// je-test: with admin-cfg-1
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
const boot = (t, answer = whatsNew) => openPage(t, { ...defaults, JellyseerrEnabled: false }, { respond: (url) => (url.includes('whats-new') ? Promise.resolve(answer) : undefined) });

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
        newSettings: { randomButtonEnabled: '12.9.0.0', randomIncludeMovies: '12.20.0.0', spoilerBlurEnabled: '12.20.0.0', jellyseerrShowSearchResults: '', tagKindLooks: '' },
        releaseDates: { '12.9.0.0': '2026-09-26', '12.20.0.0': '2026-12-26' },
        mediaTags: { tagKindLooks: { tab: 'layout', group: null } },
    });
    const banner = document.getElementById('je-whats-new-banner');
    assert.equal(banner.querySelector('.je-whats-new-heading-row strong').textContent, 'New since you last checked');
    const releases = [...banner.querySelectorAll('.je-whats-new-release')];
    assert.deepEqual(releases.map((release) => release.querySelector('strong').textContent), ['Not released yet', 'v12.20.0.0', 'v12.9.0.0']);
    assert.deepEqual(releases.map((release) => release.querySelector('.je-whats-new-date')?.textContent), [undefined, '26-Dec-2026', '26-Sep-2026']);
    assert.deepEqual(releases.map((release) => release.open), [true, false, false]);
    assert.deepEqual(releases.map((release) => release.querySelector('a')?.href.split('/').pop()), [undefined, '12.20.0.0', '12.9.0.0']);
    const chips = (release) => [...release.querySelectorAll('.je-whats-new-chip')].map((chip) => chip.getAttribute('aria-label'));
    assert.deepEqual(releases.map(chips), [['Seerr: Search & Requests', 'Media Tags: Layout defaults'], ['Display: Random Button', 'Display: Spoiler Guard'], ['Display: Random Button']]);
    // A card two releases added settings to is one area.
    assert.equal(banner.querySelector('.je-whats-new-summary').textContent, '4 areas have new settings');
    const badge = (id) => document.getElementById(id).closest('fieldset').querySelector('.je-new-badge').lastChild.textContent;
    assert.equal(badge('jellyseerrShowSearchResults'), 'New, not released yet');
    assert.equal(badge('randomButtonEnabled'), 'New in v12.9.0.0');
});

for (const [name, version, date, heading, day, link] of [
    ['one release', '12.20.0.0', '2026-12-26', 'New in v12.20.0.0', '26-Dec-2026', ['https://github.com/n00bcodr/Jellyfin-Enhanced/releases/tag/12.20.0.0']],
    ['no release yet', '', undefined, 'New, not released yet', undefined, []],
]) test(`What's New from ${name} is named in the heading, without a dropdown`, async (t) => {
    const { document } = await boot(t, { pluginVersion: '12.20.0.0', newSettings: { randomButtonEnabled: version }, releaseDates: date ? { [version]: date } : {} });
    const banner = document.getElementById('je-whats-new-banner');
    assert.equal(banner.querySelector('.je-whats-new-heading-row strong').textContent, heading);
    assert.equal(banner.querySelector('.je-whats-new-heading-row .je-whats-new-date')?.textContent, day);
    assert.deepEqual([...banner.querySelectorAll('a')].map((a) => a.href), link);
    assert.equal(banner.querySelector('details'), null);
    assert.equal(banner.querySelectorAll('.je-whats-new-list > .je-whats-new-row .je-whats-new-chip').length, 1);
});

test('a card whose settings came with two releases is badged setting by setting, each with its own', async (t) => {
    const { document } = await boot(t);
    const ids = [...document.getElementById('spoilerBlurEnabled').closest('fieldset').querySelectorAll('input[id], select[id], textarea[id], button[id]')].map((el) => el.id);
    const badges = async (versionOf) => {
        const page = await boot(t, { pluginVersion: '12.20.0.0', newSettings: Object.fromEntries(ids.map((id, i) => [id, versionOf(i)])) });
        return [...page.document.getElementById('spoilerBlurEnabled').closest('fieldset').querySelectorAll('.je-new-badge')].map((badge) => [badge.parentElement.tagName, badge.lastChild.textContent]);
    };
    assert.deepEqual(await badges(() => '12.20.0.0'), [['LEGEND', 'New in v12.20.0.0']]);
    const apart = await badges((i) => (i ? '12.20.0.0' : '12.19.0.0'));
    assert.ok(!apart.some(([host]) => host === 'LEGEND'), 'the card is not called new in one of them');
    assert.deepEqual([...new Set(apart.map(([, text]) => text))].sort(), ['New in v12.19.0.0', 'New in v12.20.0.0']);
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

test('each field for a picture has the name that stands above it, which a screen reader says', async (t) => {
    const { document } = await boot(t);
    const names = Object.fromEntries([...document.querySelectorAll('#JellyfinEnhancedForm input[type="file"]')].map((field) => [field.id, [...field.labels].map((label) => label.textContent).join()]));
    assert.deepEqual(names, { elsewhereIconInput: 'Upload Icon', iconTransparentInput: 'Icon Transparent', faviconInput: 'Favicon', bannerDarkInput: 'Banner Dark', bannerLightInput: 'Banner Light', touchiconInput: 'Apple Touch Icon' });
});
