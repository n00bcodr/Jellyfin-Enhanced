# settings-panel

The settings panel shell: dialog, template, resize, tabs, release notes, shortcuts, language, the `JE.internals.enhancedUi` registry and the generic settings. Feature sections live in their features (`hidden-content/settings/`, `media-tags/settings/`). The Media Tags section's code is a component group of its own (`settings-media-tags`): the panel opens with a placeholder section and `media-tags-section.ts` builds the hub into it when the group has run; `media-tags-settings.ts` wires that section's settings controls.

Owner: Jellyfin Enhanced maintainers. Backend counterpart: none (served by `Features/Settings/`) (PLAN.md canonical feature list).

## Entry points → shipped files

Sources are relative to this folder; outputs are relative to `Jellyfin.Plugin.JellyfinEnhanced/` and declared in `client/entries/settings-panel.json`. Load position is the 1-based index among the scripts in `js/component-scripts.json` (`–` = not in that list; loaded by its page or another script). `tests/frontend/architecture/feature-readme.test.mjs` checks this table against `client/generated-manifest.json`: update it whenever an entry source moves or an output is added.

| source | output | load position |
|---|---|---|
| `ui-entry-points.ts` | `js/enhanced/settingspanel/ui-entry-points.js` | 68 |
| `ui-panel-language.ts` | `js/enhanced/settingspanel/ui-panel-language.js` | 75 |
| `ui-panel-resize.ts` | `js/enhanced/settingspanel/ui-panel-resize.js` | 80 |
| `ui-panel-settings.ts` | `js/enhanced/settingspanel/ui-panel-settings.js` | 72 |
| `ui-panel-shortcut-editor.ts` | `js/enhanced/settingspanel/ui-panel-shortcut-editor.js` | 71 |
| `ui-panel-template.ts` | `js/enhanced/settingspanel/ui-panel-template.js` | 70 |
| `ui-panel.ts` | `js/enhanced/settingspanel/ui-panel.js` | 81 |
| `ui-release-notes.ts` | `js/enhanced/settingspanel/ui-release-notes.js` | 69 |
| `ui-styles.ts` | `js/enhanced/ui-styles.js` | 67 |

## Public API and global slots

`public-api.ts` is the only module another feature may import, and only with `import type` (feature-boundaries rule 1). It holds types only, no runtime code.

- Facades this feature publishes on `window.JellyfinEnhanced`: none.
- `JE.internals` slots it owns (`tests/frontend/architecture/internals-owners.json`): `enhancedUi`.

## Settings / admin UI

None in this folder. Any toggles are in the settings-panel shell (`settings-panel/ui-panel-settings.ts`) until step A5 moves them into per-feature `settings/` sections.

## Tests

```bash
node --test tests/frontend/features/settings-panel/*.test.mjs tests/frontend/bootstrap/bootstrap-{settings-panel,panel-resize,shortcuts}.test.mjs
```

[`docs/feature-map.json`](../../../../docs/feature-map.json) lists this feature's test folders. `npm test` runs them all.

## Generated files here (do not edit)

None.
