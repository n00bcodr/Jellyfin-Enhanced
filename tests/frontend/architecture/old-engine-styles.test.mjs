// JE looks right from Chromium 80 on (docs/getting-started/compatibility.md): the browser of older Tizen and webOS TVs. That
// drops a declaration with a name or a value it does not know, and a whole rule with a selector it does not know in its list.
// client/src/core/dom/old-styles.ts puts JE's styles there in older words. This holds every style of the client to what is
// left then: a new one is translated, says it in older words first, is asked for with @supports, or is a look that may stay away.
// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslation, NEWER, OURS } from '../../../client/src/core/dom/old-styles.ts';
import { clientProject } from '../guards/lib.mjs';
import { CSS_80, knowsProperty, pathsInNot, unknownParts, unknownValue, weightOf } from '../helpers/chromium-80.mjs';
import { rules, selectors } from '../helpers/css-rules.mjs';
import { cssTexts } from './css-texts.mjs';

/** What only looks or runs a little better where it is known, and nobody misses in an old browser. */
const LOOKS = {
  'accent-color': "a tick box has the browser's own colour",
  'aspect-ratio': 'the translation gives a box its height, and a picture has its own',
  'color-scheme': 'a list opens in light colours',
  'container': 'what asks for it stands in @container, or beside the size of a common card', 'container-type': 'the same',
  'content-visibility': 'speed', 'contain-intrinsic-height': 'speed', 'overflow-clip-margin': 'speed',
  'forced-color-adjust': 'high contrast came later',
  'overflow: clip': "an icon's name, until its font is there",
  'scrollbar-width': 'a scroll bar shows',
  'text-decoration-thickness': 'a line as thick as the letters want it', 'text-underline-offset': 'a line closer to its text', 'text-wrap': 'lines of unequal length',
};
/** A browser's own names beside the common one. */
const OWN = /^-(?:moz|ms|webkit)-/;
/** These run before the translation does: they show the page while JE loads. */
const BEFORE_CORE = /^client\/src\/(?:bootstrap\/|features\/chrome\/(?:splashscreen|login-image)\.ts)/;

/** Rules for a mark that flow.ts sets only in a browser that has sizes by container. */
const ASKED_FOR = /\[data-je-flow\]/;

const translate = createTranslation({ supports: CSS_80.supports, rtl: () => false });
/** The selectors of a sheet, each as it is written; none with :has(), whose rule is dropped there. */
const written = css => rules(css).filter(([at]) => !at.some(one => one.startsWith('@keyframes'))).flatMap(([, list]) => selectors(list)).filter(one => one && !/^@|:has\(/.test(one));

/** What Chromium 80 would leave out of a style text, each as `selector { declaration }`. `raw`: as it is written. */
function leftOut({ file, kind, css }, raw = kind === 'cssText' || BEFORE_CORE.test(file)) {
  const sheet = kind === 'sheet' ? css : `x{${css}}`, all = rules(raw ? sheet : translate(sheet).join(''));
  // (A path in a `:not()` is left out: the tags alone have such, tag-styles-indexed.test.mjs.)
  const paths = kind === 'cssText' ? [] : written(sheet).flatMap(pathsInNot).map(path => `:not(${path})`);
  const without = [...sheet.matchAll(/@supports not \((?!selector)([\w-]+)/g)].map(([, name]) => name);
  return paths.concat(all.filter(([conditions, selector]) => !selector.startsWith('@') && !ASKED_FOR.test(selector)
    && !conditions.some(c => /^@(?:-webkit-)?keyframes|^@container|^@supports(?! not )|forced-colors|high-contrast/.test(c))).flatMap(([, selector, body]) => {
    // (A selector with :has() is a rule of its own there; css-rules.mjs has what stands in for it.)
    const lost = selectors(selector).filter(one => !one.includes(':has(')).flatMap(unknownParts).map(part => `${selector}: ${part}`);
    const lines = body.split(/;(?![^(]*\))/).map(line => /^\s*([\w-]+)\s*:\s*([^]*?)\s*$/.exec(line)).filter(Boolean).map(([, name, value]) => ({ name, value }));
    return lost.concat(lines.filter(({ name, value }, i) => {
      if (knowsProperty(name) && !unknownValue(name, value)) return false;
      const older = lines.slice(0, i).some(line => line.name === name && !unknownValue(name, line.value)) || lines.some(line => line.name === `-webkit-${name}`);
      return !older && !OWN.test(name) && !(name in LOOKS) && !(`${name}: ${value}` in LOOKS) && !without.includes(name);
    }).map(({ name, value }) => `${selector} { ${name}: ${value} }`));
  }));
}

test('no style of the client needs more than Chromium 80 has once it is translated', () => {
  const texts = cssTexts(clientProject());
  assert.ok(texts.length > 800, `only ${texts.length} style texts were found`);
  assert.deepEqual(texts.flatMap(text => leftOut(text).map(what => `${text.file}:${text.line} ${what}`)), []);
});

test('a style that needs the translation is one that is given to it', () => {
  const missed = texts => texts.filter(text => text.kind !== 'cssText' && !BEFORE_CORE.test(text.file) && !NEWER.test(text.css) && leftOut(text, true).length).map(({ file, line }) => `${file}:${line}`);
  assert.deepEqual(missed(cssTexts(clientProject())), []);
  const planted = ['.je-a { inset: 0; }', '.je-a { height: 100svh; }', '.je-a { width: 100dvw; }', '.je-a { height: 100lvh; }', '.je-a:not(.b .c) { top: 0; }', '.je-a:not(.b, .c) { top: 0; }', '.je-a:focus-visible { top: 0; }', '.je-a { padding-inline-end: 1px; }'];
  assert.deepEqual(missed(planted.map((css, line) => ({ file: 'client/src/planted.ts', line, kind: 'sheet', css }))), []);
});

/** Rules that weigh nothing, so that every other one wins: there is no such rule in the older words, and these are not there. */
const WEIGH_NOTHING = {
  ':where(.material-symbols-rounded)': "for icons in somebody's own HTML or theme: they show their names, as ever; JE's own have je-msym-rounded",
  ':where(.material-symbols-outlined)': 'the same',
};

test('a selector written out weighs what it did, so that the same rule wins', () => {
  const all = cssTexts(clientProject()).filter(({ kind }) => kind === 'sheet').flatMap(({ css }) => written(css)).filter(one => one.includes('('));
  assert.ok(all.length > 150, `only ${all.length} selectors with brackets were found`);
  const other = all.flatMap(one => translate(`${one}{top:0}`).flatMap(rule => selectors(rule.split('{')[0])).filter(now => weightOf(now) !== weightOf(one)).map(now => `${one} -> ${now}`));
  assert.deepEqual(other, []);
  assert.deepEqual([...new Set(all.filter(one => !translate(`${one}{top:0}`).length))].sort(), Object.keys(WEIGH_NOTHING).sort());
});

test('a brace too many costs the rule after it, and one too few nothing', () => {
  const rules = translate('.je-a { top: 1px; } } .je-b { top: 2px; } .je-c { top: 3px; } @media print { .je-d { inset-inline: 4px');
  assert.deepEqual(rules.filter(rule => !rule.startsWith('}')), ['.je-a{top: 1px}', '.je-c{top: 3px}', '@media print{.je-d{left:4px;right:4px}}']);
});

test('each id that JE gives a style sheet of its own is known as one of JE: the sheets of others are left alone', () => {
  const ids = clientProject().files.flatMap(({ text }) => [...text.matchAll(/(?:\b(?:\w*style_?id|\w*css_id|\w+_STYLE)\s*[:=]\s*|\bstyle\w*\.id\s*=\s*|\b(?:injectCss|addCSS|injectStyleOnce)\(\s*)['"`]([\w-]+)['"`]/gi)].map(([, id]) => id));
  assert.ok(ids.length > 60, `only ${ids.length} ids were found`);
  assert.deepEqual(ids.filter(id => !OURS.test(id)), []);
});

/** Where an element gets a space from code or in its markup, and what JE calls it or a box around it: the translation asks for such a name. */
const SPACED = {
  'admin/config/page/arr.ts': 'JellyfinEnhancedPage', 'admin/config/page/maintenance.ts': 'JellyfinEnhancedPage', 'admin/config/sections/elsewhere.ts': 'JellyfinEnhancedPage',
  'core/ui/runtime.ts': 'jellyfin-enhanced-toast',
  'features/bookmarks/library-modals.ts': 'je-bookmarks-modal-header',
  'features/details-providers/elsewhere.ts': 'streaming-result-container', 'features/details-providers/elsewhere-autocomplete.ts': 'streaming-settings-modal',
  'features/details-providers/elsewhere-form.ts': 'streaming-settings-modal', 'features/details-providers/elsewhere-search.ts': 'streaming-lookup-container',
  'features/details-providers/media-info.ts': 'mediaInfoItem-audioLanguage', 'features/details-providers/release-dates.ts': 'mediaInfoItem-releaseDate',
  'features/hidden-content/features-remove-multiselect.ts': 'je-remove-confirm-overlay', 'features/hidden-content/hidden-content-dialogs.ts': 'je-hide-confirm-buttons',
  'features/media-tags/types/people/peopletags.ts': 'je-people-place-banner',
  'features/player/playback-info.ts': '[data-je-playback-info]',
  'features/player/subtitles.ts': "(not translated: Jellyfin's own margin keeps its second subtitle apart)",
  'features/seerr/recommendations/recommendations-category.ts': 'je-recommendations-category-controls',
  'features/settings-panel/ui-panel-template.ts': 'jellyfin-enhanced-panel', 'features/settings-panel/ui-release-notes.ts': 'jellyfin-release-notes-notification',
  'features/spoiler-guard/dialog.ts': 'je-sb-snooze-', 'features/spoiler-guard/settings-tab.ts': 'jellyfin-enhanced-panel',
};
/** What code sets on an element by the property's name, of what Chromium 80 does not know or, the space of a row, does nothing with. */
const setByName = text => [...text.matchAll(/\.style\.(?:setProperty\(\s*['"])?(gap|rowGap|columnGap|(?:row|column)-gap|inset[\w-]*|aspectRatio|aspect-ratio)\b['"]?\s*(?:=(?!=)|,)|\.style,\s*\{[^}]*?\b(gap|rowGap|columnGap|inset\w*|aspectRatio)\s*:/g)].map(([, one, other]) => one ?? other);

test('what gets its space from code is known as one of JE, and nothing is set that the element drops at once', () => {
  const project = clientProject(), all = project.files.map(({ fileName, text }) => ({ file: fileName, names: setByName(text) }));
  assert.deepEqual(all.filter(({ names }) => names.some(name => !/gap/i.test(name))), []);
  const spaced = cssTexts(project).filter(({ kind, css }) => kind !== 'sheet' && /(?:^|[;\s])(?:row-|column-)?gap\s*:/.test(css) && !/display:\s*(?:inline-)?grid/.test(css)).map(({ file }) => file);
  assert.deepEqual([...new Set([...spaced, ...all.filter(({ names }) => names.length).map(({ file }) => file)])].map(file => file.replace('client/src/', '')).sort(), Object.keys(SPACED).sort());
  assert.deepEqual(Object.values(SPACED).filter(name => !/^[[(]/.test(name) && !OURS.test(name)), []);
});

test('what counts as set by name', () => {
  for (const [text, name] of [["a.style.gap = '1px'", 'gap'], ["a.style.setProperty('gap', '1px')", 'gap'], ["Object.assign(a.style, { top: 0, inset: 0 })", 'inset'], ["a.style.aspectRatio = '1'", 'aspectRatio']]) assert.deepEqual(setByName(text), [name], text);
  for (const text of ['parseFloat(style.rowGap)', 'if (a.style.gap === b)', 'a.style.top = gap']) assert.deepEqual(setByName(text), [], text);
});

for (const [name, css, expected, kind = 'sheet'] of [
  ['a new property', '.je-a { interpolate-size: x; }', ['.je-a { interpolate-size: x }']],
  ['a new unit, alone and after an older size', '.je-a { height: 2lh; width: 9em; width: 3lh; }', ['.je-a { height: 2lh }']],
  ['a selector that takes its list along', '.je-a:user-valid, .je-b { color: red; }', ['.je-a:user-valid,.je-b: :user-valid']],
  ['two conditions in a :not()', '.je-a:not(.b.c) { color: red; }', ['.je-a:not(.b.c): :not(more than one condition)']],
  ['a path in a :not()', '.je-a:not(.b .c, .d) { color: red; }', [':not(.b .c)']],
  ['what is asked for first, or is only a look', '@supports (scale: 1) { .je-a { scale: 1; } } .je-a { accent-color: red; }', []],
  ['a distance that code sets, which the element drops at once', 'position: fixed; inset: 0;', ['x { inset: 0 }'], 'cssText'],
  ['the same in the markup', 'position: fixed; inset: 0;', [], 'attribute'],
]) test(`found: ${name}`, () => assert.deepEqual(leftOut({ file: 'client/src/planted.ts', kind, css }), expected));
