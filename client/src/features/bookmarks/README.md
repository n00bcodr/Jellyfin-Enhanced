# bookmarks

Bookmarks: the player bookmark API and the bookmarks library page.

Owner: Jellyfin Enhanced maintainers. Backend counterpart: `Features/Bookmarks/` (PLAN.md canonical feature list).

## Entry points → shipped files

Sources are relative to this folder; outputs are relative to `Jellyfin.Plugin.JellyfinEnhanced/` and declared in `client/entries/bookmarks.json`. Load position is the 1-based index among the scripts in `js/component-scripts.json` (`–` = not in that list; loaded by its page or another script). `tests/frontend/architecture/feature-readme.test.mjs` checks this table against `client/generated-manifest.json`: update it whenever an entry source moves or an output is added.

| source | output | load position |
|---|---|---|
| `bookmarks.ts` | `js/enhanced/bookmarks/bookmarks.js` | 82 |
| `library-entry.ts` | `js/enhanced/bookmarks/bookmarks-library-entry.js` | 84 |
| `library-init.ts` | `js/enhanced/bookmarks/bookmarks-library-init.js` | 90 |
| `library-items.ts` | `js/enhanced/bookmarks/bookmarks-library-items.js` | 87 |
| `library-modals.ts` | `js/enhanced/bookmarks/bookmarks-library-modals.js` | 88 |
| `library-page.ts` | `js/enhanced/bookmarks/bookmarks-library-page.js` | 85 |
| `library-render.ts` | `js/enhanced/bookmarks/bookmarks-library-render.js` | 86 |
| `library-replacements.ts` | `js/enhanced/bookmarks/bookmarks-library-replacements.js` | 89 |
| `library-styles.ts` | `js/enhanced/bookmarks/bookmarks-library-styles.js` | 83 |

## Public API and global slots

`public-api.ts` is the only module another feature may import, and only with `import type` (feature-boundaries rule 1). It holds types only, no runtime code.

- Facades this feature publishes on `window.JellyfinEnhanced`: `bookmarks`.
- `JE.internals` slots it owns (`tests/frontend/architecture/internals-owners.json`): `bookmarkLifetimes`, `bookmarksLibrary`.

## A change shows before the server has it

`changes.ts` holds what the server has and, on top of it, the changes on their way. A press changes the records at once and says so with `je-bookmarks-updated`; the library, the player's window and the marks on its bar follow in the same task. The saves go out one after the other. One that fails is taken out again and said in one sentence, and what was typed comes back (`library-items.ts`, `library-modals.ts`, `player-dialog.ts`). What the previous user pressed and was not sent yet never is.

When another device saved first, the document is read again and put in place, and the change is worked out anew on it: what it needs may be gone, and then nothing is sent.

Only what cannot be known here waits: which items are gone (`cleanupOrphaned`) and the file to move bookmarks to.

## What the browser keeps

`library-render.ts` draws the page once and changes it in place. `library-items.ts` keeps what Jellyfin said about a bookmarked item (2,000 items, up to 30 minutes, for the signed-in user), draws only the cards near the screen and reads only their items, fifty in one request (`item-answers.ts`). A list leaves out more than what is gone, so an item counts as gone only when its own address says so. Until an episode's item has been read its card shows the season and episode number, not the stored name: that may be one the user is guarded from.

## Settings / admin UI

None in this folder. Any toggles are in the settings-panel shell (`settings-panel/ui-panel-settings.ts`) until step A5 moves them into per-feature `settings/` sections.

## Tests

```bash
node --test tests/frontend/features/bookmarks/*.test.mjs
```

[`docs/feature-map.json`](../../../../docs/feature-map.json) lists this feature's test folders. `npm test` runs them all.

## Generated files here (do not edit)

None.
