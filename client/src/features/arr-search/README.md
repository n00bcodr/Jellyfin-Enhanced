# arr-search

Search, Interactive Search and Manage: an administrator's Sonarr and Radarr actions in Jellyfin's item menu, and their two dialogs.

Owner: Jellyfin Enhanced maintainers. Backend counterpart: `Features/ArrSearch/`

## Entry points → shipped files

Sources are relative to this folder; outputs are relative to `Jellyfin.Plugin.JellyfinEnhanced/` and declared in `client/entries/downloads.json` (the output check allows no manifest `restructure-base` does not have). Load position is the 1-based index among the scripts in `js/component-scripts.json` (`–` = not in that list; loaded by its page or another script). `tests/frontend/architecture/feature-readme.test.mjs` checks this table against `client/generated-manifest.json`: update it whenever an entry source moves or an output is added.

| source | output | load position |
|---|---|---|
| `core/core-entry.ts` | `js/arr/search/arr-search-core.js` | 170 |
| `interactive/interactive-entry.ts` | `js/arr/search/arr-search-interactive.js` | 172 |
| `manage/manage-entry.ts` | `js/arr/search/arr-search-manage.js` | 173 |
| `menu/menu-entry.ts` | `js/arr/search/arr-search-menu.js` | 171 |

They are in two groups of `js/component-groups.json`: `arr-search` (core and menu, at boot for an administrator with Search on and an enabled instance) and `arr-search-dialogs` (both dialogs, when one is first opened).

## How it fits together

- The rows act for the title whose menu they are in, and Search acts at once. Jellyfin's menu does not say whose it is, and with a slow server two can be on their way: a menu that may be another title's, or that opens over another page, gets no rows; opened again, it has them (`shared/menu-turns.ts`).
- `core/` fills `JE.internals.arrSearch` (`runtime.ts` is its type) with what the menu and both dialogs share. Those are scripts of their own, so they read it there and import only its types.
- `decode.ts` is the only place a server answer is read. An answer the server never sends is a failure, not an empty result.
- `core/opening.ts`: a menu row that somebody points at or moves the focus to asks ahead for its window, which then opens complete; opened again within ten seconds it has the instances it had. Nothing is kept after a write or a change of the settings, for another user, or when something was missing. Opening the menu itself asks for nothing.
- `core/errors.ts` decides whether a failed write may have gone through all the same. Such a write is a warning, is never repeated by itself, and the dialog reads what Sonarr or Radarr has now.
- Every name, title and reason from Sonarr, Radarr or an indexer is shown with `textContent`.
- After every `await`, a dialog checks `handle.isActive()` (open, and the same user), and other code `runtime.isCurrent(epoch)`.
- A write that reached Sonarr or Radarr, or may have, sends `je-arr-touched` on `document` with `detail.itemId` and `detail.write` (`auto`, `grab`, `monitor` or `add`), which the download progress on artwork and the calendar listen for.

## Public API and global slots

`public-api.ts` is the only module another feature may import, and only with `import type` (feature-boundaries rule 1). It holds types only, no runtime code.

- Facades this feature publishes on `window.JellyfinEnhanced`: `arrSearch` (`inject`, `ROWS`, `runAutoSearch`, `openInteractive`, `openManage`).
- `JE.internals` slots it owns (`tests/frontend/architecture/internals-owners.json`): `arrSearch`.
- Facades it reads: hidden-content's `homeRemoval` (native action-sheet rows, the notification that stands in for a toast) and downloads' `downloadsPage` (to open the page).

## Server routes

`JeArrSearchController` serves `arr/search/*`: `context`, `auto`, `releases`, `grab`, `monitor`, `add-options`, `add` and `status` ([API reference](../../../../docs/advanced/api.md#search-and-manage)). Every route is administrator only and answers `404` while `ArrSearchEnabled` (or, for `monitor`, `add-options` and `add`, `ArrSearchManageEnabled`) is off. The same controller serves [arr-progress](../arr-progress/README.md)'s routes.

## Settings / admin UI

The "Search & Manage" section of the admin page: `client/src/admin/config/sections/arr.ts`.

## Tests

```bash
node --test tests/frontend/features/arr-search/*.test.mjs
dotnet test tests/backend/JE.Tests.csproj --filter JE.Tests.Features.ArrSearch
```

[`docs/feature-map.json`](../../../../docs/feature-map.json) lists this feature's test folders. `npm test` runs them all.

## Generated files here (do not edit)

None.
