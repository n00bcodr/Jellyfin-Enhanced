import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

/** Real download card renderers with the real escaping helper; arr values are untrusted text. */
function cards(t) {
  const state = { downloads: [], requests: [], history: [] };
  const h = createHarness({ html: '<main id="out"></main>',
    JE: { pluginConfig: {}, t: key => 'T:' + key, internals: { requestsPage: { state } }, cdn: { selfhst: p => '/fixtures/' + p } } });
  t.after(() => h.close());
  h.load('core/ui-kit.js');
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.load('arr/requests/requests-page-render-helpers.js');
  h.load('arr/requests/requests-page-render-cards.js');
  const out = h.document.getElementById('out');
  const render = html => { out.innerHTML = html; return out; };
  return { ...h, P: h.JE.internals.requestsPage, render };
}
const hostile = '"><img src=x onerror="window.pwned=1">';

test('download cards render arr titles, subtitles, poster URLs and media ids as text', t => {
  const h = cards(t);
  const el = h.render(h.P.renderDownloadCard({ source: 'Sonarr', instanceName: 'TV', status: 'downloading', progress: 50,
    title: hostile, subtitle: '<b>S01E01</b>', posterUrl: 'http://arr/p.jpg' + hostile, jellyfinMediaId: hostile }));
  assert.equal(el.querySelectorAll('img[onerror="window.pwned=1"]').length, 0);
  assert.equal(el.querySelector('b'), null);
  assert.equal(el.querySelector('.je-download-title').textContent, hostile);
  assert.equal(el.querySelector('.je-download-title').getAttribute('title'), hostile);
  assert.equal(el.querySelector('.je-download-subtitle').textContent, '<b>S01E01</b>');
  assert.equal(el.querySelector('.je-download-poster').getAttribute('src'), 'http://arr/p.jpg' + hostile);
  assert.equal(el.querySelector('.je-download-card').getAttribute('data-media-id'), hostile);
});

test('season pack cards escape the title, poster and episode range', t => {
  const h = cards(t);
  const item = { source: 'Sonarr', status: 'queued', title: hostile, posterUrl: hostile, seasonNumber: 2, jellyfinMediaId: 'abc' };
  const el = h.render(h.P.renderSeasonPackCard({ item, episodes: [item, item, item], episodeCount: 3, episodeRange: '<i>E01-E03</i>' }));
  assert.equal(el.querySelectorAll('img[onerror="window.pwned=1"]').length, 0);
  assert.equal(el.querySelector('i'), null);
  assert.equal(el.querySelector('.je-download-title').textContent, hostile);
  assert.ok(el.textContent.includes('<i>E01-E03</i>'));
});

test('every arr queue status gets a colour and a label, whatever its case', t => {
  const h = cards(t);
  const colors = h.P.getStatusColors();
  for (const status of ['downloadClientUnavailable', 'fallback', 'delay', 'Unknown', null, 'somethingNew']) {
    const el = h.render(h.P.renderDownloadCard({ source: 'Radarr', status, title: 'Movie', progress: 10 }));
    const badge = el.querySelectorAll('.je-download-badge')[1];
    assert.match(badge.getAttribute('style'), /background: (#|rgba)/, String(status));
    assert.ok(h.P.statusColor(colors, status), String(status));
  }
  assert.equal(h.P.translateStatus('downloadClientUnavailable'), 'T:downloads_status_client_unavailable');
  assert.equal(h.P.translateStatus('delay'), 'T:downloads_status_delayed');
  assert.equal(h.P.translateStatus('fallback'), 'T:downloads_status_fallback');
  assert.equal(h.P.translateStatus('Unknown'), 'T:downloads_status_unknown');
  assert.equal(h.P.translateStatus('downloading'), 'T:downloads_status_downloading');
  assert.equal(h.P.translateStatus('All'), 'T:jellyseerr_discover_all');
  assert.equal(h.P.translateStatus('somethingNew'), 'somethingNew');
});
