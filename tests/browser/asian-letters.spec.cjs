// When a browser asks for the font that stands in for Jellyfin's Chinese, Japanese and Korean ones, and what it asks for then:
// the sheets are tested in tests/backend/Features/Platform/WebFontSheetTests.cs, the script in the page in bootstrap-asian-letters.test.mjs.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { name: NAME, jellyfin, slim, signs } = require('../fixtures/web-font-sheet.json');

const script = /Script = """\s*([^]*?)"""/.exec(fs.readFileSync(path.resolve(__dirname, '../../Jellyfin.Plugin.JellyfinEnhanced/Features/Platform/Services/WebFontScript.cs'), 'utf8'))[1];
// Letters of Europe, and none of the Asian fonts' nor the reference mark, as Jellyfin's Noto Sans.
const font = fs.readFileSync(path.join(__dirname, 'fonts/LiberationSans-Regular.ttf'));
const SLIM = `${NAME}?je-slim`, SIGNS = `${NAME}?je-signs`;
let pages = 0;
/**
 * A page that loads its font sheet as webpack does. `own`: Jellyfin's, without a word of a small one. `latin` lets the font for European letters
 * through. `answer`: a status for a sheet that is asked for (its address, the how manieth time).
 */
async function open(page, own, style = '', answer = () => 200) {
  const asked = [];
  let latin;
  const held = new Promise(resolve => { latin = resolve; });
  // Behind a base path of its own: Firefox can take a sheet from another test's page that had it from the same address.
  const folder = `/${++pages}/web/`;
  await page.route(`**${folder}**`, async route => {
    const { pathname, search } = new URL(route.request().url()), file = pathname.slice(folder.length);
    if (!file) return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="en-US"><head><meta charset="utf-8"></head><body><p id="text"></p>${own ? '' : `<script fonts="${NAME}">${script}</script>`}</body></html>` });
    const address = file + search;
    asked.push(address);
    if (file === NAME) return route.fulfill({ status: answer(address, asked.filter(one => one === address).length), contentType: 'text/css', body: ({ '?je-slim': slim, '?je-signs': signs }[search] ?? jellyfin).join('') });
    if (file === 'latin.woff2') await held;
    return route.fulfill({ contentType: 'font/woff2', body: font }).catch(() => { /* The test has what it wanted. */ });
  });
  await page.goto(folder);
  await page.evaluate(name => {
    const modules = { miniCssF: () => name };
    for (const [, , use] of window.webpackChunk ?? []) use(modules);
    window.loadSheet = () => new Promise(resolve => {
      const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', type: 'text/css', onload: resolve, onerror: () => { link.remove(); resolve(); }, href: modules.miniCssF() });
      document.head.appendChild(link);
    });
  }, NAME);
  await page.evaluate(style => {
    const loaded = window.loadSheet();
    document.head.append(Object.assign(document.createElement('style'), { textContent: style }));
    return loaded;
  }, style);
  return {
    asked, latin,
    draw: text => page.evaluate(text => { document.getElementById('text').textContent = text; }, text),
    /** Which of the Asian fonts the browser has asked for. (It takes a line's height from the Latin one, whatever is in the line; Firefox from the next one meanwhile.) */
    fonts: () => [...new Set(asked.filter(file => /^(hk(?!-latin)|jp|kr|sc|tc)/.test(file)))].sort(),
  };
}

// How a font is chosen is the engine's, not the screen's: @desktop-only.
for (const [what, text, fonts, style] of [
  ['a Japanese title', '千尋', ['jp.woff2']],
  ['a Korean title', '가', ['kr.woff2']],
  ['a Chinese title', '话', ['sc.woff2']],
  ['an English title with a Japanese word', 'Spirited Away 千', ['jp.woff2']],
  ['a bold one', 'の', ['hk-bold.woff2'], 'p{font-weight:700}'],
  ['a theme that names one of these fonts itself', 'Hello', ['jp-latin.woff2'], 'p{font-family:"Noto Sans JP"}'],
]) {
  test(`${what} is drawn with the fonts of Jellyfin's own sheet, also while another font is on its way`, { tag: '@desktop-only' }, async ({ page }) => {
    for (const own of [true, false]) {
      const { asked, latin, draw, fonts: files } = await open(page, own, style);
      await draw(text);
      if (!own) await expect.poll(() => asked).toContain(NAME);
      latin();
      await expect.poll(files, own ? 'with the sheet as Jellyfin made it' : 'with the one without these fonts').toEqual(fonts);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });
}

for (const [what, text, fonts, style] of [
  ['an arrow of a button', '→', ['tc.woff2']],
  ['a star behind a word', 'Rated ★', ['jp.woff2']],
  ['a bold tick', '✓', ['hk-bold.woff2'], 'p{font-weight:700}'],
  ['a sign that Noto Sans claims and lacks', '※', ['hk.woff2']],
]) {
  test(`${what} is drawn with the font that has it in Jellyfin's own sheet, without the rules of that sheet`, { tag: '@desktop-only' }, async ({ page }) => {
    const { asked, latin, draw, fonts: files } = await open(page, false, style);
    latin();
    await draw(text);
    await expect.poll(files).toEqual(fonts);
    await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loaded');
    expect(files()).toEqual(fonts);
    expect(asked.filter(file => file.startsWith(NAME))).toEqual([SLIM, SIGNS]);
  });
}

test('European text brings none of it, however long its own font takes, nor does a sign or a letter that none of the fonts has', { tag: '@desktop-only' }, async ({ page }) => {
  const { asked, latin, draw } = await open(page, false);
  await draw('Hello “Ünïcode”… – • 7:30\u202fPM ™ Καλημέρα 🥐 🏷️ ⋮ ب');
  await expect.poll(() => asked).toContain('latin.woff2');
  latin();
  // Firefox asks for the Latin one for the line's height already, before the text is in it: only then comes the text's own Greek one.
  await expect.poll(() => asked).toContain('greek.woff2');
  await expect.poll(() => page.evaluate(() => [...document.fonts].filter(face => face.status === 'loading').length)).toBe(0);
  expect(await page.evaluate(() => [...document.fonts].filter(face => /Noto Sans .|JE Signs/.test(face.family) && face.status !== 'unloaded').map(face => face.family))).toEqual([]);
  expect(asked).toEqual([SLIM, 'latin.woff2', 'greek.woff2']);
});

// Chromium makes new objects of all fonts when a sheet changes that is not the last one: JE's own styles do that in every page.
test('a title that comes later brings its own letters as well', { tag: '@desktop-only' }, async ({ page }) => {
  const { asked, latin, draw } = await open(page, false);
  const drawn = family => expect.poll(() => page.evaluate(family => [...document.fonts].some(face => face.family.replace(/"/g, '') === family && face.status === 'loaded'), family)).toBe(true);
  latin();
  await draw('Home');
  await drawn('Noto Sans');
  await page.evaluate(() => {
    document.head.prepend(Object.assign(document.createElement('style'), { textContent: '@font-face{font-family:Icons;src:url(icons.woff2)}#icon{font-family:Icons}' }));
    document.body.insertAdjacentHTML('beforeend', '<p id="icon">x</p>');
  });
  await drawn('Icons');
  expect(asked).not.toContain(NAME);
  await draw('千尋');
  await expect.poll(() => asked).toContain('jp.woff2');
});

test('the font that a person or a theme has set stays when the whole sheet comes', { tag: '@desktop-only' }, async ({ page }) => {
  const own = '"My Own", "Noto Sans JP"';
  const { asked, latin, draw } = await open(page, false, `html{font-family:${own}}`);
  latin();
  await draw('千尋');
  await expect.poll(() => asked).toContain('jp.woff2');
  await expect(page.locator('#text')).toHaveCSS('font-family', own);
});

for (const [which, fails, sheets] of [
  ['the small sheet', address => address === SLIM, [SLIM, NAME]],
  ['Jellyfin\'s own sheet, the first two times,', (address, time) => address === NAME && time < 3, [SLIM, NAME, NAME, NAME]],
]) {
  test(`${which} does not come: a Japanese title has its letters all the same`, { tag: '@desktop-only' }, async ({ page }) => {
    const { asked, latin, draw } = await open(page, false, '', (address, time) => (fails(address, time) ? 503 : 200));
    latin();
    await draw('千尋');
    await expect.poll(() => asked).toContain('jp.woff2');
    expect(asked.filter(file => file.startsWith(NAME))).toEqual(sheets);
  });
}
