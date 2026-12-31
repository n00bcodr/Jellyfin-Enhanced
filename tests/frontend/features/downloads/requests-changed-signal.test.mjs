// The Requests page tells the page when the requests changed (je:requests-changed): the count on the tab listens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { settle } from '../../helpers/runtime/clock.mjs';

const PENDING = { id: 5, requestStatus: 1, title: 'Waiting', canRemove: true };

function start(t, { action = async () => ({ success: true }), list = async () => ({ requests: [PENDING], canApproveRequests: true }), logged = [] } = {}) {
  const log = [];
  const h = createHarness({ html: '<div id="je-downloads-container"></div>', expectedConsoleErrors: logged, JE: {
    internals: {}, pluginConfig: { JellyseerrEnabled: true, DownloadsPageEnabled: true }, t: () => '', toast: () => {},
    escapeHtml: value => String(value ?? ''), cdn: { selfhst: () => '' },
    session: { getEpoch: () => 0, isCurrent: epoch => epoch === 0, onUserChange: () => () => {} },
    helpers: { clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {}, isAdmin: () => true, onSidebarRebuilt() {}, onNavigate: () => () => {} },
    core: {
      ui: { injectCss() {}, skeletonGridHtml: () => '', isTvLayout: () => false },
      lifecycle: { register: () => ({ track: resource => resource, untrack() {} }) },
      api: { plugin: async (path, options) => {
        if (!path.startsWith('/arr/requests')) return { items: [] };
        const write = !!options?.method && options.method !== 'GET';
        log.push(write ? 'write' : 'read');
        return write ? action() : list();
      } },
    },
  } });
  t.after(() => h.close());
  for (const file of ['styles', 'data', 'render-helpers', 'render-cards', 'render', 'actions', 'init']) h.load(`arr/requests/requests-page-${file}.js`);
  h.window.confirm = () => true;
  h.window.document.addEventListener('je:requests-changed', () => log.push('changed'));
  return { log, P: h.JE.internals.requestsPage, button: kind => h.window.document.querySelector(`.je-request-${kind}-btn`) };
}

test('a list that was read is announced; one that failed is not', async t => {
  const read = start(t); await read.P.fetchRequests();
  assert.deepEqual(read.log, ['read', 'changed']);
  const failed = start(t, { list: async () => { throw new Error('down'); }, logged: [/Failed to/] }); await failed.P.fetchRequests().catch(() => {});
  assert.deepEqual(failed.log, ['read']);
});

for (const kind of ['approve', 'decline', 'remove']) test(`${kind} is announced once it has ended, before the list is read again, and once only`, async t => {
  const s = start(t); await s.P.fetchRequests(); s.P.renderPage();
  s.log.length = 0;
  s.button(kind).click(); await settle();
  assert.deepEqual(s.log, ['write', 'changed', 'read']);
});

for (const kind of ['approve', 'decline', 'remove']) test(`${kind} that failed is announced too: Seerr may have done it`, async t => {
  const s = start(t, { action: async () => { throw new Error('no answer'); }, logged: [/Failed to/] }); await s.P.fetchRequests(); s.P.renderPage();
  s.log.length = 0;
  s.button(kind).click(); await settle();
  assert.deepEqual(s.log.slice(0, 2), ['write', 'changed']);
  assert.equal(s.log.filter(entry => entry === 'changed').length, 1);
});
