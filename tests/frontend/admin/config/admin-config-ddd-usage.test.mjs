// Upstream 63998f19: DoesTheDogDie's free tier is 1,000 requests a month (some keys still report 5,000), so the usage
// card assumes 1,000 until the API reports the key's own limit. Upstream changed the number in its 60-status.js and has
// no test; here the card is drawn by client/src/admin/config/page/service-status.ts on the generated page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sharePage } from '../../helpers/admin-config-page.mjs';
import { until } from '../../helpers/runtime/clock.mjs';

const shown = sharePage();

/** The DoesTheDogDie card's detail line once its usage has been read, with GET ddd/usage answering `usage`. */
async function dddCard(t, usage, measured = usage, asked = []) {
  const h = await shown(t, {
    saved: { DoesTheDogDieEnabled: true, DoesTheDogDieApiKey: 'ddd-key' },
    ajax: (request) => {
      if (!request.url.includes('/ddd/usage')) return undefined;
      asked.push(request.url);
      return structuredClone(request.url.includes('refresh=true') ? measured : usage);
    },
  });
  // JE_ADMIN_PAGES=check shows the same settings in a new page as well, which asks the same.
  asked.pages = h.used && process.env.JE_ADMIN_PAGES === 'check' ? 2 : 1;
  const detail = () => h.document.querySelector('[data-status-id="ddd"] .je-service-detail')?.textContent ?? '';
  return until(() => /left/.test(detail()) && detail(), detail);
}

test('the DoesTheDogDie card assumes the free tier\'s 1,000 requests a month until the API reports a limit', async (t) => {
  assert.equal(await dddCard(t, { RemainingMonth: 950 }), '950 / 1,000 left this month');
});

test('the DoesTheDogDie card shows the limit the API reports for the key', async (t) => {
  assert.equal(await dddCard(t, { RemainingMonth: 950, LimitMonth: 5000 }), '950 / 5,000 left this month');
});

test('the DoesTheDogDie card measures an allowance so low that lookups have stopped, once', async (t) => {
  const asked = [];
  assert.equal(await dddCard(t, { RemainingMonth: 100 }, { RemainingMonth: 5000, LimitMonth: 5100 }, asked), '5,000 / 5,100 left this month');
  assert.equal(asked.length, 2 * asked.pages);
});
