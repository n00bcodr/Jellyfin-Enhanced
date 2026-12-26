const { defineConfig, devices } = require('@playwright/test');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
// One port for the fixture server, its readiness probe and every test URL.
const port = Number(process.env.JE_BROWSER_PORT || 4179);
const origin = `http://127.0.0.1:${port}`;
// Reuse an explicitly selected lab for geometry specs without starting a fixture server.
const labOrigin = process.env.JE_BROWSER_LAB_URL;
// This configures both ways to run the specs: tests/browser/run.cjs (npm run test:browser, the whole suite) and Playwright
// Test itself (npx playwright test, for UI mode, debugging, snapshot updates and the traced rerun of a failure).

// What a project leaves out: a pattern of "project file title tags", with the reason. A single test says so itself, with a
// tag and the reason beside it: `test('…', { tag: '@chromium-only' }, …)` (README, "Which browsers a test runs in").
/** These pages are as wide as the phone's screen: only the phone project has one. */
const PHONE_ONLY = / tag-phone-width\.spec\.cjs /;
/**
 * Of the tags' specs the phone project runs only what a phone can change: rounding to its fractional pixel ratio, touch and
 * hover, the mobile layout. Their other pages have no viewport of their own: a phone lays them out 980px wide, with the
 * desktop's boxes, so a run there repeats Chromium's. A new tag test belongs in this list if a phone can fail it alone.
 */
const TAGS_ON_A_PHONE = [
  'tag-phone-width', 'first-chip-fit', 'tag-caption-room', 'tag-preview-isolation', 'tag-row-subpixel',
  'tag-whole-pixels.* paints the pixels it painted when', 'tag-kind-looks.* summary: extreme', 'tag-centres.* ml shows its genre name',
  'tag-genre-names.* a name with room for under 60%', 'tag-hidden-refit.* (?:legacy cards|card widths that change .*\\(1 card\\))',
  'flush-edges.* Flush shares edge masks with native', 'tag-runtime-journey.* a library page draws real tags',
  'admin-preview-styles.* (?:real sample hover|the real item editor sample)',
];
const TAG_SPECS = '(?:tag-|language-|first-chip-fit|flush-edges|genre-styles|native-overflow|rating-fit-isolation|logo-custom-layout|source-edition-styles|quality-tag-images|admin-preview-styles)';
const NOT_ON_A_PHONE = new RegExp(`^ ?mobile-chromium (?=${TAG_SPECS})(?!${TAGS_ON_A_PHONE.join('|')})`);

module.exports = defineConfig({
  testDir: __dirname, fullyParallel: true, forbidOnly: !!process.env.CI,
  retries: 0, workers: process.env.JE_BROWSER_WORKERS ? Number(process.env.JE_BROWSER_WORKERS) : process.env.CI ? 2 : 3,
  // Hang guards, not measurements: no test may fail because the machine is busy.
  timeout: 300000, expect: { timeout: 30000 },
  reporter: [['list']],
  outputDir: path.join(root, `artifacts/browser/results`),
  use: { baseURL: labOrigin || origin, locale: 'en-US', timezoneId: 'UTC', colorScheme: 'dark', reducedMotion: 'reduce', trace: 'off', screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', grepInvert: [PHONE_ONLY, /@phone-only\b/], use: { ...devices['Desktop Chrome'], launchOptions: process.env.JE_CHROMIUM_PATH ? { executablePath: process.env.JE_CHROMIUM_PATH } : {} } },
    { name: 'mobile-chromium', grepInvert: [NOT_ON_A_PHONE, /@(chromium|desktop)-only\b/], use: { ...devices['Pixel 7'], launchOptions: process.env.JE_CHROMIUM_PATH ? { executablePath: process.env.JE_CHROMIUM_PATH } : {} } },
    { name: 'firefox', grepInvert: [PHONE_ONLY, /@(phone-only|chromium-only|not-firefox)\b/], use: { ...devices['Desktop Firefox'] } }
  ],
  webServer: labOrigin ? undefined : { command: 'node tests/browser/server.cjs', cwd: root, url: origin, env: { ...process.env, JE_BROWSER_PORT: String(port) }, reuseExistingServer: false },
});
