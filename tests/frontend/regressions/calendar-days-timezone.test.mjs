// Release and air dates are calendar days: no timezone may move them (TMDB gives none; Radarr stamps midnight UTC).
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

  test(`Radarr's release days stay put, inside the range shown, in ${zone}`, async t => {
    process.env.TZ = zone;
    const events = ['2026-03-31', '2026-04-01', '2026-04-30', '2026-05-01']
      .map(day => ({ id: day, source: 'Radarr', releaseDate: `${day}T00:00:00.0000000Z` }));
    const episode = { id: 'episode', source: 'Sonarr', releaseDate: '2026-04-10T01:00:00.0000000Z' };
    const state = { events: [], userDataMap: new Map(), settings: {}, activeFilters: new Set() };
    const h = createHarness({ JE: { internals: { calendarPage: { state } }, core: { api: { plugin: async () => ({ events: [...events, episode], errors: [] }) } } } });
    t.after(() => h.close());
    h.load('arr/calendar/calendar-page-data.js');
    const P = h.JE.internals.calendarPage;
    await P.fetchCalendarEvents(new h.window.Date(2026, 3, 1), new h.window.Date(2026, 3, 30, 23, 59, 59, 999));
    const grouped = plain(P.groupEventsByDate(P.state.events));
    const days = Object.entries(grouped).flatMap(([day, list]) => list.filter(e => e.source === 'Radarr').map(e => [e.id, day]));
    assert.deepEqual(days.sort(), [['2026-04-01', '2026-04-01'], ['2026-04-30', '2026-04-30']]);
    assert.equal(P.state.events.find(e => e.id === 'episode').releaseDate, episode.releaseDate, 'a real air time is left alone');
  });
}
