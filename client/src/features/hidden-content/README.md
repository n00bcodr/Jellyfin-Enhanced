# hidden-content

Hidden content: hide buttons, filtering, the hidden-content page and the home-screen removal features.

Owner: Jellyfin Enhanced maintainers. Backend counterpart: `Features/HiddenContent/` (PLAN.md canonical feature list).

## Entry points → shipped files

Sources are relative to this folder; outputs are relative to `Jellyfin.Plugin.JellyfinEnhanced/` and declared in `client/entries/hidden-content.json`, `client/entries/settings-panel.json`. Load position is the 1-based index among the scripts in `js/component-scripts.json` (`–` = not in that list; loaded by its page or another script). `tests/frontend/architecture/feature-readme.test.mjs` checks this table against `client/generated-manifest.json`: update it whenever an entry source moves or an output is added.

| source | output | load position |
|---|---|---|
| `features-remove-home.ts` | `js/enhanced/homeremoval/features-remove-home.js` | 36 |
| `features-remove-multiselect.ts` | `js/enhanced/homeremoval/features-remove-multiselect.js` | 37 |
| `hidden-content-buttons.ts` | `js/enhanced/hiddencontent/hidden-content-buttons.js` | 48 |
| `hidden-content-custom-tab.ts` | `js/enhanced/hiddencontent/hidden-content-custom-tab.js` | 58 |
| `hidden-content-data.ts` | `js/enhanced/hiddencontent/hidden-content-data.js` | 42 |
| `hidden-content-dialogs.ts` | `js/enhanced/hiddencontent/hidden-content-dialogs.js` | 45 |
| `hidden-content-filter.ts` | `js/enhanced/hiddencontent/hidden-content-filter.js` | 47 |
| `hidden-content-init.ts` | `js/enhanced/hiddencontent/hidden-content-init.js` | 49 |
| `hidden-content-page-admin.ts` | `js/enhanced/hiddencontent/hidden-content-page-admin.js` | 53 |
| `hidden-content-page-cards.ts` | `js/enhanced/hiddencontent/hidden-content-page-cards.js` | 54 |
| `hidden-content-page-entry.ts` | `js/enhanced/hiddencontent/hidden-content-page-entry.js` | 50 |
| `hidden-content-page-init.ts` | `js/enhanced/hiddencontent/hidden-content-page-init.js` | 57 |
| `hidden-content-page-nav.ts` | `js/enhanced/hiddencontent/hidden-content-page-nav.js` | 56 |
| `hidden-content-page-render.ts` | `js/enhanced/hiddencontent/hidden-content-page-render.js` | 55 |
| `hidden-content-page-state.ts` | `js/enhanced/hiddencontent/hidden-content-page-state.js` | 51 |
| `hidden-content-page-styles.ts` | `js/enhanced/hiddencontent/hidden-content-page-styles.js` | 52 |
| `hidden-content-panel.ts` | `js/enhanced/hiddencontent/hidden-content-panel.js` | 46 |
| `hidden-content-save.ts` | `js/enhanced/hiddencontent/hidden-content-save.js` | 43 |
| `hidden-content-styles.ts` | `js/enhanced/hiddencontent/hidden-content-styles.js` | 44 |
| `settings/ui-panel-hidden-content.ts` | `js/enhanced/settingspanel/ui-panel-hidden-content.js` | 74 |

## Public API and global slots

`public-api.ts` is the only module another feature may import, and only with `import type` (feature-boundaries rule 1). It holds types only, no runtime code.

- Facades this feature publishes on `window.JellyfinEnhanced`: `hiddenContent`; `homeRemoval` (step C4), which forwards three members of its `features` slot: `buildNativeActionSheetItem` (Media Tags' and arr Search's item menus), `fitRemoveItemToMenu` (arr Search's item menu) and `showNotification` (arr Search's reports when toasts are off).
- `JE.internals` slots it owns (`tests/frontend/architecture/internals-owners.json`): `features`, `hiddenContent`, `hiddenContentPage`, `hiddenContentRuntime`.

## The page's long lists

The page draws only the cards near the screen (`shared/grow-list.ts`) and keeps a drawn card for as long as its entry is unchanged, so typing in the search box and coming back make few new elements. A group's items are drawn when it is opened.

## While the page starts

The list of what is hidden is there a good while before these scripts. Until `hidden-content-init.ts` has gone over the page, the loader takes hidden titles off it
(`bootstrap/loader/early-hiding.ts`): with the class `je-hidden`, by the same ids, rows (also those of Home Screen Sections) and filters as `hidden-content-filter.ts`. A change to what the filter covers belongs in both.
The highlight of a TV goes from a card that is taken off to the one beside it, as it does later (`hide-card.ts`).

## On an open page

`hidden-content-init.ts` follows the administrator's switch and the user's list before anything is drawn. `hidden-content-page-admin.ts` follows the switch for the administrators' view: another user's list leaves the page at once. When Hidden Content itself is switched off, `hidden-content-page-init.ts` empties the page; the one with its own address goes to Home.

## A damaged list

The server leaves a damaged file where it is and answers `damaged: true`, with the entries that can still be read. Those go on hiding, nothing can be changed, and the page, the dialog and a message say so.
**Start anew** (`shared/damaged-list.ts`) is the way out. The early hiding of the loader has no list in that case; the server's own filter covers Jellyfin's lists.
A removal from a home row is refused too, also with Hidden Content off, where there is no page to go to. So `features-remove-home.ts` loads this group and asks there (`offerAnew`), once for all titles of one press, and after a yes the removal is sent again.

## Settings / admin UI

`settings/ui-panel-hidden-content.ts` (the user-settings panel section, shipped as `js/enhanced/settingspanel/ui-panel-hidden-content.js`).

## Tests

```bash
node --test tests/frontend/features/hidden-content/*.test.mjs tests/frontend/bootstrap/bootstrap-panel-resize.test.mjs
```

[`docs/feature-map.json`](../../../../docs/feature-map.json) lists this feature's test folders. `npm test` runs them all.

## Generated files here (do not edit)

None.
