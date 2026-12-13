import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

function setup(t, vars = {}) {
  const h = createHarness({ html: '<div></div>', JE: { cdn: { url: () => '/cdn/' } } });
  t.after(() => h.close());
  for (const [k, v] of Object.entries(vars)) h.document.documentElement.style.setProperty(k, v);
  h.load('enhanced/themer.js'); h.load('enhanced/themer-themes.js');
  return h;
}
const set = (h, vars) => { for (const [k, v] of Object.entries(vars)) h.document.documentElement.style.setProperty(k, v); h.JE.themer.lastDetectedAt = 0; };

test('themer falls back to the default theme and Jellyfin 12 palette when nothing matches', (t) => {
  const h = setup(t);
  assert.equal(h.JE.themer.getThemeVariables().primaryAccent, '#00A4DC');
  assert.equal(h.JE.themer.activeTheme.key, 'default');
  set(h, { '--jf-palette-primary-main': '#ff0066' });
  assert.equal(h.JE.themer.getThemeVariables().primaryAccent, '#ff0066');
});

test('themer recognises the popular community themes by their own variables', (t) => {
  const cases = [
    [{ '--FooterTextGlassFin': '"GlassFin"', '--headerColor': 'rgba(1,2,3,0.8)', '--activeColor': 'rgb(9,8,7)' }, 'elegantfin', 'rgb(9,8,7)'],
    [{ '--main-background-transparent': '#1e1e2ecc', '--main-color': '#cba6f7', '--main-text': '#cdd6f4' }, 'catppuccin', '#cba6f7'],
    [{ '--primary-accent-color': '#0099ff', '--primary-background-color': '#101010' }, 'scyfin', '#0099ff'],
    [{ '--theme-accent-color': '#00a5dc', '--theme-text-color': '#eee' }, 'finity', '#00a5dc'],
    [{ '--theme-sidebar-background-colour': '#222', '--theme-base-colour': '#696969' }, 'jamfin', '#696969'],
    [{ '--abyss-accent': '245, 245, 247', '--abyss-glass-blur': '15px' }, 'abyss', 'rgb(245, 245, 247)'],
    [{ '--tint': '3, 16, 41', '--accent': '91, 194, 255' }, 'finimalism', 'rgb(91, 194, 255)'],
    [{ '--bgdarkness': '0.6', '--accent100': 'hsla(200,100%,50%,1)' }, 'infinitv', 'hsla(200,100%,50%,1)'],
    [{ '--accent1-light': '#a95bc2' }, 'jellyskin', '#a95bc2'],
    [{ '--selection': '0, 164, 220', '--indicator': '0, 164, 220' }, 'ultrachromic', 'rgb(0, 164, 220)'],
    [{ '--jf-prim-primary-main': '0, 164, 220', '--jf-palette-primary-main': 'rgb(0, 164, 220)' }, 'glassmorphism', 'rgb(0, 164, 220)'],
  ];
  for (const [vars, key, accent] of cases) {
    const h = setup(t, vars);
    const v = h.JE.themer.getThemeVariables();
    assert.equal(h.JE.themer.activeTheme.key, key);
    assert.equal(v.primaryAccent, accent, key);
  }
});

test('themer keeps the existing themes ahead of the newer ones that share variable names', (t) => {
  const jf = setup(t, { '--theme-updated-on': '2026', '--primary-accent-color': '#123456' });
  assert.equal(jf.JE.themer.detectActiveTheme().key, 'jellyfish');
  const zombie = setup(t, { '--honey-yellow': '255, 194, 85', '--accent': '255, 255, 255' });
  assert.equal(zombie.JE.themer.detectActiveTheme().key, 'zesty');
});

test('themer notices a skin that is applied after startup', (t) => {
  const h = setup(t);
  assert.equal(h.JE.themer.getThemeVariables().primaryAccent, '#00A4DC');
  set(h, { '--main-background-transparent': '#1e1e2ecc', '--main-color': '#a6e3a1' });
  assert.equal(h.JE.themer.getThemeVariables().primaryAccent, '#a6e3a1');
});

test('themer hands out blur as a bare length for consumers that wrap it in blur()', (t) => {
  const h = setup(t, { '--elegantFinFooterText': 'x', '--blurDefault': 'blur(5px)' });
  assert.equal(h.JE.themer.getThemeVariables().blur, '5px');
  const r = setup(t, { '--tint': '1, 2, 3', '--backdropBlur': 'blur(0px)' });
  assert.equal(r.JE.themer.getThemeVariables().blur, '0px');
  const odd = setup(t, { '--bgdarkness': '0.6', '--blur': 'var(--nothing)' });
  assert.equal(odd.JE.themer.getThemeVariables().blur, '5px');
});

test('registerTheme puts a custom theme ahead of the default one', (t) => {
  const h = setup(t, { '--my-theme': '1' });
  h.JE.themer.registerTheme('mine', { name: 'Mine', uniqueIdentifier: '--my-theme', variables: { primaryAccent: '--my-accent', primaryAccentFallback: '#abc' } });
  assert.equal(h.JE.themer.detectActiveTheme().key, 'mine');
  assert.equal(h.JE.themer.getThemeVariable('primaryAccent'), '#abc');
});

test('themer asks for the extra themes only when the page carries one of their variables', async (t) => {
  const asked = [];
  const h = createHarness({ html: '<div></div>', JE: { cdn: { url: () => '/cdn/' }, loader: { ensure: (id) => { asked.push(id); h.load('enhanced/themer-themes.js'); return Promise.resolve(); } } } });
  t.after(() => h.close());
  h.load('enhanced/themer.js');
  assert.equal(h.JE.themer.getThemeVariables().primaryAccent, '#00A4DC');
  assert.deepEqual(asked, [], 'a stock page loads nothing extra');
  h.document.documentElement.style.setProperty('--abyss-accent', '245, 245, 247');
  h.JE.themer.lastDetectedAt = 0;
  h.JE.themer.getThemeVariables();
  assert.deepEqual(asked, ['themer-themes']);
  await Promise.resolve();
  assert.equal(h.JE.themer.getThemeVariables().primaryAccent, 'rgb(245, 245, 247)');
  assert.equal(h.JE.themer.activeTheme.key, 'abyss');
  h.JE.themer.lastDetectedAt = 0; h.JE.themer.getThemeVariables();
  assert.equal(asked.length, 1, 'asked once');
});

test('themer asks again after a failed load of the extra themes, but not every second', async (t) => {
  let asked = 0;
  const h = createHarness({ html: '<div></div>', JE: { cdn: { url: () => '/cdn/' }, loader: { ensure: () => { asked++; return Promise.resolve(); } } } });
  t.after(() => h.close());
  h.load('enhanced/themer.js');
  h.document.documentElement.style.setProperty('--abyss-accent', '245, 245, 247');
  h.JE.themer.getThemeVariables();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(asked, 1);
  h.JE.themer.lastDetectedAt = 0; h.JE.themer.getThemeVariables();
  assert.equal(asked, 1, 'a failed load is not retried at once');
  h.JE.themer.extraFailedAt = Date.now() - 31000; h.JE.themer.lastDetectedAt = 0; h.JE.themer.getThemeVariables();
  assert.equal(asked, 2, 'retried after the pause');
});

test('themer keeps its own light text on its dark panels whatever the Jellyfin palette says', (t) => {
  const h = setup(t, { '--jf-palette-text-primary': 'rgba(0, 0, 0, 0.87)' });
  assert.equal(h.JE.themer.getThemeVariables().textColor, '#FFFFFF');
});

test('themer drops a blur value that has no unit', (t) => {
  const h = setup(t, { '--tint': '1, 2, 3', '--backdropBlur': '20' });
  assert.equal(h.JE.themer.getThemeVariables().blur, '20px');
});
