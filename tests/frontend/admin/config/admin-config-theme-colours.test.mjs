// The colours the settings page takes over from the theme (client/src/admin/config/domain/theme-colours.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLight, panelColour, readColour } from '../../../../client/src/admin/config/domain/theme-colours.ts';

test('a computed colour is read, with and without its opacity; other notations are not guessed at', () => {
    assert.deepEqual(readColour('rgb(16, 16, 16)'), { red: 16, green: 16, blue: 16, alpha: 1 });
    assert.deepEqual(readColour('rgba(0, 0, 0, 0)'), { red: 0, green: 0, blue: 0, alpha: 0 });
    assert.deepEqual(readColour('rgb(1 2 3 / 0.5)'), { red: 1, green: 2, blue: 3, alpha: 0.5 });
    for (const other of ['', 'black', 'color(srgb 0 0 0)', 'rgb(from red r g b)']) assert.equal(readColour(other), null, other);
});

test('a see-through menu gives a solid panel, and one the text would not be readable on gives none', () => {
    const dark = readColour('rgb(16, 16, 16)');
    const light = readColour('rgb(242, 242, 242)');
    assert.deepEqual([isLight(dark), isLight(light)], [false, true]);
    assert.equal(panelColour(readColour('rgba(255, 255, 255, 0.1)'), dark), 'rgb(40, 40, 40)');
    assert.equal(panelColour(readColour('rgba(255, 255, 255, 0.5)'), light), 'rgb(249, 249, 249)');
    assert.equal(panelColour(readColour('rgb(200, 200, 210)'), dark), null);
    assert.equal(panelColour(readColour('rgb(30, 30, 30)'), light), null);
    assert.equal(panelColour(readColour('rgba(0, 0, 0, 0)'), dark), null, 'a menu without a colour says nothing');
});
