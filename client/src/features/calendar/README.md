# calendar

Calendar page (custom tab) of upcoming releases.

Owner: Jellyfin Enhanced maintainers. Backend counterpart: `Features/Calendar/` (PLAN.md canonical feature list).

## Entry points → shipped files

Sources are relative to this folder; outputs are relative to `Jellyfin.Plugin.JellyfinEnhanced/` and declared in `client/entries/calendar.json`. Load position is the 1-based index among the scripts in `js/component-scripts.json` (`–` = not in that list; loaded by its page or another script). `tests/frontend/architecture/feature-readme.test.mjs` checks this table against `client/generated-manifest.json`: update it whenever an entry source moves or an output is added.

| source | output | load position |
|---|---|---|
| `calendar-custom-tab.ts` | `js/arr/calendar/calendar-custom-tab.js` | 191 |
| `calendar-page-actions.ts` | `js/arr/calendar/calendar-page-actions.js` | 187 |
| `calendar-page-data.ts` | `js/arr/calendar/calendar-page-data.js` | 184 |
| `calendar-page-entry.ts` | `js/arr/calendar/calendar-page-entry.js` | 183 |
| `calendar-page-init.ts` | `js/arr/calendar/calendar-page-init.js` | 188 |
| `calendar-page-render-events.ts` | `js/arr/calendar/calendar-page-render-events.js` | 185 |
| `calendar-page-render-views.ts` | `js/arr/calendar/calendar-page-render-views.js` | 186 |
| `calendar-page-styles.ts` | `js/arr/calendar/calendar-page-styles.js` | 182 |

## Public API and global slots

`public-api.ts` is the only module another feature may import, and only with `import type` (feature-boundaries rule 1). It holds types only, no runtime code.

- Facades this feature publishes on `window.JellyfinEnhanced`: none.
- `JE.internals` slots it owns (`tests/frontend/architecture/internals-owners.json`): `calendarLifetime`, `calendarPage`.

## What the browser keeps

- `calendar-months.ts`: whole months (12, up to 30 minutes, for the user who got them); every view and filter is drawn from them. A month older than a minute is read again behind the page, and the months beside the open one are read ahead. After Arr Search added a title or changed what is monitored, or may have (`je-arr-touched`, not for its `write` `auto` and `grab`), every known month is due. For two minutes after that the server says `settling: true` and a month counts as old after some five seconds: Sonarr takes a series before it has read its episodes in. Whoever stays on the page gets another look after 5, 10, 20 … seconds, until the server no longer says so. Only "Try again" (`anew=true`) makes the server ask Sonarr and Radarr anew; otherwise its own answer may be a minute old.
- `calendar-days.ts`: the days of the month, the week and the agenda. Only those on and near the screen are made, the others as somebody scrolls down to them (`shared/grow-list.ts`).
- `shared/patch-html.ts` draws the page: a filter, the answer of now or the watched state changes only the entries it is about, so the others keep their picture and the focus stays.

## Settings / admin UI

None in this folder. Any toggles are in the settings-panel shell (`settings-panel/ui-panel-settings.ts`) until step A5 moves them into per-feature `settings/` sections.

## Tests

```bash
node --test tests/frontend/pages/pages-calendar*.test.mjs
```

[`docs/feature-map.json`](../../../../docs/feature-map.json) lists this feature's test folders. `npm test` runs them all.

## Generated files here (do not edit)

None.
