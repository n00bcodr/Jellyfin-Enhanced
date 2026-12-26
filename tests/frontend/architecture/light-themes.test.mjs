import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = join(import.meta.dirname, '../../../client/src/features');
// What of JE lies on Jellyfin's own ground. With the themes Light and Apple TV that is nearly white, so a text there has
// the theme's colour: `:root` of the sheet takes it from Jellyfin (--je-ink the text, --je-ground the colour behind it).
// The pattern beside a file names its rules that bring a dark ground of their own.
const SHEETS = {
  'activity/activity-page.ts': /option/,
  'hidden-content/hidden-content-page.css': null,
  'bookmarks/library.css': /modal|replacement|je-bookmark-btn-cancel/,
  'calendar/calendar-page.css': /card-overlay|card-time|card-status|play-btn|event-status-top/,
  'catchup/catchup.css': /primary|grid button\.on/,
  'downloads/downloads.css': /download-badge|approve-btn|decline-btn|remove-btn|count/,
  'details-providers/review-styles.ts': null,
  'seerr/recommendations/recommendation-tiles.css': /arrow|scroll|btn|tile/,
};
const PALE = /(?:^|[;{\s])color:\s*(?:white\b|#f{3}\b|#[c-f][0-9a-f][c-f][0-9a-f][c-f][0-9a-f]\b|rgba?\(\s*2\d\d,\s*2\d\d,\s*2\d\d)/i;

for (const [file, dark] of Object.entries(SHEETS)) test(`${file} can be read with a light theme`, () => {
  const css = readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector, rule]) => PALE.test(rule) && !dark?.test(selector));
  assert.deepEqual(found.map(([, selector]) => selector.trim().split('\n').pop().trim()), []);
});

test('the veil of the Home tabs over a backdrop is of the theme\'s colour', () => {
  const veils = readdirSync(src, { recursive: true }).filter(file => file.endsWith('.ts')).map(file => [file, readFileSync(join(src, file), 'utf8')]).filter(([, text]) => text.includes('.backgroundContainer.withBackdrop:has('));
  assert.ok(veils.length >= 7);
  for (const [file, text] of veils) assert.match(/withBackdrop:has[^{]*\{[^}]*/.exec(text)[0], /rgba\(var\(--jf-palette-common-backgroundChannel, 0 0 0\) \/ 0\.7\)/, file);
});
