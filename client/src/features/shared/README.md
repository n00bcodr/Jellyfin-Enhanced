# shared

Pure helpers every feature may import (feature-boundaries rule 1): DOM and settings-value readers, item, locale and URL helpers, the rating source ids and settings normalization shared by settings and media-tags (`rating-settings.ts`), the response decoders and session lease shared by activity and catchup (`wire.ts`), the settings panels' reads of the panel bridge and ApiClient shared by settings-panel, media-tags and hidden-content (`panel-host.ts`), how rows join Jellyfin's open item menu without moving it (`item-menu.ts`), whose menu it is when it comes late (`menu-turns.ts`), what a menu row needs asked for while it is about to be pressed (`about-to-press.ts`), JE's links among Jellyfin's on an item's page, flat while the metadata icons are on (`flat-link.ts`), a control that is off while it works and keeps the focus (`idle-control.ts`), how high JE's icon links on an item's page have to be beside Jellyfin's own (`external-link-size.ts`), jellyfin-web's video OSD read and driven for players without a `<video>`, shared by player and bookmarks (`osd-playback.ts`), Jellyfin's own seek and play for a SyncPlay group, shared by the same two (`group-playback.ts`), the extra community themes the themer recognises (`themer-themes.ts`, upstream 40984c1e's on-demand `themer-themes.js`), the list pages' title row, refresh button and empty and error states shared by activity and downloads (`page-chrome.ts`, upstream c930a60b's `core/page-chrome.js`), the stand-in of a page that loads when it is opened, its sidebar link and address (`standalone-page.ts`), the details and list page addresses the Seerr discovery sections and the loader's rules both read (`section-address.ts`), finding the shown Home tab's placeholder and keeping a page's content between two visits (`tab-container.ts`), asking for a page's data while the pointer still rests on its tab (`head-start.ts`), lists that keep the elements of unchanged rows (`keyed-rows.ts`), pages drawn as markup that change only what differs, shared by downloads and calendar (`patch-html.ts`), lists that draw only the cards near the screen (`grow-list.ts`), Jellyfin's sideways row of cards with one working pair of arrows wherever it moves, which end at its last card when cards came or went (`scroller.ts`), changes of this page that lie over a list until one is read that knows of them (`pressed-changes.ts`), what a failed Seerr call says and whether its write may have gone through, shared by seerr and downloads (`seerr-failure.ts`), the parser and matcher of the *arr address mappings, shared by downloads, calendar and details-providers (`arr-url-mappings.ts`), the hint that titles were left out because a parental limit could not be checked, shared by downloads and calendar (`unchecked-titles.ts`), the question before something that cannot be undone, in a window of JE's own because many TV apps never show the browser's (`question.ts`, shared by bookmarks and hidden-content), playing through Jellyfin's own player (`host-playback.ts`), plus the shared helpers, icons, themer and translations scripts.

Owner: Jellyfin Enhanced maintainers. Backend counterpart: none (part of Platform; not the backend `Shared/` layer) (PLAN.md canonical feature list).

## Entry points → shipped files

Sources are relative to this folder; outputs are relative to `Jellyfin.Plugin.JellyfinEnhanced/` and declared in `client/entries/shared.json`. Load position is the 1-based index among the scripts in `js/component-scripts.json` (`–` = not in that list; loaded by its page or another script). `tests/frontend/architecture/feature-readme.test.mjs` checks this table against `client/generated-manifest.json`: update it whenever an entry source moves or an output is added.

| source | output | load position |
|---|---|---|
| `helpers-entry.ts` | `js/enhanced/helpers.js` | 13 |
| `icons-entry.ts` | `js/enhanced/icons.js` | 19 |
| `themer-entry.ts` | `js/enhanced/themer.js` | 66 |
| `translations-entry.ts` | `js/enhanced/translations.js` | – |

## Public API and global slots

`public-api.ts` is the only module another feature may import, and only with `import type` (feature-boundaries rule 1). It holds types only, no runtime code.

- Facades this feature publishes on `window.JellyfinEnhanced`: none.
- `JE.internals` slots it owns (`tests/frontend/architecture/internals-owners.json`): none.

## Settings / admin UI

None in this folder. Any toggles are in the settings-panel shell (`settings-panel/ui-panel-settings.ts`) until step A5 moves them into per-feature `settings/` sections.

## Tests

```bash
node --test tests/frontend/core/core-shared-*.test.mjs tests/frontend/core/core-translat*.test.mjs
```

[`docs/feature-map.json`](../../../../docs/feature-map.json) lists this feature's test folders. `npm test` runs them all.

## Generated files here (do not edit)

None.
