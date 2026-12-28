// The suite's own runner, not Jellyfin Enhanced: its tests share a page, one after the other, so what one test writes to the
// page's history must not be missing from what the next one may write (runner/firefox-profile.cjs).
const { test, expect } = require('@playwright/test');

test('a test may write to the history however much the tests before it on the same page wrote', { tag: '@desktop-only' }, async ({ page, baseURL, browserName }) => {
  await page.goto(baseURL);
  const wrote = await page.evaluate(() => {
    try { for (let n = 1; n <= 300; n++) history.replaceState(n, ''); } catch (error) { return `${error.name} after ${history.state}`; }
    return history.state;
  });
  // Playwright Test starts Firefox as it is, and gives each test a page with the allowance of a new one: 200 in 10 seconds.
  if (browserName === 'firefox' && !process.env.JE_BROWSER_RUNNER) expect(wrote).toMatch(/^SecurityError after \d+$/);
  else expect(wrote).toBe(300);
});
