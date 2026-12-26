import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHarness, jsRoot } from '../../helpers/harness.mjs';
import { isIndexed, rules, selectors, watchesEverything } from '../../helpers/css-rules.mjs';

// A rule whose last part names no class, id, attribute or element (`> *`, `:nth-child(2)`, `:is(.a, .b)`) is tried on every element
// of the page. Some fifty of the tags' rules were: in a film library with every tag type on, matching them cost the browser more than
// laying the tags out, in the frame that shows the first posters and for every element Jellyfin puts on any page after it.

const loaded = readFileSync(resolve(jsRoot, 'component-scripts.json'), 'utf8').match(/"(?:core|tags)\/[^"]+\.js"/g).map(name => name.slice(1, -1))
  .filter(name => name.startsWith('tags/') || /^core\/(ui-kit|media-language|tag-)/.test(name));

/** Every stylesheet the tags put on a page, by its id: the real modules in their load order, each told to start. */
function tagStylesheets(t) {
  const sheets = new Map(), all = ['quality', 'genre', 'language', 'rating', 'ageRating', 'people', 'status', 'awards', 'logo', 'custom', 'userReview'];
  const h = createHarness({ JE: { t: k => k, pluginConfig: { ShowUserReviews: true, ShowUserRatingOnPosters: true }, currentSettings: Object.fromEntries(all.map(k => [`${k}TagsEnabled`, true])), core: { lifecycle: { register: () => ({ track: x => x, untrack() {}, addListener() {}, teardown() {} }) } }, helpers: { addCSS: (id, css) => sheets.set(id, css), onBodyMutation() {}, onNavigate() {}, createObserver() {}, debounce: fn => fn } } });
  t.after(() => h.close());
  for (const file of loaded) h.load(file);
  for (const [name, start] of Object.entries(h.JE)) if (/^initialize\w*Tags$/.test(name) && typeof start === 'function') start();
  h.JE.tagPipeline.initialize();
  sheets.set('je-tag-layout', h.JE.core.tagLayout.buildStyles());
  for (const el of h.document.querySelectorAll('style')) sheets.set(el.id, el.textContent);
  // What an administrator's Tag Styles add, under every preset, and a size and opacity of its own for every kind of tag.
  const colour = { background: 'rgba(1, 1, 1, 1)', color: 'rgba(2, 2, 2, 1)', border: 'rgba(3, 3, 3, 1)' }, any = { '*': colour };
  const model = { quality: { ...any, '4K': colour }, age: [{ ratings: ['PG'], ...colour }], rating: { community: colour, critic: colour, userReview: colour }, genre: { ...any, horror: colour }, status: { ...any, trending: colour }, language: colour,
    awards: { oscar: colour }, logos: { company: colour }, custom: { Remaster: colour } };
  for (const preset of ['poster', 'glass', 'custom']) sheets.set(`Tag Styles, ${preset}`, h.JE.tagStyles.buildCss({ ...model, preset }));
  const layout = h.JE.core.tagLayout, looks = layout.TAG_KINDS.map(({ id }) => ({ kind: id, opacity: 50, scale: 150 }));
  sheets.set('sizes and opacities', layout.kindLooksCss(layout.normalizeSettings({ tagLayoutSettingsVersion: 1, tagKindLooks: looks }, {}).kindLooks, 1));
  return sheets;
}

test('the browser can look up every rule of the tags by a class, id, attribute or element name', t => {
  const sheets = tagStylesheets(t);
  for (const id of ['je-tag-layout', 'je-tag-card-scale', 'language-tags-styles', 'jellyfin-enhanced-rating-tags-css', 'je-userreview-tags-css', 'Tag Styles, poster', 'sizes and opacities']) assert.ok(sheets.get(id), `${id} is among them: ${[...sheets.keys()]}`);
  for (const mark of ['.rating-star-icon', '.je-userreview-icon', '.status-tag-rank', '.genre-text']) assert.ok(sheets.get('Tag Styles, glass').includes(mark), `Tag Styles colour ${mark}`);
  const everywhere = [...sheets].flatMap(([id, css]) => rules(css).filter(([at]) => !at.some(c => c.startsWith('@keyframes'))).flatMap(([, list]) => selectors(list)).filter(one => !isIndexed(one)).map(one => `${id}: ${one}`));
  assert.deepEqual([...new Set(everywhere)], []);
});

test('what counts as looked up', () => {
  for (const yes of ['.a', '.b > .a', '.b [x]', '#a:hover', '.b svg', ':is(.b, .c) .a', '.b > :nth-child(2):where([x])', '.b :is(.a)', '.a::after', '.b [x="a > b, c"]']) assert.ok(isIndexed(yes), yes);
  for (const no of ['.a > *', '.a :first-child', '.b :is(.a, .c)', '.b > :not(.a)', '.b :where(.a, .c)', '.b *::before', '.b :is()']) assert.ok(!isIndexed(no), no);
});

// The tags leave Jellyfin's own marks their corner by a `:has()` on the poster. One rule anywhere on the page with a `:not()`, an attribute or
// `*` inside a `:has()` makes Chromium check that one again for every element that comes or goes: each poster image that arrived, and each
// placeholder that left, had all the tags of its poster styled again, some 750 elements twice in every visit of a film library.
/** Rules that are not there while a page of posters fills. */
const FOR_A_WHILE = {
  'features/hidden-content/hide-card.ts': 'comes with the first card that is hidden, and goes with the last (features-hidden-regressions.test.mjs)',
  'features/media-tags/settings/ui-panel-media-tags.ts': 'in the settings panel, and gone with it (bootstrap-tag-group-editor-teardown.test.mjs)',
  'features/media-tags/settings/ui-panel-tag-editor.ts': 'in the settings panel, and gone with it (the same)',
};

test('no style rule of JE makes the browser style the tags of a poster again when its image comes', () => {
  const src = resolve('client/src'), found = {};
  for (const file of readdirSync(src, { recursive: true }).filter(name => /\.(ts|css)$/.test(name))) {
    const text = readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replaceAll('selector(:has(*))', '').replaceAll(/\$\{[^{}]*\}/g, 'x');
    const inside = text.split('\n').flatMap(watchesEverything).filter(Boolean);
    if (inside.length) found[file.replaceAll('\\', '/')] = inside;
  }
  assert.deepEqual(Object.fromEntries(Object.entries(found).filter(([file]) => !(file in FOR_A_WHILE))), {});
  assert.deepEqual(Object.keys(FOR_A_WHILE).filter(file => !found[file]), [], 'these have no such rule any more: take them off the list');
});

test('what makes the browser check every :has() again', () => {
  for (const yes of ['.r:has(.a:not(.b))', '.r:has(> #f > *)', '.r:has(~ * .x)', '.r:has(.a[data-x="1"])', '.r:has(.a, :hover)']) assert.equal(watchesEverything(yes).length, 1, yes);
  for (const no of ['.r:has(.a)', '.r:has(input:disabled)', '.r:has(.a:is(.c, .d))', '.r:not(:has(.a, .b))', '.r:has(~ div #x .y.z)', '.r:has(> #f > .g)', '.r:not(.q) [x]']) assert.deepEqual(watchesEverything(no), [], no);
});
