// Dates, times and amounts of JE in the language Jellyfin writes them in: the "date locale" of its display settings, else its
// display language. The browser of these tests is English.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHarness, englishT } from '../helpers/harness.mjs';

function page(t, { language, dates, JE = {} } = {}) {
  const h = createHarness({ html: '<main id="out"></main>', JE: { t: englishT, cdn: { selfhst: path => path }, internals: { requestsPage: { state: {} } }, session: { getUserId: () => 'user-a' }, ...JE } });
  t.after(() => h.close());
  if (language) h.window.localStorage.setItem('user-a-language', language);
  if (dates) h.window.localStorage.setItem('user-a-datetimelocale', dates);
  for (const file of ['core/ui-kit.js', 'core/media-language.js', 'arr/requests/requests-page-render-helpers.js', 'arr/requests/requests-page-render-cards.js']) h.load(file);
  return { ...h, requests: h.JE.internals.requestsPage };
}

test('an older request shows its day as the user writes it', t => {
  const day = '2025-03-05T12:00:00Z';
  assert.equal(page(t).requests.formatRelativeDate(day), 'Mar 5, 2025');
  assert.equal(page(t, { language: 'fr' }).requests.formatRelativeDate(day), '5 mars 2025');
  assert.equal(page(t, { language: 'fr', dates: 'de' }).requests.formatRelativeDate(day), '5. März 2025', 'the date locale goes first');
  assert.equal(page(t, { language: 'fr', dates: 'not a language' }).requests.formatRelativeDate(day), '5 mars 2025');
});

test('a release later this year has an English ordinal only in English', t => {
  const date = new Date(Date.now() + 40 * 86400000), iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const label = h => h.requests.getReleaseDateLabel({ type: 'tv', nextAirDate: iso })?.label.text;
  assert.match(label(page(t)), /^on \d+<sup>(st|nd|rd|th)<\/sup> [A-Z][a-z]+$/);
  assert.equal(label(page(t, { language: 'de' })), `on ${date.toLocaleDateString('de', { day: 'numeric', month: 'long' })}`);
});

test('the amounts of a download keep their order in a page written from right to left', t => {
  const h = page(t), out = h.document.getElementById('out');
  out.innerHTML = h.requests.renderDownloadCard({ source: 'Sonarr', status: 'downloading', progress: 75, title: 'x', totalSize: 4 * 1024 ** 3, sizeRemaining: 1024 ** 3, timeRemaining: '00:12:00' });
  const amounts = out.querySelector('bdi[dir=ltr]');
  assert.equal(amounts?.textContent, '3 GB / 4 GB');
});

test('one of a thing is not said as several', () => {
  const said = { awards_wins_count: '1 Win', awards_nominations_count: '1 Nomination', mdblist_ratings_votes: '1 vote', ddd_show_others: '+ 1 other trigger', jellyseerr_modal_season_episodes: '1 Episode',
    bookmark_cleanup_complete: 'Cleanup complete: removed 1 orphaned bookmark' };
  for (const [key, text] of Object.entries(said)) assert.equal(englishT(key, { count: 1 }), text);
  assert.equal(englishT('awards_wins_count', { count: 2 }), '2 Wins');
  // Only what is a number has a form for one, so nothing may fill the text in by itself.
  assert.doesNotMatch(readFileSync(new URL('../../../client/src/features/bookmarks/library-render.ts', import.meta.url), 'utf8'), /JE\.t\([^)]*\)\.replace\('\{count/);
});
