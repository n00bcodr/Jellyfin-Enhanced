# spoiler-guard

Spoiler guard: blurring unwatched episode titles, images and overviews, with snooze, per-item toggles and the Seerr toggle.

Owner: Jellyfin Enhanced maintainers. Backend counterpart: `Features/SpoilerGuard/` (PLAN.md canonical feature list).

## Entry points → shipped files

Sources are relative to this folder; outputs are relative to `Jellyfin.Plugin.JellyfinEnhanced/` and declared in `client/entries/spoiler-guard.json`. Load position is the 1-based index among the scripts in `js/component-scripts.json` (`–` = not in that list; loaded by its page or another script). `tests/frontend/architecture/feature-readme.test.mjs` checks this table against `client/generated-manifest.json`: update it whenever an entry source moves or an output is added.

| source | output | load position |
|---|---|---|
| `detail-button.ts` | `js/enhanced/spoilerguard/detail-button.js` | 29 |
| `dialog.ts` | `js/enhanced/spoilerguard/dialog.js` | 24 |
| `identity.ts` | `js/enhanced/spoilerguard/identity.js` | 25 |
| `ids.ts` | `js/enhanced/spoilerguard/ids.js` | 20 |
| `image-refresh.ts` | `js/enhanced/spoilerguard/image-refresh.js` | 22 |
| `index.ts` | `js/enhanced/spoilerguard/index.js` | 31 |
| `seerr-toggle.ts` | `js/enhanced/spoilerguard/seerr-toggle.js` | 28 |
| `settings-tab.ts` | `js/enhanced/spoilerguard/settings-tab.js` | 27 |
| `snooze.ts` | `js/enhanced/spoilerguard/snooze.js` | 23 |
| `state.ts` | `js/enhanced/spoilerguard/state.js` | 21 |
| `styles.ts` | `js/enhanced/spoilerguard/styles.js` | 26 |
| `watched-refresh.ts` | `js/enhanced/spoilerguard/watched-refresh.js` | 30 |

## On an open page

`index.ts` declares the feature live (`docs/rewrite/live.md`): its switch, its rules and the list as another device or an
administrator changed it count at once, without a reload. Jellyfin's own cards and lists are asked for again by the loader;
`page-follow.ts` has the details page of a title concerned drawn again and asks for the pictures concerned under a new
address.

## Seek previews

Jellyfin's address of a sheet of seek previews is the same with and without a guard, and a browser keeps a sheet for about a
tenth of its age. `seek-previews.ts` adds `jeGuarded=` with a name of the list to it while something is guarded, so a sheet kept
from before a change of the list is not shown. It asks nothing more of the server: whoever guards nothing keeps Jellyfin's
address and every copy; whoever does loads the sheets of a film once more after a change of the list.

## A damaged list

The server refuses a damaged file with `damaged: true` and guards everything meanwhile. `state.ts` says so once; the settings show it above the switches, which are off, with **Start anew** (`shared/damaged-list.ts`).

## How a press answers

- **On** counts from the press: the button, the list in memory and the open page say so at once, and the save follows
  (`JE.core.answerFirst`, one line per title). What only the server can leave out (descriptions, ratings, tags, reviews, the names
  of characters, titles and pictures of episodes, seasons, chapters and guest stars) is blurred by `shield.ts` until the page has
  been drawn from its answer, also in a list that is drawn meanwhile. A refusal takes all of it back. Not covered, because the browser is not told of the setting: a film's own poster and
  the regular cast, where an administrator hides them. A collection's page has nothing of its own to hide.
- **Off** counts only after the server has said yes. Until then the title is guarded, the button can be pressed again and
  that keeps the guard on.
- The settings never lock each other: several in a row are saved together, and a refusal puts back what was there.
- `shield.ts` follows the same rules as `SpoilerFieldStripFilter.cs`: a field added there needs a line here and in
  `spoiler-guard.css`.
- **An answer of Jellyfin that was asked for before the guard changed** and comes after the save is not handed to its page, which
  would draw it uncovered: `late-answers.ts` asks for it again. That holds for what goes through `window.fetch` (titles, seasons,
  episodes, similar titles, further files). What a page asked for before the guard's code was there is known when the page reads
  it (`Response.json`), which is looked at from the first change on, for two minutes after the guard's code came. The second request
  carries `jeGuard=` with the number of the change in its address, by which its answer is known as a new one. What Jellyfin
  asks for through `XMLHttpRequest` is not looked at.

## Public API and global slots

`public-api.ts` is the only module another feature may import, and only with `import type` (feature-boundaries rule 1). It holds types only, no runtime code.

- Facades this feature publishes on `window.JellyfinEnhanced`: `spoilerBlur` (step C4 added `appendSeerrToggle`, `buildSettingsHtml` and `wireSettings`, forwarded from the `JE.internals.spoilerGuard` registry for seerr and the settings panel).
- `JE.internals` slots it owns (`tests/frontend/architecture/internals-owners.json`): `spoilerGuard`.

## Settings / admin UI

None in this folder. Any toggles are in the settings-panel shell (`settings-panel/ui-panel-settings.ts`) until step A5 moves them into per-feature `settings/` sections.

## Tests

```bash
node --test tests/frontend/features/spoiler-guard/*.test.mjs
```

[`docs/feature-map.json`](../../../../docs/feature-map.json) lists this feature's test folders. `npm test` runs them all.

## Generated files here (do not edit)

None.
