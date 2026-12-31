// The Seerr card's Permission Audit on the generated configuration page: what an administrator is shown for a user whose
// Seerr account could not be looked up, over a mocked server that answers the audit as the plugin does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootGenerated, settle } from '../../helpers/admin-config-page.mjs';
import { until } from '../../helpers/runtime/clock.mjs';

const UNREAD = 'Seerr\'s user list could not be read. The Jellyfin Enhanced log says why.';
const row = (name, extra) => ({ jellyfinUsername: name, jellyfinUserId: name, linked: false, permissions: null, issues: [], ...extra });

test('a user Seerr gave no answer about is "Not checked", not "Not linked", and the audit says it is incomplete', async (t) => {
  const audit = [row('alba', { checked: false, issues: [UNREAD] }), row('bert', { issues: ['Not linked to a Seerr account'] }), row('cleo', { linked: true, permissions: 2 })];
  const h = bootGenerated({
    saved: { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k' },
    ajax: (request) => (request.url.includes('/jellyseerr/permission-audit') ? audit : undefined),
  });
  t.after(() => h.close());
  await h.ready();
  h.show();
  await settle(h.window);
  const button = h.document.getElementById('btnPermissionAudit');
  button.click();
  await until(() => !button.disabled, 'the audit finished');
  const out = h.document.getElementById('permissionAuditResult');
  assert.equal(out.querySelector('.je-audit-summary-title').textContent, 'Audit incomplete, not every user could be checked.');
  assert.deepEqual(Array.from(out.querySelectorAll('.je-audit-summary-chips .je-audit-chip'), (c) => c.lastChild.textContent), ['1 not linked', '1 not checked', '1 OK']);
  assert.deepEqual(Array.from(out.querySelectorAll('.je-audit-card'), (c) => [c.querySelector('.je-audit-card-user').lastChild.textContent, c.querySelector('.je-audit-chip').lastChild.textContent, c.querySelector('li').textContent]), [
    ['bert', 'Not linked', 'Not linked to a Seerr account'],
    ['alba', 'Not checked', UNREAD],
  ]);
});
