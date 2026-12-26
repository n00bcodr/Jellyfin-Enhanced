# Backend tests

`JE.Tests.csproj` is the single xUnit project for both Jellyfin compatibility targets. Feature directories organize cases; the SDK automatically includes nested C# files, so adding a test does not require editing a file list.

```sh
python3 tests/backend/fast.py                  # every test, the fastest way (npm run test:backend)
python3 tests/backend/fast.py SpoilerGuard     # tests whose full name contains the text; several texts add up
python3 tests/run.py backend                   # dotnet test with coverage and its floors, as CI runs it
dotnet test tests/backend/JE.Tests.csproj -p:JellyfinTarget=jf12 --filter FullyQualifiedName~JE.Tests.Features.SpoilerGuard
dotnet test tests/backend/JE.Tests.csproj -p:JellyfinTarget=jf12 --filter FullyQualifiedName~Architecture
```

Run from the repository root with the runtimes described in the [setup guide](../docs/README.md). Use distinct `--artifacts-path` values when building targets concurrently.

## The fast run

`fast.py` runs the same tests of the same sources as `dotnet test`, under the same names, without vstest. It ends with 0 when all passed, 1 when a test failed or did not run, and 2 when the build failed or no test matches. It prints failures only, in the format of `dotnet test` (other tools read their names from it), then a command that runs them again and the summary line. `--trx FILE` writes a TRX, `--results FILE` the `PASS`/`FAIL` lines the gates' ratchet reads, `--stats` the slowest classes and the JIT and GC time, `--processes` and `--slots` set how much runs at once.

- **Processes.** `Runner/FastHost.cs` is the test assembly's entry point: xUnit's own discoverer and runner, one class at a time over a socket. A `Plugin singleton` class has a process, with its own plugin singleton, to itself while it runs. The other classes run several at once in one process. The longest work goes first, by the times of the last run (`singleton-durations.json` on a new checkout; they decide the order and nothing else, except that a run of selected tests starts a process for every three seconds of work on a quiet machine, as each start costs two), and a long singleton class is handed out in parts. So tests of one class may run in different processes: what a test needs, its class or collection fixture makes, never another test.
- **Nothing is lost silently.** Every discovered name must come back exactly as often as it was discovered. A missing result, an error in a constructor, `Dispose` or fixture, and a process that dies or is silent for five minutes are failures.
- **The build** (`fast_build.py`, output in `artifacts/backend-fast`) hashes the contents of every file it can read on every run; timestamps play no part. Unchanged means no build. An edited, new or removed C# file goes straight to the compiler with the command line MSBuild used; anything else, such as another new file, a project or lock file, or another SDK or Node, is a full build, which keeps the compiled plugin when only test files came, went or changed. A build that failed, was interrupted or raced with an edit is repeated. `--rebuild` forces a full build. A file the projects compile from a new place stops the run until `fast_build.py` hashes it.
- **A new checkout** does not build everything: it begins with the nearest of the last 24 builds of any checkout, which are kept in `~/.cache/je-backend-tests/builds` (about 80 MB each, less where the file system shares copies; none when less than 10 GB are free), and compiles what is different. The compiler calls every checkout `/_/`, so an assembly does not depend on the folder; a test that needs a file of the repository finds it with `Arch.RepoRoot`, not with `[CallerFilePath]`. It is safe to delete, and `--rebuild` does without it.
- **A run of selected tests** compiles only the test files these tests need, a median of 7 of more than 300, and those that changed since the last whole build (`fast_sources.py`: a file needs every file that declares a type or an extension method it names). They are apart from the last whole build, in `artifacts/backend-fast/part`; a run of the whole suite compiles every file. An error in another changed test file ends the run as before. A test file that did not change and is not needed is not compiled, so only the whole suite shows that a change of the plugin or of a shared helper breaks it. When the files are more than a quarter of the text, when a test looks through the types of its own assembly, or when an error names something from a file that was left out, everything is compiled.
- **What it leaves to other steps:** coverage, analyzer and nullable warnings, and whether the generated client is current (`npm run client:check`). It tests the client files that are in the plugin folder: after a change in `client/src`, run `npm run client:build` first.
- **Runtime settings** (`RUNTIME` in `fast.py`) and the packages' assemblies (Moq, Jellyfin ...) compiled ahead of time in `~/.cache/je-backend-tests/packages` only save JIT and GC work; they reach the test processes and nothing else, never the plugin's build. The first whole run on a machine downloads the compiler for them from NuGet and makes them; every checkout and every run uses them from then on. Our own two assemblies are not compiled ahead: that costs more than it saves.
- **.NET itself** is compiled ahead of time for the machine's processor too: whole runs use a copy of the installed runtime in `~/.cache/je-backend-tests` (`$XDG_CACHE_HOME`), made once per .NET version (about ten seconds, 100-250 MB) and shared by every checkout. It is safe to delete. Runs of selected tests use it when it exists; when the folder cannot be written, the installed .NET runs the tests, a little slower.
- **The tests' files** are in memory (`/dev/shm`) when more than 3 GB of memory is free, so a busy disk does not hold up the plugin's flushed saves. They go when the run ends, also by Ctrl+C or `timeout`; the next run removes what a killed one left.

`tests/runner/tests/test_backend_fast.py` tests both scripts without .NET.

## Layout

The layout mirrors the plugin's `Features/` folders, as listed in [`docs/feature-map.json`](../../docs/feature-map.json):

- `Features/<Feature>/` holds one feature's tests, in namespace `JE.Tests.Features.<Feature>`, so `--filter FullyQualifiedName~JE.Tests.Features.<Feature>` runs them. For example, most of the former `Privacy/` tests (identity, policy and content isolation) are in `Features/SpoilerGuard/`, and the poster-tag rendering and tag-cache tests are in `Features/MediaTags/` and `Features/MediaTags/PosterTags/`.
- `Shared/` covers the `Shared/` layer: URL policy, host compatibility, Seerr request outcomes and watch providers.
- `Architecture/` holds the restructure gates; see below.
- Cross-cutting folders that are not one feature's: `Api/` (controller construction and routing helpers shared by every feature, configuration endpoints), `Core/` (configuration, persistence and shared stores), `Integrations/` (HTTP and lifecycle tests using synthetic transports), `Persistence/` (revisioned documents), `PosterTags/` (plural forms) and `ScheduledTasks/` (metadata, visibility and regressions across every JE scheduled task).

Reuse fixtures in `Support/` for disposable storage, the plugin singleton and controlled HTTP. Tests changing the singleton must use `[Collection("Plugin singleton")]`. That collection runs alone after all others, so a class that does not set `JellyfinEnhanced.Instance` or a Jellyfin static (`BaseItem.LibraryManager`) stays out of it. Keep single-feature fakes with their tests. Assert public responses, persistence and observable side effects; do not turn a production implementation into its own expected-value oracle.

Work that is the same for every test is done once per process, and the tests share only what they cannot change:

- `SharedApiHost`: one ASP.NET host per configuration (routing, authentication, binding, filters). A test opens a `Session` with its own controllers, services and middleware; do not start a `WebApplication` per test.
- `NodeScenarios.Run(module, args, input)`: runs a scenario from `tests/frontend` in the one Node process of the suite (`tests/frontend/helpers/scenario-host.mjs`). The module exports `run(args, input)` and creates its own jsdom windows.
- `WholeBundle` (`Api/BundleDump.cs`): the unmodified client bundle, built once, for tests that only read it.

No test depends on time passing. A failure must mean a defect, never a busy machine:

- Wait for a signal (`TaskCompletionSource`, `Until.QueuedFor`, `Until.BlockedOrEnded`, `Until.True`; `Until.OnThread` and `Until.PoolThreadOf` give the thread to watch), with `Until.Hang` as the only deadline. It is a hang guard; never assert on it, and never sleep to show that something did not happen.
- `VirtualClock` is the `TimeProvider` for services that take one (`VirtualClock.Stopped` when a test only needs no time to pass); `UnansweredRequests` is a server that never answers, for timeouts and cancellation; `BackgroundQueue.Hold` keeps queued background work from starting until the test lets it; `Loopback` opens an `HttpListener` on a free port.
- Assert the amount of work (reads, requests, allocations), not its duration.

## Architecture gates

`Architecture/` keeps the backend's shape fixed. Every test in it fails the build when it fails. None of them is report-only.

- **Snapshots.** `RouteAuthSnapshotTests`, `AuthHelperCallSnapshotTests` and `ServiceRegistrationSnapshotTests` compare against the committed `*.snapshot.json` files. `AuthReadClosureSnapshotTests` and `ServiceFactorySnapshotTests` compare against `*.base.json` files anchored to `restructure-base`. Snapshots change only in a reviewed contract change. A task that needs a new route leaves these tests and the route list of gate INV failing: the message lists the `+`/`-` lines, and only your route may be among them. `JE_UPDATE_SNAPSHOTS=1` rewrites the `*.snapshot.json` files and is never set by a gate.
- **`FeatureBoundaryTests`.** Types are attributed by the **folder** of their source file (`SourceFolders.cs`), not by namespace, so the scheduled-task types in `Features/<F>/Tasks/` and `StartupService` count as their folder's feature, and every file under `Shared/` or `Infrastructure/` is in the ratchet whatever its namespace; `SourceFoldersPlaceEveryPluginType` fails if the scan cannot place a type. A type under `Features/<A>/` may reference `Features/<B>/` only through an `allow` edge in `feature-dependencies.json`, an `allowType` entry for that one type (`<folder>/<type>`), or `Features/<B>/PublicApi/`. A controller references only its own feature, plus `Shared`, `Infrastructure`, `Configuration`, `Transport` and `Logger`. References from `Shared/`/`Infrastructure/` into `Features/` may not grow beyond `shared-feature-references.baseline.json` (keyed `<folder>/<type> -> <folder>/<type>`, so a namespace rename does not re-key it); shrink that file when an edge disappears. The test reads IL: a `const` (inlined) or a generic argument such as `AddSingleton<T>` is invisible to it, so look for those yourself. A helper that several features need moves to `Shared/<Area>/` (backend.md §7.7).
- **`FileSizeTests`.** `Features/**` and `Shared/**` files may have at most 1,500 lines. `Je*Controller*.cs` files may have at most 1,200: split a controller into partials `Je<Feature>Controller.<Area>.cs`. The allow-list in the test only shrinks.
- **`FolderNamespaceTests`.** A file under `Features/<F>/` declares `…Features.<F>[.*]`; a file under `Shared/<Area>/` or `Infrastructure/<Area>/` declares `…Shared.<Area>[.*]` or `…Infrastructure.<Area>[.*]` (`LayerExemptions`, empty). The only exception is scheduled-task types: they keep `…ScheduledTasks`, and `StartupService` keeps `…Services`, because Jellyfin keys a task's saved schedule and history by its type's full name. A new `Shared/` file in a legacy namespace such as `…Helpers` fails. No file may be added to the retired folders (`Services/`, `Helpers/`, `Model/`, `ScheduledTasks/`, `EventHandlers/`, `Controllers/`, `Extensions/`).
- **`FeatureMapParityTests`.** `docs/feature-map.json` names exactly the folders under `Features/`, each feature's single controller `Je<Feature>Controller`, and the `tests/backend/Features/*` folders. `tests/frontend/architecture/feature-map.test.mjs` checks the client side of the same map.
- **What people start with.** `ConfigurationDefaultsFixtureTests` and `NewUserFixtureTests` write the start values of a new server and of a new user into `tests/frontend/fixtures/` (see [there](../frontend/README.md)). `JE_UPDATE_FIXTURES=1` rewrites the lists; every changed line needs the maintainer's yes.
- **Also:** `ServicesDoNotReadUserTests` and `ControllerActivationTests`.

Real Jellyfin installations belong to `../host/`, not this project. History replay manifests select these same tests rather than maintaining duplicate implementations.
