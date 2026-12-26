// Windows high contrast (`forced-colors: active`): the browser replaces every flat colour with one of a few of the
// system's and keeps only how transparent it was, so a mark made of a background or a border colour alone is gone.
// These compare what is painted, not what the stylesheet says. Chromium only: Firefox reports the author's colours.
const { expect } = require('@playwright/test');

const forced = page => page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });

/** How strongly the grounds of two elements differ (WCAG contrast, 1 = the same), see-through colours laid over the page's. */
const groundContrast = (page, a, b) => page.evaluate(([a, b]) => {
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const probe = document.body.appendChild(Object.assign(document.createElement('i'), { style: 'background:Canvas' }));
  const page = getComputedStyle(probe).backgroundColor; probe.remove();
  const light = selector => {
    const element = document.querySelector(selector);
    if (!element || !element.getClientRects().length) throw new Error(`not on the page: ${selector}`);
    canvas.clearRect(0, 0, 1, 1);
    for (const colour of [page, getComputedStyle(element).backgroundColor]) { canvas.fillStyle = colour; canvas.fillRect(0, 0, 1, 1); }
    const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map(v => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}, [a, b]);

/** The chosen one of a row is told from another by its ground. */
async function expectChosenShows(page, chosen, other) {
  await forced(page);
  await expect.poll(() => groundContrast(page, chosen, other), { message: `${chosen} against ${other} in forced colours` }).toBeGreaterThanOrEqual(3);
}

module.exports = { forced, groundContrast, expectChosenShows };
