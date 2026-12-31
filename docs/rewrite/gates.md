# Gates and checks in detail

What stands behind the short rules of [AGENTS.md](../../AGENTS.md). All of it runs with what the repository has, once it is
[set up](../../CONTRIBUTING.md#first-time-setup). Who has `je12` lets that run it, with the locks and records it needs
(`~/.claude/skills/je12/references/gates.md`); for them this page is for the day one of the gates fails or has to change.

## The commands

```bash
npm run test:all                            # every test and check at once, the quickest full answer (tests/README.md); no build-warning, coverage or baseline ratchets
npm run verify:restructure                  # = restructure-gates.sh all && restructure-gates.sh browser (every gate)
scripts/restructure-gates.sh all            # the merge gate: be's lanes plus fe's output keys, each check once
scripts/restructure-gates.sh browser        # Playwright (chromium, mobile-chromium, firefox), ratcheted against baselines/browser-failures.txt
scripts/restructure-gates.sh be             # backend: build warnings, Architecture tests, dotnet + npm suites, INV, TOOL (lanes)
scripts/restructure-gates.sh fe             # frontend gate G (client build/check, typecheck, npm test, output keys), INV, TOOL
scripts/restructure-gates.sh inv            # production inventory is current; route list unchanged
scripts/restructure-gates.sh tool           # runner tests, no AI attribution since the base, the type checker's self-test, mutation/history paths
scripts/restructure-gates.sh h              # poster harness builds + ResolutionData.g.cs check
scripts/restructure-gates.sh r '<pattern>'  # no stale reference outside artifacts/
scripts/restructure-gates.sh quick [feat…]  # the inner loop, not a merge gate (below)
npm run verify:rewrite                      # the rewrite's CI gate
```

Use Node 26.2.0 for `h` and for anything that regenerates poster language tables. `npm run regen` makes all generated files again:
the contracts, the client's outputs, the migration inventory and the production inventory. More in the gate script's own head.

## The inner loop: `quick`

`scripts/restructure-gates.sh quick`, which `je12 test` runs too: the client build with its type check, the inventory, the node tests of
the features the diff touches plus architecture and guards, changed test files, and their dotnet tests when a `.cs` file changed. It
compares with `main`, so that branch must be there and up to date.

- The steps overlap (`tests/runner/quick.mjs`). A test that read a file before the build changed it runs again. An edit made while
  `quick` runs fails it: run it again.
- A change in `core/`, a locale file or a class the contracts are made from selects more tests and takes longer.
- `JE_BASE_REF=HEAD` looks at uncommitted changes only, which keeps it quick on a long branch. `JE_QUICK_DOTNET=0` leaves out the
  dotnet tests and says so.
- Optional: `affected record frontend` (needs `strace`) makes `quick` add the tests of other folders that read what the change touches,
  for a little more time in every run. `affected` alone is an alias of `quick`.

## The merge gates

`all` runs two lanes at once: dotnet (build, then the suite with coverage, the Architecture tests among it), and every other suite and
check through `tests/all.mjs`, which hands out the cores and the free memory. A `FAILURE seen after N s in lane X` line appears as soon
as any lane writes a failure; `JE_GATE_FAIL_FAST=1` stops the others then. A lane that has not ended after `JE_GATE_LIMIT`
seconds (1,800) hangs: it is stopped and named.

**Never side by side.** On a machine with 10 cores and 15 GB, `all` and `browser` started together fail on timeouts. So heavy gates
(`be`, `fe`, `all`, `browser`) take turns on a machine: one started while another runs waits for it. Callers still run one gate at a
time per machine, under `JE12_GATE_LOCK`. Run them in the background. `scripts/gate-timing.py` times any gate per step, file and class.

**The type checker** is tsc-rs, exactly pinned; nothing runs `tsc`. How to change its version: [frontend-build.md](frontend-build.md#the-type-checker-tsc-rs).

## Tests that fail only sometimes

A test that fails under load and passes alone has a real cause, in the test or in the product. Every one found so far was repaired at
its cause. Reproduce it with `scripts/test-under-load.py`: `--starve` blocks a
Node test's event loop at random moments, `--hog 30` runs that many busy processes beside it, but none on a machine that is
full already. Then repair the cause.

A failure counts as a flake only if a rerun of it alone passes and then a clean full rerun passes. Record both in the step log. A test
is never added to a baseline for being flaky.

## In a real Jellyfin

Before anybody claims that something works in Jellyfin it is seen there. Everybody has `npm run dev`, a throwaway Jellyfin 12 with
this checkout in it ([CONTRIBUTING.md](../../CONTRIBUTING.md#npm-run-dev)), and `python3 tests/run.py host`, which installs the built
plugin in the newest Jellyfin 12, signs in with a browser and checks what the server answers. Who has `je12` uses its lab instead:

- `je12 up` starts a Jellyfin 12.4 from the image whose digest its data names, with this tree built and installed. Its Seerr, Sonarr and
  Radarr are stand-ins, the network has no way out, and it refuses to start when a setting names a real address. A lab set up by hand
  has none of that: its copied settings name real servers, and the plugin asks them as soon as it starts.
- `je12 deploy` builds and installs again, and lists every warning that `baselines/build-warnings.txt` does not have.
- `je12 smoke` (or `deploy --smoke`) checks that the plugin is active, the scheduled tasks have their keys and ids, `openapi.json`
  answers, the bundle comes in each encoding, and 13 pages, among them the settings page, the Media Tags hub and a library with tags,
  show what they showed before and log no new error.
- `je12 down` removes it with its data.

Two things it does not do, for a change of the bundle's order or of the image: `scripts/restructure-gates.sh bundle <file>` writes the
bundle as the plugin makes it and `bundle-hash <file>` compares it with one fetched from a server; `scripts/restructure-gates.sh image`
checks that the Docker image still has the digest in `baselines/jf12-digest.txt`.

## The tests that hold the structure

- `tests/frontend/architecture/`: folder boundaries, file sizes, generated markers, the feature map and the features' READMEs,
  the size of AGENTS.md, links in the docs, and rules for stylesheets, icons and old browsers. `tests/frontend/guards/`: one guard for each kind of mistake that keeps
  coming back, with its ratchet ([CONTRIBUTING.md](../../CONTRIBUTING.md#robustness-and-security-rules)).
- `tests/backend/Architecture/`: [what each checks and what it cannot see](../../tests/backend/README.md#architecture-gates). Only these:
  `dotnet test tests/backend/JE.Tests.csproj -p:JellyfinTarget=jf12 --filter FullyQualifiedName~Architecture`.
- [`tests/baselines/`](../../tests/baselines/README.md): failures that were there before the restructure, build warnings, the route list.

## Versions of stored results

`PosterTagSettings.ResolverVersion` (`Shared/MediaTags/PosterTags/PosterTagSettings.cs`): the tags produced for the same settings and
data. `PosterTagComposer.CompositionVersion`: the pixels of a composite. `TagCacheService.CurrentCacheSchemaVersion`: what an entry of
the tag cache holds. The others: `git grep -n -iE '(Schema|Resolver|Renderer|Composition)Version'`.
