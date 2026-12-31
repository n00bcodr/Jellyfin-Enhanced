# arr-progress

Download progress on artwork (a ring on cards and the details poster) and arrival pickup (an open details page refreshes by itself once a Sonarr/Radarr import lands). Administrators only, and only while the server has either on.

Owner: Jellyfin Enhanced maintainers. Backend counterpart: none (served by `Features/ArrSearch/`)

## Entry points → shipped files

Sources are relative to this folder; outputs are relative to `Jellyfin.Plugin.JellyfinEnhanced/` and declared in `client/entries/downloads.json` (gate FE G accepts no new manifest file). Load position is the 1-based index among the scripts in `js/component-scripts.json` (`–` = not in that list; loaded by its page or another script). `tests/frontend/architecture/feature-readme.test.mjs` checks this table against `client/generated-manifest.json`: update it whenever an entry source moves or an output is added.

| source | output | load position |
|---|---|---|
| `arrival-entry.ts` | `js/arr/progress/arrival.js` | 168 |
| `cards-entry.ts` | `js/arr/progress/progress-cards.js` | 167 |
| `core-entry.ts` | `js/arr/progress/progress-core.js` | 165 |
| `details-entry.ts` | `js/arr/progress/progress-details.js` | 169 |
| `styles-entry.ts` | `js/arr/progress/progress-styles.js` | 166 |

## Modules

| file | job |
|---|---|
| `core-entry.ts` | Publishes `JE.arrProgress`: `gates.ts` (who and what is on), `session-guard.ts` (answers of an earlier session are dropped), `api.ts` + `wire.ts` (the four routes, decoded, one outcome each), `rev-poller.ts` (the one poller of the server's `rev`), `ring.ts` (the overlay). |
| `styles-entry.ts` | `ring.css`, and `JE.initializeArrProgress`: at boot and after each sign-in. |
| `cards.ts` | The rings on library cards; `card-reader.ts` batches, caches and retries the reads, `card-dom.ts` knows jellyfin-web's cards. |
| `details.ts` | The reads of an open details page; `poster.ts` draws its ring, `details-views.ts` tells which item a view was made for. |
| `arrival.ts` | What an open page does about a read: redraw, move to a successor, or nothing. `arrival-signature.ts` compares reads, `arrival-versions.ts` + `arrival-picker.ts` check that Jellyfin's version picker shows a change, `core/ui/keep-place.ts` keeps scroll and focus, `arrival-busy.ts` tells when the viewer is in the middle of something, `arrival-library.ts` hears LibraryChanged, `arrival-memory.ts` remembers views left. |

A `rev` change, a card's or page's `next`, LibraryChanged and a `je-arr-touched` event (`touched.ts`) are the only things that start a read. Nothing is asked while the tab is hidden, after a sign-out, or once a route answered "disabled".

## Public API and global slots

`public-api.ts` is the only module another feature may import, and only with `import type` (feature-boundaries rule 1). It holds types only, no runtime code.

- Facades this feature publishes on `window.JellyfinEnhanced`: `arrProgress`, `initializeArrProgress`, `initializeArrProgressCards`, `initializeArrProgressDetails`.
- `JE.internals` slots it owns (`tests/frontend/architecture/internals-owners.json`): `arrProgressArrival`, `arrProgressCards`, `arrProgressDetails`, `arrProgressStyles`.
- A Sonarr/Radarr write for an item that got through, or may have, is announced with a `je-arr-touched` CustomEvent on `document` (`{ itemId }`).

## Server routes

`JeArrSearchController.Progress.cs` serves `arr/progress`, `arr/progress/rev`, `arr/progress/item/{id}` and `arr/progress/arrival` ([API reference](../../../../docs/advanced/api.md#arr-progress-and-arrival)); `wire.ts` and `types.ts` hold the answers' shapes. Every route is administrator only. The client reads the gates from `ArrProgressActive` and `ArrArrivalActive`.

## Settings / admin UI

None in this folder. The switches and the path mappings are in the \*arr tab of the admin page; the server derives `ArrProgressActive` and `ArrArrivalActive` from them for the public config.

## Tests

```bash
node --test tests/frontend/features/arr-progress/*.test.mjs tests/frontend/bootstrap/bootstrap-arr-progress-group.test.mjs
dotnet test tests/backend/JE.Tests.csproj --filter JE.Tests.Features.ArrSearch
```

[`docs/feature-map.json`](../../../../docs/feature-map.json) lists this feature's test folders. `npm test` runs them all.

## Generated files here (do not edit)

None.
