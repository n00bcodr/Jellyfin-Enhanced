# Browser regressions

These tests execute production JE scripts in a small deterministic **mock host page**, not in Jellyfin. The real Jellyfin-host suite is separate. API surfaces in the language settings tests are local fixtures; modal save callbacks record actions without contacting Seerr. Passing these tests does not establish complete Jellyfin UI compatibility, successful media requests, or native-client support.

```sh
npm ci
npx playwright install --with-deps chromium firefox    # not on Node 26: ../docs/README.md#setup
npm run test:browser
npm run test:visual
```

## How the suite runs

`npm run test:browser` is `tests/browser/run.cjs`, a small runner for these Playwright specs. The specs, the config
(`playwright.config.cjs`) and the assertions are Playwright's own; what differs from `npx playwright test` is the cost
around each test:

- A few test processes run several tests at once, one per hardware thread up to 24 in all (`JE_BROWSER_WORKERS` or
  `--workers` changes it), instead of one process and one browser per worker.
- Browsers start once. All Chromium tests of a process share one browser with a context per slot; each Firefox slot has
  its own Firefox, because Firefox has a single pointer and active window per process. Firefox starts from a profile that
  was started once before (`artifacts/browser/firefox-profile`, no page data in it; delete it at any time).
- Between tests the page is reset instead of replaced: routes, init scripts, bindings, storage of every visited origin,
  cookies, clock, emulation, held keys and buttons, pointer, history, extra pages. The HTTP cache is emptied after
  requests to another host only: `server.cjs` says of everything it sends whether it may be kept. A failed test's context
  is thrown away. Different context options (`test.use`) get a new context.
- Chromium is not told when the machine's network changes (`runner/still.cjs`; Linux with `python3`, elsewhere it starts as
  usual). It would drop every request that still waits for a connection, those to 127.0.0.1 too, whenever a docker network
  comes or goes on the machine, and the page under test would miss a script. `runner-network.spec.cjs` checks it.
- Firefox does not count what a page writes to its history (`runner/firefox-profile.cjs`): its 200 writes in 10 seconds are
  meant for one page, and here the tests of a slot share one. Playwright has the same off in Chromium.
  `runner-history.spec.cjs` checks it.
- Chromium's window is tiny, so it does not paint pages nobody looks at. The emulated viewport is unchanged. Firefox's
  own window neither lays out its toolbar nor shows the page; screenshots are drawn from the page itself.
- An assertion on a locator, `expect.poll()` or `toPass()` that is not true yet is looked at again after 10, 20, 40, 80,
  160, 250 and then every 500 ms (Playwright: 100, 250, 500, then every 1000). The first look, the matcher and the final
  timeout are Playwright's, and `intervals` given in a spec are kept (`runner/retry.cjs`).
- The longest tests of the last run start first, and Chromium and Firefox share the tests in flight by the time their
  tests took (`artifacts/browser/durations.json`; only the order and that share depend on it).
- Browser profiles are in a folder of the run, `/dev/shm/je-browser-<pid>-…` (some 40 MB per Firefox), or in
  `artifacts/browser` when `/dev/shm` has less than 2 GB free. In memory because Firefox forces dozens of files a test to
  disk and stands still while a busy disk works. The folder goes away with the run, also when the run is interrupted or
  killed (`runner/temp.cjs`).
- No trace is recorded. When tests fail, the first six are run once more by Playwright Test with a trace in
  `artifacts/browser/traced`. That is for diagnosis: they stay failed. `JE_BROWSER_TRACE_FAILURES=0` skips it.

```sh
npm run test:browser -- tag-centres flows.spec.cjs:98     # files (or any part of a path), optionally a line
npm run test:browser -- --project firefox --grep keyboard --reporter list --repeat-each 5
```

`--reporter json` writes Playwright's JSON format to `PLAYWRIGHT_JSON_OUTPUT_NAME`. Any option the runner does not know
(`--ui`, `--debug`, `--headed`, `--trace`, `--update-snapshots`) hands the command to Playwright Test, and
`npx playwright test --config tests/browser/playwright.config.cjs` always runs the same specs without the runner.
`runner/api.cjs` lists the part of the test API the runner has; anything else throws while the spec loads. The runner uses
internals of the pinned Playwright version and refuses to start with another one.

Rules for a spec:

- Nothing may depend on real time or on a quiet machine. The limits (300 s a test, 30 s an assertion) are hang guards. Use
  `page.clock`, an event or a condition; not `waitForTimeout`, a short `timeout` or a measured duration.
- Use the `page` fixture. A page from `browser.newContext()` works but costs a new window, half a second in Firefox.
- A spec file is loaded once per slot and project, as in a Playwright worker, but slots share their process: no `process.env`
  or other process-wide changes.

To run the centre-anchor geometry regressions on an existing lab origin without
starting the fixture server:

```sh
JE_BROWSER_LAB_URL=http://127.0.0.1:18537 npx playwright test --config tests/browser/playwright.config.cjs tag-centres.spec.cjs
```

These cases check the selected lab's health, then run production renderers and
styles in an isolated page on that origin. They use real browser geometry;
authenticated Jellyfin cards still need the separate lab verification.

The suite runs desktop Chromium, mobile Chromium (Pixel 7 viewport/touch emulation, not Android), and desktop Firefox. Of the tags' specs mobile Chromium runs only what a phone can change: `playwright.config.cjs` names those tests and says why. It starts and stops its own loopback fixture server on a free port (Playwright Test: 4179; set `JE_BROWSER_PORT` to choose one). The fixture page's security policy refuses requests to any other host. Unexpected console errors and page errors fail tests; retries are disabled. Traces and screenshots of failures are under `artifacts/browser/traced`. `JE_CHROMIUM_PATH` is an optional local diagnostic override; use Playwright's pinned browser for baseline checks.

Covered behavior:

- Production Seerr modal: primary callback receives the selected fixture season, cancel/back/Escape, repeated open/close cleanup, keyboard focus wrapping, text injection protection, responsive layout.
- Production advanced request forms: regular/4K default server matching, alphabetical server order, quality/root-folder defaults, free-space labels, dependent dropdown replacement and reset.
- Production navigation: push/replace URL transitions, redundant events, unsubscribe.
- Production UI primitives: replacement/removal of injected CSS, Seerr stylesheet deduplication, escaped toast content and controlled expiry.
- Production language settings: persisted regional locale normalization, per-user storage isolation, automatic language selection, translation-cache clearing without deleting unrelated storage, failed locale discovery.

### Which browsers a test runs in

A test runs in all three projects unless its tag says otherwise. The reason stands in a comment above the test, and
`playwright.config.cjs` turns the tags into the projects' `grepInvert`.

| Tag | Runs in | For |
| --- | --- | --- |
| none | all three | a page or control whose layout a phone's rules change, or that text is measured on |
| `@desktop-only` | Chromium, Firefox | a keyboard, the history, a stream or a script; a test that sets its own widths |
| `@chromium-only` | Chromium | plain CSS or DOM that is the same in every engine, on a page another test opens in Firefox |
| `@not-firefox` | Chromium, phone | built differently on a phone, and opened in Firefox by another test |
| `@phone-only` | phone | a control that only a phone's width has |

Every feature keeps at least one Firefox run, and whatever depends on the engine (text width, focus, event order, how a
script loads, aborting a request) keeps its own. What needs no browser at all, neither layout, input nor network, belongs
in `tests/frontend`.

### One page per worker, and time that is moved by hand

A new browser context costs far more than a navigation (in Firefox about a whole CPU second), so specs take `test` and `expect` from `helpers/shared-page.cjs` instead of `@playwright/test`. `page` and `context` are then one per worker: every test still starts on `about:blank` in a fresh document with empty storage and cookies, no routes, no listeners, no other tab and the project's viewport, and a failed test takes its context with it. What would outlive a test there (`addInitScript`, `exposeFunction`, `page.clock`, `context.route`…) throws.

`openPage(page, body, { head, hash, painted })` opens a page of the fixture server with that HTML and the viewport Jellyfin's pages have (without one a phone lays a page out 980 px wide, and no rule for a phone's width applies), and `runScripts(page, entries)` runs the plugin's scripts in it, in order and in one round trip: paths in `js/`, and the built entries of `helpers/tag-scripts.cjs` (`english`, `loader`, `context`, `shared`). Each script comes from its own URL, and the browser keeps its text and compiled code from one test to the next. A `page.route` in force switches that cache off, so route requests after the scripts have loaded, or with `runScriptsRouted` if the scripts make requests as they load. `sharedRuntime()` is what the scripts' providers publish in production. The administrator page comes from `/tests/browser/admin/`, put together as the plugin's server does. `openPage` leaves out what no test looks at: the page is laid out and hit-tested but not painted (`painted: true` for a screenshot, `unpainted(page)` for a page opened otherwise), and CSS transitions and finite animations are at their end after one frame (`shortenTransitions`).

No test waits for a delay. `controlTime(page)` from `helpers/fast-forward.cjs`, called after the navigation and before the scripts under test, puts the document's timers, animation frames and dates on one clock, and `fastForward(page, ms)` moves it: every timer due on the way runs, in order, with real frames before and after so the browser's own observers have reported. Use it wherever `waitForTimeout` would go, above all before asserting that nothing happened. Timeouts are hang guards only. `bare.html` is the fixture page without the modal and its scripts, for specs that bring their own.

The settings surfaces (`helpers/settings-surfaces.cjs`) are loaded once and `reopen`ed in the other theme, not loaded again for each width; the overflow guard keeps them in a frame, sets the frame's width, which costs a layout instead of a window resize, and opens every tab at that width before the next one.

`keptPage()` (`helpers/shared-page.cjs`) gives a describe block a page whose document stays open from test to test. `admin-config-rewrite.spec.cjs` uses it for the tests that start from the freshly opened admin page: between them the page is taken back to its first tab, and after a test that edited or saved something it shows itself again through its own `pageshow` handling, which reads the settings anew: first as another account, which clears the changes of the visit and their Undo, then as this one. The spec then compares the whole document, its controls, storage, focus and scroll with the newly opened page. Any difference opens a new page instead. `JE_ADMIN_PAGES=check` makes a difference a failure; run that when the page or these tests change.

`JE_BROWSER_SHOTS=1` keeps the header, active-streams, theme-selector, calendar and recommendations screenshots in the results folder.

The test fixture bundles Liberation Sans Regular/Bold under the SIL Open Font License (see `fonts/LICENSE`), eliminating system-font dependence for the visual fixture. A test whose outcome depends on the width of a text uses it too (`fixtureFont` in `helpers/tag-page.cjs`): `sans-serif` is another font, with other widths, on each machine. Other browser tests include non-Latin text; the visual fixture uses Latin text to avoid platform-dependent CJK fallback fonts. Screenshots use pinned viewports, locale/timezone, dark color scheme, disabled transitions/animations, and loaded fixture fonts. One modal baseline per browser project captures actual production CSS.

The tag, language and genre specs share `helpers/tag-page.cjs`. Import `test` and `expect` from there: `page` is one page per worker, given back empty (about:blank, no routes, listeners or storage) after each test and replaced after a failed one. Conventions for these specs:

- Load plugin scripts with `loadScripts` or `openPreview` (one round trip), never one `addScriptTag` each. `'english'` and `'icons'` in the same list are the English texts and the icon font, for tests that use them.
- `openPreview` lays the preview out without painting it. A test that takes a screenshot of a preview needs a page of its own.
- Send large results back as `JSON.stringify` text, and only what is judged: the browser's protocol takes longer over thousands of small objects than the page takes to find them.
- Sweep inside one `page.evaluate`: write a layout, run its passes with `jeTest.settle()`, `resettle()` or `resized()`, read every box, collect the failures, and assert on the list outside. No round trip, frame or screenshot per case.
- Nothing waits for real time. `VIRTUAL_TIME` puts timers, idle periods and `performance.now` on the test's clock (`jeTest.rest()`, `advance(ms)`); `finishTransitions` ends CSS transitions, and fails for one declared to take more than a second. The 120 s test limit is a hang guard only.
- `jeTest.settle()` also loads lazy images: the browser alone decides when a lazy image is fetched, so a test that leaves it to the browser depends on the machine's load.
- `tag-fit-monotonic` throws every switch at four of the eight combinations of size, density and width. After a change to the fitting code run it with all eight: `JE_TAG_SWEEP=all npm run test:browser -- tag-fit-monotonic.spec.cjs`.
- `scaledPage(scale, width, height)` opens a page on a screen of a real device scale (one Chromium per worker has a screen of each).

Review visual changes before updating snapshots. Inspect the retained actual/expected/diff images and determine whether production behavior changed intentionally. To introduce or intentionally update baselines:

```sh
npx playwright test --config tests/browser/playwright.config.cjs --grep @visual --update-snapshots
npm run test:visual
```

Commit the reviewed PNG changes with their reason. Do not update them merely to clear a failure. Existing baselines were initially created on Linux; use Linux for visual comparisons. Missing browsers, missing snapshots, and unavailable servers are failures, not skips.

Remaining scope: full Enhanced panel wiring, poster-tag interactions, bookmarks, hidden-content/Spoiler Guard browser journeys, playback, real touch hardware, and complete native Jellyfin navigation are not established by this fixture suite. Consult the coverage matrix for their other test layers and gaps.

The settings-panel regression loads the production host in the fixture by default and checks real pointer clicks on the page under the panel's sheet, body-retargeted events, late background controls, and destinationless blur in all three browser projects. It can also exercise the deployed bundle on a Jellyfin test server you are authorised to use. Build and install this checkout's plugin on that server first, then run only this spec, serially:

```sh
JE_PANEL_LAB_URL=http://127.0.0.1:8096 JE_PANEL_LAB_USER=admin \
  JE_PANEL_LAB_PASSWORD='…' JE_PANEL_SHOTS=./browser-shots \
  npx playwright test -c tests/browser/playwright.config.cjs settings-panel --project=chromium --workers=1
```

When `JE_PANEL_LAB_URL` is set, `JE_PANEL_LAB_USER` and `JE_PANEL_LAB_PASSWORD` are required; instead of the password variable, `JE_PANEL_LAB_ACCOUNTS_FILE` may name a file containing a `JE_PANEL_LAB_PASSWORD=…` line. A missing input fails with a message naming it. Repeat with a non-administrator account to check the non-admin path. `JE_PANEL_SHOTS` optionally saves successful screenshots to the named directory. The server mode fails if the deployed host lacks the focus fix; it never injects the checkout's scripts over Jellyfin's bundle. Without `JE_PANEL_LAB_URL` the spec uses the fixture host.

Language-chip navigation also has a real-host mode. Run only that spec against
an authorized disposable lab, serially, with `JE_LANGUAGE_LAB_URL`,
`JE_LANGUAGE_LAB_USER` (defaults to `real-admin`) and
`JE_LANGUAGE_LAB_PASSWORD` supplied in the environment:

```sh
npx playwright test --config tests/browser/playwright.config.cjs language-navigation --project=chromium --workers=1
```

Without the lab variables it uses the fixture host. Both modes check actual
left-click navigation and new tabs from Control/Command-click and middle-click
for audio flags, codes, subtitle captions, subtitle summary pills and count
badges, and that Tab and Shift+Tab move through the card's own link without
stopping on language links or the Summary pill. Lab fixtures change only the
current browser's display settings and card facts; no user preferences or
media metadata are saved. In the lab the spec picks a Movie card the pipeline
has already tagged and uses `getReviewRatings()` as a narrow cache-readiness
wait, not a pipeline-idle promise. It hands the fixture facts to the unmodified
registered language renderer, whose `markTagged()` bookkeeping and renderer
guards protect against later same-card scans and batch renders. The fixture
also owns language priority, group order/caps, look rules/locks and shape settings
in browser memory, so saved lab policies cannot change the requested badges.

Awards-chip navigation (`awards-navigation.spec.cjs`) checks rank/year hover hit
testing, titles, `tabindex=-1`, and native left/modifier/middle navigation in
Corners, Caption and Summary. Set `JE_AWARDS_LAB_URL`, `JE_AWARDS_LAB_USER` and
`JE_AWARDS_LAB_PASSWORD` for the real Jellyfin mode; `JE_AWARDS_SHOTS` saves
successful captures. Synthetic award facts are injected into browser cache
responses only; server metadata and saved preferences remain unchanged.
