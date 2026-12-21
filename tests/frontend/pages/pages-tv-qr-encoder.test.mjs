import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHarness } from '../helpers/harness.mjs';

// Upstream 412f7c72 vendors qrcode-generator 2.0.4's byte-mode encoder as js/jellyseerr/moreinfo/more-info-qr.js.
// The rewrite writes the same encoder in TypeScript (client/src/features/seerr/details/moreinfo/qr-code.ts, bundled
// into more-info-modal-init.js), so every matrix has to match the one upstream's file draws. The fixture holds
// matrices recorded from upstream's file: short and long phone-link URLs at every error correction level, chosen and
// fixed versions.

const fixture = JSON.parse(readFileSync(new URL('../fixtures/qr-upstream-matrices.json', import.meta.url), 'utf8'));

function encoder(t) {
    const internal = { state: { currentModal: null } };
    const h = createHarness({ JE: { internals: { moreInfoModal: internal }, t: key => key } });
    t.after(() => h.close());
    h.load('jellyseerr/moreinfo/more-info-modal-init.js');
    return internal.qrcode;
}

const rowsOf = code => {
    const n = code.getModuleCount();
    const rows = [];
    for (let y = 0; y < n; y++) {
        let bits = '';
        for (let x = 0; x < n; x++) bits += code.isDark(y, x) ? '1' : '0';
        rows.push(BigInt('0b' + bits).toString(36));
    }
    return rows;
};

test('the More Info QR encoder draws the matrices upstream\'s vendored encoder draws', t => {
    const qrcode = encoder(t);
    assert.equal(typeof qrcode, 'function');
    assert.ok(fixture.cases.length >= 30);
    for (const { url, typeNumber, level, size, rows } of fixture.cases) {
        const code = qrcode(typeNumber, level);
        code.addData(url, 'Byte');
        code.make();
        const where = `${level} v${typeNumber} ${url.slice(0, 60)}`;
        assert.equal(code.getModuleCount(), size, where);
        assert.deepEqual(rowsOf(code), rows, where);
    }
});

test('the More Info QR encoder refuses data that does not fit and modes other than byte', t => {
    const qrcode = encoder(t);
    const tooLong = qrcode(1, 'H');
    tooLong.addData('https://www.imdb.com/title/tt1234567', 'Byte');
    assert.throws(() => tooLong.make(), /code length overflow/);
    assert.throws(() => qrcode(0, 'M').addData('12345', 'Numeric'), /byte mode/i);
});
