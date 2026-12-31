// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import { clientProject, createProject } from '../guards/lib.mjs';
import { refusedBefore88 } from '../helpers/old-selectors.mjs';
import { askedSelectors, queries } from './selector-support.mjs';

// Engines before Chrome 88 (older Tizen and webOS TVs) throw a SyntaxError for :is(), :where(), :has() and a list or a
// path in :not() in a DOM query, and the code around the call stops there. In a style sheet they only drop their rule.
const refused = project => askedSelectors(project).filter(({ selector }) => refusedBefore88(selector));
const planted = (source, others = {}) => refused(createProject({ 'client/src/planted.ts': source, ...others })).map(({ selector }) => selector);

test('no DOM query in the client asks for what an engine before Chrome 88 refuses', () => {
  const asked = askedSelectors(clientProject());
  assert.ok(asked.length > 2000, `only ${asked.length} selectors were found`);
  assert.deepEqual(asked.filter(({ selector }) => refusedBefore88(selector)).map(({ file, line, selector }) => `${file}:${line} ${selector}`), []);
});

// What a query asks for has to stand in the source where the finder reads it: as a text, a constant, a list, or the argument
// of a helper. These eight do not, and what each of them can be:
const UNREAD = {
  'client/src/core/ui/keep-place.ts: tag': 'the name of an element',
  'client/src/features/details-providers/review-place.ts: control.tagName': 'the name of an element',
  'client/src/features/downloads/data.ts: grid': 'a class, from PAGED_LISTS',
  'client/src/features/downloads/data.ts: selector': 'a class, from PAGED_LISTS',
  'client/src/features/media-tags/admin/fields.ts: selector': "an id, or the class and the data-… of a list's button (selectorOf)",
  'client/src/features/media-tags/admin/sections/custom.ts: ctx.config': 'no selector: the settings that a table of rules is compared with',
  'client/src/features/media-tags/pipeline/tag-renderer-base.ts: standardIgnoreSelector': 'STANDARD_IGNORE_SELECTORS, joined with commas',
  'client/src/features/seerr/details/issues/report-form.ts: selector': 'one of two ids, in its type',
};
const unread = project => [...new Set(queries(project).filter(({ selectors }) => !selectors.length).map(({ file, asked }) => `${file}: ${asked}`))].sort();

test('no other DOM query in the client asks for something that cannot be read here', () => {
  assert.deepEqual(unread(clientProject()), Object.keys(UNREAD).sort());
});

test('a query that cannot be read is found', () => {
  assert.deepEqual(unread(createProject({ 'client/src/planted.ts': `
    declare const kind: string; const BY_KIND: Record<string, string> = { a: ':is(.a)' };
    document.querySelector(BY_KIND[kind]); document.querySelector('.a');` })), ['client/src/planted.ts: BY_KIND[kind]']);
});

for (const [name, selector, source, others] of [
  ['in the call', ':is(.a, .b)', "document.querySelector<HTMLElement>(':is(.a, .b)');"],
  ['in one of a pair in a list', ':is(.a, .b)', "const PAGES = [['/a', '.a'], ['/b', ':is(.a, .b)']] as const; export const open = () => PAGES.some(([page, sign]) => page && document.querySelector(sign));"],
  ['a list in :not()', '.a:not(.b, .c)', "export const f = (e?: Element) => e?.matches('.a:not(.b, .c)');"],
  ['a path in :not()', '.a:not(.b > *)', "export const f = (e: Element) => e.closest('.a:not(.b > *)');"],
  ['two conditions in :not()', '.a:not(.b.c)', "document.querySelectorAll('.a:not(.b.c)');"],
  ['a constant', ':where(.a)', "const A = ':where(.a)'; document.querySelector(A);"],
  ['a constant in a template', '.page .a:not(.b *)', "export function f(): void { const own = '.a:not(.b *)'; document.querySelector(`.page ${own}`); }"],
  ['a constant of another file', ':is(.a)', "import { A } from './other'; document.querySelector(A);", { 'client/src/other.ts': "export const A = ':is(.a)';" }],
  ['a list put into :not()', '.a:not(.b, .c)', "const OUT = '.b, .c'; document.querySelector('.a:not(' + OUT + ')');"],
  ['an entry of a list', ':is(.b)', "for (const one of ['.a', ':is(.b)']) document.querySelector(one);"],
  ['through a helper', ':is(.a)', "const find = (selector: string) => document.querySelector(selector); find(':is(.a)');"],
  ['through a helper of another file', ':is(.a)', "declare const JE: any; JE.helpers.waitFor('x', ':is(.a)');",
    { 'client/src/other.ts': 'export const helpers = { waitFor(_name: string, selector: string) { return document.querySelector(selector); } };' }],
]) test(`such a selector is found: ${name}`, () => {
  assert.deepEqual(planted(source, others), [selector]);
});

test('what every engine knows is left alone, and so is a style sheet', () => {
  assert.deepEqual(planted("document.querySelector('.a:not(.b):not([data-c=\"d, e\"]):not(:disabled) > .f, a[href=\":is(x)\" i]');"), []);
  assert.deepEqual(planted("const CSS = ':is(.a, .b) { color: red; }'; document.head.append(CSS);"), []);
});
