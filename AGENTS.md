# Agent guide

Guidance for AI coding agents working in this repository. Human contributors: see [CONTRIBUTING.md](CONTRIBUTING.md).

## How to hurt yourself and others here

Many agents work at the same time, on machines people use.

- **Real servers.** A Jellyfin that is already running on the machine has real users. Never call it, nor any address of the local network, nor a real Seerr, Sonarr or Radarr. A server to try things on comes only from `je12 up` (no way out to the network).
- **Never stop programs by name:** no `pkill`, `killall`, `pgrep … | kill`. The same words are in the command lines of the other agents, of their tests and of the maintainer's servers. Stop only what you started, by its exact PID.
- **`/tmp` is memory** on many machines. Your own scripts, pictures and results go into `_lab/` of your worktree (never committed).
- **One gate at a time** per machine, and no `dotnet` beside one: both would fail.
- **No bare `git stash`:** all worktrees share one stash. Commit, or work in another worktree.
- **Nothing leaves the machine unless you were asked:** no push, pull request or comment.

## What always holds

- **Generated files are never edited by hand:** `js/**` and `min/js/**` with their maps, `Configuration/admin/*.js` and the pages of `client/html-entries` (all in `client/generated-manifest.json`), that manifest, `client/html-maps/**`, `client/src/contracts/*.ts`, `docs/rewrite/migration-inventory.json`, `tests/docs/production-inventory.json`. `npm run regen` makes them all; commit them with their source. In a merge conflict take either side of a generated file and make it again. Written by hand in `js/` are only `locales/`, `fonts/`, `tags/*.json` and `component-scripts.json`.
- **Shipped outputs stay.** Never rename or remove an output key of `client/entries/*.json`, and leave `js/component-scripts.json` (the load order) alone; new code goes into an existing output. A moved source changes only the right side of its mapping. The one exception needs the maintainer: [client/entries/README.md](client/entries/README.md).
- **A check is never weakened to pass.** No snapshot, baseline, allow-list or failure list is raised or gets an entry (`tests/backend/Architecture/`, `tests/baselines/`, `size-baseline.json`, `tests/frontend/guards/*-baseline.json`), and `JE_UPDATE_SNAPSHOTS` is never set. They only shrink: `node tests/frontend/guards/record.mjs` lowers the guards' after a repair, and a listed failure that passes now is deleted, both in the same commit. Fix the code, or stop and report.
- **Routes and rights are a contract.** Routes stay under `[Route("JellyfinEnhanced")]`. A new or changed route, verb or authorization is for the maintainer to approve: leave the Architecture snapshot tests and the route list of `inv` failing, check that they name only your addition, and report it.
- **Stored and cached results have versions.** When you change what is stored, or what comes out for the same input, bump the one whose comment covers it, in the same commit: `git grep -n -iE '(Schema|Resolver|Renderer|Composition)Version'`.
- **Everything is live.** A new setting reaches open pages without a reload: [docs/rewrite/live.md](docs/rewrite/live.md).
- **No AI attribution in commits:** no `Co-Authored-By` or `Generated with` line that names a tool. The `tool` gate fails on one; turn it off in your own settings, not here.

## Where code goes

[`docs/feature-map.json`](docs/feature-map.json) lists every feature with its client, backend and test folders. To add or rename one, change the map first.

- **Client** (`client/src/`, TypeScript): `features/<feature>/` with a `README.md` on its outputs, public API and tests; the admin page in `admin/config/`; the platform in `bootstrap/`, `core/`, `host/`, `pages/`, `contracts/`.
  - A file in `features/<A>/` imports only `features/<A>/**`, `features/shared/**`, `core/**`, `contracts/**`, `host/context.ts`, and of another feature its `public-api.ts` with `import type`. At run time it reaches that feature through the `FeatureContext` (`ctx.own`, `ctx.peer`).
  - `host/**` never imports `features/**`. `JE.internals.<slot>` is read only by its owner (`internals-owners.json`). `window.JellyfinEnhanced` itself is for host files, `bootstrap/**` and `core/lifecycle-entry.ts`.
- **Backend** (`Jellyfin.Plugin.JellyfinEnhanced/`, C#): `Features/<Feature>/` with one controller type `Je<Feature>Controller` (parts: `….<Area>.cs`), `Services/`, `Models/`, `Events/`, `Tasks/`, `PublicApi/`; `Shared/<Area>/` for what several features use; `Infrastructure/`, `Transport/`, `Configuration/`. The old folders `Controllers/`, `Services/`, `Helpers/`, `Model/`, `ScheduledTasks/`, `EventHandlers/` and `Extensions/` at the top stay empty.
  - A controller uses its own feature, `Shared`, `Infrastructure`, `Configuration`, `Transport` and `Logger`. Another feature is reached through its `PublicApi`; `feature-dependencies.json` gets no new entries. A helper that several features need moves to `Shared/<Area>/` as a pure rename. `Shared/` and `Infrastructure/` gain no reference to `Features/`, also where no test sees it (a `const`, `AddSingleton<T>`).
  - Folder = namespace. Only scheduled tasks keep `Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks` and `StartupService` keeps `….Services`, wherever they lie: Jellyfin keys a task's times and history by its full type name, so a rename resets them for every admin.
- **Sizes, in lines:** a controller file 1,200, other files of `Features/` and `Shared/` 1,500, a client file 800 (styles 1,500). Split, by area.

## Tests

- **Every repair keeps a test that fails without it.** Watch it fail.
- **At the lowest level that fails:** a module in `tests/frontend/` or a class in `tests/backend/`; `tests/browser/` only for what needs a real browser (layout, focus, pointer, real styles), never for logic.
- **In the file that tests this already,** as another row of its table if it has one. A new file only for something no file covers.
- One test for each way it can break. No test repeats what a type, a guard or another test says, or lists the calls of a stand-in.
- **No waiting for time**, in no suite: wait for the thing itself ([frontend](tests/frontend/README.md#time), [backend](tests/backend/README.md#layout), [browser](tests/browser/README.md#how-the-suite-runs)).
- **A test that fails only on a busy machine has a cause.** Find it with `scripts/test-under-load.py --starve` or `--hog 30` (a machine that is full already gets no extra load); never loosen the assertion. It counts as a flake only if it passes alone and then a clean full run passes; write down both, and never put it on a list.

## Checking your work

**If you have `je12`** (the skill `~/.claude/skills/je12/SKILL.md`), use the right column, never the left. The left one needs only this repository, [set up once](CONTRIBUTING.md#first-time-setup); there the server to try things on comes from `npm run dev`.

| When | Everybody | With `je12` |
| --- | --- | --- |
| After each change | `scripts/restructure-gates.sh quick`; one test: `node --test <file>`, `npm run test:backend <name>` | `je12 test`; one test: `je12 test --only '<file>.test.mjs :: <name>'` |
| Before a commit | `npm run regen` | `je12 regen` |
| Before you say that it works in Jellyfin | `npm run dev`, look at it in a browser | `je12 up`, look at it (`je12 browse`), `je12 deploy --smoke`, `je12 down` |
| Once, on the finished commit, in the background | `npm run test:all` | the same, or `je12 gate final` |
| Poster tags drawn by the server, with Node 26.2.0 | also `scripts/restructure-gates.sh h` | also `je12 gate h` |

## Read before you work on …

| | |
| --- | --- |
| a feature | its `client/src/features/<feature>/README.md`, its page in [docs/rewrite/](docs/rewrite/README.md), and [project-structure.md](docs/advanced/project-structure.md), which says what each file does |
| markup, styles, observers, timers, failures | [CONTRIBUTING.md, Robustness and security rules](CONTRIBUTING.md#robustness-and-security-rules) |
| the client build, the bundle, the type checker | [docs/rewrite/frontend-build.md](docs/rewrite/frontend-build.md) |
| what a page loads and when | [docs/rewrite/bootstrap-contracts.md](docs/rewrite/bootstrap-contracts.md), [client/entries/README.md](client/entries/README.md) |
| stored files | [docs/rewrite/persistence.md](docs/rewrite/persistence.md) |
| the settings page | [docs/rewrite/admin-config.md](docs/rewrite/admin-config.md) |
| tests and how they run | [tests/README.md](tests/README.md) |
| a failing gate or an architecture test | [docs/rewrite/gates.md](docs/rewrite/gates.md), [tests/backend/README.md](tests/backend/README.md#architecture-gates) |
| somebody else's change | [REVIEW.md](REVIEW.md) |

This page has a limit (`tests/frontend/architecture/agent-guide.test.mjs`): a new rule takes the place of an old one or goes to the page of its area. No history, dates, times or commits here.

Structure informed by Jellyfin Canopy's agent guidance (GPL-3.0).
