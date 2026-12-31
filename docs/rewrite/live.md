# How a feature goes live

An open page is always what a fresh one would be. Nobody reloads or clears a cache after a change by the administrator,
by the user (here or on another device), after another user signs in, or after an update of the plugin. A text that asks
for a reload is a bug.

## How a page learns

| Way | What | Cost |
| --- | --- | --- |
| Push | `LivePushService` sends the device's stamp over the socket Jellyfin has open anyway (`Data.JeLive`), only to devices that opened JE. The tab that gets it tells the browser's other tabs. Each connection that opens is told the stamp of now: what was saved since the page's first answer would be missed. | one message of about 100 bytes for each change and each connection |
| Carried | Every JE answer has the stamp in `X-JE-Live`. An unknown one makes the page look. | none |
| Look | `GET /JellyfinEnhanced/live`: a tab is shown, the page changes, the connection returns. At most every 10 s, 5 min with a socket. A visible page without a socket looks once a minute. | one answer without a body to speak of |

The stamp (`build,configuration,user`) says **that** something changed, never what: `GET /JellyfinEnhanced/bootstrap` then
answers with what this user may read. On the server `LiveState` counts: saved settings and user files by themselves. Call
`EverybodyChanged()` where something else is stored that pages show (a picture, the maintenance state).

The loader puts the new values into the objects features already hold (`JE.pluginConfig`, `JE.currentSettings`), loads what
is newly needed, and tells the features.

## What Jellyfin keeps

jellyfin-web draws what it was answered before: queries for a day, also after the browser was closed, and the views Back
brings again. The loader compares what decides which titles are in those answers and what they say (the user's hidden and
guarded titles, their settings, the account): at the start of a page, before its first card, and with each answer of the
bootstrap. When that is different, `kept-answers.ts` forgets the answers with titles that nobody looks at, asks again for those
on the page and those being renewed, and draws a row of Home again if it changes. Asking anew gives up the request under way, and Jellyfin's
library passes the next answer on to the row that waits only the first time: so a row without cards asks again itself with each later change
(`open-pages.ts`). Where the bootstrap has not answered by the time Jellyfin draws them (Home: once its rows
stand there), a browser that kept them with something hidden or guarded has Jellyfin ask again. A hidden title that is drawn all the same (from another plugin's row)
is taken off the page before the next frame, by the loader until Hidden Content has started (`early-hiding.ts`). A details page that Back brings is drawn anew. A feature has to do
nothing for that. The one thing it says itself: `JE.live.redrawDetails()`, when it knows that the title on the open details page
is concerned; given a function that picks details pages, it also draws those out of sight anew once Back brings them. All of it goes by parts of jellyfin-web that can change (`host/jellyfin-pages-host.ts`): each is looked for when
it is needed, and without it Jellyfin's own minute counts again.

A setting of Jellyfin's own (how far the skip button jumps) is written into the kept answer without a word, or only beside it when the server
was asked again before. The browser's store would not get it, and a reload would bring the old one back. With each save `storeSavedSettings`
keeps what is sent as that answer, no newer than it was, and Jellyfin copies its answers as ever.

## After an update

The page loads itself again when nobody notices: at the next page change or after half a minute in the background, never
while something plays, a dialog is open, something is typed or unsaved, and once for each build (`page-update.ts`). It
learns of the update from the stamp. Two kinds of page do not, and the server helps them: a script asked for with the cache
key of another build (`?v=`) is answered with `OtherBuildScript.cs`.

| Page | What it gets |
| --- | --- |
| Opened before the update, also with 12.19 or older, and now in need of a part it has not loaded | The part would not fit. `plugin.js` of the running build comes in instead, starts nothing and loads the page again: at once, unless somebody would notice. |
| Handed out old by a proxy or a browser | The right script tag. It starts as any page does. |

A server that answers `/live` with 404 went back to a version from before this, or runs without the plugin; the page asks
Jellyfin itself first (`/System/Info/Public`), as a proxy answers 404 too while Jellyfin starts again. The page then
loads itself again in the same way, and asks for scripts at addresses of its own: the old version's files must not be kept
under this one's.

## What a feature says

```ts
JE.initializeBadge = liveFeature(JE, {           // features/shared/live-feature.ts
    name: 'badge',
    config: ['BadgeEnabled', 'BadgeStyle*'],     // names of JE.pluginConfig; * for all that begin so
    settings: ['badgeEnabled'],                  // names of JE.currentSettings
    enabled: () => JE.currentSettings.badgeEnabled,
    start(undo) {                                // everything that outlives this call goes to undo
        undo(JE.helpers.createObserver('badge', draw, document.body, { childList: true, subtree: true }));
        undo(removeAll);
        return () => { redraw(); };              // optional: bring it up to date without taking it away first
    }
});
```

- `start` runs when the feature is on, `undo` in reverse order when it goes off, both as often as needed. Without a returned
  function a change stops and starts it. Return one when somebody would notice that: it scrolls, plays, holds typed text.
- `answers: true`: it shows something the server worked out. Pages are not told which setting that was: ask the server again.
  The settings of Spoiler Guard count as well: they decide which titles the server names.
- `words: true`: it has words on the page. `documents: ['hiddenContent']`: that document is the feature's to take over
  (`change.stored`), under what is not saved yet.
- `first: true`: privacy. It is told in the same task as the new values are put in place, before anything is drawn.
- `busy()`: somebody is in the middle of what would go away (an open dialog, typed text). It is asked again until free.
- Wrap each save of the user's own data in `JE.live.wrote(promise)`: an older answer then does not take the change back.
- A save of a whole document needs no look at the server around it. Before: `await JE.live.unchanged('hiddenContent')` is true when the
  page's copy is still the stored one, so it is not read again first. After: `JE.live.saved({ document, written, stamp })` with the
  `X-JE-Live` of the save's own answer. When only this save lies between that stamp and the page's, the page takes `written` as
  stored and asks for nothing. `features/hidden-content/hidden-content-save.ts` does both, and says in the save's own `X-JE-Live` which
  stamp its list was made from (`JE.live.stamp()` after a true `unchanged`, else that of the answer it read): the server refuses it (409) when another tab, a device
  or itself has saved since, and the page makes it anew. Elsewhere's choices and the triggers of the content warnings are saved in the same
  way, as their windows can be open for long while another device saves: `saveOnStored`, `withChanges` and `choice` of `features/shared/saved-answer.ts`
  (a choice is what it does to what is stored, so a value shown only as a default is none, and one refused earlier goes along with the next),
  the stamp as `madeFrom` of `JE.saveUserSettings`, and on the server `SayStampBeforeRead` and `RefuseOlder` of `JeControllerBase`. A
  review says the `updatedAt` of the one it was made from (`features/details-providers/review-saving.ts`), as the stamp knows nothing of reviews. The
  shortcuts and the switches of Spoiler Guard say the stamp, too. A page has these within a second of another one's save (one that no socket
  reaches: within a minute), so what it holds is sent at once with `JE.live.stamp()`, and they are read again only when the server refuses
  that. For the settings `features/settings/save.ts`
  asks `JE.live.savedSettings(stamp)`: true, and it takes over what it sent as if that had been fetched. Where the server stores the
  settings otherwise than they were sent, it counts one change more, and the page fetches them.
- After putting settings in place outside the loader (a save that met what another device saved), name them: `JE.live.changed(names)`.
- `change.user`: somebody else is signed in. Drop what was the other one's.
- An answer that is asked for again must not come from a cache: `JE.core.api` is emptied before the features are told, your own
  maps are not. Pictures get a version in their address.

## What a page showed last

`keptPages(JE.live)` keeps what JE's own pages showed last in the browser, so that a page stands filled in its first frame after
a reload, after a restart of the server and while Sonarr, Radarr or Seerr is slow or away.

```ts
import { keptPages } from '../../core/kept-pages';

keptPages(JE.live);                                   // as the page's code loads: the page is drawn once the browser was read
const keep = keptPages(JE.live)?.asks('calendar requested');  // before asking the server
keep?.(await askTheServer());                         // kept only if user, rights and settings are still the ones it was asked under
const last = keptPages(JE.live)?.last('calendar requested');  // { value, at } or undefined; read synchronously as the page is drawn
```

- It belongs to one user of one server and to everything that decides what they may see: the server says that as one keyed hash
  (`Live.Kept` of the start-up answer, `LiveState.Kept`: all settings, the build, the account's rights, the titles this user hides
  and guards; the same after a restart). `JE.live.kept` holds it. When it is another one, or somebody signs out in an open tab, the
  loader puts a new object there and deletes everything; a store that belonged to the old one shows and keeps nothing more. Ask
  `keptPages` each time instead of holding on to what it returned.
- When a session ended elsewhere (the device was removed, the password changed, it ran out), the loader deletes everything as soon as
  Jellyfin shows the sign-in page (`watchSignInPage` looks for a `#loginPage` that is not hidden). That nobody is signed in is not
  enough: so it is at the beginning of every page load, for long when the server is slow, and on Jellyfin's page "Server unavailable",
  and that user comes back. The pages to choose a server on or to set a password anew delete nothing. Nor does a sign-in page that is
  only looked at again: the user may have signed in in another tab meanwhile, and all tabs share what is kept.
- The mark says nothing about the titles themselves. When a title's own rating or tags were changed so that this account may not see
  it any more, its row can stand until the page's answer is there, and under the notice when that read fails.
- Before a change of the user's own that decides which titles pages may name (the Spoiler Guard), call `doubtKept(JE.live)`:
  nothing of before is shown until the server has said what counts now.
- A title the user hides here is settled in the press, and the server is not asked for its mark (`JE.live.saved`). The loader deletes
  everything then. What is kept from there on lasts for this page load: at the next start the server's mark is another one.
- The loader has only that and the deleting (`bootstrap/loader/kept-note.ts`), as everybody loads it on every page. The store is
  part of each page that uses it (`core/kept-pages.ts`), and a note in localStorage (`JE_pages`) says that there is one.
- It is shown for 36 hours at most, 40 answers, 300,000 characters for one, 1.2 million for all. It stays on the disk until
  sign-out, a change of user, rights, settings or hidden and guarded titles, until Jellyfin opens on the sign-in page, or until it is
  opened there 36 hours after such a page was last used. Nothing is deleted by the clock, as nothing runs while Jellyfin is closed.
  It is stored in IndexedDB
  (`JE_pages` too), which is only opened for somebody who has opened such a page.
- Never keep a key, an address of a service, a folder or somebody's session, nothing that is live, such as who is playing what, and
  no list of what other people watch (the Activity page keeps its list for the page load only). The rows of Requests say who asked
  for a title, for those who may see that, and are kept with it. What this person has watched or put on the watchlist is kept with
  the calendar's months, for their colours. The store leaves out addresses,
  folders and e-mail addresses that Seerr or Reclaimerr tell an administrator. A new page passes its real answer to
  `KeptAnswers.HoldNoneOf` (`tests/backend/Support/KeptAnswers.cs`), made from marked keys, addresses and folders.
- Until the browser has been read (`ready`) there is nothing to show. The loader waits for that before it has a page drawn whose code
  it has just loaded. `watchTabPage` (a tab on Home) and `mountPluginPage` (Plugin Pages) do the same, as they draw while the code
  runs. Any other page that draws itself then waits on its own, as Recommendations and Bookmarks do:
  `const reading = keptPages(JE.live)?.ready; if (reading) await reading;`.
- The page always asks the server at the same time and corrects what is different where it stands. Until then nothing can be done
  to a kept row that depends on it being true (Leaving Soon's buttons).
- A failure takes nothing away: `outlasts(JE.live?.kept, error, at)` of `features/shared/last-shown.ts` says whether what is
  shown stays. It does when nobody answered and nothing changed since `at` that decides what the user may see (`kept.since`);
  what the page says when it has nothing to show stands over the rows then (`notUpdatedHtml`, `notUpdatedLine`). A refusal (401,
  403, 404) empties the page, and the page calls `forget` so that the next page load does not show it again.
- `forget(beginning)` after an action that makes the kept answers wrong. A feature that is not one of these pages, such as a request
  for a title, calls `forgetKept(JE.live, beginning)`: where no page was opened yet, it is noted for the first that is.

## Patterns to copy

| Kind | Look at |
| --- | --- |
| Something added to a details page or a card | `features/details-providers/letterboxd-links.ts`, `awards.ts` |
| Privacy, with a document of the user | `features/hidden-content/hidden-content-init.ts` |
| A page that opens with what it showed last | `features/media-tags/leaving-soon/leaving-soon-kept.ts` and its page (`drawLast`) |
| A page or tab of its own | `features/activity/activity-custom-tab.ts` (`page.update`, the tab closes when it is switched off) |

The server side does its own part on save: a scheduled task, monitor or cache that a setting switches reads the setting when
it runs, or listens to `ConfigurationChanged`. "Restart Jellyfin" is only right where Jellyfin itself demands it.

A task whose last result is out of date once its settings change says which settings a run uses: `Uses(config)` of
`Shared/Live/IRunsAfterSave.cs`, a hash of them, or null while its feature is off. After each save
`Features/Platform/Tasks/FeatureTaskTriggers.cs` compares it with the one before and runs the task once if it is different; a
run under way is stopped first, as it began with the old settings. The same file starts the schedule again of a task whose
feature was switched on. Nobody has to be told to run a task after a save (`ArrTagsSyncTask`, `AudioLanguageTagsSyncTask`).

## Menus of other plugins

Custom Tabs and Plugin Pages read their list once per page load. `bootstrap/loader/plugin-menus.ts` lets an open page follow
it: a link or tab of a JE page that is switched off or placed elsewhere goes, a new one comes, and whoever looks at a tab that
goes is taken to Home's first tab. A feature has to do nothing for that; a new page gets its row in `FEATURE_PAGES`
(`page-rules.ts`) and its three settings in the list there. The loader hides a link of Plugin Pages at once. Drawing the two
plugins' menus anew, and with that a tab of Custom Tabs that goes, is `features/chrome/plugin-menus.ts`: the first such change
loads its component group (`dashboard`). What it uses of the two plugins is in `features/chrome/plugin-menus-host.ts`.

## The test that nothing is forgotten

`tests/frontend/guards/live-settings-guard.test.mjs` fails for a setting that nothing accounts for. It is accounted for when a
live feature names it, or a file of `tests/frontend/guards/live-settings/` says so: `atUse` with the reason (read each time it
is used; only the server reads it), `todo` (an open page still shows the old value), or `partly` with where it still does (a
setting that several parts read). `todoAtMost` counts both and only goes down: take the names off as features start to follow them.

Tests of a feature: `tests/frontend/helpers/live.mjs` gives a `JE.live` and `change({ config: [...] })`. Test on, off, on again,
a change while on, and that nothing is left behind.
