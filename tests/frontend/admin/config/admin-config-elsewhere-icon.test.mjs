// je-test: with admin-bare-2
// The Elsewhere custom branding icon on the administrator page (upstream c8625921): an upload slot beside the URL
// setting, the slot's accepted types, the server's reason when an upload is refused, and a warning when the URL
// cannot be loaded by a browser. Driven through the generated page, as the dashboard runs it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootGenerated, settle, sharePage } from '../../helpers/admin-config-page.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

const ICON_TYPES = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml';
const SLOTS = ['icon-transparent.png', 'banner-light.png', 'banner-dark.png', 'favicon.ico', 'apple-touch-icon.png', 'elsewhere-icon.png'];
const debounce = () => advance(600);

/**
 * Answers a page's branding requests. `stored` lists the slots that hold an image; `loads` decides whether a browser
 * could load an address (the URL check's Image). Every request and every image load is recorded; `kept` holds the
 * addresses of pictures the page made and did not give back. An answer, as it was when it was asked for, waits for `statusComes` or `pictureComes`.
 */
const answers = ({ stored = [], loads = () => false, upload, requests = [], images = [], kept = new Set(), statusComes, pictureComes } = {}) => window => {
  const answer = (status, body = '') => ({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(body), text: async () => body, blob: async () => new window.Blob(['x']) });
  window.fetch = async (url, init = {}) => {
    url = String(url);
    requests.push({ url, method: init.method || 'GET', body: init.body });
    if (url.includes('/JellyfinEnhanced/BrandingStatus')) {
      const status = answer(200, JSON.stringify(Object.fromEntries(SLOTS.map(s => [s, stored.includes(s)]))));
      await statusComes;
      return status;
    }
    if (url.includes('/JellyfinEnhanced/BrandingImage')) {
      const name = new URL(url).searchParams.get('fileName');
      const picture = stored.includes(name) ? answer(200) : answer(404);
      await pictureComes;
      return picture;
    }
    if (url.includes('/JellyfinEnhanced/UploadBrandingImage')) return upload ? upload(init.body) : answer(200, '"File uploaded successfully"');
    return answer(200, '{}');
  };
  let made = 0;
  window.URL.createObjectURL = () => { const url = `blob:preview-${++made}`; kept.add(url); return url; };
  window.URL.revokeObjectURL = url => { kept.delete(url); };
  window.Image = class {
    set src(value) {
      this._src = value;
      images.push(value);
      window.setTimeout(() => (loads(value) ? this.onload : this.onerror)?.call(this), 0);
    }
    get src() { return this._src; }
  };
};

const atStart = [];
/** The page with no image stored, which it asks when it starts. */
const shown = sharePage({ prepare(window) { atStart.length = 0; answers({ requests: atStart })(window); } });
/**
 * The page, shown with the settings in `saved`. It has read which slots hold an image, and remembers what it uploads,
 * so a test with images stored, or one that uploads the Elsewhere icon, gets a page of its own (`own`).
 */
async function boot(t, { saved = {}, own = false, ...options } = {}) {
  const requests = [], images = [];
  const prepare = answers({ ...options, requests, images });
  let h;
  if (own) {
    h = bootGenerated({ saved, prepare });
    t.after(() => h.close());
    await h.ready();
    h.show();
    await settle(h.window);
  } else {
    h = await shown(t, { saved, prepare });
    requests.unshift(...atStart);
  }
  const $ = id => h.document.getElementById(id);
  return { h, requests, images, $, uploads: () => requests.filter(r => r.url.includes('/UploadBrandingImage')) };
}

const elsewhereOn = { ElsewhereEnabled: true, ElsewhereCustomBrandingText: 'Only on My Server' };
const file = (h, name, type) => new h.window.File(['x'], name, { type });
function drop(h, zone, dropped) {
  const event = new h.window.Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files: [dropped] } });
  return zone.dispatchEvent(event);
}

test('Elsewhere icon: the Custom Branding group has its own upload slot, read with the other slots\' status', async t => {
  const { $, requests, h } = await boot(t);
  const zone = $('elsewhereIconDropZone');
  assert.ok(zone, 'the upload slot exists');
  assert.ok($('ElsewhereCustomBrandingImageUrl').closest('[data-je-tab], fieldset, section').contains(zone), 'next to the icon URL setting');
  assert.equal($('elsewhereIconInput').getAttribute('accept'), ICON_TYPES);
  assert.equal($('elsewhereIconPlaceholder').style.display, 'block', 'nothing stored: the placeholder shows');
  assert.equal(requests.filter(r => r.url.includes('/BrandingStatus')).length, 1, 'one status request for every slot');
  assert.equal(requests.filter(r => r.url.includes('/BrandingImage')).length, 0, 'known-empty slots are not probed');
  assert.ok(h.document.getElementById('je-elsewhere-icon-warning'), 'the URL warning has its place');
});

test('Elsewhere icon: a picked icon is uploaded to the elsewhere-icon.png slot', async t => {
  const { $, uploads, h } = await boot(t, { own: true });
  const input = $('elsewhereIconInput');
  Object.defineProperty(input, 'files', { value: [file(h, 'logo.svg', 'image/svg+xml')] });
  input.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await settle(h.window);
  assert.equal(uploads().length, 1);
  assert.equal(uploads()[0].body.get('fileName'), 'elsewhere-icon.png');
  assert.equal(uploads()[0].body.get('file').name, 'elsewhere-icon.png');
  assert.equal($('elsewhereIconStatus').textContent, '✓ Uploaded');
});

test('Elsewhere icon: a dropped file of a type the slot does not take is refused before any request; other slots are unchanged', async t => {
  const { $, uploads, h } = await boot(t, { saved: { ...elsewhereOn, TMDB_API_KEY: 'k' } });
  drop(h, $('elsewhereIconDropZone'), file(h, 'logo.bmp', 'image/bmp'));
  await settle(h.window);
  assert.equal(uploads().length, 0);
  assert.equal($('elsewhereIconStatus').textContent, '✗ Use a PNG, JPG, GIF, WebP or SVG image');
  drop(h, $('faviconDropZone'), file(h, 'favicon.bmp', 'image/bmp'));
  await settle(h.window);
  assert.equal(uploads().length, 1, 'a slot that takes any image still does');
});

test('Branding uploads: each bin says whose image it removes', async t => {
  const { h } = await boot(t);
  assert.deepEqual(Object.fromEntries([...h.document.querySelectorAll('.je-branding-delete')].map(bin => [bin.id, bin.getAttribute('aria-label')])), {
    elsewhereIconDelete: 'Remove the Elsewhere icon image', iconTransparentDelete: 'Remove the Icon Transparent image', faviconDelete: 'Remove the Favicon image',
    bannerDarkDelete: 'Remove the Banner Dark image', bannerLightDelete: 'Remove the Banner Light image', touchiconDelete: 'Remove the Apple Touch Icon image'
  });
});

test('Branding uploads: a refused upload shows the server\'s reason without its JSON quoting, then what is stored', async t => {
  const reason = 'The Elsewhere icon file isn\'t a readable PNG, JPEG, GIF, WebP or SVG image';
  const { $, requests, h } = await boot(t, { own: true, stored: ['favicon.ico'], upload: async () => ({ ok: false, status: 400, text: async () => JSON.stringify(reason) }) });
  const before = requests.filter(r => r.url.includes('/BrandingImage')).length;
  drop(h, $('faviconDropZone'), file(h, 'favicon.png', 'image/png'));
  await settle(h.window);
  assert.equal($('faviconStatus').textContent, '✗ ' + reason);
  assert.equal(requests.filter(r => r.url.includes('/BrandingImage')).length, before + 1, 'the preview is read again, not left on the refused file');
  assert.equal($('faviconPreview').style.display, 'block');
});

test('Elsewhere icon URL: one a browser cannot load is flagged under the field, and a server path is named as such', async t => {
  const { $, images } = await boot(t, { saved: { ...elsewhereOn, ElsewhereCustomBrandingImageUrl: '/config/data/logo.png' } });
  await debounce();
  const warning = $('je-elsewhere-icon-warning');
  assert.notEqual(warning.style.display, 'none');
  assert.match(warning.textContent, /^This icon can't be loaded\. It looks like a file path on the server\. Viewers' browsers load the icon over the web/);
  assert.deepEqual(images, ['/config/data/logo.png'], 'tested once, as written');
});

test('Elsewhere icon URL: a path to Jellyfin\'s own routes is tested through ApiClient, and a working one shows no warning', async t => {
  const { $, images, h } = await boot(t, { saved: { ...elsewhereOn, ElsewhereCustomBrandingImageUrl: '/web/missing.png' }, loads: url => url.startsWith('https://') });
  await debounce();
  assert.deepEqual(images, ['http://jf.test/web/missing.png']);
  const warning = $('je-elsewhere-icon-warning');
  assert.notEqual(warning.style.display, 'none');
  assert.doesNotMatch(warning.textContent, /file path/);
  const field = $('ElsewhereCustomBrandingImageUrl');
  field.value = 'https://example.com/logo.png';
  field.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  await debounce();
  assert.equal(warning.style.display, 'none', 'a URL that loads clears the warning');
});

test('Elsewhere icon URL: no check while an icon is uploaded, Elsewhere is off, or there is no message', async t => {
  for (const [what, options] of [
    ['an uploaded icon', { own: true, stored: ['elsewhere-icon.png'], saved: { ...elsewhereOn, ElsewhereCustomBrandingImageUrl: '/config/logo.png' } }],
    ['Elsewhere off', { saved: { ...elsewhereOn, ElsewhereEnabled: false, ElsewhereCustomBrandingImageUrl: '/config/logo.png' } }],
    ['no message', { saved: { ...elsewhereOn, ElsewhereCustomBrandingText: '', ElsewhereCustomBrandingImageUrl: '/config/logo.png' } }],
  ]) {
    const { $, images } = await boot(t, options);
    await debounce();
    assert.equal($('je-elsewhere-icon-warning').style.display, 'none', what);
    assert.deepEqual(images.filter(src => src.includes('logo.png')), [], what + ': the URL is not loaded');
  }
});

test('the same file can be picked again after an upload failed', async t => {
  let refuse = true;
  const { h, $, uploads } = await boot(t, { upload: () => (refuse ? { ok: false, status: 500, text: async () => '"disk full"' } : { ok: true, status: 200, text: async () => '"ok"' }) });
  const input = $('bannerDarkInput');
  // As a browser does: "change" fires only when the picked file is not the one the input already holds.
  let held = '';
  Object.defineProperty(input, 'value', { configurable: true, get: () => held, set: value => { held = value; } });
  const pick = async name => {
    if (held === name) return;
    held = name;
    Object.defineProperty(input, 'files', { configurable: true, get: () => (held ? [file(h, name, 'image/png')] : []) });
    input.dispatchEvent(new h.window.Event('change', { bubbles: true }));
    await settle(h.window);
  };
  await pick('banner.png');
  assert.match($('bannerDarkStatus').textContent, /disk full/);
  refuse = false;
  await pick('banner.png');
  assert.equal(uploads().length, 2, 'the second pick uploads too');
  assert.doesNotMatch($('bannerDarkStatus').textContent, /disk full/);
});

test('Branding uploads: only the picture on show is kept in memory, and none once the page is gone', async t => {
  const kept = new Set();
  const { h, $ } = await boot(t, { own: true, stored: ['favicon.ico'], kept });
  const seen = [kept.size];
  for (let i = 0; i < 3; i++) {
    drop(h, $('faviconDropZone'), file(h, 'favicon.png', 'image/png'));
    await settle(h.window);
    seen.push(kept.size);
  }
  h.page().dispatchEvent(new h.window.Event('viewdestroy'));
  assert.deepEqual([...seen, kept.size], [1, 1, 1, 1, 0], 'as the page opens, after each of three uploads, and once it is gone');
});

test('Branding uploads: a picture that comes after the page was left is not kept in memory', async t => {
  let come;
  const kept = new Set();
  const { h, requests } = await boot(t, { own: true, stored: ['favicon.ico'], kept, pictureComes: new Promise(resolve => { come = resolve; }) });
  assert.equal(requests.filter(r => r.url.includes('/BrandingImage')).length, 1, 'it is on its way');
  const page = h.page();
  page.dispatchEvent(new h.window.Event('viewdestroy'));
  page.remove();
  come();
  await settle(h.window);
  assert.equal(kept.size, 0);
});

test('Branding uploads: a picture chosen or dropped while the page still asks which slots hold one is uploaded and stays on show', async t => {
  let answerStatus;
  const stored = [];
  const { h, $, uploads } = await boot(t, { own: true, stored, statusComes: new Promise(resolve => { answerStatus = resolve; }) });
  stored.push('icon-transparent.png', 'favicon.ico'); // What the uploads store. The status was read before them.
  const input = $('iconTransparentInput');
  Object.defineProperty(input, 'files', { value: [file(h, 'logo.png', 'image/png')] });
  input.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  const opensIt = drop(h, $('faviconDropZone'), file(h, 'favicon.png', 'image/png'));
  await settle(h.window);
  assert.deepEqual(uploads().map(r => r.body.get('fileName')), ['icon-transparent.png', 'favicon.ico']);
  assert.equal(opensIt, false, 'the browser does not open the dropped file itself');
  answerStatus();
  await settle(h.window);
  const slot = name => [`${name}Status`, `${name}Preview`, `${name}Delete`].map((id, i) => (i ? $(id).style.display : $(id).textContent));
  assert.deepEqual([slot('iconTransparent'), slot('favicon')], [['✓ Uploaded', 'block', 'inline-block'], ['✓ Uploaded', 'block', 'inline-block']]);
  assert.equal($('bannerDarkPlaceholder').style.display, 'block', 'the other slots are drawn as the status says');
});
