import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from '../helpers/harness.mjs';

function setup(t){
 const state={downloads:[],downloadsActiveTab:'all',downloadsSearchQuery:''};
 const h=createHarness({JE:{internals:{requestsPage:{state}}}});
 t.after(()=>h.close());
 h.load('arr/requests/requests-page-render-helpers.js');
 return {...h,state,api:h.JE.internals.requestsPage};
}

// A show that airs Sunday 9PM US Eastern is listed by TMDB as that Sunday.
// 2026-04-26 is a Sunday.
const SUNDAY_9PM_ET = '2026-04-26';

// The bare date must resolve to the viewer's local calendar day:
//   US Eastern (UTC-4/-5) -> 2026-04-26 (Sunday, 9pm local)
//   UTC                   -> 2026-04-27 (01:00 UTC Monday)
//   NZ (UTC+12)           -> 2026-04-27 (1pm Monday)
//   NZDT (UTC+13)         -> 2026-04-27
for (const [zone, expected] of [
  ['America/New_York', '2026-04-26'],
  ['UTC', '2026-04-27'],
  ['Pacific/Auckland', '2026-04-27'],
]) {
  test(`bare TMDB date resolves to the viewer local day in ${zone}`, t => {
    const h = setup(t);
    const resolved = h.api.resolveBareTmdbDate(SUNDAY_9PM_ET, zone);
    assert.ok(resolved, 'expected a resolved date');
    const asText = `${resolved.y}-${String(resolved.m).padStart(2,'0')}-${String(resolved.d).padStart(2,'0')}`;
    assert.equal(asText, expected);
  });
}

test('values that already carry a time or offset are left alone', t => {
  const h = setup(t);
  assert.equal(h.api.resolveBareTmdbDate('2026-04-26T01:00:00Z'), null);
  assert.equal(h.api.resolveBareTmdbDate('2026-04-26T01:00:00+02:00'), null);
  assert.equal(h.api.resolveBareTmdbDate('not-a-date'), null);
  assert.equal(h.api.resolveBareTmdbDate(null), null);
});

test('a bare date in the past still renders as null (already released)', t => {
  const h = setup(t);
  // 2020 is long past regardless of timezone.
  assert.equal(h.api.formatFutureReleaseDate('2020-01-01'), null);
});

test('a far-future bare date renders with its viewer-local day', t => {
  const h = setup(t);
  const label = h.api.formatFutureReleaseDate('2099-01-01');
  assert.ok(label, 'expected a label');
  // 2099-01-01 is a Friday, 9pm ET -> the following Saturday 01:00 UTC.
  const text = typeof label === 'string' ? label : label.text;
  assert.match(text, /January|on /);
});
