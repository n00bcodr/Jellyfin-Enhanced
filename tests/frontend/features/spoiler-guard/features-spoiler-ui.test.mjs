import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';

function setup(t, html = '') {
  const h = createHarness({html});
  t.after(() => h.close());
  h.window.Date.now = () => 100000000;
  return h;
}

test('spoiler disable snooze is isolated per user and expires at exact boundary', t => {
  const h = setup(t); let user = 'a';
  h.window.ApiClient.getCurrentUserId = () => user;
  h.load('enhanced/spoilerguard/snooze.js');
  const api = h.JE.internals.spoilerGuard;
  assert.equal(api.isDisableSnoozed(), false);
  api.setDisableSnooze(); assert.equal(api.isDisableSnoozed(), true);
  user = 'b'; assert.equal(api.isDisableSnoozed(), false);
  user = null; api.setDisableSnooze(); assert.equal(h.window.localStorage.length, 1);
  user = 'a'; h.window.Date.now = () => 100900000;
  assert.equal(api.isDisableSnoozed(), false);
  assert.equal(h.window.localStorage.length, 0);
});

for (const value of ['NaN', 'Infinity', '-1', '0', '999999999999']) {
  test(`spoiler snooze rejects corrupt or implausible expiry ${value}`, t => {
    const h = setup(t); h.load('enhanced/spoilerguard/snooze.js');
    h.window.localStorage.setItem('je-spoiler-disable-snooze:user-a', value);
    assert.equal(h.JE.internals.spoilerGuard.isDisableSnoozed(), false);
    assert.equal(h.window.localStorage.length, 0);
  });
}

test('spoiler image refresh preserves URL parameters and replaces prior cache buster', t => {
  const h = setup(t); h.load('enhanced/spoilerguard/image-refresh.js');
  const bust = h.JE.internals.spoilerGuard.bustSpoilerImageUrl;
  for (const url of ['/Items/aa/Images/Primary?tag=abc&_sbcb=123&quality=90', '/Items/aa/Images/Primary?_sbcb=123&tag=abc&quality=90']) {
    const actual = new URL(bust(url, '_sbcb=456'), h.window.location.href);
    assert.equal(actual.searchParams.get('tag'), 'abc');
    assert.equal(actual.searchParams.get('quality'), '90');
    assert.deepEqual(actual.searchParams.getAll('_sbcb'), ['456']);
  }
  assert.equal(bust('/branding/logo.png', '_sbcb=456'), '/branding/logo.png');
});

test('spoiler refresh updates responsive image width and density candidates and backgrounds', t => {
  const h = setup(t, `<img id="density" src="/Items/aa/Images/Primary" srcset="/Items/aa/Images/Primary?q=1 1x, /Items/aa/Images/Primary?q=2 2x">
    <img id="width" src="/branding/logo.png" srcset="/Items/bb/Images/Primary?q=1 100w, /Items/bb/Images/Primary?q=2 200w">
    <picture><source srcset="/Items/cc/Images/Primary 300w"><img src="/branding/logo.png"></picture>
    <div id="background" style="background-image:url('/Items/dd/Images/Backdrop?tag=keep')"></div>`);
  h.load('enhanced/spoilerguard/image-refresh.js');
  h.JE.internals.spoilerGuard.refreshSpoilerableImages();
  for (const selector of ['#density', '#width', 'source']) {
    const srcset = h.document.querySelector(selector).getAttribute('srcset');
    for (const candidate of srcset.split(',')) {
      const [url, descriptor] = candidate.trim().split(/\s+/);
      assert.equal(new URL(url, h.window.location.href).searchParams.get('_sbcb'), '100000000');
      assert.match(descriptor, /^\d+[wx]$/);
    }
  }
  assert.equal(h.document.querySelector('#width').getAttribute('src'), '/branding/logo.png');
  assert.match(h.document.querySelector('#background').getAttribute('style'), /tag=keep&_sbcb=100000000/);
});

test('a picture that may stay is seen until the new one is there; one that may show too much goes at once', t => {
  const card = id => `<div id="${id}" style="background-image:url('/Items/${id}/Images/Primary?tag=sb-1')"></div>`;
  const h = setup(t, card('aa') + card('bb') + card('cc')), loading = [];
  h.window.Image = class { set src(url) { this.url = url; loading.push(this); } };
  for (const entry of ['ids', 'image-refresh']) h.load(`enhanced/spoilerguard/${entry}.js`);
  const style = id => h.document.getElementById(id).getAttribute('style');
  h.JE.internals.spoilerGuard.refreshSpoilerableImages(undefined, id => id !== 'cc');
  assert.match(style('cc'), /_sbcb=/);
  assert.doesNotMatch(style('aa') + style('bb'), /_sbcb=/, 'nothing goes blank');
  assert.deepEqual(loading.map(picture => picture.url), ['/Items/aa/Images/Primary?tag=sb-1&_sbcb=100000000', '/Items/bb/Images/Primary?tag=sb-1&_sbcb=100000000']);
  h.document.getElementById('bb').setAttribute('style', "background-image:url('/Items/dd/Images/Primary')");
  loading[0].onload(); loading[1].onerror();
  assert.match(style('aa'), /tag=sb-1&_sbcb=100000000/);
  assert.match(style('bb'), /Items\/dd\/Images\/Primary'/, 'Jellyfin shows another title there by now');
});

test('spoiler refresh reaches the pictures Jellyfin has not loaded yet or let go again', t => {
  const h = setup(t, `<div id="card" class="cardImageContainer lazy" data-src="/Items/aa/Images/Primary?tag=abc"></div>
    <img id="image" class="lazy" data-src="/Items/bb/Images/Primary?tag=def"><div id="other" class="lazy" data-src="/branding/logo.png"></div>`);
  for (const entry of ['ids', 'image-refresh']) h.load(`enhanced/spoilerguard/${entry}.js`);
  const src = id => h.document.getElementById(id).getAttribute('data-src');
  h.JE.internals.spoilerGuard.refreshSpoilerableImages(id => id === 'aa');
  assert.match(src('card'), /tag=abc&_sbcb=100000000$/); assert.equal(src('image'), '/Items/bb/Images/Primary?tag=def');
  h.JE.internals.spoilerGuard.refreshSpoilerableImages();
  assert.match(src('image'), /tag=def&_sbcb=100000000$/); assert.equal(src('other'), '/branding/logo.png');
});

test('a picture on its way when its episode is marked arrives under its old address and is asked for anew', async t => {
  const card = id => `<div id="${id}" class="cardImageContainer lazy lazy-hidden" data-src="/Items/${id}/Images/Primary?tag=abc"></div>`;
  const h = setup(t, `${card('aa')}${card('cc')}<img id="bb" class="lazy lazy-hidden" data-src="/Items/bb/Images/Primary?tag=def">`);
  for (const entry of ['ids', 'image-refresh']) h.load(`enhanced/spoilerguard/${entry}.js`);
  h.JE.internals.spoilerGuard.refreshSpoilerableImages(id => id !== 'cc');
  // imageLoader.js: the address it began with is written when the picture is there, and data-src goes.
  const element = id => h.document.getElementById(id);
  for (const id of ['aa', 'cc']) { element(id).style.backgroundImage = `url('/Items/${id}/Images/Primary?tag=abc')`; element(id).removeAttribute('data-src'); }
  element('bb').setAttribute('src', '/Items/bb/Images/Primary?tag=def'); element('bb').removeAttribute('data-src');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.match(element('aa').getAttribute('style'), /tag=abc&_sbcb=100000000/); assert.match(element('bb').getAttribute('src'), /tag=def&_sbcb=100000000$/);
  assert.doesNotMatch(element('cc').getAttribute('style'), /_sbcb/, 'another title is left alone');
});

test('a picture out of sight that is asked for anew several times loads once when it is shown', async t => {
  const h = setup(t, '<img id="aa" class="lazy lazy-hidden" data-src="/Items/aa/Images/Primary?tag=abc">'), picture = h.document.getElementById('aa');
  for (const entry of ['ids', 'image-refresh']) h.load(`enhanced/spoilerguard/${entry}.js`);
  for (const at of [1, 2, 3]) h.JE.internals.spoilerGuard.refreshSpoilerableImages(() => true, undefined, { around: h.document, at });
  picture.setAttribute('src', '/Items/aa/Images/Primary?tag=abc'); picture.removeAttribute('data-src');
  const loads = [], watch = new h.window.MutationObserver(changes => loads.push(...changes)); watch.observe(picture, { attributes: true, attributeFilter: ['src'] });
  await new Promise(resolve => setTimeout(resolve, 0)); watch.disconnect();
  assert.equal(loads.length, 1); assert.match(picture.getAttribute('src'), /_sbcb=3$/);
});

function settingsTab(t, pluginConfig, prefs = {}) {
  const h = setup(t);
  const saved = [];
  Object.assign(h.JE, { pluginConfig: { SpoilerBlurEnabled: true, ...pluginConfig }, t: key => key, icon: () => '', IconName: { BLUR_ON: 'blur_on' } });
  h.JE.internals = { spoilerGuard: { getUserPrefs: () => ({ ...prefs }), whenLoaded: async () => {}, isStateLoaded: () => true, isLoadOk: () => true, setUserPrefs: async next => { saved.push({ ...next }); } } };
  h.load('enhanced/spoilerguard/settings-tab.js');
  const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: h.document.body, resetAutoCloseTimer() {} };
  h.document.body.innerHTML = h.JE.internals.spoilerGuard.buildSettingsHtml(ctx);
  return { h, ctx, saved, ids: [...h.document.querySelectorAll('input[id^="sbPref"]')].map(box => box.id) };
}

test('spoiler settings seek-preview row follows the admin trickplay switch and sits after Reviews', t => {
  const { ids } = settingsTab(t, { SpoilerAdvancedMode: true });
  assert.equal(ids.indexOf('sbPrefHideTrickplay'), ids.indexOf('sbPrefHideReviews') + 1);
  assert.equal(ids.indexOf('sbPrefUseAdvancedCategories'), ids.indexOf('sbPrefHideTrickplay') + 1);
  assert.equal(settingsTab(t, { SpoilerBlurTrickplay: false }).ids.includes('sbPrefHideTrickplay'), false);
});

test('spoiler settings seek-preview row reflects and saves the per-user opt-out', async t => {
  const { h, ctx, saved } = settingsTab(t, { SpoilerBlurTrickplay: true }, { HideTrickplay: false, HideReviews: null });
  const box = h.document.getElementById('sbPrefHideTrickplay');
  assert.equal(box.checked, false);
  assert.equal(box.dataset.pref, 'HideTrickplay');
  h.JE.internals.spoilerGuard.wireSettings(ctx);
  await new Promise(resolve => setTimeout(resolve, 0)); // let the initial preference sync finish
  assert.equal(box.checked, false);
  box.checked = true;
  box.dispatchEvent(new h.window.Event('change'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(saved, [{ HideTrickplay: null, HideReviews: null }]);
});

test('an account can pause the guard, show episode pictures and opt into first play independently', async t => {
  const { h, ctx, saved } = settingsTab(t, { SpoilerAutoEnableOnFirstPlay: false });
  h.JE.internals.spoilerGuard.wireSettings(ctx);
  await new Promise(resolve => setImmediate(resolve));
  for (const [key, initial, value] of [['AutoEnableOnFirstPlay', false, true], ['HideEpisodeThumbnails', true, false], ['Enabled', true, false]]) {
    const box = h.document.getElementById('sbPref' + key);
    assert.equal(box.checked, initial);
    box.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(saved.at(-1)[key], value);
  }
  assert.ok(!settingsTab(t, { SpoilerKeepEpisodeThumbnails: true }).ids.includes('sbPrefHideEpisodeThumbnails'));
  assert.ok(!settingsTab(t, { SpoilerAutoEnableSeries: false }).ids.includes('sbPrefAutoEnableOnFirstPlay'), 'first play only protects shows');
  assert.ok(settingsTab(t, { SpoilerAutoEnableSeries: true }).ids.includes('sbPrefAutoEnableOnFirstPlay'));
});

test('spoiler settings season-posters row sits after Tags, shows only while the admin hides season posters, and saves the opt-out (upstream 5d008a24)', async t => {
  const { ids } = settingsTab(t, {});
  assert.equal(ids.indexOf('sbPrefHideSeasonPosters'), ids.indexOf('sbPrefHideTags') + 1);
  assert.equal(ids.indexOf('sbPrefHideReviews'), ids.indexOf('sbPrefHideSeasonPosters') + 1);
  assert.equal(settingsTab(t, { SpoilerKeepSeasonPosters: true }).ids.includes('sbPrefHideSeasonPosters'), false);
  const { h, ctx, saved } = settingsTab(t, {}, { HideSeasonPosters: null });
  const box = h.document.getElementById('sbPrefHideSeasonPosters');
  assert.equal(box.checked, true);
  h.JE.internals.spoilerGuard.wireSettings(ctx);
  await new Promise(resolve => setTimeout(resolve, 0));
  box.checked = false;
  box.dispatchEvent(new h.window.Event('change'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(saved, [{ HideSeasonPosters: false }]);
});

test('the spoiler settings and the turn-off question escape their texts without waiting for the UI kit', async t => {
  const markup = '<img src=x onerror=alert(1)>';
  const h = setup(t);
  Object.assign(h.JE, { pluginConfig: { SpoilerBlurEnabled: true }, t: () => markup, icon: () => '', IconName: {} });
  assert.equal(h.JE.escapeHtml, undefined);
  h.JE.internals = { spoilerGuard: { getUserPrefs: () => ({}), whenLoaded: async () => {}, isStateLoaded: () => true, isLoadOk: () => true, setUserPrefs: async () => {}, isDisableSnoozed: () => false } };
  h.load('enhanced/spoilerguard/settings-tab.js');
  const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white' };
  h.document.body.innerHTML = h.JE.internals.spoilerGuard.buildSettingsHtml(ctx);
  assert.equal(h.document.querySelector('img'), null);
  const asked = deferred();
  h.window.Dashboard = { confirm: asked.resolve };
  h.load('enhanced/spoilerguard/dialog.js');
  void h.JE.internals.spoilerGuard.confirmDisableSpoiler();
  h.document.body.innerHTML = await asked.promise;
  assert.equal(h.document.querySelector('img'), null);
  assert.ok(h.document.body.textContent.includes(markup));
});
