// Upstream 63998f19: DoesTheDogDie's free tier is 1,000 requests a month (some keys still report 5,000), so the usage
// card assumes 1,000 until the API reports the key's own limit. Upstream changed the number in its 60-status.js and has
// no test; here the card is drawn by client/src/admin/config/page/service-status.ts on the generated page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootGenerated, settle } from '../../helpers/admin-config-page.mjs';

/** The DoesTheDogDie card's detail line once its usage has been read, with GET ddd/usage answering `usage`. */
async function dddCard(t, usage) {
  const h = bootGenerated({
    saved: { DoesTheDogDieEnabled: true, DoesTheDogDieApiKey: 'ddd-key' },
    ajax: (request) => (request.url.includes('/ddd/usage') ? structuredClone(usage) : undefined),
  });
  t.after(() => h.close());
  await h.ready();
  h.show();
  await settle(h.window);
  const detail = () => h.document.querySelector('[data-status-id="ddd"] .je-service-detail')?.textContent ?? '';
  for (let i = 0; i < 200 && !/left/.test(detail()); i++) await new Promise((r) => setTimeout(r, 5));
  return detail();
}

test('the DoesTheDogDie card assumes the free tier\'s 1,000 requests a month until the API reports a limit', async (t) => {
  assert.equal(await dddCard(t, { RemainingMonth: 950 }), '950 / 1,000 left this month');
});

test('the DoesTheDogDie card shows the limit the API reports for the key', async (t) => {
  assert.equal(await dddCard(t, { RemainingMonth: 950, LimitMonth: 5000 }), '950 / 5,000 left this month');
});
