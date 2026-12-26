import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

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
