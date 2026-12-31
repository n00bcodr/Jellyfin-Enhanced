# Frontend regression tests

Run `npm ci`, then `npm run test:frontend` (Node 22.12 or newer). Run
`npm run test:frontend:coverage` for instrumented production-module coverage.
These are isolated DOM/module tests, not tests against a live Jellyfin host.
`npm run test:browser` provides the separate browser suite.

Each test evaluates real classic-script production modules in a fresh jsdom
window. The shared helper refuses unexpected network access, closes windows and
timers, and fails on uncaught browser errors. Tests supply synthetic host APIs
and local responses. Register `t.after(() => harness.close())` in every test.
Use deferred promises for concurrency tests and actual MutationObserver delivery
for DOM behavior. Do not add retries, and wait as [Time](#time) describes.

## How the suite runs

`run.mjs` runs the test files in a pool of warm processes (`pool/pool.mjs`, `pool/worker.mjs`) instead of one cold
process per file: loading jsdom, esbuild and the harness costs more than most files' tests. The longest files start
first (by the CPU time of the last run, kept in `node_modules/.cache/je-frontend-durations.json`; no result is ever
kept); as long as there is a choice, a process goes on with a file from a folder it has already run, whose code it has
compiled. The V8 settings of the processes are in `pool/pool.mjs`. `TZ=UTC` and an `en_US.UTF-8` locale are pinned.

Files that share a process do not meet: before the next file the environment, globals, working directory, process
listeners, `node:test` mocks, timers and the clock are put back. Imported modules stay loaded, so a helper may cache
what never changes (sources, parsed pages), never state a test depends on. What a file prints, and a late rejection,
is reported with the test it belongs to; a file that ends its process fails, and the others go on. Two comments near
the top of a test file change where it runs:

- `// je-test: own-process`: a process of its own, for a file that changes something the pool cannot put back, or that
  takes most of the memory a process may have.
- `// je-test: with <word>`: one after another in one process with the other files that have the same word, because
  they share something costly that a helper caches (`client-sources`: the parsed TypeScript sources).

Run some files with `node tests/frontend/run.mjs <files>`; the reporter and filter options of `node --test` work
(`--test-name-pattern`, `--test-reporter`, ...). `node --test <file>` works too, in a cold process (before Node 22.18
with `--experimental-strip-types`, as some tests import the client's TypeScript).

| Variable | Effect |
| --- | --- |
| `JE_TEST_CONCURRENCY` | number of processes; otherwise one less than the machine's cores (at least 4, at most 8; in a full run as many as its share of the cores), or fewer when less than 1.3 GB of memory is free for each |
| `JE_TEST_STUCK_AFTER`, `JE_TEST_MAX_MEMORY` | when a process is stopped (below): seconds of CPU time without a test starting or ending (120), and MB of memory (2500; 4000 while coverage is counted) |
| `JE_TEST_POOL=0` | plain `node --test`, one process per file, to rule out the pool |
| `JE_STOCK_JSDOM=1` | jsdom as published (below), to rule out its patches |
| `JE_ADMIN_PAGES` | `new`: a new settings page for every test of `admin/config/`; `check`: compare every page handed on with a new one (below) |
| `JE_TEST_NODE_FLAGS` | further V8/Node flags for the processes, such as `--cpu-prof` |
| `JE_TESTS_FIRST`, `JE_TESTS_PART`, `JE_EARLY_FAILURES` | a part of the files, and a log of failures as they happen (the gates use the latter), see `run.mjs` |

## Time

Every process of the suite, and every jsdom window in it, runs on one virtual clock (`helpers/runtime/clock.mjs`):
`setTimeout`, `setInterval`, `requestAnimationFrame`, `node:timers/promises`, `Date` and `performance.now()`. Time
stands still while anything can run (promises, immediates, reads, child processes) and then jumps to the next timer.
A wait of three seconds costs microseconds, timers always fire in the order of their time, and a busy machine cannot
make a test fail. Importing any shared helper installs it; a file that uses none imports
`helpers/runtime/setup.mjs` **before** jsdom.

```js
import { advance, settle, until } from '../helpers/runtime/clock.mjs';

await settle();                                   // everything under way finishes: promises, zero-delay timers and what
                                                  // they start (50 virtual ms, shorter than the product's debounces)
await advance(800);                               // exactly 800 ms pass, e.g. to get past a debounce
const row = await until(() => document.querySelector('.row'), 'the row was drawn');   // returns the value; fails at
                                                  // once when nothing is left that could draw it, or after 10 virtual
                                                  // seconds (`{ within: ms }` as the third argument)
```

- Wait for a condition with `until`, for "nothing (more) happens" with `settle` or `advance`. Do not write polling
  loops, rounds of `setTimeout(0)` or `Date.now()` deadlines; they work, but only burn time.
- A test that itself controls the time may use `mock.timers` (`t.mock.timers.enable(...)`) for the process's timers.
- Never assert how long something took on the real clock (`real.now()` exists for measurements and hang guards).
- A test that waits for something that never happens fails at once ("timed out after 86400000ms": a virtual day). In
  Node 22 (CI) that limit is the whole file's, so the tests after it fail too.
- A test that never gives the process back (an endless loop, a page that saves again and again) is stopped from a thread
  beside it (`pool/watchdog.cjs`), and its file fails with the name of that test. The thread goes by the process's CPU
  time since a test last started or ended, so a slow machine is no reason. It also stops a process that takes too much
  memory and one whose runner is gone. All of this holds with `JE_TEST_POOL=0` too.

## The accelerated jsdom

`helpers/runtime/jsdom.mjs` edits jsdom while it is loaded (`runtime/jsdom/patches.cjs`; `node_modules` is not
changed): selectors without nwsapi, id and class lookups, the node tree, markup and stylesheets parsed once per process,
interface classes and nodes made when needed, computed styles worked out once. Every edit must match the source exactly
once, so a jsdom update that moves something fails to load; then adapt the edit. The result must be
indistinguishable from the published jsdom: `runtime/jsdom-parity.test.mjs` makes the observations in
`runtime/jsdom-observations.mjs` (all served pages, the selector forms of the product, faulty markup, random
changes, styles, events, interfaces) on both and compares. After changing an edit or jsdom, also run the long version:
`JE_JSDOM_PARITY=full node tests/frontend/run.mjs tests/frontend/helpers/runtime/jsdom-parity.test.mjs`.

Scripts are compiled once per process and run in each window with their own functions and globals. `h.load()` and a
page's `<script>` elements do this by themselves; a test that runs a source itself uses
`evaluate(window, source, fileName)` from `helpers/runtime/scripts.mjs` instead of `window.eval(source)`. (Short
snippets can stay `window.eval`.) A page with a large script or document is still the most expensive thing a test does:
boot it once for the tests that only read it.

## The settings page

Drawing the administrator's settings page costs several times what loading settings into it does. The specs in
`admin/config/` therefore call `sharePage()` (`helpers/admin-config-page.mjs`) once and hand one drawn page on: the
next test gets it put back (document, window, storage, address, timers, and unsaved, held and undoable changes) and
shown again with its own settings, as jellyfin-web shows an administrator who returns. A test boots its own page with
`bootGenerated` when it is about the start or the first load, destroys the view, or withholds settings or a list
(sharePage refuses that). A page is not handed on when a save on it never ended, it still waits for something, its Docs
or Media Tags tab is drawn, or a Media Tags setting was saved.

`admin/config/admin-config-shared-page.test.mjs` proves that a page handed on is as good as new. After changing the
page's state handling, sharePage or a test that uses it, also run
`JE_ADMIN_PAGES=check node tests/frontend/run.mjs tests/frontend/admin/config/*.test.mjs`: it compares what each test
is given (every element, value, request and stored entry) with a new page shown the same way.

## Coverage

Coverage instruments loaded modules and adds zero-coverage entries for **every**
production `.js` file under `Jellyfin.Plugin.JellyfinEnhanced/js`. There are no
production-module exclusions. jsdom/dependencies, test fixtures, and HTML inline
scripts are outside this JS coverage report. Reports are written to
`artifacts/frontend-coverage` (HTML, LCOV, JSON summary). Browser-suite execution
is not merged into this unit/DOM report.

Minimum floors are 28% statements, 30% lines, 20% branches, and 29%
functions across the whole production inventory (just under the measured
values recorded in [validation](../docs/validation.md)); these deliberately expose the
large remaining untested surface. The API, DOM observer, lifecycle, navigation,
and session modules individually require 60% statements and 45% branches.
These measured regression floors are not a completeness target. Raise them when
new coverage lands; never lower them merely to accept lost coverage. The
behavior coverage matrix records remaining gaps separately.

## Conventions

Unexpected console errors fail teardown; negative tests must explicitly allow
only their expected diagnostic with `h.expectConsoleError(/specific message/)`,
and teardown also fails if that expected error never happened. Use
`h.allowConsoleError(...)` only for a diagnostic that legitimately may or may
not occur. Unexpected default fetch calls fail teardown even when production
catches them.

`h.load()` wraps each file exactly as the production bundle does
(`Features/Platform/Services/ClientScriptBundle.cs`), and `bootstrap/bootstrap-manifest.test.mjs`
loads every `js/component-scripts.json` entry in manifest order, so a module that
needs another file's top-level declarations, or a module later in the manifest,
while it loads fails here. The admin page specs share `helpers/admin-tags-page.mjs` and run by concern;
`h.load()` caches immutable script sources per process, with a fresh browser
realm and independent coverage counters for each test.

Specs are grouped by feature under `bootstrap/`, `core/`, `features/`, `pages/`,
`requests/`, and `regressions/`. Feature specs mirror `client/src/features/`:
`features/<feature>/` (Media Tags admin specs in `features/media-tags/admin/`), and
the admin configuration page's specs are in `admin/config/`; its load-and-save round trip
(`features-admin-config-round-trip.test.mjs`, through `helpers/config-page.mjs`) starts from
`fixtures/plugin-configuration.json`, the dump of PluginConfiguration's defaults that
`ConfigurationDefaultsFixtureTests` keeps current, and checks the committed list of editable settings in
`fixtures/config-page-edited-settings.json`. What people start with stands in three lists that tests write with the answers
of the real code: `fixtures/plugin-configuration.json` (a new server), `fixtures/new-user.json` (a new user, by
`NewUserFixtureTests`) and `fixtures/new-user-in-browser.json` (what the browser makes of it, by
`bootstrap/new-user-in-browser.test.mjs`). When one of these tests fails, a start value has changed. If that is meant, run it
with `JE_UPDATE_FIXTURES=1` and commit the list: every changed line needs the maintainer's yes. Both runners discover nested `*.test.mjs` files
through `helpers/discovery.mjs`; an empty discovery fails. Shared helpers live
in `helpers/`. Compare page elements with `sameElements` (`helpers/same-elements.mjs`) or by `===`:
`assert.deepEqual` finds any two jsdom elements of one tag equal. `helpers/settings-matrix.cjs` holds the settings
surfaces' guards against dead links and empty disclosures; the browser suite runs the same functions. `guards/` holds the source-scanning bug-class guards (escape, CSS injection,
error-as-empty, leaks, performance rules, config controls), each ratcheted by a checked-in baseline, and
`guards/unused-text.test.mjs`, which finds texts of `en.json` that nothing shows;
see CONTRIBUTING.md "Robustness and security rules". See the [test directory guide](../README.md) for contribution rules.
