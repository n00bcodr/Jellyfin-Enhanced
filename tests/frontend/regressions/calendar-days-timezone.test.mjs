// Release and air dates are calendar days: no timezone may move them (TMDB gives none, nor does Shoko for a whole day; Radarr stamps midnight UTC).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, plain } from '../helpers/harness.mjs';

// The suite runs in UTC; these dates only go wrong away from it. Each file runs in its own process.
const ZONES = ['America/Los_Angeles', 'Europe/London', 'Pacific/Auckland'];
const iso = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

for (const zone of ZONES) {
  test(`a bare release date is today, not yesterday, in ${zone}`, t => {
    process.env.TZ = zone;
    const h = createHarness({ JE: { internals: { requestsPage: { state: {} } } } });
    t.after(() => h.close());
    h.load('arr/requests/requests-page-render-helpers.js');
    const today = new h.window.Date();
    const label = h.JE.internals.requestsPage.getReleaseDateLabel({ type: 'tv', nextAirDate: iso(today) });
    assert.equal(label?.label, 'today');
  });

  test(`release days of Radarr and Shoko stay put, inside the range shown, in ${zone}`, async t => {
    process.env.TZ = zone;
    const events = ['2026-03-31', '2026-04-01', '2026-04-30', '2026-05-01']
      .flatMap(day => [{ id: day, source: 'Radarr', releaseDate: `${day}T00:00:00.0000000Z` }, { id: `${day}-anime`, source: 'Shoko', releaseDate: day }]);
    const episode = { id: 'episode', source: 'Sonarr', releaseDate: '2026-04-10T01:00:00.0000000Z' };
    // (This tree's data module owns the page state it makes, so none is handed in.)
    const h = createHarness({ JE: { internals: {}, core: { api: { plugin: async () => ({ events: [...events, episode], errors: [] }) } } } });
    t.after(() => h.close());
    h.load('arr/calendar/calendar-page-data.js');
    const P = h.JE.internals.calendarPage;
    await P.fetchCalendarEvents(new h.window.Date(2026, 3, 1), new h.window.Date(2026, 3, 30, 23, 59, 59, 999));
    const grouped = plain(P.groupEventsByDate(P.state.events));
    const days = Object.entries(grouped).flatMap(([day, list]) => list.filter(e => e.source !== 'Sonarr').map(e => [e.id, day]));
    assert.deepEqual(days.sort(), ['2026-04-01', '2026-04-30'].flatMap(day => [[day, day], [`${day}-anime`, day]]));
    assert.equal(P.state.events.find(e => e.id === 'episode').releaseDate, episode.releaseDate, 'a real air time is left alone');
  });
}

test('on the day the clocks change, the next day is tomorrow in Requests', t => {
  process.env.TZ = 'America/New_York';
  const h = createHarness({ JE: { internals: { requestsPage: { state: {} } } } });
  t.after(() => h.close());
  const Real = h.window.Date;
  let noon;
  h.window.Date = class extends Real { constructor(...args) { if (args.length) super(...args); else super(noon); } };
  h.load('arr/requests/requests-page-render-helpers.js');
  const labels = (month, day) => {
    noon = new Real(2026, month, day, 12).getTime();
    return [0, 1, 3].map(later => h.JE.internals.requestsPage.getReleaseDateLabel({ type: 'tv', nextAirDate: iso(new Real(2026, month, day + later)) })?.label);
  };
  assert.deepEqual(labels(10, 1), ['today', 'tomorrow', 'in 3 days'], 'the clocks go back: this day has 25 hours');
  assert.deepEqual(labels(2, 8), ['today', 'tomorrow', 'in 3 days'], 'they go forward: 23 hours');
});
