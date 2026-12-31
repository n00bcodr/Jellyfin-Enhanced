# activity

Activity page and coloured activity icons (custom tab).

Owner: Jellyfin Enhanced maintainers. Backend counterpart: `Features/Activity/` (PLAN.md canonical feature list).

## Entry points → shipped files

Sources are relative to this folder; outputs are relative to `Jellyfin.Plugin.JellyfinEnhanced/` and declared in `client/entries/social-pages.json`. Load position is the 1-based index among the scripts in `js/component-scripts.json` (`–` = not in that list; loaded by its page or another script). `tests/frontend/architecture/feature-readme.test.mjs` checks this table against `client/generated-manifest.json`: update it whenever an entry source moves or an output is added.

| source | output | load position |
|---|---|---|
| `activity-custom-tab.ts` | `js/extras/activity-custom-tab.js` | 199 |
| `activity-page.ts` | `js/extras/activity-page.js` | 198 |
| `colored-activity-icons.ts` | `js/extras/colored-activity-icons.js` | 192 |

## Public API and global slots

`public-api.ts` is the only module another feature may import, and only with `import type` (feature-boundaries rule 1). It holds types only, no runtime code.

- Facades this feature publishes on `window.JellyfinEnhanced`: none.
- `JE.internals` slots it owns (`tests/frontend/architecture/internals-owners.json`): none.

## What the browser keeps

The page stays in its tab between two visits (`shared/tab-container.ts`, 30 minutes, dropped on a user change). Coming back shows it at once and reads the feed again; only events that are new are drawn (`shared/keyed-rows.ts`). New rows are made for the screen first, the others as somebody scrolls down to them (`shared/grow-list.ts`).

## Settings / admin UI

None in this folder. Any toggles are in the settings-panel shell (`settings-panel/ui-panel-settings.ts`) until step A5 moves them into per-feature `settings/` sections.

## Tests

```bash
node --test tests/frontend/pages/pages-activity.test.mjs tests/frontend/pages/pages-social-*.test.mjs tests/frontend/pages/pages-plugin-pages-features.test.mjs
```

[`docs/feature-map.json`](../../../../docs/feature-map.json) lists this feature's test folders. `npm test` runs them all.

## Generated files here (do not edit)

None.
