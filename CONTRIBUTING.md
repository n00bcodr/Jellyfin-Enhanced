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


### Project Structure

Before contributing, familiarize yourself with the project structure. See the [Project Structure](https://n00bcodr.github.io/Jellyfin-Enhanced/latest/advanced/project-structure/) documentation page for a detailed breakdown of the codebase and what each file does.

Key directories:
- `Jellyfin.Plugin.JellyfinEnhanced/js/core/` - Shared layer (API client, navigation, lifecycle, DOM observers, UI primitives, tag renderer base)
- `Jellyfin.Plugin.JellyfinEnhanced/js/enhanced/` - Core functionality (settings panel, player, bookmarks, hidden content, Spoiler Guard)
- `Jellyfin.Plugin.JellyfinEnhanced/js/elsewhere/` - Elsewhere and reviews functionality
- `Jellyfin.Plugin.JellyfinEnhanced/js/extras/` - Other Scripts
- `Jellyfin.Plugin.JellyfinEnhanced/js/jellyseerr/` - Seerr integration (UI, More Info modal, discovery, recommendations)
- `Jellyfin.Plugin.JellyfinEnhanced/js/arr/` - *arr integration including calendar and requests
- `Jellyfin.Plugin.JellyfinEnhanced/js/tags/` - Tag scripts (genre, language, people, quality, rating, user review)
- `Jellyfin.Plugin.JellyfinEnhanced/js/others/` - Miscellaneous scripts (letterboxd, splashscreen)
- `Jellyfin.Plugin.JellyfinEnhanced/js/locales/` - Translation files

Adding a client module:

1. Create the file in the directory for its feature, **following the naming already used in that directory**. The recently split page-style directories use concern suffixes (`-styles`, `-data`, `-render`, `-actions`, `-init`, `-custom-tab`); others use bare names or a different prefix.
2. Register it in the `js/component-scripts.json` manifest, **after** every module whose exports it reads at load time — scripts execute in manifest order. Entries starting with `//` are ordering notes and are skipped.
3. Choose its group in `js/component-groups.json`. A page loads only the groups it needs: `core` (every module no group lists) on every page, the others when their feature, page or call needs them. The server serves the groups as `/JellyfinEnhanced/bundle.js?g=…` and `plugin.js` decides which to load (individual files in dev mode and as a fallback). See [Component groups](https://n00bcodr.github.io/Jellyfin-Enhanced/latest/advanced/project-structure/#component-groups).
   - **An existing group** is the usual answer: add the path to the `modules` of the feature's group, in manifest order.
   - **`core`** (list it nowhere) only if every page needs it, or if code in `core` or in several groups calls it synchronously, as the settings resolution and the subtitle presets do. A module left out of every group by mistake loads on every page and makes every page slower.
   - **A new group** for a new page or a feature that only some pages or settings use. Give it an `id` (up to 40 lower-case letters, digits and hyphens, starting with a letter), a `note` saying what it holds and when it loads, and its `modules`. Add `after` with the earlier groups whose exports it reads while loading, or which must have run before it can work; loading it then loads those first. Place it after them in the file.
   - A new group needs an entry in `FEATURE_GROUPS` in `plugin.js` saying when it loads (`needed`), plus `with` for groups to load alongside it when that depends on configuration, `exports` for functions other code calls to open it (the loader loads the group on the first call), and `exportGroups` when such a function's own modules are in a later group that the first call should load in the same request. A need only a module can see (an item's type, the first tag drawn) is met by that module calling `JE.loader.ensure`; code nothing waits for yet can be loaded ahead of its first use with `{ prefetch: true }`. A new JE page also needs a `FEATURE_PAGES` entry. A page with its own address and sidebar link loads only when it is opened while it is delivered standalone: give it an entry group (`<page>-entry`, before the page's group, which is `after` it) holding its CSS module and a `*-entry.js` stand-in that adds the page's sidebar link and intercepts its address exactly as the page's start-up does, and opens the page through `JE.loader.openPage`; set the page's `entry` in `FEATURE_PAGES`. `tests/frontend/pages/pages-standalone-entries.test.mjs` compares each stand-in with its page.
   - A new start-up function (a `JE.initializeX()` that `plugin.js` calls once the modules have run) goes in `FEATURE_INITIALIZERS` with its group and condition, at the place in the list where it has to run.
   - Anything that must act before content paints, as Spoiler Guard and Hidden Content do, must load at boot whenever it is enabled, never only on a page.
   - `tests/frontend/bootstrap/bootstrap-groups.test.mjs` fails when the groups file is malformed or out of manifest order, when a group has no `FEATURE_GROUPS` entry, when a start-up function or export is listed under a group that does not define it, and when a group reads an export at load time that it would not find without a missing `after`.
   - `tests/frontend/bootstrap/bootstrap-bundle-budget.test.mjs` fails when a Home load starts asking for a different set of groups, or for more modules or bytes than `scripts/bundle-budgets.json` allows. If the change is intended, run `node scripts/bundle-budgets.mjs` and update that file as its `description` says; raising a limit needs a reason.
4. Avoid hyphens in new directory names. Embedded-resource names are derived from the file path and a hyphen in a *directory* segment is rewritten to an underscore, which makes the module unreachable at runtime.
5. No `.csproj` change is needed — `js\**` is embedded by a glob — but the plugin must be rebuilt and redeployed for a new file to be served.
6. `js/fonts/` holds two copies of each Material Symbols face. JE's own icons use the `*-subset.woff2` files, which contain only the icons the client uses and are declared under the private family names `'JE Material Symbols Rounded'` / `'JE Material Symbols Outlined'` — always use those names in JE rules, and give JE's icon elements the matching private classes `je-msym-rounded` / `je-msym-outlined`, never Google's `material-symbols-rounded` / `material-symbols-outlined`, which themes and other plugins style for their own icons. The full fonts stay under the public names (`'Material Symbols Rounded'` / `'Material Symbols Outlined'`) only for themes, plugins and custom CSS that rely on JE providing them (`js/enhanced/ui-styles.js` also points Google's classes at them through a zero-specificity `:where()` fallback); a subset under a public name would shadow a theme's own declaration and break its icons. To use a new Material Symbols icon, add its name to `ICONS` in `scripts/material-symbols/subset.py`, re-run the script and commit the regenerated subsets — otherwise the icon renders as its name in plain text. The script also fails if JE code uses the `material-symbols-*` classes.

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
   - [ ] Tested on Jellyfin 10.11
   - [ ] Verified no basic errors
   ```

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

3. **Commit Messages**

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

Pull requests run automated backend regressions for both Jellyfin targets, JavaScript behavioral tests with coverage, browser tests, real Jellyfin server checks, poster tag checks and fault-injection checks, alongside the static checks below. A pull request that only changes translated locale files (not `en.json`) skips those; they run after the merge to `main`. See [Regression testing](tests/README.md) for setup, commands, reports, and current coverage gaps.

| Check | What it does | Reproduce locally |
|---|---|---|
| **CodeQL Advanced** | Static analysis for both the C# backend and the JS frontend, looking for common security/correctness bug patterns | Not practical to run locally; check the PR's "Files changed" annotations if it flags something |
| **Dependency Review** | Flags newly-introduced dependencies with known vulnerabilities or incompatible licenses | Only relevant if your PR changes `.csproj` package references |
| **Security Scan** | Scans the diff for accidentally-committed secrets (API keys, tokens, credentials) with TruffleHog | `git diff` your changes yourself before pushing if you're unsure |
| **Translation Checks** | Fails a pull request that edits, renames or deletes a locale file other than `en.json`, unless Weblate opened it. Also verifies that changed non-English locale files have valid JSON and the same key set as `en.json` | Add new strings to `js/locales/en.json` only; change translations on [Weblate](https://hosted.weblate.org/projects/jellyfinenhanced/) |
| **NuGet lock files** | The backend regression jobs restore in locked mode from per-target lock files (`packages.jf12.lock.json`, `packages.jf10.lock.json`) beside the plugin and test projects, so a changed package reference fails with NU1004 until they are regenerated. Dependabot can't update these files, so its NuGet PRs fail a dedicated check with this fix | For each `JellyfinTarget` (`jf12`, `jf10`), run `dotnet restore Jellyfin.Plugin.JellyfinEnhanced/JellyfinEnhanced.csproj -p:JellyfinTarget=<target> --force-evaluate` and the same for `tests/backend/JE.Tests.csproj`, then commit the four lock files |
| **Production inventory** | Part of the regression workflow: fails when `tests/docs/production-inventory.json` no longer matches the plugin. Ordinary edits and translation updates don't change it. It does change when you add, remove or rename a production file, locale, HTTP route (or its method), configuration property, scheduled task (any class implementing `IScheduledTask`) or storage literal; when a route's following attributes such as `[Authorize]` change; when a configuration property's type, default value or constructor assignment changes; or when a build target's `TargetFramework` or `JellyfinVersion` changes. On a pull request it only warns when the base branch is already stale and the PR adds no drift of its own; after a push to `main` the workflow commits the regenerated file itself | Run `python3 tests/inventory/generate.py` and commit the regenerated file (`--check` only verifies it) |

Two more workflows exist but aren't part of the PR gate: **Check Unused Translation Keys** and **OpenSSF Scorecard** are both maintainer-triggered/scheduled, not run against your PR - a scorecard badge or unused-key report you might see elsewhere in the repo isn't something your PR needs to pass.

## 🧪 Testing

After installing the prerequisites in [Regression testing](tests/README.md), run `python3 tests/run.py fast` for local feedback or `python3 tests/run.py all` for the complete suite. The full run includes disposable real Jellyfin hosts; it never uses your personal server. Automated coverage is recorded in the [coverage matrix](tests/docs/coverage-matrix.md).

For behavior outside automated coverage, also verify:

- [ ] Feature works as expected
- [ ] No console errors
- [ ] Compatible with Jellyfin 10.11.x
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