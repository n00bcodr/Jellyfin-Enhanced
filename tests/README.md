# JE regression tests

This rewrite tests Jellyfin 12.x only. `--target all` selects the sole supported target, `jf12`; `--target jf10` fails before running tools.

All test code, fixtures, harnesses, runners, browser configuration and testing documentation live here. Production code stays in `Jellyfin.Plugin.JellyfinEnhanced/`. Root `package.json` and `package-lock.json` provide the normal npm entry points; `.github/workflows/regression.yml` calls this directory's runner. Generated evidence stays in the ignored root `artifacts/` directory.

```text
tests/
├── all.mjs                # Every suite and check at the same time (npm run test:all)
├── run.py                 # Entry point for every suite
├── backend/               # One xUnit project for Jellyfin 12
│   ├── Architecture/      # Structure guardrails and route/auth/registration snapshots
│   ├── Features/<F>/      # One folder per backend feature (docs/feature-map.json)
│   ├── Shared/
│   ├── Api/
│   ├── Core/
│   ├── Integrations/
│   ├── Persistence/
│   ├── PosterTags/
│   ├── ScheduledTasks/
│   ├── Support/           # Shared plugin, storage and HTTP fixtures
│   └── Runner/            # Entry point for fast.py, which runs the suite without vstest
├── frontend/              # Actual JavaScript modules in isolated jsdom realms
│   ├── admin/             # Admin configuration page
│   ├── architecture/      # Structure guardrails (boundaries, sizes, generated markers, feature map)
│   ├── bootstrap/
│   ├── chrome/
│   ├── contracts/
│   ├── core/
│   ├── features/<f>/      # One folder per client feature with its own tests (docs/feature-map.json)
│   ├── pages/
│   ├── requests/
│   ├── regressions/       # Historical cases spanning several features
│   ├── pool/              # The warm test processes run.mjs uses
│   └── helpers/           # Shared realm, virtual clock and jsdom (runtime/), recursive discovery and coverage
├── browser/               # Playwright config, fixtures, fonts and visual baselines
├── host/                  # Real disposable Jellyfin servers and browser smoke tests
├── poster/
│   ├── rendering/         # Native renderer/assets harness
│   ├── pipeline/          # Image/filter/cache pipeline harness
│   └── parity/            # Browser/native metadata parity
├── history/               # Historical fault manifests and triage data
├── inventory/             # Production-surface inventory generator
├── runner/                # Coverage, mutation, poster and clean-copy orchestration, and the inner loop (quick.mjs)
│   ├── all/               # The parts of all.mjs: suites, budget, memory, other runs, other machines
│   └── tests/             # Tests of the runner's failure/reporting guarantees
└── docs/                  # Setup, coverage matrix, audits and validation history
```

From the repository root, after [setup](docs/README.md#setup):

```sh
npm run test:all               # Every test and check at once, see below
python3 tests/run.py fast      # Tooling, the Jellyfin 12 backend, frontend coverage
python3 tests/run.py all       # Also browsers, posters, real hosts and fault replays
scripts/restructure-gates.sh quick   # After a small fix: what it can break, in seconds (docs/rewrite/gates.md)
npm run test:backend           # Backend only, the fast way (backend/README.md)
npm run test:frontend          # Frontend only
npm run test:browser           # Browser only
```

See [all commands and prerequisites](docs/README.md), the [coverage matrix](docs/coverage-matrix.md), and [historical fault checks](docs/history-audit.md). Older artifact logs retain the paths used when they were generated; current documentation uses the organized paths.

## The full run

`npm run test:all` (`all.mjs`) runs the backend, frontend and browser tests, the client build and contract tests, the type checker's self-test, the runners' own tests and every "is the committed output current" check at the same time. It prints a line when a suite ends, the output of what failed, and a table; logs and `PASS|FAIL|SKIP <test>` lines stay in `artifacts/all/`. Coverage, posters, real hosts and fault replays are not part of it (`run.py`).

```sh
npm run test:all -- --list                              # the suites (runner/all/suites.mjs)
npm run test:all -- --only test:backend,client:check    # some of them
npm run test:all -- --cores 6 --memory 8000             # with less than the machine has
npm run test:all -- --with <ssh host>[:<folder>]        # also on another machine; or JE_TEST_HOSTS=<host>,<host>
```

- **One budget.** No suite counts the machine's cores for itself. Each test file, test class, browser test and check asks the parent for its share of the cores before it starts and gives it back when it ends. What belongs to the suite that will take longest goes first, so the suites end together (`runner/all/budget.mjs`).
- **Many at once.** Start as many runs as you like, in any checkout: they share the cores. A small process per user, the keeper, tells each run how many it may use (`runner/all/machine.py`, where the rules are; without arguments it prints who uses what). Every checkout gets the same, and what one cannot use goes to the others, so a run that is alone has the whole machine. The keeper measures the whole machine, so labs, builds and checkouts without it count too. The first run starts it, it ends by itself, and what a run had is free however that run dies. `test:frontend`, `test:backend` and `test:browser` on their own take part as well. `JE_TEST_MACHINE=off` turns it off; Linux only.
- **A line.** Whole runs are let in one after another, in the order in which they came: one for every 4 processors, and only when the memory is free that they take at their largest. The others say `Waits for its turn: 3 runs are before this one.`; until then they start nothing, hold nothing, and their limits do not run. Up to 8 named test files (or a few checks) stand in a line of their own and never behind whole runs. One of each is always let in. Who dies while it waits leaves the line, and a whole run that comes again within five minutes has its old turn; what a run starts belongs to it and does not wait. The place of a run that somebody stops (Ctrl+Z) goes to the next one until it goes on.
- **Memory.** The run uses what is free when it starts but for 4 GB, or what `--memory` gives it. Checks and test processes start only when they fit into that and into what is free at that moment; the run says when some had to wait. A single process that grows past 3 GB is stopped, and the run fails. With less than 2 GB free, or a quarter over `--memory`, the run ends itself and says that it proves nothing. Temporary files go to `/var/tmp` when `/tmp` is in memory (`runner/all/memory.mjs`).
- **Complete, or failed.** A suite passes only when its results are exactly the tests that this run finds in the sources: each test xUnit finds in the build, each frontend, client-build and browser test file with all the tests it registers, each `def test_`. A missing test, one that ran twice, an empty file or an empty suite is a failure, whatever the exit code (`runner/all/complete.mjs`).
- **It ends.** A suite that has not ended after its limit (`limit` in `runner/all/suites.mjs`: about four times what it takes, at least 4 minutes) is stopped and has failed: "did not end after 240 s", with the processes that were still there in its log. Time in which the machine slept, the run was held or a suite only waited for cores or memory does not count, and the backend, frontend and browser tests have their whole limit again with everything they finish. This limit, and every other one that only a hang may reach, passes more slowly while threads stand in line for a processor (`runner/all/clock.cjs`): slow is not hung.
- **Another machine** needs ssh access without a password, git, Node, .NET, Python 3 and Playwright's browsers. It gets the exact content of the checkout, uncommitted files included, in a folder of its own (`~/.cache/je-tests/…` unless one is given), hashes every file again and only starts when it has the same tree. It installs the dependencies and builds from those files, so its first run contributes little. Work goes to whichever machine is free. When it cannot be reached or goes away, also because its memory runs short, the run says so and does its unfinished work here; results from there count only when a piece is done, so none is lost or counted twice (`runner/all/remote.mjs`).
- **Clean up.** Ctrl+C, SIGTERM, a closed terminal or a lost reader of the output end the run and every process it started, here and there, and nothing else; when the run itself is killed, a small guard process does it. A checkout has one full run at a time.

## Adding and maintaining tests

- Put a new test beside the behavior it exercises. Use `*Tests.cs` for backend tests and `*.test.mjs` for frontend tests. .NET includes nested C# files automatically; both frontend commands use the same recursive discovery and reject an empty suite.
- Keep one authoritative behavioral assertion where practical. Historical issue IDs belong in comments or fault manifests; avoid copying whole test implementations into audit-specific suites. Cross-feature historical fixtures already grouped in `frontend/regressions/` remain discoverable.
- Reuse `backend/Support/` and `frontend/helpers/`; keep fixtures used by only one feature next to that feature. Only extract a shared helper when multiple tests need it. Preserve the singleton collection for tests changing JE's plugin singleton.
- Test production code through observable contracts. Prefer controlled promises, time and isolated storage; no test waits for or measures real time (`frontend/README.md`, "Time"). Do not duplicate production algorithms, add order dependencies, or accept unexpected console/network failures.
- Put browser fixture assets and reviewed snapshots in `browser/`; put real-host setup in `host/`. Do not add test code or fixtures to production resource directories.
- Keep new runner code in `runner/`, with meaningful failure-handling tests in `runner/tests/` (`python3 tests/runner/tests/run.py [part of a name]`). A new suite or check also belongs in `runner/all/suites.mjs`. CI, documentation and npm scripts should use the shared entry points rather than duplicating suite lists.
- Keep reports, coverage, traces and generated media out of source. Update the coverage matrix for new behavior; update historical manifests if moving a test they select. Review visual diffs before accepting baselines.

The directory structure makes the suite easier to maintain; it does not imply complete behavioral coverage. Remaining gaps are listed in the [coverage matrix](docs/coverage-matrix.md).
