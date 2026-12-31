# Administrator configuration page

The page at `#/configurationpage?name=Jellyfin%20Enhanced` and the forwarding page for the older
Media Tags address are strict TypeScript. Sources are in `client/src/admin/config/`, host access in
`client/src/host/admin-config-host.ts`, and templates in `client/html/admin-config/`.

| Production file | Source |
| --- | --- |
| `Configuration/jeAdmin.js` | `engine-entry.ts`: the schema engine, published as `window.JEAdmin` |
| `Configuration/admin/per-user.js` | `per-user-entry.ts`, from the generated `per-user-props.ts` |
| `Configuration/admin/sections.js` | `sections-entry.ts`: every tab's definitions, in `sections/` |
| `Configuration/configPage.html` | template plus `startup-entry.ts` and `page-entry.ts` |
| `Configuration/mediaTagsPage.html` | template plus `media-tags-redirect-entry.ts` |

`GET /JellyfinEnhanced/Configuration/jeAdmin.js` still serves the engine followed by every embedded
`Configuration/admin/*.js`, so these outputs stay separate bundles that meet at `window.JEAdmin`.
Outside tests and `scripts/render_config_page.mjs`, nothing else reads that global.

## Layout

- `domain/`: pure logic with no browser access: configuration reading, request failures, Custom Tabs
  planning, shortcut rules, configuration value mapping, What's New entries, change tracking
  (`setting-changes.ts`), what waits for Apply (`setting-policy.ts`) and the undo model
  (`settings-history.ts`).
- `engine/`: the schema (`schema.ts`), rendering (`render.ts`, pure text), the sidebar shell, linked
  copies, masonry, dialogs and `lifecycle.ts`.
- `sections/`: the schema definitions, one file per tab.
- `page/`: one feature module per concern.

Each module in `page/` is `createX(m)`. It declares what it uses as `XDeps = Pick<PageModules, …>` and
reads other modules only through `m`, resolved when called, so modules can refer to each other. A
module has two phases: creating it declares its functions and looks up its elements, and its `wire()`
runs its start-up work. `page.ts` creates every module, then wires them in the page's original order.

## Start-up

The page used to load the engine with a synchronous request. Now:

1. `startup-entry.ts` adds the stylesheet, CDN route and icon font, and starts loading `jeAdmin.js`
   with a script element. It asks for the stored settings in the same moment, and `load.ts` takes that answer for the
   view's first load: only within 10 seconds, for the account that asked, and when no other copy of the page is saving.
   It records whether the view was shown during the wait.
2. `page-entry.ts` starts at once if the engine is ready. Otherwise it hides the unbuilt content, sets
   `aria-busy`, and waits.
3. `boot.ts` mounts the sections and starts the page. A `pageshow` that arrived early is replayed once,
   so the settings still load.

What only one card needs is asked for when that card comes on screen (`page/when-seen.ts`): the users to block, to
trust and to put under maintenance, and the libraries of Spoiler Guard. Until then the card's hidden value, or what was
read, is what a save keeps. Pictures carry `loading="lazy"` before their address: most are on other tabs.

`engine/drawn.ts` finds the parts of the sections that react to a setting once per mount, and `page/redraw.ts` draws an
Overview list again only when its content changed. Both run for every switch and keystroke: do not search the page there.

`engine/masonry.ts` packs a section into columns. It reads every card's height before it places the first one: a read
after a write lays the whole section out again. With one column (a phone) nothing is packed, and there, as in a search,
`content-visibility: auto` (`jeAdmin.css`) leaves the cards away from the screen without layout. Code that needs the
size of something in such a card scrolls to it first.

The load fails if the request fails, takes over 30 seconds, or finishes without a usable engine (an
empty or non-script answer). The page then shows an alert with Retry and writes nothing.

## Lifecycle and saved data

`MountLifecycle` owns what a view registers outside its own elements: document and window listeners,
observers, timers and the once-a-second look at the form. It is released on `viewdestroy`, when this copy of the
page is set aside (below) and when a later mount replaces this one, so a dropped view cannot block leaving the page.
Listeners on the page element itself take its signal too: that element outlives a mount.

jellyfin-web can hold several copies of the page, and every id would then exist twice. `startup.ts` lets only the
copy last shown keep its content; the others are set aside, told so with a `je-page-parked` event, and end their
mount. When jellyfin-web shows such a copy again, `boot.ts` starts it anew: content as the server sent it, a new
mount, settings read again. Its list of changes starts empty, and an edit that still waited for Apply is gone.

The form holds the saved settings only after a read succeeds. While a read is running or after it
failed, nothing is saved from it, because that would put the empty form over the saved values; the card in
the corner says so. Retry on the warning banner reads again. A newer read owns the form: an older one
finishing later is ignored.

A form in use is read again after an undo, after a declined conflict, on Discard and when the page is shown again.
What the administrator changes until the answer arrives is carried over: `autosave.filling` returns the configuration
with those edits laid over it, `load.ts` fills the controls from that, and the edits are then saved (or wait for
Apply) as usual. Fill a control from that value, not from the stored one.

## Saving

There is no Save button: settings save as they are changed.

| Module | Job |
| --- | --- |
| `page/form-watch.ts` | notices changes: a change event, or a difference seen once a second (rows added or reordered, shortcut keys) |
| `page/form-values.ts` | what the form would store, given the stored configuration |
| `domain/setting-changes.ts` | which settings the administrator changed, and the values a save expects to replace |
| `domain/setting-policy.ts` | which settings wait for **Apply**, and which hold credentials |
| `page/settings-post.ts` | one `POST admin/settings`, answered as saved, conflict or refused |
| `page/autosave.ts` | the queue of saves, Apply and undo, and what follows a save |
| `domain/settings-history.ts` | the list of changes: what it keeps, what an undo writes, how an entry reads |
| `page/changes-view.ts` | the corner card, the Apply bar and the history panel; text only |

A switch is saved the moment it is flipped; every other change, and a series of switches, 400 ms after the last one.
Each save compares the form with what it showed after loading, and posts only the settings that differ, with the
values it expects to replace: what the page last read or wrote, so nothing is read first (except for what waits for
Apply, and while maintenance mode is on, which the server ends by itself). The server writes them over what it holds
now and refuses a setting someone else changed (409, with its value); the administrator is asked before it is overwritten. A
refused setting (400) does not hold back the others: they are sent again one by one. When the server stops answering
halfway through that, what it stored is in the list and can be undone.

- Do not write the whole configuration from this page. Call `autosave.saveNow()` before an action that needs
  the server to hold what is on screen.
- A setting matched by `waitsForApply` (maintenance, usage statistics, user auto-import, addresses, keys,
  instances, mappings, Seerr tag patterns) waits for **Apply** and cannot be undone. Check that a new setting
  of that kind matches. Everything `isSecretSetting` matches waits too, and its value never enters the list.
- A list that fills in after the page loaded is not a change. A module that fills one late calls
  `autosave.listArrived`; until the administrator touches the form, any other late difference becomes the new
  starting point.
- The Radarr server, profile and folder for automatic film requests mean something else in every Seerr. The list of servers
  says which Seerr it is of (`seerrMark`), and that is saved with every choice, changed or not (`AutoMovieRequestCustomSeerr`,
  `withMadeIn` in `domain/setting-policy.ts`): never a mark from the settings, which can be older than the list. When the
  stored one is another, `page/auto-movie.ts` picks nothing, says so, and what is stored stays until something is picked.
  The profile and folder belong to the server: neither is left behind when an earlier change of it is undone (`withWhatBelongs`).
  An entry of the list has all three for that: when one was picked elsewhere since, the administrator is asked before it is overwritten.
- A setting that names users is a checklist: `page/user-checklist.ts` (blocked users, trusted users). While its list
  has not loaded, a save keeps what is stored.
- `POST admin/settings` accepts the fields in `Shared/Settings/ConfigurationPageFields.cs`: every setting the
  page owns. A field the server writes for itself has to be left out there.
- The Media Tags tab saves its own fields. Its `je-media-tags-store` event adds them to the same list.

## Writes belong to the account that started them

The controls are filled for one account. Autosave captures that origin when it starts a read (the client
object, server address, server id, user id and token) and checks it after every awaited answer and before
every write. Once someone else is signed in, nothing on screen is saved or reported: the changes and the list
are dropped and the page is read again for them. Showing the page again to someone else drops them too, before
the read.

Each post runs inside `jeHoldMediaTags`, so it takes turns with the Media Tags tab's own saves. Its callback
gets a `WriteScope` (`domain/write-scope.ts`) built from the origin captured when the action was asked for, not
when the queue reaches it. The scope also honours the tab's own `HeldSaveScope`, and works alone when the tab
has not loaded. It expires when the origin changes, when the tab's scope does, and when the action ends.

Apply the above, Apply all plugin settings, clear client caches and the Seerr user import save first and then
run one request of their own; they hold a scope from `jeWriteOrigin`. A stale action ends with an AbortError
that is swallowed: nothing is written and no notice goes to whoever is signed in now. Every `catch` on these
paths rethrows it, because they would otherwise report a failure or carry on to the next write.

## Text the server reads from generated files

`WhatsNewService.SchemaIdRegex` reads `Configuration/admin/*.js` as text, and the backend tests read
the same files. Bundled output prints double quotes and wraps arguments, which that pattern no longer
matches. `sections-entry.ts` therefore starts with a `/*! Lexical index */` comment, the same approach
as `docs/rewrite/admin-tags.md`, holding one `{ id: '…', type: '…' }` line per setting id the baseline
reader found. No C# reader changed.

**A new schema setting needs a line in that index**, or What's New will not announce it. A test fails
until it has one. The index deliberately leaves out 45 ids built at runtime, such as the Hidden Content
defaults: the baseline reader never saw them, and adding them would announce them as new on upgrade.

`mediaTagsPage.html` keeps a literal `window.location.replace(` for `ApiMediaTagsPageTests`.

`scripts/generate_per_user_props.py` writes `client/src/admin/config/per-user-props.ts`. Run
`npm run client:build` after it. `scripts/render_config_page.mjs` and
`scripts/material-symbols/subset.py` need no change. `scripts/generate_config_flag_groups.py` skips linked
copies (`--mirror` ids), which hold no property of their own.

## Showing a field only when it applies

`showIf` names one control (`'arrSearchEnabled'`), one value (`{ id, equals }`), or several toggles of which one has to be
on (`{ anyOf: [...] }`). A controller that is itself hidden or held counts as off. A field two features use can sit in
both sections: the second is a manual field with the original's id plus `--mirror`, which `engine/mirrors.ts` keeps in
step, held or not, and the original saves (the Poll Interval under Requests Page and Search & Manage).

A setting is held only while no page shows any effect of it. The server goes by the same rule: what reads a setting
reads the switch that holds it too, and answers a program as it does when the feature is off. Holding changes no stored
value. `PARENT_DEPS` (`page/dependencies.ts`) lists the settings that do nothing without the switch above them; `anyOf`
names every switch a setting acts under. A switch that is on without its key (`INDIVIDUAL_DEPS`) counts as off, and its
settings then ask for the key. A child can be a class (`'.name'`) when its list is drawn after the server has answered;
the code that draws it calls `holdDrawn`. A card folds while its main switch is off. When some of its settings act then
too, its section takes `keepOpen: true`, and each remaining setting that does nothing is hidden by its own rule or
`showIf`. The settings search shows the settings of a folded card too, so they need a rule as well: only a rule disables
a setting.

A value that is copied into a user's own file acts from then on. The first "Remove from Continue Watching" of a user
copies the defaults of Hidden Content (and turns Hidden Content and its filters of Continue Watching and Next Up on for
that user), so these can be reached while either switch is on. In some places the server still reads a held value:

- `arr/history` answers administrators while the Requests page is off, and goes by the two download switches then.
- `arr/requests` answers while the Requests page is off, because the calendar asks it for the caller's own requests. A
  program that asks for everyone's gets them by "Filter Downloads by User Requests" and the caller's rights at Seerr.
- `arr/calendar` answers administrators while the Calendar page is off, and goes by its held switch for library access then.
- Applying the plugin settings to every user writes the defaults of Hidden Content into the lists that exist, held or not.
- The removal route asks for neither switch. A user who turned the removal on for themselves copies the defaults of
  Hidden Content with both switches off too; nothing on their pages goes by those copies until one is on.

`SECTION_DEPS` locks the cards of the Seerr and *arr tabs until their service is set up. `opens` names a card that already
acts before that, and `INDIVIDUAL_DEPS` then holds the settings in it that wait for the service.

## Tests

- `tests/frontend/admin/config/admin-config-rewrite.test.mjs`: the generated page and scripts, booted
  through the real start-up path, with `tests/frontend/helpers/admin-config-page.mjs`.
- `tests/fixtures/admin-config-baseline.json`: ids, sections, per-user flags, main toggles and collected
  defaults recorded from the baseline scripts. Regenerate it only for an intentional schema change.
- `tests/frontend/admin/config/features-admin-config-{autosave,apply,history,selections,round-trip}.test.mjs`:
  saving, over a page with every setting filled (`tests/frontend/helpers/config-page*.mjs`).
- `tests/frontend/admin/config/features-admin-config-copies.test.mjs`: several copies of the page in one document.
- `tests/browser/admin-config-rewrite.spec.cjs`: Chromium, Firefox and phone journeys.
