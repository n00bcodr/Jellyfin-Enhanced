# Project Structure

Use this map to find the files responsible for a feature before changing it. Jellyfin Enhanced has two parts: a C# server plugin and an injected JavaScript client.

The server owns configuration, persistence, integration proxies and response filters. The client adds controls and pages to Jellyfin Web.

Unless a repository-root path is stated, source paths below are relative to `Jellyfin.Plugin.JellyfinEnhanced/`. Leading slashes denote HTTP routes.

For endpoint details, see the [API reference](api.md). For setup and placement, see [Settings Overview](../getting-started/settings-overview.md) and [JE Pages & Tabs](../getting-started/pages-and-tabs.md).

## Client delivery and initialization

This section follows the client from loader injection through initialization and user switches.

`Services/ScriptInjectionStartupFilter.cs` injects the loader into web responses. `GET /JellyfinEnhanced/script` serves `js/plugin.js`; it is separate from the component bundle. `JellyfinEnhanced.csproj` embeds `js/**`, and `GetScript` in `Controllers/JellyfinEnhancedController.cs` serves individual resources at `/JellyfinEnhanced/js/{path}`.

The ordered module list lives in `js/component-scripts.json`: 203 component modules, with paths relative to `js/`. Entries starting with `//` are ordering notes. `js/component-groups.json` splits those modules into groups that load together; see [Component groups](#component-groups).

**Modules execute in manifest order.** Place a module after every producer whose exports it reads at load time. A consumer loaded too early can capture `undefined`. A page runs only the groups it needs, so a module also has to be in a group that loads with, or after, every group it reads from.

The initialization stages and user-switch behavior are:

| Stage | Owner and behavior |
|---|---|
| Early UI | Dedicated loaders inject `js/others/splashscreen.js` and, when enabled, `js/extras/login-image.js` before the component stage so they can affect the login screen. |
| Translations | `js/enhanced/translations.js` starts loading at the beginning of `initialize()`, in parallel with bootstrap. It loads/caches locale JSON and resolves `JE.t` before components run. |
| Bootstrap | Authenticated `GET /JellyfinEnhanced/bootstrap` returns version, token user ID, public configuration, administrator-only private configuration, Custom Tabs / Plugin Pages presence flags, five user documents, the component list and the component groups. Non-admin `PrivateConfig` is null. With the server tag cache on, it also starts computing, in the background, the tag-cache access set of a caller who reads their tag cache, when theirs has expired, so the page's first tag-cache update need not wait for it. The loader falls back to individual endpoints if bootstrap fails. |
| Components | After configuration is applied, the loader works out which component groups the page needs and loads `core` plus those groups with one `GET /JellyfinEnhanced/bundle.js?g=…` request. Once those groups' features have started it asks again, with the settings `JE.loadSettings()` resolved and the address as it then is, and loads anything that adds as a second request; boot is complete (`JE.initialized`) after that. Development mode and bundle failure use individual scripts. |
| Feature start-up | The loader calls each loaded group's start-up functions (`JE.initializeX()` and similar), in a fixed order and under the same conditions as before groups existed, then sets `JE.initialized = true`. That flag means the groups this page needed at boot have loaded and started; groups loaded later start right after their modules run. |
| Later loads | After boot the loader loads further groups when the address changes, when a Home tab holding a JE page becomes active, when a video starts loading or playing, after a user switch, and when code calls a function a group provides (for example `JE.showEnhancedPanel()`). |
| User switches | `js/core/session.js` detects identity changes and resets registered feature state. The loader reloads the incoming user's documents and the public config fields the server projects per user (`TagLookItemOverrides`, filtered to the items that user can see) and emits `je:user-data-loaded`. Async work uses identity epochs to discard stale results. |

The bootstrap's `UserSettings` members are `Settings`, `Shortcuts`, `Bookmark`, `Elsewhere` and `HiddenContent`. A document-loading failure yields null for that document. Bootstrap always loads the token user's data, with no target-user parameter, and is served with `no-store`.

Bootstrap's `Prefetched` block can carry `SpoilerBlurSeries`, `SeerrUserStatus`, `SeerrStatus`, `ActiveStreamSessions` and `TagStripRevision`. The first four reuse standalone response bodies under the same feature, access and cache gates. `TagStripRevision` is the Spoiler Guard tag strip revision that `tag-data` answers carry; the tag pipeline reads it before its first request. Seerr answers are included only when no upstream lookup is needed; sessions follow the active-streams access gate.

Components consume a value once, shortly after bootstrap, through `JE.takePrefetched(name)`. Otherwise, they call their endpoint normally. Bootstrap does not fetch every feature's data.

### Bundle and development mode

`Services/ClientScriptBundle.cs` serves the component modules as one script. It wraps each manifest file in a function, so the loader can run the modules one at a time. Each function is in parentheses, `(function () { … })`, a hint that makes V8-based browsers compile it eagerly with the script instead of when the loader calls it. That compile runs off the main thread only when the browser streams the script (some Chromium builds stream only scripts above about 30 KB), and the compiled functions go into the code cache only when the browser writes one, which Chromium does on a repeat load of the same bundle URL within 72 hours. The parentheses share lines with the function keyword and its closing brace, so line numbers are unchanged. It also writes every character above U+00FF (dashes, arrows, emoji, non-Latin text) as a `\u` escape, which means the same character in comments, strings, templates and regular expressions, so browsers keep the script's source at one byte per character instead of two. Lines stay the same, so the source map is unchanged. A module where an escape could change the code (a backslash right before such a character, for example) is served as written. `tests/frontend/bootstrap/bootstrap-manifest.test.mjs` checks with a parser that every module still means the same program, so keep such characters out of tagged templates (`String.raw` and other template tags).

- `GET /JellyfinEnhanced/bundle.js?g=core,tags` serves the named groups. The script has one statement per group, `window.__JE_BUNDLES["<id>"] = { total, modules: [...] }`, in the order of the groups file (`core` first), each group's modules in manifest order. An unknown, repeated or malformed group list returns `404`.
- `GET /JellyfinEnhanced/bundle.js` without `g` serves the whole manifest as before: one array, `window.__JE_BUNDLE_MODULES`.
- Each group's part is built once per plugin script cache key (version plus DLL timestamp); a requested combination is assembled from those parts, and the most recent 24 combinations are kept.

The index source map at `/JellyfinEnhanced/bundle.js.map` (with the same optional `g`) uses `sections` to preserve original filenames and line numbers in DevTools and stack traces. Bundle and map routes are anonymous; production responses use `public, max-age=31536000, immutable`, because the URL carries the cache key.

At boot the loader waits for browser idle time, with a 100 ms timeout, and fetches at low priority. It then executes functions in order, yielding between modules at an approximately 10 ms budget. This reduces interference with initial rendering; a synchronous module can still exceed the budget and occupy the main thread. A group loaded later keeps the short slices but does not wait for idle time. A top-level exception is reported and skipped without re-running that module.

Requests for groups run in the order they were asked for, so a group that another one is `after` has always run first, even if its request was slower. A prefetch (below) is the one exception: it runs beside that queue.

If a bundle request fails, or the bundle does not define a group's modules (for example after a syntax error), the loader injects that group's files individually with `script.async = false`. Downloads can overlap; execution follows manifest order, so only a broken file fails. If none of those files arrive (for example offline), the loader forgets the group so the next trigger tries again.

If no usable groups file is available (bootstrap carries no `ComponentGroups` and the embedded `js/component-groups.json` cannot be loaded, or the file is invalid), the loader treats every module as `core` and requests `bundle.js?v=…` without `g`, as it did before groups existed.

Administrator setting, under [**Admin** → **Developer Settings**](../open-in-jellyfin.md?tab=admin&card=developer-settings):

| Setting | Default | What it does |
|---|---|---|
| **Dev Mode** | Off (`DevMode=false`) | Loads individual component scripts and serves script responses with `no-store`. Groups still load only when needed, but each group's files load one by one, in order, instead of as a bundle. Direct bundle requests also rebuild rather than using the process cache. |

!!! note
    Development mode still serves embedded resources. Rebuild the plugin and load the new assembly after editing JavaScript; it does not read loose source files from your checkout.

`DisableScriptInjectionMiddleware=false` is a server configuration property without an admin-page control. It gates the request-time injection middleware. `BrandingAssetStartupFilter.cs` handles custom image assets separately from script injection.


### Component groups

A page runs only the client modules it needs. `js/component-groups.json` lists the groups; each has an `id`, a `note` saying what it holds and when it loads, its `modules` (manifest paths, listed in manifest order) and optionally `after`. Every manifest module that no group lists is in the implicit group `core`, which every page loads.

- A module belongs to one group. Inside a group, modules run in manifest order.
- `after` names earlier groups in the file whose modules must have run first, because this group reads their exports while it loads or cannot work without them. Loading a group always loads its `after` groups too.
- Groups that load together run in the order of the file, `core` first.
- The server (`ClientScriptBundle.cs`) and the loader (`plugin.js`) check the file the same way: unique, well-formed ids, every module in the manifest and in one group only, and `after` naming only earlier groups.

`js/plugin.js` decides when each group loads:

| Rule | What it holds |
|---|---|
| `FEATURE_GROUPS` | One entry per group except `core`: `needed(route)`, asked at boot and at each trigger below; `with()`, groups to load alongside it when the need depends on configuration; `exports`, JE functions that load the group when called before it has loaded; `exportGroups`, per export, further groups that call loads in the same request (the function's own modules are in a later group). |
| `FEATURE_INITIALIZERS` | The start-up calls, as `[group, initializer, condition]`, in the order they have always run. At boot every entry of a loaded group runs in this order; a group loaded later runs its own entries right after its modules. |
| `FEATURE_PAGES` | JE's own pages: enabling flag, delivery settings, Home tab and placeholder, own address and Plugin Pages address. |

The loader asks every rule again, and loads whatever is missing in one request, at boot (once from the saved settings and again once the first groups' features have started, with the resolved settings), on every navigation (before the new view shows), when a Home tab holding a JE page's placeholder becomes active, when a `<video>` fires `loadstart`, `play` or `playing`, and after a user switch once the new user's data has loaded. A group stays loaded once it has loaded.

For each function in a group's `exports`, the loader installs a stand-in until the group loads. Calling it loads the group, plus the groups `exportGroups` names for that function, in one request, and then makes the same call; the module replaces the stand-in when it runs. The stand-in returns a promise, so only calls whose result the caller does not use straight away get one. `seerr` uses `exportGroups` for `JE.jellyseerrMoreInfo.open`, whose modal is in `seerr-more-info`.

A module can also load a group itself with `JE.loader.ensure`, for a need only it can see: `tags/statustags.js` loads `tag-status-backdrop` when it draws the first status tag, `jellyseerr/discovery/discovery-entry.js` loads `seerr-discovery` once it has looked up a details page's item and found a Person or BoxSet whose section is on (from then on the `seerr-discovery` rule counts that page as needing it, so a load of which nothing arrived is retried there as on any page), and `jellyseerr/moreinfo/more-info-entry.js` prefetches `seerr-more-info`. A prefetch (`prefetch: true`) loads groups nothing waits for yet ahead of their first use. It runs beside the loader's queue, so a batch asked for after it waits for it only when it needs one of its groups; it does not nudge the body observer (below); and once something asks for one of its groups directly, its remaining modules stop waiting for idle time.

After a group loaded on demand starts (a prefetch excepted), the loader adds and removes an empty hidden element on `<body>`, so features that wait for a change through the shared body observer see one on a page that has already settled.

**The settings panel.** `JE.showEnhancedPanel()` loads only `settings` (and `hidden-content-page` when Hidden Content is enabled), so the panel opens without the poster tag code. Once it has painted, it asks for `settings-media-tags`, which brings every tag group it lacks, and builds the Media Tags section into the placeholder section it opened with (same section, same nav entry); the placeholder says the section is loading, and a settings search already typed runs again when it arrives. If the code does not load, the placeholder says so: with **Try again** when nothing of it arrived (the loader then requests it again), or asking for a page reload when part of it ran. A panel that opens on Media Tags (the last section the user had open, in a window wider than 760 px) asks for it alongside its settings refresh and waits for it before it shows. Later opens find the code loaded and build everything at once.

**JE pages.** Hidden Content, Catch Up, Recommendations, Requests, Calendar, Activity, Leaving Soon and the Bookmarks library each load when their feature is enabled and one of these holds:

- The page has its own address and is delivered by Plugin Pages: Bookmarks, Hidden Content, Recommendations, Requests and Calendar. Its own start-up works out whether the Plugin Pages link is there and acts standalone when it is not, so it loads at boot. The server does not send Recommendations' Plugin Pages setting, so Recommendations loads at boot whenever the Plugin Pages plugin is installed (or the boot could not tell).
- The address is the page's own (`#/bookmarks`, `#/hidden-content`, `#/recommendations`, `#/downloads`, `#/calendar`).
- The address is a Plugin Pages page that names it. A Plugin Pages address that names none of JE's pages loads them all, except the pages delivered standalone (below), which Plugin Pages does not show.
- The address is Home with `jeTab=<id>` naming its tab. For Recommendations, a category address on Home (`jeCategory=`) also counts.
- The Home tab holding the page's placeholder is the active one.

A page with its own address that is delivered standalone, behind its sidebar link (no Home tab, not Plugin Pages; for Recommendations, no Plugin Pages plugin), loads when it is opened. Until then its entry group (`<page>-entry`) stands in for it from boot: the page's CSS module, injected when and where the page's start-up injected it, and a `*-entry.js` module that, at the moment the page's start-up ran, adds the same sidebar link in the same place, with the same sidebar watcher, and intercepts the page's address the same way. Clicking the link, or a hash change or Back/Forward to the page's address (which the stand-in intercepts, as the page did), loads the page through `JE.loader.openPage` and shows it, unless another page was opened or the address changed while it loaded. The pointer or focus reaching the link starts the load in idle time (`JE.loader.prefetch`); opening the page lifts that pacing. Other ways of reaching the address load the page through the address rule above, and its own start-up then shows it: Recommendations, which never intercepted its address (its page, or a category over Home), and an address set with `history.pushState`. The entry group also loads with its page in every other delivery, and its stand-in does nothing once the page has run. Recommendations keeps only its global icon rule at boot; the rest of its CSS comes with the page, after the Seerr group's. The Seerr group's two stylesheets that also style other pages (`seerr-styles`) still load at boot while Recommendations stands in, as they did when it booted the Seerr group, so the later sheets keep coming after them; and the Bookmarks link then goes in as its stand-in loads, ahead of Recommendations' link and the stage-6 pages' links, where the library's start-up put it while the Seerr group was still loading. The Bookmarks library also loads when a Bookmarks placeholder in a tab becomes active (a Custom Tabs tab made by hand), and `bookmarks` still loads at boot when the signed-in user has TV bookmarks saved without their episode, which its start-up completes.

So that JE's own Home tabs are in the tab strip from the first Home render, the loader registers them itself as soon as `core` has run, with the same id, title, icon and placeholder the page's `*-custom-tab` module registers.

The groups, in the order they run:

| Group | What it holds | After | Loads when |
|---|---|---|---|
| `core` | 24 modules: navigation, session, lifecycle, the shared DOM observer, UI kit, API client, settings resolution (`enhanced/config.js`), helpers, header actions, native tabs, icons, the random button, keyboard shortcuts and menu entries (`enhanced/events.js`), theme detection, injected styles and the settings panel's entry points. Also small modules other code needs at once: media language, rating sources, Continue Watching / Next Up removal, subtitle presets, now playing, coloured ratings and the Home Screen Sections discovery handler. | | Every page. |
| `tags` | Poster tags: shared renderer, layout, look rules, cache store and pipeline, the nine poster tag renderers, web tag styles, review ratings on posters, and the item menu's Media Tags row and editor. | | At boot, when any poster tag type (quality, genre, rating, age rating, status, awards, custom, language or logo) is on for the user. |
| `tag-direct-play` | Status tags' direct-play warning. | `tags` | With the tags, when Status tags and their direct-play warning are on for the user. |
| `tag-poster-colours` | Poster colour sampling for the Poster tag style. | `tags` | With the tags, when web tag styles are active (`TagStyleWebActive`). |
| `tag-status-backdrop` | The blurred backdrop of status tags, painted as a picture under each tag. | `tags` | When the first status tag is drawn on a page (`tags/statustags.js` asks for it); never at boot. |
| `tag-people` | People tags on cast cards. | | On an item's details page, when People tags are on for the user. |
| `removal-menu` | Maintainerr and removal-request rows in the item menu. | | At boot, when the server offers Maintainerr actions or removal requests. |
| `spoiler-guard` | Spoiler Guard. | | At boot, when Spoiler Guard is enabled. Never waits for a page, so it acts before content paints. |
| `details` | Details-page chips and buttons: media information, release dates and their page wiring. | | On an item's details page. |
| `player` | Playback controls, OSD playback, auto-skip, subtitle sync, the OSD rating and the pause screen. | | On the video page; when a `<video>` starts loading or playing on any page; or when a player shortcut function is called. |
| `player-badge` | The rating badge shown when playback starts. | | At boot, when the badge is enabled, so it hears the first `playing` event. |
| `hidden-content` | Hidden Content filtering, buttons, dialogs and panel. | | At boot, when Hidden Content is enabled. Never waits for a page, so it acts before content paints. |
| `hidden-content-page-entry` | The Hidden Content page's CSS and its stand-in (`hidden-content-page-entry.js`). | | At boot, when the page is delivered standalone; otherwise with `hidden-content-page`. |
| `hidden-content-page` | The Hidden Content management page and its tab. | `hidden-content`, `hidden-content-page-entry` | JE page rule above; also with `settings` when Hidden Content is enabled. |
| `catchup` | The Catch Up page. | | JE page rule above (no standalone delivery). |
| `settings` | The settings panel without its Media Tags section: template, shortcut editor, settings wiring, Hidden Content and language controls, size controls and the panel host. | | When `JE.showEnhancedPanel()` is first called, and on the plugin's admin configuration page. |
| `settings-media-tags` | The settings panel's Media Tags section: hub, group editor, rules and locked items, live preview, presets and import/export. | `tags`, `tag-direct-play`, `tag-poster-colours`, `tag-people`, `settings` | When the panel opens (it asks for it; see above), on the plugin's admin configuration page, whose Media Tags tab uses the preview and editors, and when the item tag editor opens (its preview). |
| `bookmarks` | Bookmark store and the player's bookmark markers. | | On the video page or once a video has started, when Bookmarks are enabled; also with `bookmarks-library`, and at boot when the library is delivered standalone and the user has TV bookmarks saved without their episode. |
| `bookmarks-library-entry` | The Bookmarks library's CSS and its stand-in (`bookmarks-library-entry.js`). | | At boot, when the library is delivered standalone (the stock setting); otherwise with `bookmarks-library`. |
| `bookmarks-library` | The Bookmarks library page. | `bookmarks`, `bookmarks-library-entry` | JE page rule above. |
| `elsewhere` | Streaming providers on details pages. | | On an item's details page, when Elsewhere is enabled. |
| `reviews` | Reviews on details pages. | | On an item's details page, when any review source is enabled. |
| `awards` | Awards on details pages. | | On an item's details page, when awards are shown. |
| `mdblist` | MDBList ratings on details pages. | | On an item's details page, when MDBList ratings are enabled and shown on details pages. |
| `content-warnings` | Content warnings (Does the Dog Die). | | On an item's details page, when content warnings are enabled. |
| `seerr-api` | Seerr API client, request manager and status helpers. | | At boot, when Seerr is enabled. When Seerr search results are on, it also makes the one-time Seerr account check at boot. |
| `seerr-styles` | The Seerr group's two stylesheets injected as it loads (`ui-styles.js`, `more-info-modal-styles.js`), which also style the Requests page's download rows and Spoiler Guard's More Info toggle. | | With `seerr`; and at boot while the Recommendations page is delivered standalone. |
| `seerr` | Seerr search results, cards, request dialogs, details-page rows and links and issue reporting. Also the More Info parts every Seerr page needs (data and seasons check, and an `open` that loads the modal first; its styles come with `seerr-styles`) and what the discovery sections need before they load (`discovery/discovery-entry.js`, `discovery/discovery-address.js`). | `seerr-api`, `seerr-styles` | When Seerr is enabled, on search, details and list pages; or when `JE.jellyseerrMoreInfo.open`, `JE.jellyseerrIssueReporter.showReportModal` or `JE.jellyseerrModal.ensureLoaded` is called from elsewhere (More Info's call also loads `seerr-more-info` in the same request). |
| `seerr-more-info` | The More Info modal: badges, render, TV and general actions, initialization. | `seerr` | As a prefetch in idle time once a page with `seerr` has settled (`more-info-entry.js` asks for it), or at once when `JE.jellyseerrMoreInfo.open` is called before that. |
| `seerr-discovery` | The discovery sections (genre, studio or network, tag, person and collection) and their filters, menus and styles. | `seerr` | When Seerr is enabled, on a genre's, studio's or tag's list page whose section is on; on a Person or BoxSet details page whose section is on, once `discovery-entry.js` has looked the item up (it asks for the group); with `recommendations`. |
| `recommendations-entry` | The Recommendations page's CSS module (its global icon rule at once, the rest when the page loads) and its stand-in (`recommendations-entry.js`). | | At boot, when the page is delivered standalone; otherwise with `recommendations`. |
| `recommendations` | The Recommendations page. | `seerr`, `seerr-discovery`, `recommendations-entry` | JE page rule above. |
| `arr-links` | Sonarr, Radarr and Bazarr links on details pages. | | At boot, when \*arr links are enabled and the user is an administrator. |
| `arr-tag-links` | \*arr tags shown as links on details pages. | | On an item's details page, when \*arr tags are shown as links. |
| `arr-search` | Administrators' Sonarr/Radarr rows in the item menu (Search, Interactive Search, Manage): shared core, dialog shell and menu injection. | | At boot, when arr Search is on, the user is an administrator and an enabled Sonarr or Radarr instance exists. Its item-menu hook has to see the first menu that opens. |
| `arr-search-dialogs` | The Interactive Search and Manage dialogs. | `arr-search` | When Interactive Search or Manage is opened from the item menu. |
| `requests-page-entry` | The Requests page's CSS and its stand-in (`requests-page-entry.js`). | | At boot, when the page is delivered standalone; otherwise with `requests-page`. |
| `requests-page` | The Requests / Downloads page. | `requests-page-entry` | JE page rule above. |
| `calendar-page-entry` | The Calendar page's CSS and its stand-in (`calendar-page-entry.js`). | | At boot, when the page is delivered standalone; otherwise with `calendar-page`. |
| `calendar-page` | The Calendar page. | `calendar-page-entry` | JE page rule above. |
| `dashboard` | Coloured activity icons, plugin icons and links, plugin revision lists. | | On dashboard and configuration pages (addresses starting with `dashboard`, `configurationpage` or `settings`). |
| `theme-selector` | The theme selector. | | At boot, when enabled. |
| `active-streams` | The Active Streams header widget. | | At boot, when enabled. |
| `activity-page` | The Activity page. | | JE page rule above (no standalone delivery). |
| `leavingsoon-page` | The Leaving Soon page. | `removal-menu` | JE page rule above (no standalone delivery). |
| `letterboxd` | Letterboxd links on details pages. | | On an item's details page, when Letterboxd links are enabled. |

`JE.loader` (also `window.JellyfinEnhanced.loader`) lets features and automation work with the groups:

| Member | What it does |
|---|---|
| `ensure(ids, { pace, prefetch })` | Loads the groups (and their `after` groups) if needed. Resolves once they have run and started, after every batch asked for before them; it never rejects. When a prefetch is loading one of them, it resolves once the batches loading them have run, without waiting for a later batch they do not need. `pace` is `now` (the default: run without waiting for idle time), `background` (request at once, run in idle time) or `boot` (also wait for idle time and fetch at low priority before requesting). `prefetch: true` makes it a prefetch (above). |
| `needed()` | The groups the current page, configuration and user need. |
| `state()` | Each group asked for so far: `loading` or `ready`. |
| `settled()` | Resolves when nothing is loading, prefetches included. |
| `openPage(id, resolveShow)` | Opens a JE page that loads on demand: calls the function `resolveShow()` returns at once when the page's group has run, otherwise loads the group first and calls it unless another page was opened this way meanwhile or the address changed. Resolves with whether it was called. A load of the group already under way stops waiting for idle time. |
| `prefetch(id)` | Starts loading a page's group in idle time, ahead of an expected open, unless it was asked for or its last load failed and the retry pause has not passed. |
| `catalog()` | The rules above as data: groups with their exports and `exportGroups`, start-up calls and pages. Tests compare it with the groups file. |

`JE.initialized` covers only the groups the page needed at boot. Code or automation that needs a feature which loads on demand should `await JE.loader.ensure(['<group>'])` or `JE.loader.settled()` instead of waiting for its `JE` property to appear.

## File Structure

Use the tree below to find the directory responsible for a feature. Detailed file indexes follow. The manifest is the authoritative list and order of component files. The repository also contains the three dedicated-loader scripts described above.

```text
Jellyfin.Plugin.JellyfinEnhanced/
├── JellyfinEnhanced.cs               # Plugin entry point; GetPages() and GetViews()
├── JellyfinEnhanced.csproj           # Targets, dependencies and embedded resources
├── packages.lock.json
├── PluginServiceRegistrator.cs       # Dependency injection, hosted services, filters
├── Logger.cs
├── Configuration/
│   ├── PluginConfiguration.cs
│   ├── UserConfiguration.cs
│   ├── TagShapeSettings.cs         # Per-shape layout/density/slot/cap validation and defaults
│   ├── TagLookSettings.cs
│   ├── CustomTagRuleSet.cs        # Custom tag rules: model, validation and the matcher
│   ├── TagHiddenValues.cs         # Hidden tags: the hidden Tag Styles labels, validation and each chip's label
│   ├── TagTextOverrides.cs        # Tag text: the words a Tag Styles label's chips show instead of their own
│   ├── UserConfigurationManager.cs
│   ├── configPage.html                 # Page markup; loads page.js and jeAdmin.js
│   ├── page/                           # The page script, served as one file (see page/README.md)
│   ├── mediaTagsPage.html          # Old Media Tags page address: forwards to the Media Tags tab
│   ├── jeAdmin.js                      # Settings engine: sidebar, rendering, load/save, dialogs
│   ├── jeAdmin.css
│   ├── admin/
│   │   ├── sections.js                 # Every settings card
│   │   ├── sections.css
│   │   └── per-user.js                 # Generated list of settings users also hold personally
│   ├── whats-new-releases.json
│   └── whats-new-seed.json
├── Controllers/
│   ├── JellyfinEnhancedController.cs  # Most plugin endpoints
│   ├── CatchUpController.cs           # Catch Up event recording and admin reads
│   └── QualityTagImagesController.cs  # Quality tag image upload, removal (admin) and serving
├── PluginPages/                      # Seven embedded page wrappers
├── Helpers/
│   └── Jellyseerr/                   # Seerr HTTP, permissions, imports, parental rules
├── Extensions/                       # Repository and database adapters
├── EventHandlers/                    # Playback and user topology consumers/hooks
├── Model/
│   ├── Arr/
│   └── Jellyseerr/
├── ScheduledTasks/                   # Dashboard tasks and MDBList fetch runner
├── Services/
│   ├── Identity/
│   ├── PosterTags/
│   │   ├── Rendering/
│   │   └── Resolution/
│   └── SpoilerGuard/
├── Assets/
│   ├── PosterTags/                   # Generated, embedded rendering assets
│   └── TagPresets/                   # Built-in Media Tags presets (embedded JSON)
└── js/
    ├── plugin.js
    ├── component-scripts.json        # Ordered list of every component module
    ├── component-groups.json         # Which modules load together, and when (see Component groups)
    ├── fonts/                        # Full and subset Material Symbols WOFF2 files
    ├── locales/                      # 33 bundled JSON files, including regional variants
    ├── core/                         # Shared browser primitives
    ├── enhanced/
    │   ├── bookmarks/
    │   ├── catchup/
    │   ├── hiddencontent/
    │   ├── homeremoval/
    │   ├── itemdetails/
    │   ├── player/
    │   ├── admintags/              # Media Tags tab of the configuration page (admin, not in the bundle)
    │   │   └── sections/
    │   ├── settingspanel/
    │   └── spoilerguard/
    ├── jellyseerr/
    │   ├── discovery/
    │   ├── moreinfo/
    │   ├── recommendations/
    │   └── ui/
    ├── arr/
    │   ├── calendar/
    │   └── requests/
    ├── awards/
    ├── tags/
    ├── elsewhere/
    ├── extras/
    └── others/
```

### Build targets and logging

`JellyfinEnhanced.csproj` uses the root namespace and assembly name `Jellyfin.Plugin.JellyfinEnhanced`. Directory organization does not always match C# namespaces: for example, services in `Services/SpoilerGuard/` and `Services/Identity/` use `Jellyfin.Plugin.JellyfinEnhanced.Services`. Check declarations rather than deriving namespaces from folders.

The plugin builds one artifact: `net10.0` against the Jellyfin 12.0.0 packages. Package-reference changes require refreshing `packages.lock.json` beside the plugin and beside `tests/backend/JE.Tests.csproj`. See [CONTRIBUTING.md](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/CONTRIBUTING.md) for build and locked-restore instructions.

`Logger.cs` forwards messages to Jellyfin's main log and writes `JellyfinEnhanced_YYYY-MM-DD.log` under Jellyfin's log directory. `Services/HostCompatibilityService.cs` reports a server newer than Jellyfin 12 and a plugin file replaced after it was loaded.

### Configuration and persistence

This table maps server settings, per-user documents and the configuration UI to their source files. Storage locations follow it.

| Source | Responsibility |
|---|---|
| `Configuration/PluginConfiguration.cs` | Server settings and administrator defaults. |
| `Configuration/configPage.html`, `page/*.js` | Admin page shell and tab buttons (`configPage.html`); the page script (connection tests, Overview dashboards, load/save for fields the schema marks `manual`, and saving as you go with undo in `page/42-autosave.js`) in `page/*.js`, served as one script in file name order inside one function. Media Tags settings are not in its form: they are the **Media Tags** tab, whose content sits after the form and is drawn by `js/enhanced/admintags/` the first time it opens (`jeMountMediaTags`). The page has no Save button: it posts the settings that changed to `admin/settings` (maintenance mode, usage statistics, user auto-import, addresses and keys wait for **Apply**), inside `JE.adminTags.holdSaves`. Links to the page itself open in place. |
| `Configuration/jeAdmin.js`, `jeAdmin.css`, `admin/sections.js`, `admin/sections.css`, `admin/autosave.css`, `admin/per-user.js` | The settings UI: the engine renders every card from `sections.js`, builds the sidebar and phone drawer, and owns load/save, dialogs and the apply-to-all-users banner. Tabs: **Overview**, **Display**, **Media Tags**, **Elsewhere & Reviews**, **Playback**, **Pages**, **Extras**, **Keyboard**, **Services**, **Seerr**, **\*arr**, **Admin**, **Credits**, **Docs**. `per-user.js` is generated by `scripts/generate_per_user_props.py`. |
| `Configuration/mediaTagsPage.html` | The old Media Tags page address (`#/configurationpage?name=JellyfinEnhancedMediaTags`, a second `PluginPageInfo` outside the menu): only forwards to the configuration page's Media Tags tab (`jeSection=media-tags`) with the same `tab` and `group`. See [Admin Media Tags tab](admin-media-tags.md). |
| `Configuration/UserConfiguration.cs` | Per-user document models, including settings, shortcuts, bookmarks, Elsewhere, Hidden Content and Spoiler Guard. |
| `Configuration/LanguageTagPrioritySettings.cs` | Personal ISO 639-1/639-2 priority validation (12 entries, canonical deduplication); nullable inheritance remains in the user document. |
| `Configuration/LogoTagSettings.cs` | Logos group modes (movies: provider/studio/off; series: network/provider/off), region and maximum, normalized on save. |
| `Configuration/LanguageTagDisplaySettings.cs` | Language display enums, save normalization and admin defaults for new-user seeding and reset-all. |
| `Configuration/TagLookSettings.cs` | Tag look rules and per-item locks: models and validation (`TagLookValidation`) for `settings.json` and the administrator's default rules. |
| `Configuration/CustomTagRuleSet.cs` | Custom tag rules (`CustomTagRule`): save-time normalisation (`CustomTagRuleSet`), rule ids, the icon list, and the matcher (`CustomTagMatcher`) the tag cache, `tag-data` and native posters share. |
| `Configuration/UserConfigurationManager.cs` | Server file storage, locking, writes, shared stores and migration of historical user-ID directory variants. |
| `Configuration/whats-new-releases.json` | Which release added each admin control, with its date, for the What's New notice. Written by `scripts/update_whats_new_releases.py` when a release is built; do not add unreleased settings by hand. |
| `Configuration/whats-new-seed.json` | Fallback baseline for detecting new admin controls; this is a historical baseline, not current defaults or a feature count. |
| `js/enhanced/config.js` | Resolves effective values from server-stored user settings, admin defaults and client fallbacks; serializes per-user saves to the server in order. It does not store user settings in localStorage. |

Per-user files live under `<PluginsPath>/configurations/Jellyfin.Plugin.JellyfinEnhanced/<normalized-user-id>/`. IDs are lowercase with hyphens removed. Bootstrap loads `settings.json`, `shortcuts.json`, `bookmark.json`, `elsewhere.json` and `hidden-content.json`; Spoiler Guard additionally uses `spoilerblur.json`, and Content Warnings stores its trigger picks in `ddd-triggers.json`, loaded on demand rather than at bootstrap. `requests-seen.json` holds the statuses a user last saw their own Seerr requests in, for the badge on the Requests tab; only the server reads it.

Shared `reviews.json` and `activity.json` live in the parent plugin configuration directory, as do `catchup-log.jsonl` and its rotated `catchup-log.1.jsonl`. `UserConfigurationManager` owns the shared review/activity stores; `CatchUpLogService` owns the Catch Up log.

Browser storage serves other purposes: translation caching, IndexedDB tag snapshots and per-user Catch Up dismissals. Those are separate from the server-stored personal settings.

Admin changes may affect the server immediately, while web clients retain loaded configuration until refreshed. See [Settings Overview](../getting-started/settings-overview.md) for defaults, reset and backup procedures.

### Page wrappers and placement

`GetPages()` registers the administrator configuration page. `GetViews()` exposes all seven embedded feature wrappers:

| File under `PluginPages/` | View name | Client owner |
|---|---|---|
| `CalendarPage.html` | `calendarPage` | `js/arr/calendar/` |
| `DownloadsPage.html` | `downloadsPage` | `js/arr/requests/` (combined requests/downloads page) |
| `BookmarksPage.html` | `bookmarksPage` | `js/enhanced/bookmarks/` |
| `HiddenContentPage.html` | `hiddenContentPage` | `js/enhanced/hiddencontent/` |
| `RecommendationsPage.html` | `recommendationsPage` | `js/jellyseerr/recommendations/` |
| `ActivityPage.html` | `activityPage` | `js/extras/activity-page.js`, `activity-custom-tab.js` |
| `CatchUpPage.html` | `catchUpPage` | `js/enhanced/catchup/` |

Embedded view availability is distinct from where a page appears. `JellyfinEnhanced.cs` manages external Plugin Pages sidebar registration and optional Custom Tabs entries. Client mounting modules implement Custom Tabs panels and JE native Home tabs.

Feature and delivery flags determine registration/mounting. Each external delivery mode requires the corresponding external plugin. Native tabs use `js/enhanced/native-tabs.js` and do not require those plugins. See [JE Pages & Tabs](../getting-started/pages-and-tabs.md) for layout requirements and placement choices.

## How modules are organised

Each component is a single top-level IIFE. Larger features split implementation by concern. The Calendar, Requests, More Info and Recommendations directories use this pattern:

| Suffix | Responsibility |
|---|---|
| `-styles` | CSS injection |
| `-data` | State and data access: fetching and caching |
| `-render` | HTML/DOM construction, sometimes split into helpers or cards |
| `-actions` | User interactions: filters, pagination and buttons |
| `-init` | Bootstrap, navigation wiring and the public surface |
| `-custom-tab` | Mounting inside Custom Tabs or native tab panels |

Other directories have local conventions: `spoilerguard/` uses bare names such as `state.js`; `settingspanel/` and `jellyseerr/ui/` use `ui-`; discovery modules mix `discovery-base.js` and `genre-discovery.js`; `itemdetails/` and `homeremoval/` retain `features-`. Follow the directory you are touching.

Many modules idempotently create an empty namespace:

```javascript
const P = (JE.internals.requestsPage = JE.internals.requestsPage || {});
```

That guard does not initialize state or remove ordering dependencies. `requests-page-data.js` owns Requests state; `hidden-content-data.js` owns Hidden Content data; `hidden-content-page-state.js` owns its management-page state; `catchup-core.js` owns `JE.internals.catchUp`. Their consumers must follow them.

`jellyseerr/ui/ui-icons.js` and `jellyseerr/moreinfo/more-info-modal-data.js` seed their respective shared namespaces, which later modules read directly.

Avoid hyphens in JavaScript directory segments under the current implicit embedded-resource naming (`settingspanel`, not `settings-panel`). Directory hyphens are rewritten in resource names, while the loaders look up paths by converting slashes to dots; file-name hyphens are supported. Supporting hyphenated directories requires resource names matching that lookup and verification of both bundle and individual-script delivery.

[bootstrap-manifest.test.mjs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/tests/frontend/bootstrap/bootstrap-manifest.test.mjs) checks manifest-order loading and the single-IIFE shape. Top-level directives or declarations outside that IIFE break the wrapping contract. These tests do not build a complete dependency graph; producer-before-consumer order remains your responsibility.

[bootstrap-groups.test.mjs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/tests/frontend/bootstrap/bootstrap-groups.test.mjs) checks the split into groups:

- `js/component-groups.json` is well formed and lists modules in manifest order.
- `FEATURE_GROUPS` and the groups file name the same groups, and every start-up call and page names a real group.
- Each start-up call and each function in `exports` is defined by a module of the group it is listed under.
- Each group, loaded with only the groups it is `after`, reads the same exports while loading as it does in the single bundle, with every feature on and with every feature off. A difference means a missing `after` or a module in the wrong group.

[bootstrap-loader-groups.test.mjs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/tests/frontend/bootstrap/bootstrap-loader-groups.test.mjs) runs the loader itself against simulated requests: what a boot asks for, loading on navigation, on a Home tab becoming active, on a video starting and through a stand-in function, the order batches run in, the file-by-file fallback, dev mode, a missing or invalid groups file, and a user switch.

[bootstrap-seerr-groups.test.mjs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/tests/frontend/bootstrap/bootstrap-seerr-groups.test.mjs) runs the loader with the real groups file and the two Seerr entry modules: which Seerr groups each page loads (the discovery sections only where a section draws, checked against each section's own address parser and on/off rule), Person and BoxSet pages, the More Info prefetch and calls made before the modal has arrived, the one-request stand-in, and the retry of sections that did not arrive.

[bootstrap-bundle-budget.test.mjs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/tests/frontend/bootstrap/bootstrap-bundle-budget.test.mjs) keeps a Home load small. For three configurations (every feature on, the stock defaults, and the defaults with the poster tag types on) it checks the exact groups a Home load asks for and their module count and size against `scripts/bundle-budgets.json`, which also caps `core`, any single group other than `core`, `tags`, `seerr`, `seerr-discovery` and `settings-media-tags`, and the every-feature-on load at 45% of the whole client. `node scripts/bundle-budgets.mjs` prints the current numbers.

## Component Breakdown

These indexes group client modules and relevant supporting server files by web feature area.

### Shared browser primitives: `js/core/`

| File | Responsibility |
|---|---|
| `api-client.js` | Shared managed HTTP layer, `JE.core.api.{fetch,jf,plugin}`: authentication, retry/backoff, caching, deduplication, concurrency limits and abort support. Persistence, translations and some features also issue direct `ApiClient.ajax` or `fetch` requests. |
| `dom-observer.js` | One shared body MutationObserver with named subscribers, dedicated observers and `waitForElement`. |
| `lifecycle.js` | Registers feature observers, timers and listeners for coordinated cleanup. |
| `navigation.js` | Deduplicated SPA navigation notifications through `onNavigate` and `onViewPage`; `setAddressQuietly` changes the address without a navigation (a page's own state in a fragment after its address), and a jellyfin-web dialog's history entry gets the page's address. |
| `session.js` | Hooks `ApiClient.setAuthenticationInfo`, follows navigation notifications and reconciles every five seconds. Runs `JE.session.onUserChange` reset handlers and emits `je:user-changed`; supplies identity epochs for async work. |
| `media-language.js` | Shared language/region-to-flag resolution (`resolveFlag`) and canonical ISO language bases (`canonicalBase`) through `JE.core.mediaLanguage`. |
| `tag-renderer-base.js` | Overlay creation, deduplication, caching and reinitialization for the genre, language, quality, rating, age-rating and status tags; hands each group to `tag-layout.js`. People and user-review renderers are independent. Also holds **Where to show** (`JE.core.tagScopes`) and the hidden tag lists (`JE.core.tagHidden`), which `tag-layout.js` applies before each group's limit. |
| `tag-layout.js` | Poster tag layouts (`JE.core.tagLayout`): resolves the user's layout, slots, group order, caps and label density (with the migration for settings saved before layouts), keeps one controller per card and presents each group's chips in slots, the caption outlet, the summary pill, quality dots and the hover scrim. `JE.reinitializeTagLayout()` re-presents every card; Status Tags supply translated compact labels through `data-je-compact`. `resolveLayout()` picks each card's look: lock, then first matching rule, then the default. It also decides which cards rest in flow (asked of the browser in idle time, never while a card is drawn) and, in Chromium-based browsers, moves each group container that used to be contained to the whole pixel it was painted from (`--je-snap-x` / `--je-snap-y`, measured in the same idle pass and again when a card's size changes). |
| `tag-look.js` | Tag look rules and locks (`JE.core.tagLook`): normalization, condition matching, card facts from cache entries, saving rules, locking and unlocking. |
| `ui-kit.js` | HTML escaping, toasts, deduplicated CSS injection and scroll-friendly direct/delegated tap listeners. |
| `page-chrome.js` | The title row every JE page shares (its sidebar icon, name, optional count, its controls and a refresh button) and the empty and error states (Activity, Requests, Calendar, Bookmarks, Hidden Content, Recommendations, Catch Up, Leaving soon). Its own `page-chrome` group, loaded only along with a page that uses it. |

### Enhanced UI: `js/enhanced/`

| File or directory | Responsibility |
|---|---|
| `config.js` | Effective settings, shared state and server persistence. |
| `helpers.js`, `events.js` | Shared utilities and input/event wiring. |
| `header-actions.js` | Measures header space and moves overflow actions into a menu, retaining original buttons/listeners. Launcher: **More from Jellyfin Enhanced**; menu heading: **More from JE**. Follows `helpers.js` and precedes native tabs/consumers; no dedicated enable setting. |
| `features-random-button.js` | Random-item selection and header entry point. |
| `icons.js` | Emoji, Lucide and Material icon selection/rendering. |
| `native-tabs.js` | Registry for JE Home tabs. Reconciles positions against live tabs and other plugins' claimed indexes, and handles stable `jeTab=<id>` deep links. |
| `themer.js`, `themer-themes.js`, `ui-styles.js` | Theme detection (Jellyfish, ElegantFin and its descendants, Zesty and Zombie built in; Catppuccin, Evergreen, Scyfin, Flow, Finity, Jamfin, Abyss, Finimalism, infinitv, JellySkin, Ultrachromic and Glassmorphism in `themer-themes.js`, which loads only when the page carries one of their variables), panel styling and responsive injected UI. |
| `translations.js` | Dedicated translation loader/cache, outside the component manifest. `js/locales/en.json` is the English string reference. |
| `bookmarks/` | `bookmarks.js` handles playback bookmark creation with ++b++, timeline markers and navigation. Eight `bookmarks-library-*` modules cover styles, the stand-in used before the library loads (entry), page, rendering, item management, modals, replacements and initialization, including orphan cleanup, duplicate detection and time-offset adjustment. |
| `hiddencontent/` | Seventeen modules covering data, saving, filtering, hide controls, dialogs, panel wiring and the management page's stand-in before it loads (entry), state, admin operations, cards, rendering, navigation and mounting. |
| `homeremoval/` | `features-remove-home.js` and `features-remove-multiselect.js`: Continue Watching / Next Up removal and multi-select. |
| `itemdetails/` | `features-details-media-info.js`, `features-release-dates.js`, `features-details-page.js`: media information, file sizes, audio languages, release dates and detail-page orchestration. |
| `player/` | `playback.js` supplies speed, seeking and track cycling; `osd-playback.js` reads the position and seeks through jellyfin-web's OSD for players without a `<video>` (Jellyfin Desktop's mpv); `auto-skip.js` consumes its player state for media-segment skipping; `subtitles.js` handles styles/presets; `pausescreen.js` supplies the pause overlay, with a slot and events [for other plugins](pause-screen-extensions.md); `osd-rating.js` shows Jellyfin community/critic scores; `playback-rating-badge.js` supplies the playback-start age-rating/genre card; `subtitle-sync.js` syncs subtitles to a chosen line: it lists the playing subtitle track's lines (the server's `Stream.js` JSON) to search, jump to, or sync through jellyfin-web's subtitle offset control (`JE.setSubtitleOffset` in `playback.js`). |
| `admintags/` | The configuration page's Media Tags tab, loaded by `Configuration/page/05-media-tags-tab.js` when the tab first opens (not listed in `component-scripts.json`): `admin-tags.js` (section registry, declarative fields, auto-save, `holdSaves` for the page's whole-configuration writes, sections, addresses, preview hand-over), `admin-tags.css`, `tag-styles-editor.js` (the Tag Styles editor) and `sections/*.js`, one module per section or Groups panel. See [Admin Media Tags tab](admin-media-tags.md). |
| `settingspanel/` | Thirteen modules: `ui-entry-points.js`, `ui-release-notes.js`, `ui-panel-template.js`, `ui-panel-shortcut-editor.js`, `ui-panel-settings.js`, `ui-panel-tag-editor.js` (the Media Tags group editor), `ui-panel-hidden-content.js`, `ui-panel-language.js`, `ui-panel-tag-looks.js` (tag look rules and locked items), `ui-panel-tag-preview.js` (the Media Tags live preview: sample cards drawn by the layout controller; also used by the Media Tags admin tab with a seeded new-user document), `ui-panel-tag-portable.js` (Media Tags presets, import and export: the Layout tab's Presets and Import & export cards, and the dialogs and file/clipboard helpers the Media Tags admin tab reuses), `ui-panel-media-tags.js` (the Media Tags section: tabs, Layout/Status badges/Colours/Server tabs, the phone preview strip and its search entries), `ui-panel.js` (the panel host: dialog, section nav, settings search). The shell orchestrates section wiring after its producers; the Media Tags section's wiring (its five modules, `ui-panel-tag-editor.js`, `ui-panel-tag-looks.js`, `ui-panel-tag-preview.js`, `ui-panel-tag-portable.js` and `ui-panel-media-tags.js`, component group `settings-media-tags`) runs at open when that code is loaded, otherwise when it arrives (see [Component groups](#component-groups)). |
| `spoilerguard/` | Twelve modules: `ids.js`, `state.js`, `image-refresh.js`, `snooze.js`, `dialog.js`, `identity.js`, `styles.js`, `settings-tab.js`, `seerr-toggle.js`, `detail-button.js`, `watched-refresh.js`, `index.js`. The final module publishes `JE.spoilerBlur`; server filters perform image/metadata protection. |

### Catch Up

`js/enhanced/catchup/` contains `catchup-core.js`, `catchup-styles.js`, `catchup-deck.js`, `catchup-activity.js`, `catchup-page.js` and `catchup-custom-tab.js`.

Core loads first and owns state, helpers and API actions. The deck implements swipes, page code orchestrates the feature, and the mounting module follows the public page surface.

Swipes mark watched, dismiss, add to the watchlist (Jellyfin's Likes flag) or open a title. Dismissals are per-user browser-local data.

`Controllers/CatchUpController.cs` records authenticated users' actions through `POST /JellyfinEnhanced/catchup/event`; both feature and recording gates must be enabled. `GET /JellyfinEnhanced/catchup/events` and `GET /JellyfinEnhanced/catchup/summary` require authentication and enforce administrator status inside their methods. `Services/CatchUpLogService.cs` stores the bounded log, independently of Activity Feed.

Administrator settings under **Pages**:

| Setting | Default | What it does |
|---|---|---|
| **Enable Catch Up** | Off | Gates Catch Up (`CatchUpEnabled`). |
| **Record Catch Up activity** | On | Gates server logging (`CatchUpLogEnabled`), when Catch Up is enabled. |
| **Add Catch Up as a native Home tab** | Off | JE native-tab placement (`CatchUpUseNativeTab`). |
| **Use Plugin Pages** | Off | Sidebar delivery (`CatchUpUsePluginPages`); requires Plugin Pages. |
| **Use Custom Tabs** | Off | External tab delivery (`CatchUpUseCustomTabs`); requires Custom Tabs. |
| **Add the Custom Tabs entry for me** | Off | Manages the external entry (`CatchUpAutoCreateCustomTab`). |

`CatchUpCustomTabJeOwned=false` tracks internal ownership, not an administrator control. See [Enhanced Features](../enhanced/enhanced-features.md) for usage.

### Seerr and discovery: `js/jellyseerr/`

| File or directory | Responsibility |
|---|---|
| `api.js`, `request-manager.js`, `seerr-status.js` | Seerr proxy communication, the stable alias onto `JE.core.api.manager`, and shared media/display status constants. |
| `jellyseerr.js` | Search-results integration and pagination. Other Seerr components initialize independently of the search-results gate. |
| `modal.js`, `issue-reporter.js` | Request dialog support and media problem reporting. |
| `item-details.js` | Similar/recommended detail rows and requests for missing series seasons. |
| `hss-discovery-handler.js`, `seerr-detail-link.js` | Home Screen Sections discovery-card interception and detail-page links to Seerr. |
| `seamless-scroll.js` | Shared buffer-fill scrolling and deduplication for search, discovery and category pages, with prefetching and failure backoff. Pauses for manual continuation after 40 consecutive empty pages. Also builds a batch's off-screen cards in short slices (`appendInSlices`, `cardsInView`) and holds the retry row's CSS. |
| `discovery/` | `discovery-base.js` owns lifecycle, pagination, aborts, gating, filtering and rendering. `discovery-filter-utils.js` supplies the section header (type tabs, sort button), shared filters and cards; `genre-discovery.js`, `network-discovery.js`, `person-discovery.js`, `tag-discovery.js`, `collection-discovery.js` provide feed specs. `discovery-section.js` builds and places the section, its placeholders and retry row, and joins it to the page (sticky header, jump line); `discovery-menu.js` is the Jellyfin-style action sheet the sort and Filters buttons open; `discovery-filters.js` holds the further filters' logic and their lists; `discovery-filter-panel.js` is the Filters button, its menu, the set-filters line and the empty note; `discovery-address.js` reads and writes the filters (and the Recommendations category) in the page's address; `discovery-entry.js` loads with every Seerr page: it holds the address parsers, the managed fetch and TMDB genre lists, keeps the navigation records the sections' stale-page check starts from, and loads the `seerr-discovery` group on Person and BoxSet pages; `discovery-roles.js` writes a person's role line on each card; `discovery-busy.js` dims a list and marks the control while it reloads; `discovery-styles.js` holds the section's CSS. |
| `moreinfo/` | Eight `more-info-modal-*` modules: styles, data, seasons, badges, render, TV actions, general actions and initialization. `more-info-entry.js` publishes the Request More check and an `open` that loads the modal's own modules (`seerr-more-info`) first, and loads them in idle time. |
| `recommendations/` | Nine `recommendations-*` modules: styles, the stand-in used before the page loads (entry), catalog, data, render, page, category, initialization and tab mounting. Discovery rows, studio/network tiles and category pages live here. |
| `ui/` | Ten `ui-*` modules: icons, styles, popover, badges, cards, buttons, quota, results, request modals and season modal. |

See [Seerr Features](../seerr/seerr-features.md) for permissions and integration requirements.

### Calendar, requests and item-menu search: `js/arr/`

`arr-links.js` adds administrator detail links to Sonarr, Radarr and Bazarr; `arr-tag-links.js` turns synced *arr tags into filtered links.

`arr/search/` has four modules for the administrators' item-menu Search and Manage actions: `arr-search-core.js` (feature gates, calls to the admin-only `/JellyfinEnhanced/arr/search` routes, toasts and the in-dialog status line, formatters, the download-queue presenter and the shared dialog shell), `arr-search-menu.js` (captures the item when its menu opens and adds the **Search in Sonarr/Radarr**, **Interactive Search** and **Manage** rows; the way `tags/maintainerr-item-menu.js` adds its rows), `arr-search-interactive.js` (the release picker) and `arr-search-manage.js` (monitoring switches, the add form and the polled queue rows). The first two form `arr-search`; the dialogs form `arr-search-dialogs`, loaded with `JE.loader.ensure` on the first open. They share `JE.internals.arrSearch`; `JE.arrSearch` is the test surface. See [Search and Manage](../arr/arr-features.md#search-and-manage).

`arr/calendar/` has eight modules: `calendar-page-styles.js`, `calendar-page-entry.js` (the page's stand-in before it loads), `calendar-page-data.js`, `calendar-page-render-events.js`, `calendar-page-render-views.js`, `calendar-page-actions.js`, `calendar-page-init.js`, `calendar-custom-tab.js`.

Calendar combines Radarr, Sonarr and Shoko data. Shoko retrieval lives in the main controller, with Jellyfin posters and deep-link handling in the calendar modules; there is no separate `ShokoService.cs`. Shoko is configured when both URL and API key are present. Check it alone and alongside *arr sources when changing calendar behavior. See [*arr Settings](../arr/arr-settings.md) for setup.

Administrator settings under [**\*arr** → **Shoko**](../open-in-jellyfin.md?tab=arr&card=shoko):

| Setting | Default | What it does |
|---|---|---|
| **Shoko URL** | Empty | Server connection (`ShokoUrl`). |
| **Shoko API Key** | Empty | Authentication (`ShokoApiKey`). |
| **Shoko URL Mappings** | Empty | Browser-facing links (`ShokoUrlMappings`). |
| **Episodes** | On | Includes regular episodes (`ShokoShowEpisodes`). |
| **Specials** | Off | Includes specials (`ShokoShowSpecials`). |
| **Credits (OP/ED)** | Off | Includes credits (`ShokoShowCredits`). |
| **Trailers** | Off | Includes trailers (`ShokoShowTrailers`). |
| **Parodies** | Off | Includes parodies (`ShokoShowParodies`). |
| **Other** | Off | Includes other episode types (`ShokoShowOther`). |

`arr/requests/` has ten modules: `requests-page-styles.js`, `requests-page-entry.js` (the page's stand-in before it loads), `requests-page-data.js`, `requests-page-render-helpers.js`, `requests-page-render-cards.js`, `requests-page-render.js`, `requests-page-actions.js`, `requests-page-init.js`, `requests-custom-tab.js`, `requests-tab-badge.js` (the pending count and the request-updates count on the Requests tab). They implement the combined requests, downloads, issues and import-history page backed by Seerr and *arr integrations. See [Seerr Features](../seerr/seerr-features.md) for the page's user-visible behavior.

### Web tags: `js/tags/`

| File | Responsibility |
|---|---|
| `genretags.js`, `languagetags.js`, `qualitytags.js` | Genre badges, language flags/codes, CC subtitle chips and Dual/Multi badges (shared with the hub preview), and quality tags such as resolution, dynamic range and audio format, plus server-derived source and edition categories. |
| `ratingtags.js`, `rating-sources.js` | Ordered Community/Critic and MDBList source chips, bundled SVG logos, native formats, minimum score and score colours. The source helper also drives the hub preview. |
| `ageratingtags.js` | Color-coded parental/age ratings, sharing the Colored Ratings color table. |
| `genre-icons.json` | The genre → icon table (every language's names) and the Tag Styles genre labels (one canonical English genre per icon, plus Other). Native code (`Resolution/GenreIcons.cs`) embeds it; `scripts/generate_genre_labels.py` writes the table inside `genretags.js` from it (`--check` verifies it). |
| `status-vocabulary.json`, `status-vocabulary.js` | Shared status badge keys, style ids, compact translation keys and date thresholds; the JSON is embedded by native code and `scripts/generate_status_vocabulary.py` generates/checks its IIFE web table. |
| `logotags.js` | Logo Tags: the streaming provider, network or studio logo chips (server-proxied images, name chips with initials as the fallback); also builds the hub preview's samples. |
| `customtags.js` | Custom Tags: one chip per administrator rule the item matched (label, optional genre-set icon, with source tooltips for administrators only), from the cache entry's or `tag-data`'s `CustomTags`; Tag Styles hooks `data-je-custom`. |
| `statustags.js` | Status Tags: first-match badge per card for added/release dates, season milestones, schedules, trending and optional series status. Batches visible series through `status-tags/series`, guards stale card/user answers and supplies compact labels and `data-je-status` styling hooks. |
| `peopletags.js` | Cast age, birthplace flags and deceased indicators. |
| `userreviewtags.js` | Average of rated reviews visible to the current viewer, composed into the rating group through the layout controller. Uses tag-cache averages or batched `/JellyfinEnhanced/reviews/ratings` requests. |
| `tag-cache-store.js` | IndexedDB snapshot scoped by server and user; memory-only fallback when unavailable. A snapshot from another entry schema is not restored. |
| `tag-item-editor.js` | The per-item Media Tags editor: a dialog with the item's poster and real tags in the draft look (through `setPreviewLook`), layout, density, each group's place and limit, size, gap and edge spacing, **Lock this look for me** (the item's lock) and, for administrators, **For everyone** (the server-wide item look); also the admin page's editor for those looks. |
| `tag-item-menu.js` | The **Media Tags** row in Jellyfin's item ⋮ menu (detail page and cards): captures the item on the ⋮ press and appends a native-markup row to the open action sheet. |
| `tag-pipeline.js` | Restores/downloads the bulk server cache, applies `?since=` deltas (rebuilding facet patches from the entries it holds) and scans cards in idle slices: those on screen (and not clipped away by their scrolling row) or above it first, then those a screen away, then the rest, and cards not laid out last (a scan of four cards or fewer, or of more than 500, keeps document order). |
| `tag-layout-styles.js` | The one stylesheet for every tag layout, keyed off `.je-tag-host[data-je-layout]` and `.je-tag-slot[data-je-slot]`. |
| `tag-styles.js` | Retrieves the resolved Tag Styles (with the user's own preset when allowed) and injects web CSS for every chip group; paired with server `Services/PosterTags/TagStyles.cs`. |
| `tag-poster-colours.js` | The Poster preset on the web: samples each card's artwork in idle slices (dominant colour, normalised for contrast; the same algorithm as `Services/PosterTags/PosterColour.cs`), sets `--je-tag-bg/-border/-fg` on the card and keeps the colours in memory and in the tag cache store. |
| `tag-direct-play.js` | The Status group's direct-play warning: jellyfin-web 12.1's browser device profile (ported; `tests/fixtures/direct-play-web-12.1-chromium.json` is the real client's, captured in Chromium) and the user's saved bitrate, `PlaybackInfo` lookups for on-screen cards in idle slices (two in flight, each aborted after 15 seconds), answers per item and profile hash for a day in memory and the tag cache store. |
| `status-tag-backdrop.js` | The blurred backdrop of status tags, painted once as a picture under each tag instead of `backdrop-filter` (the artwork under the tag, blurred the way Chromium's backdrop filter blurs it, in idle slices). A component group of its own: `statustags.js` asks for it when the first status tag is drawn, so a page without one never downloads it, and a tag shows with its plain pill until its picture is there. |

`Configuration/LogoTagSettings.cs` (`LogoTagRules`) normalizes the administrator's Logos modes, region and maximum. `Model/TagLogo.cs` is the immutable `{kind,name,logo}` cache-entry value. `Services/TagLogoService.cs` keeps the daily TMDB provider and company/network lookups (`tag-logos.json`), rate-limits them, and serves the allow-listed logo images from its size-bounded disk cache (least recently read evicted first, orphans swept at start) through `/JellyfinEnhanced/logo/{size}/{file}`. `Services/TagCacheLogos.cs` projects the lookups and Jellyfin's studio names into cache entries and batch DTOs, warms them before builds and reconciles, and republishes them after settings changes.

`Configuration/RatingSourceSettings.cs` validates ordered source preferences. `Model/TagSourceRatings.cs` maps MDBList scores to immutable native-unit values. `Services/TagCacheSourceRatings.cs` enriches tag cache entries and batch DTOs through the existing MDBList cache, TTL and quota policy. `Assets/PosterTags/rating-source-icons.json` contains the same logo paths for native compositing.

`Services/PosterTags/Resolution/StatusRules.cs` resolves the same first-match status decision server-side and reads embedded locale resources. `PosterTagStatusProvider.cs` obtains shared daily TMDB ranks and series schedules plus caller-filtered parent aggregates. `PosterTagPlan.cs` plans static top/bottom Bands and their overflow; `PosterTagRenderer.cs` paints strips, status chips and the dedicated overflow tile. `tests/fixtures/native-overflow/` holds browser measurements and isolated chip pixels for Corners/Bands, exercised by backend tests and `tests/browser/native-overflow.spec.cjs`. Status-enabled settings digests use a five-minute URL bucket. `tests/poster/parity/status-fixtures.mjs` exercises each status family and timezone boundaries against the real web renderer and native resolver; the integrated profiles also cover Bands, density, order and profile inheritance.

See [Tag Styles and CSS](../enhanced/tags-server.md#tag-styles-and-css) and [Native Poster Tags](../enhanced/tags-server.md#native-poster-tags-experimental) for controls and defaults. Tag Styles change colors, not size, shape or position. Administrator controls under **Display** map to these properties:

| Setting | Property |
|---|---|
| **Enable Tag Styles** | `TagStylesEnabled` |
| **Apply to** | `TagStyleTarget` |
| **Preset** | `TagStylePreset` |
| **Let users pick their own preset** | `TagStylesAllowUserPreset` |
| **Enable Native Poster Tags** | `NativePosterTagsEnabled` |
| **Additional Excluded Clients** | `NativePosterTagsWebClientNames` |

The editor stores `TagStyleOverrides=""` until a group or tag colour is saved, then a version 2 document of presets, groups and labels (`TagStyleApplyScope` is retired). Native rendering uses the same validated styles and preset palettes.

### Other web components

| Location | Responsibility |
|---|---|
| `js/elsewhere/elsewhere.js` | Streaming-provider discovery; see [Elsewhere & Reviews Features](../elsewhere/elsewhere-features.md). |
| `js/elsewhere/reviews.js` | TMDB and JE user reviews. Review visibility uses the shared author policy; Spoiler Guard suppression of this web panel is client behavior. |
| `js/awards/awards.js` | Details-page awards banner, backed by `Services/WikidataAwardsService.cs` and `Model/AwardsData.cs`. Authenticated `GET /JellyfinEnhanced/awards/{mediaType}/{tmdbId}` supports `movie`, `tv`, `person`; Wikidata needs no API key. Server results are cached. |
| `js/extras/active-streams.js` | Active stream header widget and session details. |
| `js/extras/colored-activity-icons.js`, `colored-ratings.js` | Colored activity icons and detail-page parental-rating backgrounds. |
| `js/extras/plugin-icons.js` | Dashboard plugin icons and custom configuration-page links. |
| `js/extras/plugin-revisions.js` | Hides repeated version rows within each plugin-detail revision list, retaining the first. Catalog compatibility filtering remains upstream; React nodes/install handlers and package responses are preserved. No dedicated setting. |
| `js/extras/theme-selector.js` | Jellyfish palette selection and optional daily random palette. |
| `js/extras/login-image.js` | Dedicated early loader for profile images on manual login. |
| `js/others/letterboxd-links.js` | Movie and person detail links to Letterboxd. |
| `js/others/splashscreen.js` | Dedicated early loader for the custom splash screen. |

Administrator setting under **Display**:

| Setting | Default | What it does |
|---|---|---|
| **Show Awards Banner** | Off | Enables the details-page banner (`ShowAwards=false`). |

### Activity Feed

`js/extras/activity-page.js` renders the feed; `activity-custom-tab.js` mounts it.

On the server, `EventHandlers/ActivityPlaybackConsumer.cs` records playback-stop activity after at least 5% progress or Jellyfin-reported completion. `Services/ActivityFavoriteMonitor.cs` watches favorite changes; `ActivityService.cs` supplies the recording API over `UserConfigurationManager` storage. `ActivityFeedBuilder.cs` merges activity and reviews, filters by viewer access/author visibility, then hydrates card data.

Administrator settings under **Pages** (the final two controls are under **Extras**):

| Setting | Default | What it does |
|---|---|---|
| **Enable Activity Feed** | Off | Gates recording/display (`ActivityFeedEnabled`). |
| **Show recently watched** | On | Playback activity (`ActivityFeedShowWatched`). |
| **Show recently favorited** | On | Favorite activity (`ActivityFeedShowFavorited`). |
| **Show recently reviewed** | On | Review activity (`ActivityFeedShowReviewed`). |
| **Show Active Streams section** | On | Live sessions section (`ActivityFeedShowActiveStreams`), subject to the session gate below. |
| **Add Activity as a native Home tab** | Off | Native placement (`ActivityFeedUseNativeTab`). |
| **Use Plugin Pages** | Off | Sidebar delivery (`ActivityFeedUsePluginPages`); requires Plugin Pages. |
| **Use Custom Tabs** | Off | External tab delivery (`ActivityFeedUseCustomTabs`); requires Custom Tabs. |
| **Add the Custom Tabs entry for me** | Off | Entry management (`ActivityFeedAutoCreateCustomTab`). |
| **Active Streams Header Widget** | Off | Enables the active-session data gate (`ActiveStreamsEnabled`). |
| **Show widget to non-admins** | Off | Lets every non-admin read sessions (`ActiveStreamsAllUsers`). |
| **Trusted users** | None | Non-admin users who also get Active Streams without it being open to everyone, everyone's entries in the Activity Feed when it is limited to each user's own, and Download History when it is restricted to admins (`TrustedUsers`). |

`ActivityFeedCustomTabJeOwned=false` is internal ownership bookkeeping. The feed's session section shares the endpoint's gates even when the header widget itself is not mounted.

### MDBList display and metadata writes

`js/others/mdblist-ratings.js` displays the details-page ratings row. `Services/MdblistService.cs` fetches/caches upstream results, with cache/account models in `Model/MdblistRatings.cs`.

`ScheduledTasks/MdblistRatingsFetchTask.cs` uses `MdblistRatingsFetchRunner.cs` to populate the cache and stops when remaining quota reaches the reserve. `MdblistRatingsSyncTask.cs` writes cached scores into Jellyfin's `CommunityRating` and `CriticRating`; the display overlay does not write metadata.

See [MDBList Ratings](../other/other-settings.md#mdblist-ratings) for controls and defaults. Administrator settings under **Display** map to these properties:

| Setting | Property |
|---|---|
| **Enable MDBList Ratings** | `MdblistRatingsEnabled` |
| **MDBList API Key** | `MdblistApiKey` |
| **Show Ratings Row on Item Details** | `MdblistRatingsShowOnItemDetails` |
| **Fetch Ratings from MDBList** | `MdblistRatingsFetchEnabled` |
| **Fetch Task Reserve** | `MdblistFetchReserve` |
| **Sync Ratings from MDBList to Jellyfin** | `MdblistRatingsAutoSyncEnabled` |
| **Star Rating Source (Community Rating)** | `MdblistCommunityRatingSource` |
| **Star Rating Fallback Source** | `MdblistCommunityRatingFallbackSource` |
| **Tomato Rating Source (Critic Rating)** | `MdblistCriticRatingSource` |
| **Tomato Rating Fallback Source** | `MdblistCriticRatingFallbackSource` |
| **Overwrite Existing Jellyfin Ratings** | `MdblistRatingsOverwriteExisting` |
| **Configure ratings shown** | `MdblistRatingsSources` |
| **Per-source scale** | `MdblistRatingsSourceScales` |
| **Show % Symbol** | `MdblistRatingsShowPercentSymbol` |
| **Rating Scale** | `MdblistRatingsScale` |

Repository-root `images/mdblist-logos/` supplies logos. See [Other Features](../other/other-features.md) for usage and limits.

## Server ownership

The client interacts with server classes through endpoints, cookies and image responses, rather than referencing C# class names. `PluginServiceRegistrator.cs` is the source of truth for service lifetimes, event-consumer registrations and MVC filter order.

[`ArrSearchController.cs`](api.md#search-and-manage) serves the eight administrator Search and Manage routes, including queue status through the guarded *arr client. The main controller owns the Downloads cache, which successful search, grab and add operations invalidate.

### Root services: `Services/`

| Files | Responsibility |
|---|---|
| `RadarrService.cs`, `SonarrService.cs` | *arr integration access. Shoko handling is in the main controller. |
| `ArrSearch/` | `ArrActionService` coordinates Search and Manage. `ArrItemResolver` resolves Jellyfin metadata and `ArrTargetResolver` finds instance-local items. `ArrHttp` guards upstream requests and `ArrSearchMapping` projects responses. `ArrReleaseHandles` binds grab keys to release listings, and `ArrManageQueue` caches and filters Manage status. |
| `AutoMovieRequestService.cs`, `AutoSeasonRequestService.cs` | Automatic next-collection-movie and next-season request decisions/execution. |
| `AutoMovieRequestMonitor.cs`, `AutoSeasonRequestMonitor.cs` | Playback event subscriptions feeding those request services. |
| `WatchlistMonitor.cs`, `SeerrScanTriggerService.cs` | Watchlist event handling and debounced library-add → Seerr recently-added scan bridge. |
| `SeerrParentalFilter.cs` | Shared parental filtering for integration responses. |
| `TmdbResponseCache.cs`, `TmdbCompanyTvDiscover.cs`, `DiscoverFilters.cs` | TMDB response caching/coalescing, studio-produced TV discovery shaped for Seerr consumers, and the discover filters passed to Seerr or translated for TMDB discover/tv. |
| `StatusTagsTrendingService.cs` | Server-wide trending ranks for Status Tags: TMDB daily trending, else Seerr weekly trending, cached for 30 minutes. |
| `MovieCollectionsBatch.cs`, `WatchProvidersBatch.cs` | Parsing/shaping batched collection and regional streaming-provider lookups. Movie collections use Seerr first, then TMDB when needed. |
| `ItemStatsService.cs` | Aggregate item/subtree size and watch-progress data for detail chips. |
| `TagCacheService.cs`, `TagCacheMonitor.cs` | Builds/persists tag data at the current cache schema (`CurrentCacheSchemaVersion`), maintains it from library events and filters episode-derived facts using contributor IDs and `filterRevision`. |
| `TagLogoService.cs`, `TagCacheLogos.cs` | Logos group data: daily TMDB lookups and the logo image proxy cache; projection into tag cache entries. |
| `StatusTagsSeriesService.cs` | Authenticated caller-filtered series schedule endpoint support: six-hour TMDB cache, four concurrent lookups, 35 starts per ten seconds, season episode-type enrichment. No per-user storage. |
| `StatusTagsEpisodeFacts.cs` | Shared episode aggregation for cache and user-filtered batch fallback: aired episode indexes, episode-one season premiere and season added span. |
| `StatusTagsEpisodeLookup.cs` | The batch fallback's episode facts per Series/Season: one capped query for small containers, a fixed handful of sorted one-episode queries for large ones (bounded however many episodes tie), fed to `StatusTagsEpisodeFacts`. |
| `LeavingSoonService.cs`, `TagCacheLeaving.cs` | Leaving soon facts: Maintainerr's `/api/collections` (delete date per item) or the administrator's leaving collections, refreshed on an interval with retry backoff into `leaving-soon.json` (no URL or key); projection into tag cache entries (`Leaving`), `/tag-data` and native posters. |
| `TagCacheCustomTags.cs` | Custom tags in the tag cache: the rules each entry matches (`CustomTags`) from item and series tags and a pass over the collections a rule names; patches members after collection changes, series children after series changes, and re-matches the cache when the rules change. |
| `ItemLibraryResolver.cs` | The library an item is in (seasons and episodes: their series'), stored as `LibraryId` in tag-cache entries and `tag-data` items for tag look rules. |
| `TagCachePendingChanges.cs`, `TagCacheResponseBody.cs`, `TagCacheLeanWire.cs` | Coalesces pending item changes; assembles bulk response bytes and hashes the viewer's final body (and, for the lean form, its form) for its ETag; writes the lean entry form the web client asks for (`lean=true`: no subtitle streams or stream fields no web reader uses; `leanWireForm` in `js/tags/tag-pipeline.js` mirrors it, and a web reader of a new cache stream fact must be checked against it). |
| `TagCacheIdle.cs` | Idle mode: with the cache on but nothing able to read it (no poster tag type on for the administrator or any user, native poster tags and the audio language sync off), the cache is not loaded, built or maintained; it loads and catches up as soon as something could read it. |
| `TagCacheStringCanonicalizer.cs` | Before a snapshot loaded from disk or a full build is published, shares one instance of each repeated string (codecs, languages, titles, ids), array and small record across its entries. Values and served bytes are unchanged. |
| `HiddenContentResponseFilter.cs` | Filters supported Jellyfin item lists and Home Screen Sections responses using the viewer's hidden-content scopes. |
| `ReviewAuthorCache.cs` | Cached author lookups for review visibility, invalidated by user changes/deletion/lockout. |
| `UserLookupMemo.cs` | Reads each user once per request or filter invocation (controller admin/access/parental checks, Spoiler Guard field strip and Seerr redaction); parallel lookups share one read; never kept across requests. |
| `UserIdentityCache.cs` | Users that exist, kept across requests for identity-only callers (Spoiler Guard's image filter passes them to `GetUserData` for movie and episode images); cleared when a user is deleted. Not for policy checks. |
| `CdnAssetService.cs` | Local routes and disk caching for third-party static assets; separate from generated embedded poster assets. |
| `ScriptInjectionStartupFilter.cs`, `BrandingAssetStartupFilter.cs` | Request-time loader injection and custom branding asset delivery. |
| `StartupService.cs`, `HostCompatibilityService.cs` | Scheduled startup initialization and unsupported-server and replaced-file diagnostics. |
| `WhatsNewService.cs` | Admin control-schema discovery and change-baseline persistence. |
| `UsageEventCounterService.cs`, `AnalyticsReportingService.cs` | Usage counters and opt-in report construction/sending; see [Community Analytics](community-analytics.md). |
| `WikidataAwardsService.cs`, `MdblistService.cs` | Awards and MDBList fetching/cache ownership. |
| `ActivityService.cs`, `ActivityFavoriteMonitor.cs`, `ActivityFeedBuilder.cs`, `CatchUpLogService.cs` | Activity recording/selection and separate Catch Up action logs. |
| `MaintenanceModeService.cs` | Maintenance state file, policy changes/restoration, message tokens `{countdown}` / `{ends_at}` and session popups. |
| `MaintenanceScheduleService.cs` | Hosted 30-second timer for scheduled windows and timed-window expiry; distinct from scheduled tasks. |

### Spoiler Guard and identity

All files in this table are under `Services/SpoilerGuard/`:

| File | Responsibility |
|---|---|
| `ImageBlurService.cs` | SkiaSharp Gaussian blur, stock cards and pre-encoded fail-closed JPEG fallback, with result caching. |
| `SpoilerBlurImageFilter.cs` | Replaces protected image/trickplay responses with parent art, blur or fallback according to mode and availability. |
| `SpoilerFieldStripFilter.cs` | Strips/rewrites supported unwatched-item metadata in Jellyfin API responses, honoring user state and overrides. On a metadata save (`POST /Items/{itemId}`) it rebuilds the item as the poster saw it and hands it to `SpoilerItemUpdateMerge.cs`. |
| `SpoilerItemUpdateMerge.cs` | Keeps a metadata save from writing stripped values over stored ones (#1156): restores every field left as shown, merges hidden list entries and cast roles back. |
| `SpoilerIdentityService.cs`, `SpoilerIdentityTagFilter.cs` | Stable per-user markers and item DTO image-tag stamping for anonymous image requests. The tag filter also calls native poster stamping. |
| `ImageTagDecoration.cs` | Shared parsing/composition of `[sb-{8hex}-]{jellyfinTag}[-jet{23hex}][-jeu{12hex}]`. |
| `SpoilerUserResolver.cs` | Loads Spoiler Guard state for the resolved requester. |
| `SpoilerNextUnwatchedService.cs` | Cached per-user/per-series next-unwatched boundary for advanced category reveals. |
| `SpoilerTagDataStripper.cs` | Removes sensitive tag data, shared by web tag endpoints and native poster rendering. |
| `SpoilerSeerrRedactor.cs` | Applies the same per-user policy to Seerr, TMDB and MDBList data, after parental filtering and on top of their shared caches, and to the Requests, Downloads and calendar rows JE builds itself. Must change with `SpoilerFieldStripFilter.cs`. |
| `SpoilerAutoEnableFilter.cs` | Shared content-type/library scope gate for first-play, Seerr-request and library-add automation. |
| `SpoilerAutoEnableArmer.cs` | Bulk arming for users with library access, including disabled accounts, with one locked `spoilerblur.json` update per user. |
| `SpoilerLibraryAddAutoEnabler.cs` | Batches new-title library events into bulk arming. |
| `SpoilerExistingTitlesApplier.cs` | Preview/application for existing titles, run by `ScheduledTasks/SpoilerApplyExistingTitlesTask.cs`. |
| `SpoilerSeerrPendingPromoter.cs` | Converts pending pre-acquisition protection into library-item entries when content arrives. |

`Services/Identity/RequestIdentityService.cs` resolves authenticated claims first, then image markers, the single-user shortcut, validated cookies and session-by-IP candidates. Consumers distinguish confident identity from ambiguous shared-IP candidates.

Server filters protect supported Jellyfin images/metadata, and `SpoilerSeerrRedactor.cs` protects what JE shows from Seerr, TMDB and MDBList; suppression of JE's Reviews panel happens in `js/elsewhere/reviews.js`. The review-list API uses author visibility rules and does not itself apply that web-panel suppression. See [Spoiler Guard](../spoiler-guard/spoiler-guard-features.md) for protection boundaries.

### Native Poster Tags: `Services/PosterTags/`

Native rendering draws each user's tags into Primary image responses for clients that do not run web overlays. It is subject to the administrator master gate and enabled tag groups. Original artwork files are preserved. The administrator controls are listed under [Web tags](#web-tags-jstags).

Per-user setting in the Enhanced panel:

| Setting | Default | What it does |
|---|---|---|
| **Show Tags in Native Clients** | On when unset (`UseNativePosterTags=null`) | Personal preference, subject to the administrator master gate. |

| File or directory | Responsibility |
|---|---|
| `NativeClientPolicy.cs` | Excludes known clients running web overlays plus admin-configured client names. |
| `NativePosterTagStamper.cs` | Metadata-time Primary tag stamping, called by `SpoilerIdentityTagFilter`. |
| `PosterTagSettings.cs`, `PosterTagSettingsProvider.cs` | Effective personal settings/admin defaults, rendering digest, per-user cache and invalidation on settings/config changes. |
| `scripts/tag-translation-coverage.mjs` | Per-locale Media Tags translation coverage and placeholder integrity (run directly for a table; `features-tag-translation-coverage.test.mjs` keeps placeholders intact). |
| `Resolution/ScoreNumbers.cs` | Score numbers in the user's locale (decimal separator, digits) for native posters, from `js/tags/score-numbers.json`, which `scripts/generate_score_numbers.mjs` generates from the same ICU data the web's `Intl.NumberFormat` uses (`JE.core.mediaLanguage.formatNumberText`); `scripts/generate_status_vocabulary.py --check` checks it. |
| `PosterTagLookFacts.cs` | The facts a tag look rule reads about an image owner (type, library, genres, official rating) from its tag cache entry or the library item, and the rule matcher native posters share with `core/tag-look.js`. |
| `PosterTagUserCache.cs`, `PosterTagReviewRatings.cs` | User lookups and viewer-aware review averages. |
| `PosterTagDataProvider.cs` | Cache/on-demand tag data, access checks and Spoiler Guard stripping. |
| `PosterTagModel.cs`, `PosterTagResolver.cs` | Semantic corner/group/tag layout and web-parity resolution rules. |
| `PosterTagStatusProvider.cs` | Daily native TMDB ranks, cached schedules and viewer-filtered parent status aggregates. |
| `PosterTagComposer.cs` | Data → layout → pixels, shared by image filtering and previews; content-addressed cache keys and composition version. |
| `PosterTagImageFilter.cs` | Primary response composition. Registered before the blur filter, so its response processing runs after blur and draws on the protected result. Rendering failure passes through the underlying image response. |
| `PosterTagVariantToken.cs` | Signed `-jet` variants bound to user, item, settings, pixel version, flags and data hash. |
| `CompositeImageCache.cs` | Byte-bounded memory LRU and disk cache under Jellyfin's cache path, in-flight coalescing and bounded render concurrency. |
| `TagStyles.cs` | The versioned Tag Styles document (preset, group and label overrides): strict save validation, version 1 reading, per-chip resolution and the web model; plus the shipped colour catalog. |
| `TagStylePalettes.cs` | Group, label and preset ids, the preset palettes and built-in colours shared by web CSS, the config page and native drawing, and the WCAG contrast check. |
| `QualityTagImages.cs`, `Controllers/QualityTagImagesController.cs` | Quality tag images (#958): `QualityTagImageStore` keeps one PNG per quality catalog label in `quality_tag_images/` beside `custom_branding/`, named by a slug from the server's allowlist; uploads must decode as PNG or WebP within the size limits and are re-encoded to PNG. Its immutable `QualityTagImageSet` feeds `PosterTagSettings.QualityImages` (digest key `quality.images`, so a replacement changes every variant token; `PosterTagSettingsProvider` drops snapshots built with an older set), `QualityTag.Image` (slug@version) in the resolver, the `QualityImage` tile kind in the planner and renderer, and the public configuration's `QualityTagImages`, which `JE.core.tagImages` and `applyQualityImages` in `core/tag-layout.js` use on the web. Upload and removal are administrator-only (`quality-tag-images/{slug}`); `quality-tag-image/{slug}?v=` serves the file to any `<img>`. The admin slots are `js/enhanced/admintags/sections/quality-images.js`, grouped by `QualityTagRules.CategoryOfLabel`. On the web an image chip keeps the text chip's box (vertical writing mode plus `aspect-ratio`, the image as its border-box background), so its height always matches; natively the image fills the planned chip box. |
| `PosterColour.cs` | The Poster preset's colours: an artwork's dominant colour (downscaled histogram) normalised for legible text, its worst-case contrast, and the example colours; the renderer samples each poster with it. |
| `Resolution/` | `AgeRatingRules.cs`, `GenreIcons.cs`, `JsText.cs`, `LanguageFlagRules.cs`, `LanguageNames.cs`, `LogoRules.cs` (logo validation and name-chip text), `QualityTagRules.cs` (including source/edition categories, order and low-quality gate), `RatingRules.cs`, `StatusRules.cs`, `ResolutionData.g.cs`. |
| `Rendering/` | `PosterTagAssets.cs`, `PosterTagCss.cs`, `PosterTagImageScaler.cs`, `PosterTagPlan.cs`, `PosterTagRenderer.cs`, `PosterTagText.cs`, `PosterTagTileCache.cs`: embedded assets, layout, scaling, text shaping, drawing and reusable tile caching. |

`ResolutionData.g.cs` is generated by repository-root `tests/poster/parity/gen-resolution-data.mjs`; do not edit it by hand. Renderer/composition version changes retire existing variant tokens, preventing old URLs from serving newly changed pixels under long-lived client caches.

`PosterTagVariantToken.cs` persists a 32-byte random signing secret at `<PluginsPath>/configurations/Jellyfin.Plugin.JellyfinEnhanced/native-poster-tags.key`, separate from rendered-image caches. Preserve it for URL-signing continuity during restoration.

Missing or wrong-length keys are recreated; old URLs can serve original artwork until clients refresh metadata. Persistence failure logs a warning and uses a process-lifetime key, changing URLs after restart. Unix creation uses owner-only read/write permissions. This is internal state without an admin control.

### Helpers, extensions and models

| Location | Files and responsibilities |
|---|---|
| `Helpers/` | `ArrUrlGuard.cs` checks integration URLs; `BuildAttestation.cs` handles release attestation; `PluginConfigurationPatch.cs` writes a few configuration fields on top of the live configuration and reports conflicting edits (the Media Tags tab's saves); `MediaTagsPageFields.cs` is the list of fields those saves may write, read from the page's section modules; `MediaTagsPortable.cs` reads and writes the versioned Media Tags documents (user and server export, import preview with the save paths' validators, presets: built-in, per-user and offered); `DiscoveryFilterProfiles.cs` checks and stores a user's saved Seerr filter profiles; `ProviderHelper.cs` and `UserHelper.cs` resolve provider/user identifiers; `ReviewVisibility.cs` applies author visibility; `TagEpisodeSelector.cs` chooses representative episodes with usable streams. |
| `Helpers/` language handling | `MatroskaLanguageReader.cs`, `MediaStreamLanguageResolver.cs` recover stream language data; `MatroskaLanguageCache.cs` keeps each file's parsed languages (persisted, keyed by path, size and modification time) so unchanged files are not reopened; `AudioLanguageTagHelper.cs` maps base/regional codes to tag names and computes changes. |
| `Helpers/Jellyseerr/` | `SeerrHttpHelper.cs`, `JellyseerrPermissionHelper.cs`, `JellyseerrUserImportHelper.cs`: HTTP, permission and import helpers. `SeerrResponseCache.cs`: the proxy's response cache (expires in write order, 256 MB budget). `ParentalRatingDecision.cs`, `ParentalTagDecision.cs`, `SeerrCertificationExtractor.cs`, `SeerrTagSignatureExtractor.cs`: shared parental decisions/extraction. |
| `Extensions/` | `ItemRepositoryExtensions.cs`, `JellyfinDbContextExtensions.cs`: repository/database provider lookups. |
| `Services/MediaNamingTags.cs` | Server-side source/edition detection from file and immediate parent-folder names, physical-stub priority and resolution-ranked multi-version selection. Shared by the tag cache and `/tag-data`; only labels reach clients. |
| `Model/TagCacheEntry.cs` | Tag data at the current cache schema (`CurrentCacheSchemaVersion` in `Services/TagCacheService.cs`), including source/edition labels, named-source ratings, Custom rule matches, Logos (`Model/TagLogo.cs`), series/season quality summaries, Status Tags facts and server-only contributor IDs for access filtering, plus precomputed item tag data, including parent-series IDs for Spoiler Guard filtering without per-entry library lookups. `Model/TagCacheFacetPatch.cs` is the facets-only form of an entry (with its access-dependent latest-episode and Status facts) that a `facets=1` delta sends when nothing else changed since the caller's cursor. |
| `Model/TagQualitySummary.cs`, `Services/SeriesQualityAggregation.cs` | Policy-independent container quality facts, bounded distinct values, audio-language variants and policy resolution; built from existing episode streams and recomputed through the cache access filter for restricted users. |
| `Model/AnalyticsData.cs`, `WhatsNewData.cs` | Report/counter records and inclusion/exclusion annotations; configuration-schema and pending-change records. |
| `Model/AwardsData.cs`, `MdblistRatings.cs` | Awards cache records and MDBList cache/account models. |
| `Model/Arr/` | `ArrInstance.cs`, `ArrItem.cs`, `ArrType.cs`: integration instance/item/type models. |
| `Model/Jellyseerr/` | `JellyseerrPermission.cs`, `JellyseerrUser.cs`: Seerr permission/user models. |

### Event handlers: `EventHandlers/`

| File | Responsibility |
|---|---|
| `ActivityPlaybackConsumer.cs` | Qualifying playback-stop activity recording. |
| `ContinueWatchingPlaybackEvents.cs` | `ContinueWatchingPlaybackConsumer` clears Continue Watching-only hides on playback start and demotes combined Continue Watching/Next Up hides to Next Up-only. Global/Next Up-only hides remain. `ContinueWatchingLibraryHook` prunes removed item IDs from personal hidden-content documents, taking every removal queued since the last pass with one read-modify-write per user; a step that fails is redone one removal at a time. |
| `MaintenancePlaybackReminder.cs` | `MaintenancePlaybackReminderConsumer` re-sends active-maintenance notifications on playback start, throttled per session. |
| `SpoilerAutoEnableEvents.cs` | `SpoilerAutoEnableOnFirstPlayConsumer` arms a series on qualifying first-episode playback. |
| `UserTopologyEvents.cs` | User creation/deletion invalidates identity caches (deletion also clears `UserIdentityCache`); updates/deletions invalidate tag-access caches; updates/deletions/lockout invalidate review-author caches. |

### Scheduled tasks

The table lists task names as shown by Jellyfin and their default triggers. Files are under `ScheduledTasks/` unless stated otherwise.

Feature gates still apply when a task runs. A task is hidden from the dashboard list while its feature is off, and its triggers are skipped, so it does not run or write a log line. Once the feature is on it appears again and its schedule restarts, with no server restart. Refresh Leaving Soon Tags follows whether a Leaving soon source is set. Always listed: Refresh Translation Cache, Refresh CDN Assets and Jellyfin Enhanced Startup. Default triggers are distinct from an administrator's saved schedule.

| File | Task name | Default triggers |
|---|---|---|
| `AutoRequestRemovalTask.cs` | **Remove watched requests from Seerr** | Daily at 04:30 |
| `AnalyticsReportTask.cs` | **Send Anonymous Usage Report** | Every 24 hours; execution also checks the configured reporting interval. |
| `ArrTagsSyncTask.cs` | **Sync Tags from \*arr to Jellyfin** | None |
| `AudioLanguageTagsSyncTask.cs` | **Sync Audio Language Tags to Jellyfin** | None |
| `BuildTagCacheTask.cs` | **Refresh Tag Cache** | Daily at 03:00 |
| `ClearTranslationCacheTask.cs` | **Refresh Translation Cache** | Application startup |
| `JellyfinToSeerrWatchlistSyncTask.cs` | **Sync Watchlist from Jellyfin to Seerr** | Daily at 03:30 |
| `JellyseerrUserImportTask.cs` | **Import Jellyfin Users to Seerr** | Every six hours |
| `JellyseerrWatchlistSyncTask.cs` | **Sync Watchlist from Seerr to Jellyfin** | Daily at 03:00 |
| `MdblistRatingsFetchTask.cs` | **Fetch Ratings from MDBList** | None |
| `MdblistRatingsSyncTask.cs` | **Sync Ratings from MDBList to Jellyfin** | None |
| `WatchlistRemovalSyncTask.cs` | **Sync Watchlist Removals between Jellyfin and Seerr** | Daily at 04:00 |
| `RefreshAwardTagsTask.cs` | **Refresh Awards Tags** | Daily at 04:00 |
| `RefreshLeavingSoonTagsTask.cs` | **Refresh Leaving Soon Tags** | Every hour |
| `RefreshCdnAssetsTask.cs` | **Refresh CDN Assets** | Application startup and every 24 hours |
| `SpoilerApplyExistingTitlesTask.cs` | **Spoiler Guard: apply to existing titles** | None |
| `Services/StartupService.cs` | **Jellyfin Enhanced Startup** | Application startup |

`MdblistRatingsFetchRunner.cs` is shared fetching logic, not another task. `FeatureTaskTriggers.cs` is not a task either: it restarts a task's schedule when its feature is switched on. Hosted timers/monitors listed above are separate from this dashboard task system.

Administrator setting under **Display**:

| Setting | Default | What it does |
|---|---|---|
| **Enable Audio Language Tags Sync** | Off (`AudioLanguageTagSyncEnabled=false`) | Gates the language-tag task's writes to movies/series. |

`TagCacheService.cs` applies the same language tags when rebuilding entries after library events.

## Repository documentation and tooling

Repository-root files support development, documentation and release metadata:

| Location | Purpose |
|---|---|
| `README.md`, `CONTRIBUTING.md` | Project overview and contribution/build/check guidance. |
| `mkdocs.yml`, `docs/` | Navigation, enabled extensions and site content. The docs are built with Zensical, which reads `mkdocs.yml`, so the file keeps its name. Documentation is separate from embedded plugin resources. |
| `manifest.json` | Release/plugin catalog metadata; distinct from the component manifest and generated-asset manifest. |
| `package.json`, `package-lock.json` | Test tooling/dependencies, plus the four Babel plugins Release builds use to lower the client scripts for older TV engines (`scripts/lower-client-js.mjs`, line for line). Production client bundling is still performed by C#, without an npm bundler. |
| `css/ratings.css`, `images/mdblist-logos/` | Rating color-table input and MDBList logo sources. |
| `LICENSE`, `SECURITY.md` | License and security-reporting policy. |
| `.gitattributes`, `.gitignore`, `.pre-commit-config.yaml`, `.vscode/settings.json` | Repository/editor conventions and local checks. |
| `scripts/` | Translation validation, generated documentation and asset maintenance. |
| `tests/` | Regression suites, fixtures, harnesses and evidence documentation. |

### Documentation tree

The overhaul organizes site pages as follows, including the new getting-started and tag pages:

```text
docs/
├── index.md
├── about.md
├── 404.md
├── getting-started/
│   ├── index.md
│   ├── compatibility.md
│   ├── settings-overview.md
│   └── pages-and-tabs.md
├── installation/
├── enhanced/                         # Includes tags.md
├── spoiler-guard/                    # Screenshots stay beside these pages
├── seerr/
├── arr/
├── elsewhere/
├── other/
├── advanced/                         # API, CSS, analytics and this map
├── faq-support/
├── other-projects/
├── images/
│   ├── getting-started/              # Screenshots (WebP) and recordings (MP4)
│   ├── enhanced/                     # Screenshots (WebP) and recordings (MP4)
│   ├── tags/                         # Screenshots (WebP) and recordings (MP4)
│   ├── seerr/                        # Screenshots (WebP) and recordings (MP4)
│   ├── arr/                          # Screenshots (WebP) and recordings (MP4)
│   ├── elsewhere/                    # Screenshots (WebP) and recordings (MP4)
│   ├── other/                        # Screenshots (WebP) and recordings (MP4)
│   ├── admin/                        # Screenshots (WebP) and recordings (MP4)
│   └── readme/                       # README images
├── javascripts/
│   └── extra.js                      # Small layout helpers (phone tables, scroll rows, nav icons)
└── stylesheets/
    ├── extra.css                     # The JE-style theme
    └── touch.css                     # Phone/tablet scrolling and search-overlay fixes
overrides/                            # Theme template overrides (copies of Material 9.6.12 templates with marked changes)
```

`mkdocs.yml` owns navigation and Markdown extensions. Site screenshots (WebP) and short screen recordings (MP4) live in the `docs/images/<area>/` folders above; Spoiler Guard's sit beside its pages in `docs/spoiler-guard/`. `docs/images/readme/` holds the README images. Keep the flat `docs/images/ratings.png`, `theme-selector.png`, `colored-activity-icons.png`, `login-image.png` and `plugin-icons.png`: the admin page loads them from `main` for its **View Screenshot** previews. `overrides/` holds the header, footer, navigation and icon templates for the `classic` theme variant. Pull requests that touch the docs build the site without publishing it, so a docs break shows up before merge.

These are documentation assets, separate from runtime fonts, native rendering assets and root feature assets. The admin **Docs** tab loads the hosted site from the browser, rather than an offline copy embedded in the assembly.

### Generated assets and maintenance scripts

Use this index to find validation and asset-generation scripts and their maintenance requirements.

| Repository-root script | Inputs/outputs and maintenance contract |
|---|---|
| `scripts/update_whats_new_releases.py` | With a version, files the settings no release has yet under it in `Configuration/whats-new-releases.json` (part of building a release); without one, lists them. |
| `scripts/generate_config_flag_groups.py` | Regenerates `docs/advanced/config-flag-groups.json` from admin configuration markup; docs CI runs it before building. |
| `scripts/validate-translations.js` | Validates locale JSON against `js/locales/en.json`; see [Contributing Translations](../faq-support/contributing-translations.md). |
| `scripts/material-symbols/subset.py` | Builds the two Material Symbols subsets from bundled full fonts. Add every new runtime icon name to `ICONS`, install fonttools/Brotli, regenerate and include both subset outputs. Literal scanning cannot cover dynamically constructed names. |
| `scripts/build_poster_assets.py` | Downloads pinned upstream inputs, verifies checksums and generates `Assets/PosterTags/`. Outputs are committed and do not regenerate during `dotnet build`. |
| `scripts/poster-assets/package.json`, `package-lock.json`, `rasterize_flags.mjs` | Pinned Node/Playwright tooling for Chromium flag rasterization used by the poster asset generator. |
| `scripts/capture-web-device-profile.mjs` | Captures jellyfin-web's own browser device profile and the `canPlayType` answers it read in headless Chromium into `tests/fixtures/direct-play-web-12.1-chromium.json`. Needs an authorised Jellyfin test server with the plugin installed (`--server`, `--user`, `JE_CAPTURE_PASSWORD`); `--cases-from` reuses the fixture's cases. Not run by CI. |

`js/fonts/` contains `materialsymbolsrounded.woff2`, `materialsymbolsoutlined.woff2`, `materialsymbolsrounded-subset.woff2` and `materialsymbolsoutlined-subset.woff2`. Full fonts use the public Material Symbols family names for themes/custom CSS; subsets use private `JE Material Symbols …` families and `.je-msym-*` classes for JE's own icons. Keep those families separate so a subset does not shadow a theme's full font.

Generated `Assets/PosterTags/` contains `fonts/NotoSans-Bold.ttf.br`, `flags/*.webp`, `icons.json`, `vector-icons.json`, `age-rating-colours.json`, `quality-colours.json`, `THIRD_PARTY_NOTICES.md` and `manifest.json`. The manifest records pins, tool versions, options and output checksums and is excluded from embedding. These generated assets use explicit resource names.

Full regeneration requires Python 3.10+ with the generator's pinned fonttools/Brotli/Pillow versions, plus Node 18+, pinned Playwright and Chromium for flags. Use the dependency versions in the script/manifest to reproduce bytes. From the repository root:

```sh
python3 scripts/build_poster_assets.py --check
python3 scripts/build_poster_assets.py --check --full
```

`python3 scripts/build_poster_assets.py --quality-only` regenerates the quality colour table and its manifest records without changing unrelated assets.

The fast check uses only the Python standard library to verify repository inputs and output checksums. The full check regenerates into a temporary directory and compares bytes, requiring the complete toolchain.

### Regression tests and inventory

Use this tree to find test suites, shared fixtures and supporting evidence.

```text
tests/
├── run.py
├── README.md
├── backend/                          # JE.Tests.csproj + package lock
│   ├── Api/
│   ├── Core/
│   ├── Integrations/
│   ├── PosterTags/
│   ├── Privacy/
│   ├── ScheduledTasks/
│   └── Support/                      # Shared storage/plugin/HTTP fixtures
├── frontend/
│   ├── run.mjs
│   ├── bootstrap/
│   ├── core/
│   ├── features/
│   ├── pages/
│   ├── requests/
│   ├── regressions/
│   └── helpers/                      # Shared realms, discovery and coverage
├── browser/                          # Fixtures, server, Playwright config,
│                                     # reviewed snapshots and licensed fonts
├── host/                             # Disposable-host runner and browser checks
├── poster/
│   ├── rendering/
│   ├── pipeline/
│   └── parity/
├── history/                          # Historical fault manifests/triage
├── inventory/
│   └── generate.py
├── runner/
│   ├── clean.py
│   ├── coverage.py
│   ├── mutations.py
│   ├── poster.py
│   └── tests/test_regression.py
└── docs/                             # Setup, inventory, coverage and history evidence
```

Frontend test discovery is recursive. Reuse backend `Support/` and frontend `helpers/` fixtures, review browser snapshot changes, and keep generated evidence in the ignored root `artifacts/` directory. Real-host tests use disposable Jellyfin instances. See [tests/README.md](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/tests/README.md) for prerequisites and suite selection.

```sh
python3 tests/run.py fast
python3 tests/run.py all
python3 tests/inventory/generate.py --check
```

The inventory at `tests/docs/production-inventory.json` records lexical production surfaces such as files, routes, configuration and tasks; it is not behavioral coverage. Regenerate it with `python3 tests/inventory/generate.py` after relevant surface changes. Coverage gaps and historical evidence live in `tests/docs/`.

### CI and repository policies

`.github/workflows/` contains:

| Workflows | Purpose |
|---|---|
| `regression.yml` | Every test: backend (with lock checks), frontend, per-browser, real-server, poster, mutation, past-bug replay and production inventory. |
| `inventory-sync.yml` | Inventory regeneration after a push to `main`. |
| `docs.yml` | Generated config groups, Zensical build, versioned Pages deployment with mike, and a build-only run on pull requests. |
| `translation_validation.yml`, `check-unused-translations.yml` | Locale validation and unused-key reporting. |
| `validate-manifest.yml` | Release manifest validation. |
| `codeql.yml`, `dependency-review.yml`, `security-scan.yml`, `scorecards.yml` | Static analysis, dependency/security checks and repository scorecard. |
| `more-info-needed.yml`, `stale.yml` | Issue maintenance. |

`.github/ISSUE_TEMPLATE/bug.md` and `.github/ISSUE_TEMPLATE/feature_request.md` provide report templates; `.github/SECURITY_GUIDELINES.md`, `.github/codeql/codeql-config.yml`, `.github/dependabot.yml` and `.github/funding.yml` hold repository policy/configuration. Follow [CONTRIBUTING.md](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/CONTRIBUTING.md) for which checks apply to a contribution and [SECURITY.md](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/SECURITY.md) for reporting vulnerabilities.

### Tag size and gap ownership

`Configuration/TagLayoutSettings.cs` validates `TagScale` and `TagGap` for user settings and admin defaults; `TagShapeSettings.cs` reuses those validators for optional per-shape values. `js/core/tag-layout.js` resolves inheritance and writes `--je-tag-scale` / `--je-tag-gap` to hosts and caption outlets. The existing tag styles retain their responsive clamps and multiply their metrics by those properties. `preserveLegacySizing` derives the original declarations for version-0 hosts inside the same responsive rules, preserving exact legacy rasterization. The Media Tags hub controls save through `ui-panel-settings.js`; the preview uses the same card resolver.

Native settings and cache digests are resolved in `Services/PosterTags/PosterTagSettings.cs`. `Rendering/PosterTagCss.cs` scales logical metrics, `PosterTagPlan.cs` places the resulting chips, and `PosterTagTileCache.cs` keys tiles by size and gap as well as image scale. `tests/backend/Core/CoreTagScaleSettingsTests.cs` covers validation, round trips, inherited defaults, native metrics and cache pixels; the existing frontend layout/hub suites and poster parity profiles cover web behavior and effective native settings. No new production module or tag-cache entry field is added.

### Awards poster tags

- `Model/TagAwards.cs`: immutable exact-work chart/certification/winner facts in `TagCacheEntry.Awards`.
- `Services/AwardTagsService.cs`: persistent `award-tags.json`, configurable MDBList list membership, provider certification, cached Wikidata winner projection, TTLs, quota reserve and cancellation.
- `Services/TagCacheAwards.cs`: cache-only batch/native projection and normal tag-cache publication after scheduled refresh or config changes.
- `ScheduledTasks/RefreshAwardTagsTask.cs`: **Refresh Awards Tags**, daily 04:00 and on demand, hidden while Awards is off.
- `ScheduledTasks/RefreshLeavingSoonTagsTask.cs`: **Refresh Leaving Soon Tags**, hourly, acting once the configured interval has passed, hidden without a Leaving soon source. `Model/TagLeaving.cs` is its cache-entry value.
- `js/tags/awardstags.js`: IIFE renderer and shared preview chips/logos, registered in the component manifest.
- `Assets/PosterTags/award-icons.json`: generated logo paths loaded by `PosterTagAssets`; `scripts/build_poster_assets.py --awards-only` regenerates just those paths and manifest records. Source marks are nominative; project artwork is GPL-3.0 and trademarks remain with their owners.

The layout, settings hub, Tag Styles and native resolver/plan/renderer use the same `awards` group id and five stable label ids. Native pixel/resolver versions retire old variants. Regression coverage is in `tests/backend/PosterTags/AwardTagsTests.cs`, `tests/frontend/features/features-awards-tags.test.mjs` and the Awards offline parity profiles.
`Services/NativeStatusRefreshService.cs` owns scheduled and stale-read-triggered background refreshes for native status snapshots (series schedules in batches through `StatusTagsSeriesService`'s four-slot, rate-limited lookups); image composition reads these snapshots without upstream requests.

`scripts/generate_status_dates.mjs` generates `js/tags/status-short-dates.json` from browser Intl data for native Status month/day labels, with deduplicated formats and locale-to-format mappings for every shipped language and named territory. It also generates `tests/fixtures/native-status-dates.json` for four-date regional regressions; `generate_status_vocabulary.py --check` checks both tables.

`Configuration/NativePosterDateContext.cs` validates and bounds saved native locale/timezone context on assignment and document load.


### Quality stream display modes

`Configuration/QualityDisplaySettings.cs` validates Highest/All modes and the inclusive minimum-resolution buckets. Nullable personal overrides in `UserConfiguration.cs` inherit live admin defaults; the controller seeds, validates and resets them. The existing admin `sections/quality.js` declares all five controls, with validators in `Helpers/MediaTagsPageFields.cs` and independent fixture/binding entries. Personal controls remain in the Quality group editor.

`TagStreamData.DistinctQualities` carries distinct track category/label/language triples computed by `QualityTagRules.DetectDistinct` when `TagCacheService.BuildStreamData` creates stream facts. `TagQualityCategory` carries full union, intersection and latest sets independently of its bounded legacy samples. `SeriesQualityAggregation` builds these from the existing episode walk and applies each policy per category, retaining parallel legacy/current audio facts and per-language/region summaries. `audio-aggregation.json` supplies shared expected facts for web/native regressions and parity. `qualitytags.js` reads the persisted sets or derives identical batch sets; `PosterTagResolver` uses the same native rules. The current tag cache schema (`CurrentCacheSchemaVersion` in `Services/TagCacheService.cs`) also gates both browser snapshot readers. Regression coverage is in `QualityDisplayTests.cs`, `features-quality-display.test.mjs`, shared `audio-alias-labels.json` / `audio-legacy-documents.json` fixtures, the group editor tests and offline native parity profiles.

### Technical poster chips and Scenes

`Services/PosterTags/Resolution/TechnicalQualityRules.cs` mirrors `qualitytags.js` runtime formatting, the aspect-ratio tolerance table and frame-rate snapping. `Helpers/SubtitleAccessibility.cs` detects whole-word SDH/CC title markers and the hearing-impaired flag; stream summaries and `SdhSubtitleLanguages` carry that fact through the existing tag cache, batch and native Language group. `Helpers/TrackRoles.cs` (mirrored by `isSecondaryAudio` in `js/tags/languagetags.js`) keeps commentary and audio-description tracks out of `AudioLanguages`; forced subtitle tracks never add a `SubtitleLanguages` entry. `Services/StatusTagsScenesService.cs` resolves daily TMDB movie keywords via `TmdbResponseCache`; `Services/TagCacheScenes.cs` warms and publishes those facts outside native image composition. The shared Status vocabulary includes both scene badges and is regenerated by `scripts/generate_status_vocabulary.py`. Formatting fixtures live in `tests/fixtures/technical-quality.json`; frontend, backend and offline parity consume them. The current tag cache schema (`CurrentCacheSchemaVersion` in `Services/TagCacheService.cs`) invalidates older entries.

Per-genre Tag Styles labels come from `js/tags/genre-icons.json` (see above). `tests/fixtures/genre-styles.json` holds one Tag Styles document and, per genre, the label, glyph and colours web chips and native posters draw; `tests/backend/PosterTags/GenreStyleTests.cs`, `tests/frontend/features/features-genre-styles.test.mjs` and `tests/browser/genre-styles.spec.cjs` read it, and the offline poster parity compares each genre chip's label too.

The technical aspect-ratio tolerance table in `TechnicalQualityRules.cs` also generates the web table inside `js/tags/qualitytags.js` through `scripts/generate_technical_ratios.py` (`--check` verifies it). The shared `tests/fixtures/technical-quality.json` exercises full and compact native/web output and tolerance boundaries.

Compact quality labels use `js/tags/quality-compact.json`, projected into the web layout table and `Services/PosterTags/Resolution/QualityCompactLabels.g.cs` by `scripts/generate_quality_compact.py`. Run its `--check` mode after editing the source.

`tests/fixtures/audio-stream-labels.json` checks real audio stream facts through the web renderer and native resolver in Full and Compact; the parity profiles include the same streams. `tests/fixtures/quality-detection-truth.json` is an independent truth table of Jellyfin stream shapes (Dolby Vision range types and base layers, HLG, misleading titles, codec/channel provenance across tracks, lossless audio, VC-1/VVC/ProRes) with the expected Highest, All and version-0 labels; `features-quality-detection-truth.test.mjs` and `QualityDetectionTruthTests.cs` assert it on both sides, so a shared mistake cannot pass as parity.

`tests/fixtures/side-status-fit.json` shares smaller-scale Status side-anchor budgets between the browser and native planner regressions (both sides, with and without an opposite group, across Default/Tight/Flush).

`tests/fixtures/first-chip-text-fit.json` shares fitted text-logo font size and letter spacing between the production-markup browser regressions, native planner tests and offline side-logo parity profiles. `PosterTagTextLayout` retains its builder’s shaping parameters so ellipsizing every tile kind uses its original typography. Pixel identity 8.2 invalidates previously fitted text logos; renderer version stays 8.
