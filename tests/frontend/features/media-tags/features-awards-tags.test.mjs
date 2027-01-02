import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHarness, plain, jsRoot } from '../../helpers/harness.mjs';

/** Render through the real factory/controller using both cache and fallback DTOs. */
function setup(t, settings = {}, plugin = {}) {
    const renderers = new Map();
    const h = createHarness({ html: '<div class="card" data-id="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" data-type="Movie"><div class="cardBox"><div class="cardScalable"><a class="cardImageContainer" href="#details"></a><div class="je-tag-host"></div></div><div class="cardText">Title</div></div></div>',
        JE: { currentSettings: { awardsTagsEnabled: true, tagLayoutSettingsVersion: 1, ...settings }, pluginConfig: { AwardsTagsEnabled: true, ...plugin },
            t: (key, params) => key + (params?.rank ? ':' + params.rank : ''),
            tagPipeline: { registerRenderer: (id, renderer) => renderers.set(id, renderer), getRenderer: id => renderers.get(id), clearProcessed() {}, scheduleScan() {} } } });
    t.after(() => h.close());
    for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/awardstags.js', 'tags/tag-styles.js']) h.load(file);
    h.JE.initializeAwardsTags();
    const host = h.document.querySelector('.je-tag-host');
    // A card that has its chips keeps them: the pipeline takes the old ones away before it draws a changed look.
    return { ...h, host, render: facts => { renderers.get('awards').undraw(host, true); renderers.get('awards').renderFromServerCache(host, { Awards: facts }, 'item'); },
        batch: facts => renderers.get('awards').render(host, { Id: 'item', Type: 'Movie', Awards: facts }, {}),
        chips: () => [...h.document.querySelectorAll('.awards-tag')] };
}
const facts = { ImdbRank: 12, CertifiedFresh: true, OscarWinner: true, OscarYear: 2024, EmmyWinner: true, EmmyYear: 2023, LetterboxdRank: 24 };

test('Awards uses bounded real membership facts and the same five decorative logos for cache and batch', t => {
    const h = setup(t, { tagGroupCaps: { awards: 0 } });
    h.render(facts);
    assert.deepEqual(h.chips().map(el => el.dataset.jeAward), ['oscar', 'emmy', 'imdbTop250', 'letterboxdTop250', 'certifiedFresh']);
    for (const chip of h.chips()) { assert.ok(chip.querySelector('svg path')); assert.equal(chip.querySelector('img'), null); }
    assert.match(h.chips()[2].title, /12/); assert.match(h.chips()[0].title, /2024/);
    h.batch(facts);
    assert.equal(h.chips().length, 5);
    h.render({ ImdbRank: 251, LetterboxdRank: -1, CertifiedFresh: false, OscarWinner: false });
    assert.equal(h.chips().length, 0);
});

test('Awards honors personal caps, off slots, administrator ribbon gates, and default-off master', t => {
    const h = setup(t);
    h.render(facts); assert.equal(h.chips().length, 2);
    h.JE.pluginConfig.AwardsTagsOscar = false;
    h.render(facts); assert.deepEqual(h.chips().map(c => c.dataset.jeAward), ['emmy', 'imdbTop250']);
    h.JE.pluginConfig.AwardsTagsEnabled = false;
    h.render(facts); assert.equal(h.chips().length, 0);
    assert.equal(h.JE.core.tagLayout.normalizeGroup('awards'), 'awards');
    assert.equal(h.JE.core.tagLayout.normalizeSettings().caps.awards, 2);
});

test('Awards participates in Caption, Summary, cleanup and group/per-label style selectors', t => {
    const h = setup(t, { tagLayout: 'caption' });
    h.render(facts);
    assert.equal(h.document.querySelectorAll('.je-tag-caption .awards-tag').length, 2);
    h.JE.core.tagLayout.removeGroupEverywhere('awards');
    assert.equal(h.chips().length, 0);
    const css = h.JE.tagStyles.buildCss({ awards: { oscar: { background: 'rgba(18, 52, 86, 1)', color: 'rgba(255, 255, 255, 1)', border: 'rgba(171, 205, 239, 1)' } } });
    assert.match(css, /awards-overlay-container .*data-je-award="oscar"/);
    assert.match(css, /18, 52, 86/); assert.match(css, /outline/);
    assert.deepEqual(plain(h.JE.awardsTags.resolve(null)), []);
});

test('a disabled Awards group adds no legacy DOM or caption reservation even when its catalog profile exists', t => {
    const h = setup(t, { awardsTagsEnabled: false, tagLayoutSettingsVersion: 0 });
    const before = h.host.outerHTML;
    // The pipeline only calls enabled renderers; registering the new group must be inert.
    h.JE.reinitializeAwardsTags();
    assert.equal(h.host.outerHTML, before);
    assert.equal(h.document.querySelector('.je-tag-caption'), null);
    assert.equal(h.document.querySelector('.awards-tag'), null);
});


test('dashboard list-id patterns compile under browser Unicode-sets mode and accept only provider route segments', () => {
    // The section is TypeScript now: its declarations are read from the source, not the generated bundle.
    const source = readFileSync(`${jsRoot}/../../client/src/features/media-tags/admin/sections/awards.ts`, 'utf8');
    const patterns = [...source.matchAll(/id: 'awardsTags(?:Imdb|Letterboxd)List'.*?pattern: '([^']+)'/g)].map(m => [m[0], m[1].replaceAll('\\\\', '\\')]);
    assert.equal(patterns.length, 2);
    for (const [, pattern] of patterns) {
        const regex = new RegExp(`^(?:${pattern})$`, 'v');
        assert.ok(regex.test('123'));
        assert.ok(regex.test('owner-name/chart-250'));
        for (const invalid of ['https://example.com', 'a/../b', 'owner/chart?key=value']) assert.equal(regex.test(invalid), false);
    }
});

for (const layout of ['corners', 'caption', 'summary']) {
    test(`Awards ${layout} links keep rank/year titles and poster navigation outside the Tab order`, t => {
        const h = setup(t, { tagLayout: layout, tagLayouts: { summary: { groups: [{ group: 'awards', slot: 'pill' }] } } });
        h.render(facts);
        const links = [...h.document.querySelectorAll('a.awards-link')];
        assert.ok(links.length >= 2);
        assert.match(links[0].title, /2024/);
        assert.match(links[1].title, /2023/);
        for (const link of links) {
            assert.equal(link.getAttribute('href'), '#details');
            assert.equal(link.tabIndex, -1);
            assert.equal(link.querySelector('.awards-tag').title, link.title);
        }
        if (layout === 'summary') {
            const pill = h.document.querySelector('a.je-tag-pill');
            assert.equal(pill.getAttribute('href'), '#details');
            assert.equal(pill.tabIndex, -1);
            assert.match(pill.title, /2024/);
        }
    });
}


test('a full mixed Summary pill keeps Awards in the reveal outside its three facts', async t => {
    const groups = ['language', 'quality', 'rating', 'awards'];
    const h = setup(t, { tagLayout: 'summary', languageTagsEnabled: true, qualityTagsEnabled: true, ratingTagsEnabled: true,
        tagGroupOrder: groups, tagLayouts: { summary: { groups: groups.map(group => ({ group, slot: 'pill' })) } } });
    h.render({ ImdbRank: 12, OscarWinner: true, OscarYear: 2024 });
    for (const [group, html] of [
        ['language', '<span class="language-code" title="English">EN</span>'],
        ['quality', '<span class="quality-overlay-label resolution">4K</span>'],
        ['rating', '<span class="rating-tag rating-tag-tmdb"><span class="rating-text">8</span></span>'],
    ]) {
        const wrap = h.document.createElement('div');
        wrap.innerHTML = html;
        h.JE.core.tagLayout.commitGroup(h.host, group, wrap);
    }
    const pill = h.document.querySelector('a.je-tag-pill');
    assert.deepEqual([...pill.querySelectorAll('.je-tag-pill-fact')].map(el => el.dataset.jeGroup), groups.slice(0, 3));
    assert.equal(pill.getAttribute('href'), '#details');
    assert.equal(h.document.querySelectorAll('[data-je-slot="hover"] a.awards-link').length, 2);
});

test('the administrator chooses which award comes first; awards the list leaves out follow in the built-in order', t => {
    const h = setup(t, { tagGroupCaps: { awards: 2 } }, { AwardsTagsOrder: ['letterboxdTop250', 'bogus', 'certifiedFresh', 'letterboxdTop250'] });
    assert.deepEqual(plain(h.JE.awardsTags.resolve(facts)).map(f => f.id), ['letterboxdTop250', 'certifiedFresh', 'oscar', 'emmy', 'imdbTop250']);
    h.render(facts);
    assert.deepEqual(h.chips().map(c => c.dataset.jeAward), ['letterboxdTop250', 'certifiedFresh'], 'the limit keeps the first ones');
    h.JE.pluginConfig.AwardsTagsOrder = null;
    assert.equal(h.JE.awardsTags.resolve(facts)[0].id, 'oscar');
});
