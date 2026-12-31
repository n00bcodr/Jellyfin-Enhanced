# Contributing to Jellyfin Enhanced

Thank you for your interest in contributing to Jellyfin Enhanced! This document provides guidelines and information to help you get started.

## 🤝 Ways to Contribute

### 1. Code Contributions

You can contribute code through:
- **Open Pull Requests**: Check the [open PRs](https://github.com/n00bcodr/Jellyfin-Enhanced/pulls) for issues that need help
- **Discussions**: Browse [Discussions](https://github.com/n00bcodr/Jellyfin-Enhanced/discussions) for feature requests and ideas that interest you
- **Bug Fixes**: Fix any bugs you encounter and submit a PR

> [!NOTE]
> Feature requests that are considered niche use cases are often moved to Discussions. Feel free to implement any of these if they interest you!

### 2. Translation Contributions

Help make Jellyfin Enhanced accessible to more users by contributing translations through Weblate:

- https://hosted.weblate.org/projects/jellyfinenhanced/

See the [Contributing Translations](https://n00bcodr.github.io/Jellyfin-Enhanced/latest/faq-support/contributing-translations/) section for details.


## 🚀 Getting Started

JE supports Jellyfin 12.x on .NET 10 only. `-p:JellyfinTarget=jf12` remains accepted for tooling compatibility; `jf10`, other targets, and non-.NET 10 builds fail explicitly. Older and future major hosts are unsupported.

### First time setup

Clone the repository (your fork, if you want to open a pull request) and take one of these two ways.

**Dev container.** Everything is in it, and nothing else on your machine changes. In VS Code with [Docker](https://docs.docker.com/get-started/get-docker/) and the [Dev Containers extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-containers), open the folder and choose **Reopen in Container**. On GitHub, choose **Code → Codespaces**. The first start takes 5 to 10 minutes and about 7 GB of disk, later ones a few seconds. The first `npm run dev` fetches Jellyfin, another 2.5 GB.

**Your own machine.** On Ubuntu 24.04 (Windows: the same lines in [WSL 2](https://learn.microsoft.com/windows/wsl/install) with Ubuntu; macOS: `brew install --cask dotnet-sdk@10 docker-desktop && brew install jq`, then the last two lines; the tests are validated on Linux only):

```sh
sudo apt-get update
sudo apt-get install dotnet-sdk-10.0 docker.io git curl python3 jq libatomic1 libfontconfig1
sudo usermod -aG docker "$USER"    # then sign out and in again
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash    # then open a new terminal
nvm install 22.14.0 && nvm install --default 26.2.0    # the older one only gets the browsers
```

And once in the checkout:

```sh
npm ci
nvm exec 22.14.0 npx playwright install --with-deps chromium firefox    # for the browser tests; on Node 26 it hangs
```

From here on both ways are the same:

| You want to | Type |
|---|---|
| see your change in Jellyfin | `npm run dev` (below) |
| run every test and check, before a pull request | `npm run test:all` |
| run one suite, or some tests of it by a part of their name | `npm test`, `npm run test:backend`, `npm run test:browser`; `npm test -- settings-panel-kept`, `npm run test:backend -- SpoilerGuard`, `npm run test:browser -- tag-centres` ([more](tests/README.md)) |
| make the generated files again, before a commit | `npm run regen` |
| build the plugin for your own server | `dotnet build -c Release Jellyfin.Plugin.JellyfinEnhanced/JellyfinEnhanced.csproj` puts `Jellyfin.Plugin.JellyfinEnhanced.dll` into `Jellyfin.Plugin.JellyfinEnhanced/bin/Release/net10.0/`. Put that file in the place of the installed one in Jellyfin's `plugins` folder and restart Jellyfin |

#### `npm run dev`

It starts a Jellyfin 12 of its own in Docker, with the plugin of your checkout, two people and a few short sample films and series in it, and prints its address and how to sign in. There `?` opens the plugin's panel, and its settings page is under Dashboard > Plugins > Jellyfin Enhanced. Save a file, and it says when to reload the page:

- TypeScript and styles of the client, the settings page and the texts: a few seconds. Jellyfin goes on running.
- C#, and what the server gives out itself (the pages in `client/html/bootstrap-pages/`, the presets of the tags): the plugin is built and Jellyfin starts again, up to half a minute.
- A change that does not build, or a text file with a mistake in it, is reported with its line, and what worked goes on running.
- A generated file that you edited is reported with its source, which is the one to edit. The next build writes it again and puts yours into `artifacts/edited/`.

It builds only the client's files. Before a commit run `npm run regen`, which makes everything that is generated.

**Ctrl+C** stops it. What you did in it (settings, watched films) stays for the next start; `npm run dev -- --reset` begins afresh, and `npm run dev -- --remove` takes its container and its data away (the image of Jellyfin, 2.5 GB, stays for the next time: `docker rmi jellyfin/jellyfin:12`). It never touches another Jellyfin, and each checkout has its own, so two can run side by side. It listens on `127.0.0.1` only, and no other website in your browser may read from it or sign in, but the passwords are in this repository: put nothing private into it. Seerr, Sonarr and Radarr are not in it.

### Project Structure

Before contributing, familiarize yourself with the project structure. See [Project Structure](docs/advanced/project-structure.md) for a detailed breakdown of the codebase and what each file does.

Key directories (the [Where things live](#where-things-live) table below maps each feature to its folders):
- `client/src/` - TypeScript source of every shipped browser script: `features/<feature>/` (one folder per feature), `admin/config/` (the configuration page), and the platform folders `bootstrap/`, `core/`, `host/`, `pages/` and `contracts/` (generated transport types)
- `client/html/` - The markup of the plugin's pages: `admin-config/configPage.html` is the settings page (its cards are in `client/src/admin/config/`), `bootstrap-pages/` has the others. `client/html-entries/` says which scripts go into them
- `client/entries/` - Manifests mapping each shipped output under `Jellyfin.Plugin.JellyfinEnhanced/js/` to its source (see [its README](client/entries/README.md))
- `Jellyfin.Plugin.JellyfinEnhanced/js/` - Build output of `npm run client:build` (`.js` and `.js.map`; do not edit), plus `component-scripts.json` (bundle load order), `component-groups.json` (which modules load together, and when), `locales/` (translation files) and `fonts/`
- `Jellyfin.Plugin.JellyfinEnhanced/Features/<Feature>/` - One backend folder per feature: `Je<Feature>Controller.cs` (+ partials), `Services/`, `Models/`, `Events/`, `Tasks/`, `PublicApi/`
- `Jellyfin.Plugin.JellyfinEnhanced/Shared/`, `Infrastructure/`, `Transport/`, `Configuration/` - Code several features use, host plumbing, wire records and plugin configuration. The `.html` and `.js` files in `Configuration/` and the pages in `PluginPages/` are build output too; do not edit them
- `tests/frontend/`, `tests/backend/`, `tests/browser/` - Node, .NET and Playwright suites; `tests/frontend/architecture/` and `tests/backend/Architecture/` hold the structure guardrails

Adding a client module:

1. Write the TypeScript under `client/src/features/<feature>/` (or the platform folder that owns it), **following the naming already used in that folder**. A feature reaches another feature only through that feature's `public-api.ts` or its `FeatureContext` (`tests/frontend/architecture/` enforces this).
2. To ship it as its own script, add a mapping to the owning manifest in `client/entries/` (output path under `js/` → source). Output directories must not contain hyphens: embedded-resource names are derived from the path, and a hyphen in a *directory* segment becomes an underscore, which makes the module unreachable at runtime. A module imported by an existing entry needs no mapping; it is bundled into that entry.
3. A new output is registered in `js/component-scripts.json` **after** every module whose exports it reads at load time; scripts execute in manifest order. Entries starting with `//` are ordering notes and are skipped. The list is pinned: a module is added only when an upstream commit adds it and the maintainer approves it, recorded in `scripts/component-outputs-approved.json` (the upstream commit, the entry it follows, its manifest, and why); otherwise new code is bundled into an existing output. Never rename an existing output key or reorder existing entries: moving a source edits only the right-hand side of its manifest mapping.
4. Choose the new output's group in `js/component-groups.json`. A page loads only the groups it needs: `core` (every module no group lists) on every page, the others when their feature, page or call needs them. The server serves the groups as `/JellyfinEnhanced/bundle.js?g=…` and the loader (`client/src/bootstrap/loader/`, built into `plugin.js`) decides which to load (individual files in dev mode and as a fallback). See [Component groups](docs/advanced/project-structure.md#component-groups).
   - **An existing group** is the usual answer: add the path to the `modules` of the feature's group, in manifest order.
   - **`core`** (list it nowhere) only if every page needs it, or if code in `core` or in several groups calls it synchronously, as the settings resolution and the subtitle presets do. A module left out of every group by mistake loads on every page and makes every page slower.
   - **A new group** for a new page or a feature that only some pages or settings use. Give it an `id` (up to 40 lower-case letters, digits and hyphens, starting with a letter), a `note` saying what it holds and when it loads, and its `modules`. Add `after` with the earlier groups whose exports it reads while loading, or which must have run before it can work; loading it then loads those first. Place it after them in the file.
   - A new group needs an entry in `FEATURE_GROUPS` (`client/src/bootstrap/loader/group-rules.ts`) saying when it loads (`needed`), plus `with` for groups to load alongside it when that depends on configuration, `exports` for functions other code calls to open it (the loader loads the group on the first call), and `exportGroups` when such a function's own modules are in a later group that the first call should load in the same request. A need only a module can see (an item's type, the first tag drawn) is met by that module calling `JE.loader.ensure`; code nothing waits for yet can be loaded ahead of its first use with `{ prefetch: true }`. A new JE page also needs a `FEATURE_PAGES` entry. A page with its own address and sidebar link loads only when it is opened while it is delivered standalone: give it an entry group (`<page>-entry`, before the page's group, which is `after` it) holding its CSS module and a `*-entry.js` stand-in that adds the page's sidebar link and intercepts its address exactly as the page's start-up does, and opens the page through `JE.loader.openPage`; set the page's `entry` in `FEATURE_PAGES`. `tests/frontend/pages/pages-standalone-entries.test.mjs` compares each stand-in with its page.
   - A new start-up function (a `JE.initializeX()` that the loader calls once the modules have run) goes in `FEATURE_INITIALIZERS` (`client/src/bootstrap/loader/features.ts`) with its group and condition, at the place in the list where it has to run.
   - Anything that must act before content paints, as Spoiler Guard and Hidden Content do, must load at boot whenever it is enabled, never only on a page.
   - A module listed in `client/shared-modules.json` is published by the first script that uses it. A script whose group can load on a page without that script (it is in neither `core`, the same group nor a group this one is `after`) gets its own copy from `npm run client:build`, so sharing saves nothing there.
   - `tests/frontend/bootstrap/bootstrap-groups.test.mjs` fails when the groups file is malformed or out of manifest order, when a group has no `FEATURE_GROUPS` entry, when a start-up function or export is listed under a group that does not define it, and when a group reads an export at load time that it would not find without a missing `after`. `bootstrap-loader-groups.test.mjs` covers the loader itself.
   - `tests/frontend/bootstrap/bootstrap-bundle-budget.test.mjs` fails when a Home load starts asking for a different set of groups or files, or for more modules or bytes than `scripts/bundle-budgets.json` allows; the loader (`client/src/bootstrap/loader/`) has a limit of its own there, without any room in raw bytes. If the change is intended, run `node scripts/bundle-budgets.mjs` and update that file as its `description` says; raising a limit needs a reason.
5. Run `npm run client:build` and commit the source, the manifest, the generated `.js` and `.js.map` files and `client/generated-manifest.json` together. `npm run client:check` (also run by the plugin build) fails on stale output.
6. No `.csproj` change is needed (`js\**` is embedded by a glob), but the plugin must be rebuilt and redeployed for a new file to be served.
7. `js/fonts/` holds two copies of each Material Symbols face. JE's own icons use the `*-subset.woff2` files, which contain only the icons the client uses and are declared under the private family names `'JE Material Symbols Rounded'` / `'JE Material Symbols Outlined'` — always use those names in JE rules, and give JE's icon elements the matching private classes `je-msym-rounded` / `je-msym-outlined`, never Google's `material-symbols-rounded` / `material-symbols-outlined`, which themes and other plugins style for their own icons. The full fonts stay under the public names (`'Material Symbols Rounded'` / `'Material Symbols Outlined'`) only for themes, plugins and custom CSS that rely on JE providing them (`js/enhanced/ui-styles.js`, built from `client/src/features/settings-panel/ui-styles.ts`, also points Google's classes at them through a zero-specificity `:where()` fallback); a subset under a public name would shadow a theme's own declaration and break its icons. To use a new Material Symbols icon, add its name to `ICONS` in `scripts/material-symbols/subset.py`, re-run the script and commit the regenerated subsets — otherwise the icon renders as its name in plain text. The script also fails if JE code uses the `material-symbols-*` classes.

### Where things live

Client code is TypeScript under `client/src/`. `npm run client:build` type-checks it with tsc-rs and bundles it into the shipped scripts under `Jellyfin.Plugin.JellyfinEnhanced/js/`, using the manifests in `client/entries/` (see [its README](client/entries/README.md)). The backend has one folder per feature under `Jellyfin.Plugin.JellyfinEnhanced/Features/`. `Shared/` and `Infrastructure/` beside it are layers that several features use, not features. Each `client/src/features/<feature>/README.md` lists that feature's entry points, public API and tests.

The canonical list is [`docs/feature-map.json`](docs/feature-map.json). `tests/frontend/architecture/feature-map.test.mjs` keeps this table equal to it, so change the map first and copy the rows it prints.

| Feature | Client (`client/src/`) | Backend (`Jellyfin.Plugin.JellyfinEnhanced/Features/`) | Tests |
|---|---|---|---|
| `activity` | `features/activity/` | `Activity/` | `tests/frontend/features/activity/`, `tests/frontend/pages/`, `tests/backend/Features/Activity/` |
| `arr-progress` | `features/arr-progress/` | none (served by `ArrSearch/`) | `tests/frontend/features/arr-progress/` |
| `arr-search` | `features/arr-search/` | `ArrSearch/` | `tests/frontend/features/arr-search/`, `tests/backend/Features/ArrSearch/` |
| `bookmarks` | `features/bookmarks/` | `Bookmarks/` | `tests/frontend/features/bookmarks/`, `tests/backend/Features/Bookmarks/` |
| `calendar` | `features/calendar/` | `Calendar/` | `tests/frontend/features/calendar/`, `tests/frontend/pages/`, `tests/backend/Features/Calendar/` |
| `catchup` | `features/catchup/` | `Catchup/` | `tests/frontend/features/catchup/`, `tests/frontend/pages/`, `tests/backend/Features/Catchup/` |
| `chrome` | `features/chrome/` | `Chrome/` | `tests/frontend/chrome/`, `tests/backend/Features/Chrome/` |
| `details-providers` | `features/details-providers/` | `DetailsProviders/` | `tests/frontend/features/details-providers/`, `tests/backend/Features/DetailsProviders/` |
| `downloads` | `features/downloads/` | `Downloads/` | `tests/frontend/features/downloads/`, `tests/backend/Features/Downloads/` |
| `hidden-content` | `features/hidden-content/` | `HiddenContent/` | `tests/frontend/features/hidden-content/`, `tests/backend/Features/HiddenContent/` |
| `media-tags` | `features/media-tags/` | `MediaTags/` | `tests/frontend/features/media-tags/`, `tests/backend/Features/MediaTags/` |
| `player` | `features/player/` | none | `tests/frontend/features/player/` |
| `seerr` | `features/seerr/` | `Seerr/` | `tests/frontend/requests/`, `tests/frontend/pages/`, `tests/backend/Features/Seerr/` |
| `settings` | `features/settings/` | `Settings/` | `tests/frontend/bootstrap/`, `tests/backend/Features/Settings/` |
| `settings-panel` | `features/settings-panel/` | none (served by `Settings/`) | `tests/frontend/features/settings-panel/` |
| `spoiler-guard` | `features/spoiler-guard/` | `SpoilerGuard/` | `tests/frontend/features/spoiler-guard/`, `tests/backend/Features/SpoilerGuard/` |
| `shared` | `features/shared/` | none (served by `Platform/`) | `tests/frontend/core/` |
| `admin` (area) | `admin/config/` | `Admin/` | `tests/frontend/admin/`, `tests/backend/Features/Admin/` |
| `platform` (area) | `bootstrap/`, `core/`, `host/`, `pages/`, `features/shared/` | `Platform/` | `tests/frontend/bootstrap/`, `tests/frontend/core/`, `tests/frontend/pages/`, `tests/frontend/contracts/`, `tests/frontend/regressions/`, `tests/backend/Features/Platform/` |

On the backend, each feature folder has one controller, `Je<Feature>Controller`, which can be split into partials named `Je<Feature>Controller.<Area>.cs`. Controller files may have at most 1,200 lines, and other `Features/` and `Shared/` files at most 1,500. A file declares its folder's namespace: `…Features.<Feature>[.*]`, `…Shared.<Area>[.*]` or `…Infrastructure.<Area>[.*]`. Scheduled-task types are the exception and keep their legacy namespace. A feature uses another feature only through that feature's `PublicApi/` or an entry listed in `tests/backend/Architecture/feature-dependencies.json`. A helper that several features need goes to `Shared/<Area>/`. `dotnet test tests/backend/JE.Tests.csproj -p:JellyfinTarget=jf12 --filter FullyQualifiedName~Architecture` enforces all of this, together with this table's backend column; [`tests/backend/README.md`](tests/backend/README.md) explains each check.

## 📝 Code Contribution Guidelines

### Code Style

1. **Comments are Essential**

   - Use JSDoc comments for functions and classes
   - Add inline comments to explain complex logic
   - Document parameters, return values, and side effects

   Example:
   ```javascript
   /**
    * Creates a bookmark at the specified timestamp
    * @param {string} itemId - The Jellyfin item ID
    * @param {number} timestamp - The video timestamp in seconds
    * @param {string} label - User-provided label for the bookmark
    * @returns {Promise<Object>} The created bookmark object
    */
   async function createBookmark(itemId, timestamp, label) {
       // Validate timestamp is within video duration
       if (timestamp > videoDuration) {
           throw new Error('Timestamp exceeds video duration');
       }

       // Create bookmark object with metadata
       const bookmark = {
           id: generateId(),
           itemId,
           timestamp,
           label,
           createdAt: new Date().toISOString()
       };

       return await saveBookmark(bookmark);
   }
   ```

2. **Code Understanding**

   - Ensure you understand what your changes do
   - Be prepared to answer questions about your implementation
   - Test your changes thoroughly

3. **AI-Assisted Code (VibeCoded PRs)**

   - AI-assisted contributions are welcome! However:
     - You must understand what the code does
     - Be able to explain your implementation
     - Respond to code review comments
     - Clearly indicate in your PR description that AI tools were used

   Example PR description:
   ```markdown
   ## Description
   Adds feature X to improve Y

   ## Implementation Notes
   This PR was developed with AI assistance (Claude/GPT/etc.). I have reviewed
   and tested all changes and understand the implementation.

   ## Testing
   - [ ] Tested on Jellyfin 12.x
   - [ ] Verified no basic errors
   ```

### Robustness and security rules

Adapted from Jellyfin Canopy @17c80bc, GPL-3.0 (its `CONTRIBUTING.md` performance and security rules and its `src/test/*-guard.test.ts`). The guard tests in [`tests/frontend/guards/`](tests/frontend/guards/) read the TypeScript AST of `client/src` and run with `npm test`. Each guard is a ratchet: today's violations are recorded in `<guard>-baseline.json`, keyed by file, rule and enclosing function. A **new** violation, or a higher count, fails the test, and a lower count prints a note. After a fix, lower the baseline with `node tests/frontend/guards/record.mjs`. Never add an entry or raise a count. `node tests/frontend/guards/record.mjs --list` prints every recorded finding with its line.

| Rule | What it asks | Enforced by |
|---|---|---|
| **R1** | Injected UI is ready before paint or takes reserved space. No insert-then-move. | review |
| **R2** | Decorations on existing cards (tags, badges) are absolute overlays and never shift layout. | review |
| **R3** | No new body-wide `MutationObserver` (`document.body` with `subtree: true`). Use `JE.helpers.onBodyMutation`, navigation events or a page-scoped observer that is torn down. | `performance-rules-guard` (R3-body-observer) |
| **R4** | Layout reads are cached per navigation. There are none inside observer callbacks, and reads and writes never interleave in loops. | review |
| **R5** | No `setInterval` for DOM detection. Data polls are page-scoped and stop when the page goes away. | `performance-rules-guard` (R5-interval-dom) |
| **R6** | No remote assets at runtime. Scripts, styles, fonts and locales come from the plugin, not `http(s)://`. Content images and links the user clicks are exempt, and so is the YouTube embed page a user opens on a TV: it runs in a sandboxed frame, never as a script in Jellyfin's page. | `performance-rules-guard` (R6-remote-asset) |
| **R7** | Feature DOM is built off-DOM and inserted once. Late data fades in instead of swapping layout. | review |
| **R8** | Synchronous work per mutation batch stays under about 2 ms. The rest moves to the async path. | review |
| **R9** | Fail open: late beats never. A failed fetch surfaces an error. It is never returned, cached or rendered as an empty answer ("no results"). Readiness waits persist until the anchor mounts or navigation aborts them, and retries are bounded. | `error-as-empty-guard` (R9-fail-empty, R9-fail-cached, R9-fail-renders-empty); `leak-guard` (L5-retry-uncapped) |
| **X1** | Every value interpolated into HTML is escaped with `JE.escapeHtml`/`esc`, coerced to a number, or a plugin-owned constant. This applies to `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` and `JE.toast`, in both attribute and text positions. `JE.t()` does **not** escape its params. | `escape-guard` (X1) |
| **X2** | Every config- or user-derived value that enters CSS is validated: style attributes, `cssText`, `addCSS`/`injectCss`, `<style>` text and `insertRule`. `escapeHtml` does not neutralise a CSS payload. Use numbers, constants, `isCssColor(v) ? v : fallback` or `CSS.escape`. | `css-injection-guard` (X2) |

Three more guards have no rule above. The first two come from Canopy's `leak-guard` and `ConfigControlCoverageTests`:

- `leak-guard`: long-lived `Map`/`Set`/array/object caches that only grow (L1). `window`/`document` listeners with no `signal`, `once` or removal (L2). Observers that are never disconnected or tracked (L3). Raw `setInterval`s that are never cleared (L4). Uncapped self-rescheduling retries (L5). Object URLs that are never revoked (L6).
- `config-control-guard` (C1): every settable `PluginConfiguration` property has a control on the admin configuration page.
- `obsolete-address-guard` (O1): the client asks for none of the old Jellyfin addresses with the person in the path (`/Users/{id}/Items`, `/Users/{id}/Images/Primary` and so on). Jellyfin 13 lets an administrator switch them off. Use the address with `userId` in the query (`/Items?userId=`, `/UserImage?userId=`).

Every controller carries `[AsSent]`, by `JeControllerBase` or itself, so that a browser takes an answer for what its content type says (`tests/backend/Architecture/AnswersAreAsSentTests.cs`).

[`tests/frontend/architecture/page-safety.mjs`](tests/frontend/architecture/page-safety.mjs) keeps what JE's page code never does. These rules have no baseline: nothing is allowed.

- A link to a new tab has `rel="noopener noreferrer"` (`linksThatTell`). Jellyfin's page already keeps its address out of links and picture elements; this and the attribute below repeat it where it matters. Neither reaches a background in a style, where Chromium names the server: show a picture of another site as an element.
- A picture of TMDB has its address from `tmdbImage` (`tmdbPicturesByHand`), and like one of YouTube it has `referrerpolicy="no-referrer"` before its `src` (`picturesThatTell`). A link under another site's name goes through `addressOn` (`client/src/core/http-url.ts`).
- A picture that may be missing has `data-je-hide-broken`, below an element given to `hideBrokenPictures`.

### Pull Request Process

1. **Fork and Branch**
   ```bash
   git checkout -b feature/your-feature-name
   # or
   git checkout -b fix/bug-description
   ```

2. **Make Your Changes**

   - Write clean, commented code
   - Follow existing code patterns
   - Test thoroughly
   - Run `npm run regen`, then `npm run test:all`

3. **Commit Messages**

   - Commit the generated files with their source: one changed line of TypeScript also changes files in `js/`, `min/js/` and `client/generated-manifest.json`, and that is right
   - Use clear, descriptive commit messages
   - Reference issues when applicable

   Example:
   ```
   feat: add bookmark sync across duplicate items

   - Implements automatic bookmark syncing based on TMDB/TVDB IDs
   - Adds UI option to manage sync preferences
   - Fixes #123
   ```

4. **Submit PR**

   - Provide a clear description of changes
   - Include screenshots/videos for UI changes as applicable
   - List any breaking changes
   - Mention if you used AI assistance

5. **Code Review**

   - Be responsive to feedback
   - Be prepared to make requested changes
   - If you want me to make any further changes, let me know

## ✅ CI Checks

Pull requests run automated backend regressions for the Jellyfin 12 target, JavaScript behavioral tests with coverage, browser tests, real Jellyfin server checks, poster tag checks and fault-injection checks, alongside the static checks below. A pull request that only changes translated locale files (not `en.json`) skips those; they run after the merge to `main`. See [Regression testing](tests/README.md) for setup, commands, reports, and current coverage gaps.

| Check | What it does | Reproduce locally |
|---|---|---|
| **CodeQL Advanced** | Static analysis for both the C# backend and the JS frontend, looking for common security/correctness bug patterns | Not practical to run locally; check the PR's "Files changed" annotations if it flags something |
| **Dependency Review** | Flags newly-introduced dependencies with known vulnerabilities or incompatible licenses | Only relevant if your PR changes `.csproj` package references |
| **Security Scan** | Scans the diff for accidentally-committed secrets (API keys, tokens, credentials) with TruffleHog | `git diff` your changes yourself before pushing if you're unsure |
| **Translation Checks** | Fails a pull request that edits, renames or deletes a locale file other than `en.json`, unless Weblate opened it. Also verifies that changed non-English locale files have valid JSON and the same key set as `en.json` | Add new strings to `js/locales/en.json` only; change translations on [Weblate](https://hosted.weblate.org/projects/jellyfinenhanced/) |
| **NuGet lock files** | The backend regression jobs restore in locked mode from lock files (`packages.jf12.lock.json`) beside the plugin and test projects, so a changed package reference fails with NU1004 until they are regenerated. Dependabot can't update these files, so its NuGet PRs fail a dedicated check with this fix | For the sole `JellyfinTarget` (`jf12`), run `dotnet restore Jellyfin.Plugin.JellyfinEnhanced/JellyfinEnhanced.csproj -p:JellyfinTarget=<target> --force-evaluate` and the same for `tests/backend/JE.Tests.csproj`, then commit the two lock files |
| **Production inventory** | Part of the regression workflow: fails when `tests/docs/production-inventory.json` no longer matches the plugin. Ordinary edits and translation updates don't change it. It does change when you add, remove or rename a production file, locale, HTTP route (or its method), configuration property, scheduled task (any class implementing `IScheduledTask`) or storage literal; when a route's following attributes such as `[Authorize]` change; when a configuration property's type, default value or constructor assignment changes; or when a build target's `TargetFramework` or `JellyfinVersion` changes. On a pull request it only warns when the base branch is already stale and the PR adds no drift of its own; after a push to `main` the workflow commits the regenerated file itself | Run `python3 tests/inventory/generate.py` and commit the regenerated file (`--check` only verifies it) |

Two more workflows exist but aren't part of the PR gate: **Check Unused Translation Keys** and **OpenSSF Scorecard** are both maintainer-triggered/scheduled, not run against your PR. The client build tests do fail on a key in `en.json` that no source names any more: delete it there, and leave the other languages to Weblate.

## 🧪 Testing

After the [first time setup](#first-time-setup), run `npm run test:all` before a pull request (4 to 7 minutes on a machine with 32 threads that did other things too). It runs every test but for four slow kinds, which the pull request runs by itself. You need them only when you change what they are about: `python3 tests/run.py host` (a real Jellyfin in Docker, never your own server, 2 minutes), `poster` (what tags look like on a picture, 4 minutes), `mutation` and `history` (faults put in on purpose, 9 and 12 minutes). [Regression testing](tests/README.md) has every command. Automated coverage is recorded in the [coverage matrix](tests/docs/coverage-matrix.md).

For behavior outside automated coverage, also verify:

- [ ] Feature works as expected
- [ ] No console errors
- [ ] Compatible with Jellyfin 12.x
- [ ] Works on different browsers (Chrome, Firefox, Edge)
- [ ] Doesn't break existing functionality
- [ ] Mobile compatibility (if applicable)

If your PR touches the Shoko calendar integration, also verify:

- [ ] Shoko configured alone, and alongside Sonarr/Radarr instances — merged calendar renders anime, TV, and movie entries together without errors
- [ ] An anime whose Jellyfin item was populated via Shokofin — card navigates to the correct series page
- [ ] An anime with no Shokofin-matched Jellyfin item — card renders as an informational, non-clickable placeholder (no broken image, no dead link)
- [ ] Restricted (H) anime is absent from the results
- [ ] Episode type checkboxes in Shoko settings (Episodes, Specials, Credits, Trailers, Parodies, Other) correctly include/exclude matching calendar entries
- [ ] Misconfigured Shoko (bad URL or API key) surfaces an error in the `errors` array without breaking Sonarr/Radarr results in the same response
- [ ] The Anime sidebar toggle hides/shows Shoko-source cards independently of Sonarr/Radarr toggles
- [ ] A title tracked in both Shoko and Sonarr shows as two separate calendar entries (confirms no accidental cross-source dedup)

## 📋 Feature Request Guidelines

When proposing new features:

1. **Check Discussions First**: Your idea might already be there!
2. **Provide Context**: Explain the use case and benefit
3. **Be Specific**: Clear descriptions help implementation
4. **Consider Scope**: Is this a core feature or niche use case?

## 🐛 Bug Reports

When reporting bugs:

1. **Check Existing Issues**: Avoid duplicates
2. **Check FAQs**
3. **Provide Details** as per the Bug report template

## 💬 Getting Help

If you have questions or need help:

- **Discord**: Reach out on the [Jellyfin Community Discord](https://discord.gg/EYNFf7y4CG)
- **Discussions**: Start a discussion on GitHub
- **Issues**: For bug-related questions

## 🎨 UI/UX Contributions

For UI changes:

- Test with different Jellyfin themes
- Provide before/after screenshots

---

**Thank you for contributing to Jellyfin Enhanced! Your efforts help make Jellyfin better for everyone.** 💜