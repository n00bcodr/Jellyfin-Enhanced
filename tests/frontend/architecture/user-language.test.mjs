import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../..');
const src = join(root, 'client/src');
const english = JSON.parse(readFileSync(join(root, 'Jellyfin.Plugin.JellyfinEnhanced/js/locales/en.json'), 'utf8'));
// JE's own settings page is in English throughout.
const files = readdirSync(src, { recursive: true }).filter(file => /\.ts$/.test(file) && !/^admin\/|\/admin\//.test(file))
  .map(file => ({ file, text: readFileSync(join(src, file), 'utf8') }));
const find = (pattern, keep = () => true) => files.flatMap(({ file, text }) => [...text.matchAll(pattern)].filter(match => keep(match, file))
  .map(match => `${file}:${text.slice(0, match.index).split('\n').length} ${match[0].trim().slice(0, 90)}`));

test('every text asked for by its key is in the English file', () => {
  // t('some_key'), JE.t?.('some_key', …), say('some_key', 'fallback') and the like. A key that ends in "_" is only the start of one.
  const call = /\b(?:t|tt|tr|say|text|label|translate|settingsText|tWithFallback|translated)\??\.?\(\s*(?:JE,\s*)?'([a-z][a-z0-9]*(?:_[A-Za-z0-9]+)+)'/g;
  assert.deepEqual(find(call, match => !(match[1] in english)), []);
});

test('dates, times and numbers are written in the language of the user, not in that of the browser or in English', () => {
  // The maintenance bar comes before the sign-in and is English. The other three are the way out of an unknown language.
  const allowed = /^(?:bootstrap\/loader\/maintenance|features\/media-tags\/settings\/ui-panel-tag-preview|features\/media-tags\/types\/status\/status-badge|features\/seerr\/details\/domain\/dates)\.ts$/;
  const fixed = /\.toLocale(?:Date|Time)?String\(\s*(?:\)|undefined|\[\]|['"])|new Intl\.(?:DateTime|Number|RelativeTime)Format\(\s*(?:\)|undefined|\[\]|['"])/g;
  assert.deepEqual(find(fixed, (_match, file) => !allowed.test(file)), []);
});

test('no control or text of JE is written in English in the code', () => {
  // Names of products stay as they are, and so does the splash screen: it is there before any language is. AaBbCcDd shows a typeface.
  const names = /^(?:Seerr|Sonarr|Radarr|YouTube|Jellyfin Enhanced|Server Logo|AaBbCcDd)$/;
  const words = String.raw`([A-Z][a-z]+[^'"\`$<>{}=;]*)`;
  const patterns = [
    String.raw`\.(?:title|textContent|innerText|placeholder|alt|ariaLabel)\s*=\s*['"\`]${words}['"\`]`,
    String.raw`setAttribute\(\s*'(?:aria-label|title|placeholder|alt)'\s*,\s*['"\`]${words}['"\`]`,
    String.raw`\b(?:toast|alert|confirm|notify)\??\.?\(\s*['"\`]${words}['"\`]`,
    String.raw`\s(?:title|aria-label|placeholder|alt)="${words}"`,
    String.raw`>\s*${words}\s*</(?:span|button|div|p|h\d|label|option|a|small|b|strong|legend|summary|li)>`,
  ];
  // The one that looks for Jellyfin's own button by its title.
  const selector = /^features\/player\/playback\.ts$/;
  assert.deepEqual(patterns.flatMap(pattern => find(new RegExp(pattern, 'g'), (match, file) => !names.test(match[1].trim()) && !selector.test(file))), []);
});

test('no text around a value, and no name in a list, is written in English in the code', () => {
  // `Rating: ${rating}`, `${label} (${count} instances)`; { name: 'Clean White', … }
  const around = /(?:\.(?:title|textContent|innerText|placeholder|alt|ariaLabel)\s*=|setAttribute\(\s*'(?:aria-label|title|placeholder|alt)'\s*,|\b(?:toast|alert|confirm|notify)\??\.?\(|\blabel:)\s*`([^`]*\$\{[^`]*)`/g;
  const left = text => text.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, ' ');
  // Style sheets; a picture's glyph; units; the picture on the sign-in page, which is there before any language is.
  const other = (match, file) => /[{};]/.test(left(match[1])) || /chevron_|\bfps\b/.test(left(match[1])) || file === 'features/chrome/login-image.ts';
  assert.deepEqual(find(around, (match, file) => /[A-Za-z]{3}/.test(left(match[1])) && !other(match, file)), []);
  // Typefaces and studios are names of their own; the preview's titles are made up.
  const listed = /\bname:\s*['"]([A-Z][a-z]+[^'"]*)['"]\s*,\s*(?:textColor|size|family|shadow)\b/g;
  assert.deepEqual(find(listed, match => !/^(?:Noto Sans|Roboto)$/.test(match[1])), []);
});
