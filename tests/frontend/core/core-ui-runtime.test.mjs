import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CSS_80 } from '../helpers/chromium-80.mjs';
import { supportsIn } from '../helpers/older-chromium.mjs';
import { olderWords } from '../../../client/src/core/dom/older-words.ts';
import { createHarness } from '../helpers/harness.mjs';
import { advance, settle } from '../helpers/runtime/clock.mjs';

// Exercise the deployed IIFEs with actual DOM/MutationObserver behavior. Only time is controlled.
function setup(t, options = {}) {
    const h = createHarness(options);
    t.after(() => h.close());
    let next = 0;
    const timers = new Map(), frames = new Map();
    h.window.setTimeout = (callback, delay) => { const id = ++next; timers.set(id, { callback, delay }); return id; };
    h.window.clearTimeout = id => timers.delete(id);
    h.window.requestAnimationFrame = callback => { const id = ++next; frames.set(id, callback); return id; };
    h.window.cancelAnimationFrame = id => frames.delete(id);
    for (const name of ['dom-observer', 'ui-kit']) h.load(`core/${name}.js`);
    const timer = delay => {
        for (const [id, task] of [...timers]) if (task.delay === delay && timers.delete(id)) task.callback();
    };
    const frame = () => { for (const [id, callback] of [...frames]) if (frames.delete(id)) callback(); };
    return { ...h, dom: h.JE.core.dom, ui: h.JE.core.ui, timers, frames, timer, frame,
        paint() { frame(); timer(0); },
        async mutate() { h.document.body.append(h.document.createElement('div')); await Promise.resolve(); }
    };
}

test('body observer multiplexes, runs priorities synchronously and batches normal subscribers after paint', async t => {
    const h = setup(t), seen = [], batches = [];
    h.dom.onBodyMutation('normal', records => batches.push(records.length));
    h.dom.onBodyMutation('low', () => seen.push('low'), { priority: 2 });
    h.dom.onBodyMutation('high', () => seen.push('high'), { priority: 5 });
    await h.mutate(); await h.mutate();
    assert.deepEqual(seen, ['high', 'low', 'high', 'low']); assert.deepEqual(batches, []);
    assert.equal(h.frames.size, 1); assert.equal(h.timers.size, 1);
    h.frame(); assert.deepEqual(batches, []); h.timer(0);
    assert.deepEqual(batches, [2]); assert.equal(h.timers.size, 0);
});

test('a subscriber that looks for nothing in a card sleeps through card changes and gets only the rest of a mixed batch', async t => {
    const h = setup(t, { html: '<div id="row"><div class="card"><div class="cardBox"></div></div></div><p id="note"></p>' });
    const calls = { all: 0, now: 0, later: 0 }, heard = [];
    h.dom.onBodyMutation('all', () => calls.all++);
    h.dom.onBodyMutation('now', () => calls.now++, { priority: 1, outsideCards: true });
    h.dom.onBodyMutation('later', records => { calls.later++; heard.push(...records); }, { outsideCards: true });
    const row = h.document.getElementById('row'), box = row.querySelector('.cardBox');
    const node = (name, className = '') => { const el = h.document.createElement(name); el.className = className; return el; };
    const turn = async change => { change(); await Promise.resolve(); h.paint(); };
    // What a page of cards does after a move: overlays arrive slice by slice, whole cards join and leave.
    for (let i = 0; i < 20; i++) await turn(() => box.append(node('div', 'je-tag-host')));
    await turn(() => row.append(node('div', 'card'), node('div', 'overflowPortraitCard card')));
    await turn(() => row.lastElementChild.remove());
    // A tag drawn again: its old element is filled and dropped before the browser reports either.
    await turn(() => { const old = box.firstElementChild; old.append(node('div', 'rating-overlay-container')); old.replaceWith(node('div', 'je-tag-host')); });
    assert.deepEqual(calls, { all: 23, now: 0, later: 0 });
    await turn(() => { box.append(node('i')); h.document.body.append(node('div', 'actionSheet')); });
    assert.deepEqual(calls, { all: 24, now: 1, later: 1 });
    assert.deepEqual(heard.map(record => record.target.tagName), ['BODY']);
    // Neither a row of cards arriving inside a new section nor text outside a card is about cards alone.
    const section = node('section'); section.append(node('div', 'card'));
    await turn(() => row.append(section, node('div', 'card'))); assert.equal(calls.later, 2);
    await turn(() => { h.document.getElementById('note').textContent = 'x'; }); assert.equal(calls.later, 3);
});

test('a card-skipping subscriber never receives what was queued before it subscribed', async t => {
    const h = setup(t, { html: '<div class="card"></div>' }), late = [];
    h.dom.onBodyMutation('early', () => {}, { outsideCards: true }); h.dom.onBodyMutation('all', () => {});
    h.document.querySelector('.card').append('x', h.document.createElement('b')); await h.mutate();
    h.dom.onBodyMutation('late', records => late.push(records.length), { outsideCards: true });
    await h.mutate(); h.paint(); assert.deepEqual(late, [1]);
});

test('paint fallback runs once in hidden tabs and cancels its stale frame', t => {
    const h = setup(t), seen = [];
    h.dom.afterNextPaint(() => seen.push(1)); h.dom.afterNextPaint(() => seen.push(2));
    h.timer(250); assert.deepEqual(seen, [1, 2]); assert.equal(h.frames.size, 0);
    h.paint(); assert.deepEqual(seen, [1, 2]);
});

test('paint callbacks isolate exceptions and callbacks queued during delivery wait for another paint', t => {
    const h = setup(t), seen = [];
    h.expectConsoleError('Error in afterNextPaint callback');
    h.dom.afterNextPaint(() => { h.dom.afterNextPaint(() => seen.push('later')); throw Error('failed'); });
    h.dom.afterNextPaint(() => seen.push('current'));
    h.paint(); assert.deepEqual(seen, ['current']); h.paint(); assert.deepEqual(seen, ['current', 'later']);
});

test('player clock/cue noise is ignored but mixed batches retain all original records', async t => {
    const h = setup(t, { html: '<div class="osdPositionText"><span></span></div><div class="videoSubtitlesInner"></div>' });
    const batches = []; h.dom.onBodyMutation('watch', records => batches.push(records), { priority: 1 });
    h.document.querySelector('.osdPositionText span').textContent = '10';
    h.document.querySelector('.videoSubtitlesInner').innerHTML = '<i>cue</i>';
    await Promise.resolve(); assert.equal(batches.length, 0);
    h.document.querySelector('.osdPositionText span').textContent = '11';
    await h.mutate(); assert.equal(batches.length, 1); assert.equal(batches[0].length, 2);
});

test('replaced and newly registered subscribers never receive previously queued mutations', async t => {
    const h = setup(t), seen = [];
    h.dom.onBodyMutation('keep', () => seen.push('keep'));
    const old = h.dom.onBodyMutation('same', () => seen.push('old'));
    await h.mutate();
    h.dom.onBodyMutation('same', () => seen.push('replacement'));
    h.dom.onBodyMutation('new', () => seen.push('new')); old.disconnect();
    h.paint(); assert.deepEqual(seen, ['keep']);
    await h.mutate(); h.paint(); assert.deepEqual(seen, ['keep', 'keep', 'replacement', 'new']);
});

test('priority teardown and resubscription cannot queue old records into the new generation', async t => {
    const h = setup(t), seen = [];
    h.dom.onBodyMutation('teardown', () => {
        h.dom.disconnectAllObservers();
        h.dom.onBodyMutation('next', () => seen.push('next'));
    }, { priority: 1 });
    await h.mutate(); h.paint(); assert.deepEqual(seen, []);
    await h.mutate(); h.paint(); assert.deepEqual(seen, ['next']);
});

test('priority removal/replacement uses subscription identity and isolates errors', async t => {
    const h = setup(t), seen = [];
    h.expectConsoleError('subscriber "first"');
    h.dom.onBodyMutation('first', () => {
        h.dom.removeBodySubscriber('removed');
        h.dom.onBodyMutation('replaced', () => seen.push('new'), { priority: 1 });
        throw Error('failure');
    }, { priority: 5 });
    h.dom.onBodyMutation('removed', () => seen.push('removed'), { priority: 2 });
    h.dom.onBodyMutation('replaced', () => seen.push('old'), { priority: 1 });
    h.dom.onBodyMutation('normal', () => seen.push('normal'));
    await h.mutate(); h.paint(); assert.deepEqual(seen, ['normal']);
});

for (const mode of ['body', 'dedicated']) test(`direct ${mode} handle teardown releases named registry and stale handles preserve replacement`, async t => {
    const h = setup(t), seen = [];
    const target = mode === 'body' ? h.document.body : h.document.createElement('section');
    h.document.body.append(target === h.document.body ? h.document.createElement('div') : target);
    const config = mode === 'body' ? { childList: true, subtree: true } : { attributes: true };
    const old = h.dom.createObserver('same', () => seen.push('old'), target, config);
    old.disconnect(); assert.equal(h.dom.getObserverCount(), 0);
    const current = h.dom.createObserver('same', () => seen.push('current'), target, config);
    old.disconnect(); assert.equal(h.dom.getObserverCount(), 1);
    target.setAttribute('data-change', 'yes'); await h.mutate(); h.paint();
    assert.deepEqual(seen, ['current']);
    current.disconnect(); assert.equal(h.dom.getObserverCount(), 0); assert.equal(h.dom.getBodySubscriberCount(), 0);
});

test('direct body subscription replaces a dedicated observer with the same name without leaking it', async t => {
    const h = setup(t), seen = [];
    h.dom.createObserver('same', () => seen.push('dedicated'), h.document.body, { attributes: true });
    h.dom.onBodyMutation('same', () => seen.push('body'));
    assert.equal(h.dom.getObserverCount(), 0);
    h.dom.disconnectObserver('same'); h.document.body.setAttribute('data-change', 'yes');
    await h.mutate(); h.paint(); assert.deepEqual(seen, []);
    assert.equal(h.dom.disconnectObserver('same'), false);
});

test('body subscription can become a dedicated observer and implicit old-value configs stay dedicated', async t => {
    const h = setup(t), seen = [];
    h.dom.onBodyMutation('same', () => seen.push('body'));
    h.dom.createObserver('same', records => seen.push(records[0].type), h.document.body,
        { childList: true, subtree: true, attributeOldValue: true });
    assert.equal(h.dom.getBodySubscriberCount(), 0);
    h.document.body.setAttribute('data-change', 'yes'); await Promise.resolve();
    assert.deepEqual(seen, ['attributes']);
    h.dom.disconnectAllObservers(); assert.equal(h.dom.getObserverCount(), 0);
});

test('wait teardown settles immediately and clears its timeout rather than waiting ten seconds', async t => {
    const h = setup(t); let settled = false;
    const pending = h.dom.waitForElement('.absent').then(value => { settled = true; return value; });
    h.dom.disconnectAllObservers(); await Promise.resolve();
    assert.equal(settled, true); assert.equal(await pending, null); assert.equal(h.timers.size, 0);
});

test('wait cancellation handles already-aborted and pending signals without late DOM effects', async t => {
    const h = setup(t), controller = new h.window.AbortController();
    let settled = false;
    const pending = h.dom.waitForElement('.absent', { signal: controller.signal }).then(value => { settled = true; return value; });
    controller.abort(); await Promise.resolve();
    assert.equal(settled, true); assert.equal(await pending, null); assert.equal(h.dom.getBodySubscriberCount(), 0);
    assert.equal(await h.dom.waitForElement('body', { signal: controller.signal }), null);
    assert.equal(h.timers.size, 0);
});

test('waits preserve root/predicate, timeout shorthand, quiet diagnostics and simultaneous resolution', async t => {
    const h = setup(t, { html: '<section><i class="match">old</i><i class="match">new</i></section>' });
    const warnings = []; h.window.console.warn = (...args) => warnings.push(args);
    const found = await h.dom.waitForElement('.match', { root: h.document.querySelector('section'), predicate: el => {
        if (el.textContent === 'old') throw Error('predicate'); return true;
    } });
    assert.equal(found.textContent, 'new'); assert.equal(warnings.length, 1);
    const one = h.dom.waitForElement('.future', 42), two = h.dom.waitForElement('.future', { timeout: 42, quiet: true });
    h.timer(42); assert.equal(await one, null); assert.equal(await two, null); assert.equal(warnings.length, 2);
    const a = h.dom.waitForElement('.appeared'), b = h.dom.waitForElement('.appeared');
    const element = h.document.createElement('div'); element.className = 'appeared'; h.document.body.append(element);
    await Promise.resolve(); h.paint(); assert.equal(await a, element); assert.equal(await b, element);
    assert.equal(h.dom.getBodySubscriberCount(), 0); assert.equal(h.timers.size, 0);
});

test('a full teardown cancels waits and all observation; reloading entries preserves facade and hooks', async t => {
    const h = setup(t), original = h.dom; let calls = 0;
    h.dom.onBodyMutation('retained', () => calls++, { priority: 1 });
    h.load('core/dom-observer.js'); h.load('core/ui-kit.js');
    assert.equal(h.JE.core.dom, original); assert.equal(h.JE.core.ui, h.ui);
    await h.mutate(); assert.equal(calls, 1);
    let settled = false; h.dom.waitForElement('.absent').then(() => { settled = true; });
    h.dom.disconnectAllObservers(); await Promise.resolve();
    assert.equal(settled, true); assert.equal(h.dom.getBodySubscriberCount(), 0);
});

test('a page that stays keeps its body subscribers: a cancelled unload prompt, a view left, a page kept for Back', async t => {
    const h = setup(t, { html: '<div id="view"></div>' }); let calls = 0;
    h.dom.onBodyMutation('retained', () => calls++, { priority: 1 });
    // "Stay on this page": beforeunload fires before the viewer decides.
    h.window.addEventListener('beforeunload', event => event.preventDefault(), { once: true });
    h.window.dispatchEvent(new h.window.Event('beforeunload', { cancelable: true }));
    await h.mutate(); assert.equal(calls, 1);
    // jellyfin-web sends a bubbling pagehide from each view it leaves.
    h.document.getElementById('view').dispatchEvent(new h.window.Event('pagehide', { bubbles: true }));
    await h.mutate(); assert.equal(calls, 2);
    // The back/forward cache may show this same document again.
    h.window.dispatchEvent(Object.assign(new h.window.Event('pagehide'), { persisted: true }));
    await h.mutate(); assert.equal(calls, 3);
    assert.equal(h.dom.getBodySubscriberCount(), 1);
});

test('UI facade escapes values, retains aliases, deduplicates CSS and renders skeletons', t => {
    const h = setup(t);
    assert.equal(h.JE.escapeHtml, h.ui.escapeHtml); assert.equal(h.JE.toast, h.ui.toast);
    assert.equal(h.ui.escapeHtml(null), ''); assert.equal(h.ui.escapeHtml(42), '42');
    assert.equal(h.ui.escapeHtml('&<>"\''), '&amp;&lt;&gt;&quot;&#039;');
    h.ui.injectCss('test', 'first'); h.ui.injectCss('test', 'second');
    assert.equal(h.document.querySelectorAll('#test').length, 1); assert.equal(h.document.getElementById('test').textContent, 'second');
    assert.equal(h.ui.removeCss('test'), true); assert.equal(h.ui.removeCss('test'), false);
    const rows = h.ui.createSkeletonRows(['<img>', null], 2);
    assert.equal(rows.getAttribute('role'), 'status'); assert.equal(rows.querySelectorAll('.card').length, 4);
    assert.equal(rows.querySelector('h2').textContent, '<img>'); assert.equal(rows.querySelectorAll('img').length, 0);
    const grid = h.document.createElement('div'); grid.innerHTML = h.ui.skeletonGridHtml(3, { label: '"<>', minWidth: '12em', height: '4em' });
    assert.equal(grid.querySelectorAll('.je-skeleton-block').length, 3); assert.equal(grid.firstChild.getAttribute('aria-label'), '"<>');
    assert.equal(h.document.querySelectorAll('#je-skeleton-css').length, 1);
    assert.equal(h.ui.isTvLayout(), false); h.document.documentElement.classList.add('layout-tv'); assert.equal(h.ui.isTvLayout(), true);
});

test('toast uses dynamic theme/configuration, accepts escaped markup and preserves focused control', t => {
    const h = setup(t, { html: '<button id="focus">focus</button>', JE: { CONFIG: { TOAST_DURATION: 80 }, themer: { getThemeVariables: () => ({ secondaryBg: 'red', primaryAccent: 'blue', blur: '5px' }) } } });
    h.document.querySelector('button').focus(); const focused = h.document.activeElement;
    h.JE.toast('<b>Localized</b>'); const toast = h.document.querySelector('.jellyfin-enhanced-toast');
    assert.equal(toast.querySelector('b').textContent, 'Localized'); assert.equal(toast.style.background, 'red');
    assert.equal(h.document.activeElement, focused); h.timer(10); assert.equal(toast.style.transform, 'translateX(0)');
    h.timer(80); assert.equal(toast.isConnected, true); h.timer(300); assert.equal(toast.isConnected, false);
    h.JE.toast('zero', 0); h.timer(0); h.timer(300); assert.equal(h.document.querySelector('.jellyfin-enhanced-toast'), null);
});

test('a screen reader hears a toast: it comes into a line that was there before, and one that tells of a failure is an "alert"', t => {
    const h = setup(t, { JE: { CONFIG: { TOAST_DURATION: 80 } } }), body = h.document.body, line = body.querySelector('[aria-live="polite"]');
    assert.ok(line, 'the line is there before the first message: what comes together with its line is not read');
    const saved = h.JE.toast('<b>Saved</b>'), skipped = h.JE.toast('Skipped', 3000, { action: { label: 'Undo', onClick() {} } });
    assert.deepEqual([...line.children], [saved, skipped]);
    assert.equal(line.getAttribute('aria-atomic'), null, 'only the new one is read');

    // An alert is read wherever it comes up. (Not in the line: some would read it twice.)
    const seen = new h.window.MutationObserver(() => {});
    seen.observe(body, { childList: true, subtree: true });
    const failed = h.JE.toast('Not saved', 3000, { failed: true }), [came, filled] = seen.takeRecords();
    seen.disconnect();
    assert.equal(failed.getAttribute('role'), 'alert');
    assert.equal(came.target, body); assert.equal(came.addedNodes[0], failed);
    assert.equal(filled?.target, failed, 'the text arrives in an element that is on the page already');
    assert.equal(h.JE.toast('Saved', 3000, { failed: false }).parentElement, line);
    // What Jellyfin's own box shows is only said, also when toasts are off.
    h.JE.CONFIG.TOAST_DURATION = 0;
    assert.equal(h.JE.toast('Off'), null);
    const said = h.JE.toast('Shown by Jellyfin', 3000, { unseen: true });
    assert.equal(said.parentElement, line); assert.equal(said.style.clipPath, 'inset(50%)');
    h.JE.CONFIG.TOAST_DURATION = 80;
    // Something has taken the line away: the message is shown all the same, in a new one.
    line.remove();
    assert.equal(h.JE.toast('Saved').parentElement, body.querySelector('[aria-live="polite"]'));
});

test('the newest toast lies on top of those that are still there, whatever they tell; one lifted over a dialog stays above', t => {
    const h = setup(t), z = box => Number(box.style.zIndex);
    // All have the same corner: of two in the same layer the later one in the page is painted on top.
    const top = () => [...h.document.querySelectorAll('.jellyfin-enhanced-toast')].reduce((best, box) => (z(box) >= z(best) ? box : best)).textContent;
    const said = (text, ...more) => { h.JE.toast(text, ...more); return top(); };
    assert.equal(said('Not saved', 6000, { failed: true }), 'Not saved');
    assert.equal(said('Saved'), 'Saved');
    assert.equal(said('Not saved again', 6000, { failed: true }), 'Not saved again');
    assert.equal(said('Hidden', 3000, { action: { label: 'Undo', onClick() {} } }), 'HiddenUndo');
    // What is only said changes nothing on the screen; a third message leaves the others in the order they came.
    assert.equal(said('Not hidden', 6000, { failed: true }), 'Not hidden');
    h.JE.toast('Removed', 3000, { unseen: true });
    assert.equal(top(), 'Not hidden');
    h.JE.toast('Saved').remove();
    assert.equal(top(), 'Not hidden');
    // The other way round: the failure is the older one, and it stands after the line in the page.
    h.document.querySelectorAll('.jellyfin-enhanced-toast').forEach(box => box.remove());
    said('Not saved', 6000, { failed: true });
    assert.equal(said('Hidden', 6000, { action: { label: 'Undo', onClick() {} } }), 'HiddenUndo');
    h.JE.toast('Saved').remove();
    assert.equal(top(), 'HiddenUndo');
    h.JE.toast('Over the dialog', 5000, { failed: true }).style.zIndex = '100002';
    assert.equal(said('Saved'), 'Over the dialog');
});

test('toast: quick repeats take the place of the one before, one with a button or a longer time stays', t => {
    const h = setup(t), shown = () => [...h.document.querySelectorAll('.jellyfin-enhanced-toast')].map(el => el.firstChild.textContent);
    for (const speed of ['1.25x', '1.5x', '1.75x', '2x', '2.5x']) h.JE.toast(speed);
    assert.deepEqual(shown(), ['2.5x'], 'one layer for five presses');
    assert.equal(h.document.querySelector('.jellyfin-enhanced-toast').style.transform, 'translateX(0)', 'it is in its place at once');
    h.JE.toast('hidden', undefined, { action: { label: 'Undo', onClick() {} } }); h.JE.toast('speed');
    assert.deepEqual(shown(), ['2.5x', 'hidden', 'speed']);
    h.JE.toast('the save failed', 6000); h.JE.toast('later');
    assert.deepEqual(shown(), ['2.5x', 'hidden', 'the save failed', 'later'], 'what is to be read for longer is still there afterwards');
});

function touch(h, target, type, { id = 1, x = 0, y = 0, changed, touches, targetTouches } = {}) {
    const point = { identifier: id, clientX: x, clientY: y, target };
    const active = type === 'touchend' || type === 'touchcancel' ? [] : [point];
    const event = new h.window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { changedTouches: changed ?? [point], touches: touches ?? active, targetTouches: targetTouches ?? active });
    target.dispatchEvent(event); return event;
}
for (const delegated of [false, true]) {
    test(`tap classifier preserves taps, swipes, cancellation and independent targets (delegated=${delegated})`, t => {
        const h = setup(t, { html: '<section><button id="a"><span>A</span></button><button id="b">B</button></section>' });
        const root = h.document.querySelector('section'), a = h.document.querySelector('#a'), b = h.document.querySelector('#b'), seen = [];
        if (delegated) h.ui.addDelegatedTouchTapListener(root, target => target.closest('button'), (event, el) => { seen.push(el.id); event.preventDefault(); });
        else for (const el of [a, b]) h.ui.addTouchTapListener(el, event => { seen.push(el.id); event.preventDefault(); });
        touch(h, a, 'touchstart'); assert.equal(touch(h, a, 'touchend').defaultPrevented, true);
        touch(h, a, 'touchstart'); touch(h, a, 'touchmove', { x: 11 });
        assert.equal(touch(h, a, 'touchend').defaultPrevented, true);
        touch(h, a, 'touchstart'); assert.equal(touch(h, a, 'touchend', { y: 11 }).defaultPrevented, true);
        touch(h, a, 'touchstart'); touch(h, a, 'touchcancel'); touch(h, a, 'touchend');
        touch(h, b, 'touchstart', { id: 2 }); touch(h, b, 'touchend', { id: 2 });
        assert.deepEqual(seen, ['a', 'b']);
    });
    test(`tap classifier rejects fling stops only in the scrolled ancestor (delegated=${delegated})`, t => {
        const h = setup(t, { html: '<section id="one"><button>A</button></section><section id="two"><button>B</button></section>' });
        let now = 1000; h.window.Date.now = () => now;
        const buttons = [...h.document.querySelectorAll('button')], seen = [];
        if (delegated) h.ui.addDelegatedTouchTapListener(h.document.body, target => target.closest('button'), (_, el) => seen.push(el.textContent));
        else for (const el of buttons) h.ui.addTouchTapListener(el, () => seen.push(el.textContent));
        h.document.querySelector('#one').dispatchEvent(new h.window.Event('scroll'));
        for (const el of buttons) { touch(h, el, 'touchstart'); touch(h, el, 'touchend'); }
        assert.deepEqual(seen, ['B']); now += 100;
        touch(h, buttons[0], 'touchstart'); touch(h, buttons[0], 'touchend'); assert.deepEqual(seen, ['B', 'A']);
    });
}

test('late subscribers see only the suffix captured after registration while existing subscribers share a batch', async t => {
    const h = setup(t), batches = [];
    h.dom.onBodyMutation('first', records => batches.push(records));
    h.dom.onBodyMutation('second', records => batches.push(records));
    await h.mutate(); h.dom.onBodyMutation('late', records => batches.push(records)); await h.mutate();
    h.paint(); assert.deepEqual(batches.map(batch => batch.length), [2, 2, 1]); assert.equal(batches[0], batches[1]);
});

test('a predicate that aborts its wait cannot leave a timer/subscription or return an aborted match', async t => {
    const h = setup(t), controller = new h.window.AbortController();
    const result = await h.dom.waitForElement('body', { signal: controller.signal, predicate: () => { controller.abort(); return true; } });
    assert.equal(result, null); assert.equal(h.dom.getBodySubscriberCount(), 0); assert.equal(h.timers.size, 0);
});

test('document and documentElement observers use one native body observer, complex observers retain native records', async t => {
    const h = createHarness(); t.after(() => h.close());
    let created = 0; const Native = h.window.MutationObserver;
    h.window.MutationObserver = class extends Native { constructor(callback) { super(callback); created++; } };
    h.load('core/dom-observer.js'); const dom = h.JE.core.dom;
    dom.onBodyMutation('direct', () => {});
    dom.createObserver('document', () => {}, h.document, { childList: true, subtree: true });
    dom.createObserver('root', () => {}, h.document.documentElement, { childList: true, subtree: true });
    assert.equal(created, 1); assert.equal(dom.getObserverCount(), 2); assert.equal(dom.getBodySubscriberCount(), 3);
    const native = dom.createObserver('attributes', () => {}, h.document.body, { attributes: true });
    h.document.body.setAttribute('data-probe', 'one');
    const records = native.takeRecords(); assert.equal(records.length, 1); assert.equal(records[0].type, 'attributes');
    native.disconnect(); dom.disconnectAllObservers();
    assert.equal(created, 2); assert.equal(dom.getObserverCount(), 0); assert.equal(dom.getBodySubscriberCount(), 0);
});

for (const delegated of [false, true]) test(`tap ignores other contacts and cancels a second contact on its own element (delegated=${delegated})`, t => {
    const h = setup(t, { html: '<section><button>A</button><aside>resting contact</aside></section>' });
    const button = h.document.querySelector('button'), other = h.document.querySelector('aside'); let taps = 0;
    if (delegated) h.ui.addDelegatedTouchTapListener(h.document.body, el => el.closest('button'), () => taps++);
    else h.ui.addTouchTapListener(button, () => taps++);
    const unrelated = { identifier: 99, clientX: 30, clientY: 30, target: other };
    const own = { identifier: 1, clientX: 0, clientY: 0, target: button };
    touch(h, button, 'touchstart', { changed: [unrelated, own], touches: [unrelated, own], targetTouches: [own] });
    touch(h, button, 'touchend', { changed: [own], touches: [unrelated], targetTouches: [] }); assert.equal(taps, 1);
    touch(h, button, 'touchstart');
    touch(h, button, 'touchstart', { id: 2, targetTouches: [own, { ...own, identifier: 2 }] });
    touch(h, button, 'touchend'); touch(h, button, 'touchend', { id: 2 }); assert.equal(taps, 1);
    touch(h, button, 'touchstart'); touch(h, button, 'touchend'); assert.equal(taps, 2);
});

for (const shared of [false, true]) test(`callback observer handle disconnects only its own named observer (shared=${shared})`, async t => {
    const h = setup(t); let received, other = 0;
    h.dom.onBodyMutation('other', () => other++);
    const handle = h.dom.createObserver('self', (_records, observer) => { received = observer; observer.disconnect(); },
        h.document.body, shared ? { childList: true, subtree: true } : { attributes: true });
    h.document.body.setAttribute('data-probe', '1'); await h.mutate(); h.paint();
    assert.equal(received, handle); assert.equal(h.dom.getObserverCount(), 0);
    assert.equal(other, 1); await h.mutate(); h.paint(); assert.equal(other, 2);
});

test('dedicated observer supports observe after disconnect and follows the same managed lifetime', async t => {
    const h = setup(t); let calls = 0;
    const handle = h.dom.createObserver('reused', () => calls++, h.document.body, { attributes: true });
    assert.equal(handle instanceof h.window.MutationObserver, true);
    handle.disconnect(); handle.observe(h.document.body, { attributes: true });
    assert.equal(h.dom.getObserverCount(), 1);
    h.document.body.setAttribute('data-probe', '1'); await Promise.resolve(); assert.equal(calls, 1);
    h.dom.disconnectAllObservers(); h.document.body.setAttribute('data-probe', '2');
    await Promise.resolve(); assert.equal(calls, 1); assert.equal(h.dom.getObserverCount(), 0);
});

for (const match of [false, true]) test(`initial wait predicate teardown cancels even when it returns ${match}`, async t => {
    const h = setup(t);
    const result = await h.dom.waitForElement('body', { predicate: () => {
        h.dom.disconnectAllObservers();
        return match;
    } });
    assert.equal(result, null);
    assert.equal(h.dom.getBodySubscriberCount(), 0);
    assert.equal(h.timers.size, 0);
});

test('the page counts as scrolling until nothing has scrolled for a quarter of a second, and no timer runs for it', t => {
    const h = setup(t); let now = 1000; h.window.performance.now = () => now;
    const scroll = () => h.document.dispatchEvent(new h.window.Event('scroll'));
    assert.equal(h.ui.isScrolling(), false);
    scroll(); now += 200; assert.equal(h.ui.isScrolling(), true); scroll(); now += 249; assert.equal(h.ui.isScrolling(), true);
    now += 1; assert.equal(h.ui.isScrolling(), false); assert.equal(h.timers.size, 0);
});

// Chromium 80 to 87 (older Tizen and webOS TVs) drops `inset`, the gap of a flex row, a rule with `:is()` in its list and more:
// Home's tags lay on top of each other in one corner. client/src/core/dom/old-styles.ts says JE's styles there in older words, from
// a group of files that the core asks the loader for in such a browser alone.
const { groups: GROUPS } = JSON.parse(readFileSync(new URL('../../../Jellyfin.Plugin.JellyfinEnhanced/js/component-groups.json', import.meta.url), 'utf8'));
async function oldPage(t, { html = '<i class="je-a je-tag-host"></i>', dir = '', css = CSS_80, answers = true, core = {} } = {}) {
    const asked = [], views = [], loaded = new Set();
    const h = createHarness({ html, JE: { t: String, currentSettings: {}, core: { navigation: { onNavigate(view) { views.push(view); } }, ...core }, loader: {
        async ensure(ids) {
            asked.push(ids.join());
            await Promise.resolve(); // (What is asked for runs after the core.)
            for (const id of ids) if (page.answers && !loaded.has(id) && loaded.add(id)) GROUPS.find(group => group.id === id).modules.forEach(module => h.load(module));
        }
    } } });
    t.after(() => h.close());
    h.window.CSS = css; h.document.documentElement.dir = dir;
    const page = { ...h, answers, asked, view: () => views.forEach(view => view()), async add(text, parent = h.document.head, id = 'je-styles') {
        const style = h.document.createElement('style');
        style.id = id; style.textContent = text; parent.append(style); await Promise.resolve();
        return style;
    } };
    h.load('core/dom-observer.js'); await Promise.resolve();
    return page;
}
const close = rule => rule.replace(/\s+/g, ' ').replace(/ ?([{}:;,>!]) ?/g, '$1').replace(/;}/g, '}');
const said = style => [...style.sheet.cssRules].map(rule => close(rule.cssText));
const space = (side, size) => `--je-gap-${side}:${size};margin-${side}:var(--je-${side},${size})!important`;
const end = (selector, size, side = 'right', before) => `${selector}>:not(:last-child),${selector}>[data-je-text]{${space(side, size)}${before ? `;${space(before, '0px')}` : ''}}`;
const lines = (selector, size) => `${selector}{${['top', 'bottom'].map(side => space(side, size)).join(';')}}`;

for (const [name, css, rules, dir] of [
    ['a tag stack keeps to its own corner', '.je-tag-host > :is([data-je-slot="tl"], [data-je-slot="tr"]) { inset: var(--je-edge); }',
        ['.je-tag-host>[data-je-slot="tl"],.je-tag-host>[data-je-slot="tr"]{top:var(--je-edge);right:var(--je-edge);bottom:var(--je-edge);left:var(--je-edge)}']],
    ['distances and paddings by reading direction', '.je-a { inset-inline-start: 1px; inset-block: 2px 3px; padding-inline: 4px 5px; padding: 6px; }',
        ['.je-a{right:1px;top:2px;bottom:3px;padding-right:4px;padding-left:5px;padding:6px}'], 'rtl'],
    ['selectors written out', '.je-a:where(b, .c) .d:not(.e, :is(.f, .g)), .je-h:focus-visible { color: red; }',
        [`${['b.je-a', '.je-a.c'].map(one => `:-webkit-any(${one}) .d:-webkit-any(:not(.e):not(.f):not(.g)),`).join('')}.je-h:focus{color:red}`]],
    ['a rule written out weighs what it did, and gives way to the same ones', '.je-a[b]>.c > :where(.d), .je-a:is(.c.d, e, #f) { color: red; } :where(.je-a) { color: red; }',
        [':-webkit-any(.je-a[b])>.c>.d,:-webkit-any(.je-a.c.d):not(#je-none),:-webkit-any(e.je-a):not(#je-none),.je-a#f{color:red}']],
    ['a path among several, inside and outside of what is around it', '.je-a :is(.m .t, .b > .u) { color: red; }', ['.je-a .m .t,.m .je-a .t,.je-a .b>.u{color:red}']],
    ['a path in a :not() is no word of theirs, and what only looks for one has the rule for all', '.je-a:where(:not([x] *)), .je-a:not([y] .z, .b) { color: red; }', ['.je-a,.je-a:not(.b):not(.je-none){color:red}']],
    ['one selector that nobody knows does not take the others along', '.je-a:has(b), .je-c { color: red; }', ['.je-a:has(b){color:red}', '.je-c{color:red}']],
    ['the space of a row, and none of its own where there is none', '.je-a { display: flex; gap: 8px; } .je-b { display: grid; gap: 8px; }',
        ['.je-a{display:flex;gap:8px}', end('.je-a', '8px'), '.je-b{display:grid;gap:8px}']],
    ['the space of a column, also when only a screen turns the row into one', '.je-a { display: flex; gap: 1px 2px; } @media (max-width: 9px) { .je-p .je-a { flex-direction: column; } }',
        ['.je-a{display:flex;gap:1px 2px}', end('.je-a', '2px'), `@media (max-width:9px){.je-p .je-a{flex-direction:column}${end('.je-p .je-a', '1px', 'bottom', 'right')}}`]],
    ['the space between lines', '.je-a { display: flex; flex-wrap: wrap; gap: 4px; }',
        ['.je-a{display:flex;flex-wrap:wrap;gap:4px}', end('.je-a', '4px'), lines('.je-a>*', 'calc(4px/2)'), '.je-a{column-gap:calc(2*(4px))}']],
    ['the space of a box that a condition turns, whatever the first rule was called', '.je-tag-host > .je-a { display: flex; gap: 4px; } .je-tag-host > .je-a[data-je="x"] { flex-direction: column; } .je-a[data-je="x"].je-c { flex-direction: column-reverse; }',
        ['.je-tag-host>.je-a{display:flex;gap:4px}', end('.je-tag-host>.je-a', '4px'), '.je-tag-host>.je-a[data-je="x"]{flex-direction:column}', end('.je-tag-host>.je-a[data-je="x"]', '4px', 'bottom', 'right'),
            '.je-a[data-je="x"].je-c{flex-direction:column-reverse}', end('.je-a[data-je="x"].je-c', '4px', 'top', 'bottom')]],
    ['what a rule for a state says of a box is not true of it always', '.je-a { display: flex; gap: 3px; } .je-a:empty { display: none; } .je-p .je-a { gap: 2px; }',
        ['.je-a{display:flex;gap:3px}', end('.je-a', '3px'), '.je-a:empty{display:none}', '.je-p .je-a{gap:2px}', end('.je-p .je-a', '2px')]],
    ['the space of a row whose groups are no boxes of their own, also when the sheet says that before it says of the row', '.je-a > .je-g { display: contents; } .je-a { display: flex; flex-wrap: wrap; gap: 2px 3px; } .je-z > .je-g { display: contents; }',
        ['.je-a>.je-g{display:contents}', '.je-a{display:flex;flex-wrap:wrap;gap:2px 3px}', end('.je-a', '3px'), lines('.je-a>*', 'calc(2px/2)'), '.je-a{column-gap:calc(2*(3px))}', '.je-z>.je-g{display:contents}',
            `.je-a>.je-g>:nth-child(n){${['top', 'bottom'].map(side => space(side, 'calc(2px/2)')).join(';')};${['right', 'left'].map(side => space(side, '0px')).join(';')}}`,
            `.je-a>.je-g>:not(:last-child),.je-a>.je-g:not(:last-child)>*{${space('right', '3px')}}`]],
    ['a margin of its own beside the space', '.je-a { margin: 0 40px 0 auto; gap: 0; }',
        ['.je-a{--je-top:calc(0px + var(--je-gap-top,0px));margin-top:var(--je-top);--je-right:calc(40px + var(--je-gap-right,0px));margin-right:var(--je-right);--je-bottom:calc(0px + var(--je-gap-bottom,0px));margin-bottom:var(--je-bottom);--je-left:auto;margin-left:var(--je-left);gap:0}']],
    ['a margin that takes the free room, also when only a variable says so', '.je-a { margin-left: var(--x, auto); gap: 0; }', ['.je-a{--je-left:var(--x,auto);margin-left:var(--je-left);gap:0}']],
    ['a mixed colour', '.je-a { color: color-mix(in srgb, var(--x, #00a4dc) 60%, currentColor); background: color-mix(in srgb, currentColor 8%, transparent); border-color: red; border-color: color-mix(in srgb, blue, red); }',
        ['.je-a{color:var(--x,#00a4dc);background:rgba(128,128,128,0.08);border-color:red}']],
    ['parts of a card and of the screen', '.je-a { top: clamp(6px, 4cqw, 10px); max-height: calc(100dvh - var(--x)); }',
        ['.je-a{top:clamp(6px,calc(4*1.7px),10px);max-height:calc(100vh - var(--x))}']],
    ['a box as high as its ratio, where it does not say how high', '.je-a { aspect-ratio: 2 / 3; } .je-b { aspect-ratio: auto 4 / 3; } .je-c { height: 126px; aspect-ratio: 2 / 3; }',
        ['.je-a{aspect-ratio:2 / 3}', '.je-a::before{content:"";float:left;padding-top:150%}', '.je-b{aspect-ratio:auto 4 / 3}', '.je-c{height:126px;aspect-ratio:2 / 3}']],
    ['what stands in quotes is no rule', String.raw`.je-a::after { content: "\"} .je-z { top: 1px; } /*"; inset: 0; }`,
        [String.raw`.je-a::after{content:"\"} .je-z { top: 1px; } /*";top:0;right:0;bottom:0;left:0}`]],
]) test(`in Chromium 80: ${name}`, async t => {
    const h = await oldPage(t, { dir });
    assert.deepEqual(said(await h.add(css)), rules.map(close));
});

test('in Chromium 80 a style that was there first, one that changes, one in the panel and one in the markup are translated too', async t => {
    const h = await oldPage(t, { html: '<style id="je-first">.je-a { inset: 0; }</style><div id="jellyfin-enhanced-panel" class="je-a je-b je-c"></div>' }), { document } = h;
    const left = '{top:0;right:0;bottom:0;left:0}', first = document.getElementById('je-first'), panel = document.getElementById('jellyfin-enhanced-panel');
    assert.deepEqual(said(first), [`.je-a${left}`]);
    first.textContent = '.je-b { inset: 0; }'; await Promise.resolve();
    assert.deepEqual(said(first), [`.je-b${left}`]);
    assert.equal(first.textContent, '.je-b { inset: 0; }');
    assert.deepEqual(said(await h.add('.je-c { inset: 0; }', panel)), [`.je-c${left}`]);
    const box = document.createElement('div');
    box.innerHTML = '<p style="color: red; display: flex; gap: 8px"><i></i> Text</p>'; panel.append(box); await Promise.resolve();
    const row = box.querySelector('p'), name = `[data-je-old="${row.getAttribute('data-je-old')}"]`;
    const extra = [...document.querySelectorAll('style')].find(style => !style.textContent);
    assert.deepEqual(said(extra), [`${name}{display:flex;gap:8px}`, end(name, '8px')]);
    assert.ok(row.firstElementChild.matches('[data-je-text]'), 'an icon with only text after it has the space too');
    row.style.gap = ''; row.append('.'); await Promise.resolve();
    assert.equal(row.hasAttribute('data-je-old'), false, 'a box is looked at again when something is put into it');
    box.innerHTML = '<p style="display: flex; gap: 8px} .je-z { color: red"></p>'; await Promise.resolve();
    assert.doesNotMatch(said(extra).join(), /je-z/, 'what stands in the markup of one element is no rule for others');
});

test('before Chromium 80 what is hidden can be shown again, and a style put together by code stays', async t => {
    const h = await oldPage(t, { css: { supports: supportsIn(69) }, core: { olderWords: olderWords(() => ({ width: 1920, height: 1080, rem: 16 }), () => '') } }), style = await h.add('');
    h.document.body.insertAdjacentHTML('beforeend', '<p class="je-row" style="display: none; margin: 1px"></p>'); await Promise.resolve();
    assert.doesNotMatch([...h.document.querySelectorAll('style')].map(said).join(), /display:none/);
    const late = h.document.head.appendChild(h.document.createElement('style')); late.id = 'je-late'; late.sheet.insertRule('.je-a { color: red; }', 0); await Promise.resolve();
    assert.deepEqual([said(style), said(late)], [[], ['.je-a{color:red}']]);
});

test('in Chromium 80 what is not of JE stays as it was written, whatever it names', async t => {
    const h = await oldPage(t, { html: '<div class="je-header-actions-host"></div><div class="je-dialog"></div><div id="pause-screen-overlay"></div>' }), { document } = h, { body } = document, css = '.je-tag-host, .je-dialog { inset: 0; }';
    const [header, dialog] = body.children, kept = ['.je-tag-host,.je-dialog{inset:0}'], told = ['.je-tag-host,.je-dialog{top:0;right:0;bottom:0;left:0}'];
    body.classList.add('je-tags-hide-on-hover');
    assert.deepEqual(said(await h.add(css, body, '')), kept, "the server's Custom CSS");
    assert.deepEqual(said(await h.add(css, document.head, 'other-plugin-styles')), kept, "another plugin's");
    assert.deepEqual(said(await h.add(css, dialog, '')), told, 'one in a dialog of JE');
    assert.deepEqual(said(await h.add('#pause-screen-overlay { inset: 0; }', document.head, 'pause-screen-style')), ['#pause-screen-overlay{top:0;right:0;bottom:0;left:0}'], 'one of JE with another name');
    for (const box of [body, header, dialog]) box.insertAdjacentHTML('beforeend', '<p style="display: flex; gap: 8px"><i></i></p>');
    await Promise.resolve();
    assert.deepEqual([...body.querySelectorAll('p')].map(one => one.parentElement.className + ' ' + one.hasAttribute('data-je-old')), ['je-header-actions-host false', 'je-dialog true', 'je-tags-hide-on-hover false']);
    // JE's chips under the title stand in a row of Jellyfin's, beside those of Jellyfin.
    body.insertAdjacentHTML('beforeend', ['', ' mediaInfoItem-audioLanguage', ' mediaInfoItem-fileSize', ' je-release-date'].map(name => `<div class="mediaInfoItem${name}" style="display: flex; gap: 8px"><i></i></div>`).join(''));
    await Promise.resolve();
    assert.deepEqual([...body.querySelectorAll('.mediaInfoItem')].map(one => one.hasAttribute('data-je-old')), [false, true, true, true]);
});

test('in Chromium 80 the file with the older words is asked for again by the next view when it did not come', async t => {
    const h = await oldPage(t, { answers: false }), style = await h.add('.je-a { inset: 0; }');
    assert.deepEqual([h.asked.length, said(style)], [1, ['.je-a{inset:0}']]);
    h.answers = true; h.view(); await Promise.resolve();
    assert.deepEqual([h.asked.length, said(style)], [2, ['.je-a{top:0;right:0;bottom:0;left:0}']]);
});

test('in Chromium 80 what stands before text has the space of the row, whatever the row is called', async t => {
    const h = await oldPage(t, { html: '<div class="je-a"><button class="first"><i></i> Text</button></div>' }), { body } = h.document;
    const spaced = name => body.querySelector(`.${name}`).firstElementChild.matches('[data-je-text]');
    body.firstElementChild.insertAdjacentHTML('beforeend', '<p><button class="tab"><i></i> Text</button><button class="blank"><i></i> </button><button class="last">Text <i></i></button><button class="later"><i></i></button></p>');
    await Promise.resolve(); body.querySelector('.later').append('Text'); await Promise.resolve();
    assert.deepEqual(['first', 'tab', 'later', 'blank', 'last'].map(spaced), [true, true, true, false, false]);
});

test('in Chromium 80 a style for what is not open is left alone until that comes', async t => {
    const h = await oldPage(t, { html: '<div class="card je-here"></div>' }), { document } = h, { body } = document, [here, theirs, any, dialog, inside, later] = await Promise.all([
        '/* .no */ .no, .card .je-here { inset: 0; }', '.je-no .card, b .card { inset: 0; }', '.je-no { top: 0; } html[dir] { inset: 0; }',
        ':root { --je-x: 1px; } .card:not(.je-here) .je-window:is(.card, p) { inset: 0; }', ':is(.a, .je-q) > [data-je-p] { inset: 0; }', '.je-here.je-later { inset: 0; }'].map(css => h.add(css)));
    const done = () => [here, theirs, any, dialog, inside, later].map(style => said(style).some(rule => rule.endsWith('{top:0;right:0;bottom:0;left:0}')));
    assert.deepEqual(done(), [true, true, true, false, false, false]);
    body.insertAdjacentHTML('beforeend', '<div><p id="x" class="b je-window"></p></div>'); await Promise.resolve();
    assert.deepEqual(done(), [true, true, true, true, false, false], 'before anybody sees it');
    body.insertAdjacentHTML('beforeend', '<p class="a"><i data-je-p></i></p>'); await Promise.resolve();
    assert.deepEqual(done(), [true, true, true, true, true, false]);
    body.firstElementChild.classList.add('je-later'); await Promise.resolve();
    assert.deepEqual(done(), [true, true, true, true, true, true], 'also when an element that is there becomes one');
});

test('in Chromium 80 a row that scrolls and the bar of the player give the translation nothing to do', async t => {
    const h = await oldPage(t, { html: '<div class="je-row"></div>' }), row = h.document.querySelector('.je-row'); let seen = 0;
    row.getAttribute = () => { seen++; return null; };
    for (let i = 0; i < 9; i++) { row.style.transform = `translateX(${i}px)`; await Promise.resolve(); }
    assert.equal(seen, 0);
    row.append(h.document.createElement('i')); await Promise.resolve();
    assert.equal(seen, 1);
});

test('a current browser loads nothing for it and keeps every style as it is, and Chromium 80 those of others', async t => {
    const css = '.je-a { inset: 0; gap: 8px; }', now = await oldPage(t, { css: { escape: String, supports: () => true } }), bare = await oldPage(t, { css: { escape: String } }), old = await oldPage(t);
    for (const h of [now, bare]) {
        assert.deepEqual(said(await h.add(css)), ['.je-a{inset:0;gap:8px}']);
        assert.equal(h.document.querySelectorAll('style').length, 1);
        assert.deepEqual(h.asked, []);
        h.load('enhanced/player/subtitles.js'); // With the player or the settings it comes in every browser.
        assert.deepEqual(said(await h.add(css)), ['.je-a{inset:0;gap:8px}']);
    }
    assert.deepEqual(said(await old.add('.theirs { inset: 0; gap: 8px; }')), ['.theirs{inset:0;gap:8px}']);
});

/** Home, a film's page on a phone, and simple windows over it. */
function phone(t, { layout = 'mobile', state = {}, url = 'http://jellyfin.test/web/index.html#/home', begin } = {}) {
    const h = createHarness({ url }), { window, document } = h, { history, location } = window;
    t.after(() => h.close());
    document.documentElement.className = `layout-${layout}`;
    if (begin) begin(h); else history.pushState(state, '', '#/details?id=1');
    h.load('core/ui-kit.js');
    /** The steps in the history that were added, each with whether a press came before it since the last step back (a browser passes over the others). */
    const steps = [], { pushState } = history, shown = new Map();
    let pressed = false;
    history.pushState = function (...step) { steps.push(pressed ? 'by a press' : 'by itself'); return pushState.apply(this, step); };
    window.addEventListener('popstate', () => { pressed = false; }, true);
    const press = () => { pressed = true; document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true })); };
    const where = () => [location.hash, ...shown.keys()].join(' ');
    return { ...h, history, steps, press, where,
        open(name) {
            press();
            const element = document.body.appendChild(document.createElement('div'));
            const shut = goesOn => { element.remove(); shown.delete(name); release(goesOn); }, release = h.JE.core.ui.windowStep?.(element, shut) ?? (() => {});
            shown.set(name, shut);
        },
        /** `goesOn`: what closed it may open a page. */
        shut(name, goesOn) { press(); shown.get(name)(goesOn); },
        /** A press opens a page, as Jellyfin's router does: no event says so. */
        page(address) { press(); history.pushState({}, '', address); },
        /** Jellyfin's dialogHelper: a menu has a step of its own, and is closed by a step back. */
        async menu() { press(); history.pushState({ usr: { dialogs: ['menu'] } }, ''); history.back(); await settle(); return where(); },
        async back() { history.back(); await settle(); return where(); } };
}
const FILM = '#/details?id=1';

test('on a phone each Back closes the window on top, and only then leaves the page; each step came with a press', async t => {
    const h = phone(t);
    h.open('list'); h.open('question');
    assert.deepEqual([await h.back(), await h.back(), await h.back()], [`${FILM} list`, FILM, '#/home']);
    assert.deepEqual(h.steps, ['by a press', 'by a press']);
});

test('on a phone two Backs that the browser takes as one close both windows', async t => {
    const h = phone(t);
    h.open('list'); h.open('question');
    h.history.go(-2); await settle();
    assert.deepEqual([h.where(), await h.back()], [FILM, '#/home']);
});

for (const [name, between] of [
    ['next', () => settle()],
    ['after a press on the page', async h => { await settle(); h.press(); await advance(5000); }],
]) test(`on a phone a window that was closed by its button takes no Back away: ${name}`, async t => {
    const h = phone(t, { state: { idx: 1 } });
    h.open('list'); h.open('question'); h.shut('question'); h.shut('list');
    await between(h);
    assert.deepEqual([h.where(), { ...h.history.state }], [FILM, { idx: 1 }], 'no step is left');
    assert.equal(await h.back(), '#/home');
});

test('on a phone the next window takes over the step of the one that was closed', async t => {
    const h = phone(t);
    h.open('first'); h.shut('first'); h.open('second');
    await advance(5000);
    assert.equal(h.where(), `${FILM} second`);
    assert.deepEqual([await h.back(), await h.back()], [FILM, '#/home']);
    assert.equal(h.steps.length, 1);
});

for (const [name, wait] of [['at once', () => {}], ['a moment later', () => settle(5)], ['when the server has answered', () => advance(5000)]])
test(`on a phone the page that the closing press opens stays: ${name}`, async t => {
    const h = phone(t);
    h.open('list'); h.shut('list', true);
    await wait();
    h.page('#/details?id=2');
    await advance(5000);
    assert.equal(h.where(), '#/details?id=2');
    assert.deepEqual([await h.back(), await h.back()], [FILM, '#/home'], 'and one Back is enough for each page');
});

for (const [name, goesOn, address] of [['Home', true, '#/home'], ['the same film', true, FILM], ['the same film, closed by its button', false, FILM]]) test(`on a phone a page that was opened again is not left by itself, nor passed over by Back, after a window there: ${name}`, async t => {
    const h = phone(t); h.page(address);
    h.open('menu'); h.shut('menu', goesOn);
    if (!goesOn) await settle();
    h.page('#/details?id=random');
    h.page(address);
    assert.equal(await h.menu(), address, "Jellyfin's menu closes with a step back");
    h.page('#/details?id=3');
    assert.deepEqual([await h.back(), await h.back(), await h.back()], [address, '#/details?id=random', address]);
});

test('on a phone the step of a window whose press opened no page after all costs one Back that does nothing, and the next window takes it over', async t => {
    const h = phone(t);
    h.open('menu'); h.shut('menu', true);
    await advance(5000);
    assert.equal(await h.menu(), FILM, "Jellyfin's own steps are left alone");
    assert.deepEqual([await h.back(), await h.back()], [FILM, '#/home']);
    h.page(FILM); h.open('menu'); h.shut('menu', true); h.open('second'); h.shut('second'); await settle();
    assert.equal(await h.back(), '#/home');
});

test('on a phone a window opened as the one before goes back over its step gets one of its own', async t => {
    const h = phone(t);
    h.open('first'); h.shut('first');
    h.history.go = by => { h.window.History.prototype.go.call(h.history, by); h.open('second'); }; // As the way back has begun.
    await settle(); delete h.history.go;
    assert.equal(h.where(), `${FILM} second`);
    assert.deepEqual([await h.back(), await h.back()], [FILM, '#/home']);
});

test('on a phone a page that is opened as a window goes back over its step stays, and Back skips the step later', async t => {
    const h = phone(t);
    h.open('list'); h.shut('list');
    h.history.go = by => { h.window.History.prototype.go.call(h.history, by); h.page('#/details?id=2'); };
    await settle(); delete h.history.go;
    assert.equal(h.where(), '#/details?id=2');
    assert.deepEqual([await h.back(), await h.back()], [FILM, '#/home']);
});

test('on a phone a window opened from Jellyfin\'s menu stays when the menu takes its own step back, and then Back closes it', async t => {
    const h = phone(t), { document, history } = h;
    // Its dialogHelper: the menu has a step of its own, and a press in it closes it a moment later with a step back.
    history.pushState({ usr: { dialogs: ['menu'] } }, '');
    const menu = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'actionSheet' }));
    h.open('question'); menu.remove();
    assert.equal(await h.back(), `${FILM} question`, 'the step of the menu');
    assert.deepEqual([await h.back(), await h.back()], [FILM, '#/home']);
});

test('on a phone a window opened as the settings close waits until these have gone back over their steps', async t => {
    const h = phone(t), { document, history } = h;
    for (const jeSettings of [1, 2]) history.pushState({ jeSettings }, '');
    h.open('list');
    assert.ok(!document.getElementById('jellyfin-enhanced-panel'));
    history.go(-2); await settle();
    assert.equal(h.where(), `${FILM} list`);
    assert.deepEqual([await h.back(), await h.back()], [FILM, '#/home']);
});

test('on a phone a window counts as one that Back closes on its own page only', async t => {
    const h = phone(t), { ui } = h.JE.core;
    assert.equal(ui.onWindowStep(), false);
    h.open('notes'); assert.equal(ui.onWindowStep(), true);
    h.page('#/home'); assert.equal(ui.onWindowStep(), false, 'it still stands there, over another page');
    await h.back(); assert.equal(ui.onWindowStep(), true);
    h.shut('notes', true); assert.equal(ui.onWindowStep(), false, 'only its step is left');
});

test('on a phone a window in the settings leaves its step to them', t => {
    const h = phone(t), panel = h.document.body.appendChild(Object.assign(h.document.createElement('div'), { id: 'jellyfin-enhanced-panel' }));
    const { length } = h.history;
    h.JE.core.ui.windowStep(panel.appendChild(h.document.createElement('div')), () => assert.fail('not its Back'))();
    assert.equal(h.history.length, length);
});

test('what others keep in a step of the history stays in that of a window', async t => {
    const h = phone(t, { state: { idx: 3, theirs: 'token' } });
    h.open('question');
    const { idx, theirs } = h.history.state;
    assert.deepEqual([idx, theirs], [3, 'token']);
    // Somebody adds a step on top and takes along what is there: it is not the window's.
    h.history.pushState({ ...h.history.state, mine: 1 }, '');
    assert.equal(await h.back(), `${FILM} question`);
    assert.equal(await h.back(), FILM);
});

test('on a phone a closed window takes back only a step that is its own', async t => {
    const h = phone(t), { history } = h, mine = () => history.pushState({ ...history.state, mine: true }, '');
    h.open('list'); mine(); h.open('question'); h.shut('question'); h.shut('list'); await settle();
    assert.ok(history.state.mine, 'that of somebody else in between stays');
    h.open('list'); history.replaceState(history.state, '', `${FILM}&tab=2`); h.shut('list'); await settle();
    assert.equal(h.where(), `${FILM}&tab=2`, 'and so does one that became another address');
});

test('on a phone a page loaded anew with a window open has no window any more: Back does nothing once, and then leaves it', async t => {
    // The step stays in the history when a page is loaded anew; what it says is taken from a page that is then left.
    const first = phone(t); first.open('question');
    const kept = structuredClone({ ...first.history.state });
    assert.notDeepEqual(kept, {}, 'the step says whose it is');
    const h = phone(t, { begin({ window: { history } }) { history.pushState({}, '', FILM); history.pushState(kept, '', FILM); } });
    assert.deepEqual([await h.back(), await h.back()], [FILM, '#/home']);
});

for (const [name, player, ways] of [['still plays', true, ['#/video', FILM]], ['has ended under it', false, [FILM]]]) test(`on a phone Back closes a window over a film that ${name}`, async t => {
    const h = phone(t);
    h.history.pushState({}, '', '#/video');
    const film = h.document.body.appendChild(Object.assign(h.document.createElement('div'), { className: 'videoPlayerContainer' }));
    h.open('bookmark');
    if (!player) film.remove(); // Jellyfin leaves the page of a film that has ended, by one step back.
    for (const way of ways) assert.equal(await h.back(), way);
});

test('on a desktop a window has no step of its own: Back is for the page, and Forward keeps where it goes', async t => {
    const h = phone(t, { layout: 'desktop' });
    h.open('question');
    assert.deepEqual([h.steps, await h.back()], [[], '#/home question']);
});
