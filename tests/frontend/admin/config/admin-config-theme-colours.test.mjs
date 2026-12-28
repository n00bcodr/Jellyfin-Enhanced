// The colours the settings page takes over from the theme (client/src/admin/config/domain/theme-colours.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLight, panelColour, readColour, surfaceColours } from '../../../../client/src/admin/config/domain/theme-colours.ts';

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

test('what covers the settings follows the page and the docked menu; without such a menu the panel is a little lighter than the page', () => {
    const [black, dark, light, grey] = ['rgb(0, 0, 0)', 'rgb(16, 16, 16)', 'rgb(242, 242, 242)', 'rgb(32, 32, 32)'].map(readColour);
    const clear = readColour('rgba(0, 0, 0, 0)');
    const rows = [
        ['a tinted page, no menu', [black, readColour('rgba(0, 164, 220, 0.2)'), null], { page: 'rgb(0, 33, 44)', panel: 'rgb(13, 44, 55)' }],
        ['a menu of its own colour', [dark, null, grey], { page: 'rgb(16, 16, 16)', panel: 'rgb(32, 32, 32)' }],
        ['a menu without a colour', [dark, clear, clear], { page: 'rgb(16, 16, 16)', panel: 'rgb(28, 28, 28)' }],
        ['a light page', [light, null, null], { page: 'rgb(242, 242, 242)', panel: 'rgb(243, 243, 243)' }],
        ['a tint the text would not be readable on', [dark, readColour('rgb(200, 200, 210)'), null], { page: null, panel: null }],
        ['a document without a colour', [clear, grey, grey], { page: null, panel: null }],
    ];
    for (const [name, colours, expected] of rows) assert.deepEqual(surfaceColours(...colours), expected, name);
});
