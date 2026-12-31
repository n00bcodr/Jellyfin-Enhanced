import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

// The admin engine alone (no configPage.html), with one small section: fast enough to stay well under the per-file limit.
const engine = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..',
    'Jellyfin.Plugin.JellyfinEnhanced', 'Configuration', 'jeAdmin.js'), 'utf8');

function mount() {
    const dom = new JSDOM('<div id="JellyfinEnhancedPage"><form id="JellyfinEnhancedForm"><div data-je-section="t"></div></form></div>', { runScripts: 'outside-only' });
    dom.window.eval(engine);
    const { JEAdmin } = dom.window;
    JEAdmin.define({ t: { title: 'T', items: [
        { id: 'tog', prop: 'Tog', type: 'toggle', label: 'Tog', desc: 'Toggle help.' },
        { id: 'num', prop: 'Num', type: 'number', min: 1, max: 20, default: 2, label: 'Num', desc: 'Number help.' },
        { id: 'pos', prop: 'Pos', type: 'position', label: 'Pos', desc: 'Corner help.', options: [['top-left', 'TL'], ['top-right', 'TR'], ['bottom-left', 'BL'], ['bottom-right', 'BR']] }
    ] } });
    JEAdmin.mount(dom.window.document);
    return { dom, doc: dom.window.document, JEAdmin };
}

test('collect clamps a number field to its min and max, and blank or invalid gives the default', (t) => {
    const { dom, doc, JEAdmin } = mount();
    t.after(() => dom.window.close());
    const num = doc.getElementById('num');
    num.value = '500';
    assert.equal(JEAdmin.collect({}).Num, 20);
    num.value = '-3';
    assert.equal(JEAdmin.collect({}).Num, 1);
    num.value = '';
    assert.equal(JEAdmin.collect({}).Num, 2);
    num.value = '7';
    assert.equal(JEAdmin.collect({}).Num, 7);
});

test('an out-of-range number is flagged while typing and corrected on change', (t) => {
    const { dom, doc } = mount();
    t.after(() => dom.window.close());
    const num = doc.getElementById('num');
    num.value = '99';
    num.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    assert.ok(num.classList.contains('jea-invalid'));
    assert.equal(doc.querySelector('.jea-num-hint').textContent, 'Allowed: 1 to 20');
    num.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(num.value, '20');
    assert.ok(!num.classList.contains('jea-invalid'));
    assert.equal(doc.querySelector('.jea-num-hint').hidden, true);
});

test('controls point at their description and corner cells report aria-pressed', (t) => {
    const { dom, doc, JEAdmin } = mount();
    t.after(() => dom.window.close());
    for (const id of ['tog', 'num']) {
        const by = doc.getElementById(id).getAttribute('aria-describedby');
        assert.equal(by, id + '-desc');
        assert.ok(doc.getElementById(by).textContent.includes('help'));
    }
    assert.equal(doc.querySelector('.jea-pos').getAttribute('aria-describedby'), 'pos-desc');
    JEAdmin.load({ Pos: 'bottom-left' });
    const pressed = [...doc.querySelectorAll('.jea-pos-cell')].map((c) => c.dataset.pos + ':' + c.getAttribute('aria-pressed'));
    assert.deepEqual(pressed, ['top-left:false', 'top-right:false', 'bottom-left:true', 'bottom-right:false']);
});
