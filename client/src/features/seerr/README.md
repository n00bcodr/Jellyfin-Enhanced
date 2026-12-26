# seerr

Seerr (Jellyseerr) integration: the API client and UI core (`core/`), item details and more-info modal (`details/`), discovery rows (`discovery/`) and recommendations (`recommendations/`).

Owner: Jellyfin Enhanced maintainers. Backend counterpart: `Features/Seerr/` (PLAN.md canonical feature list).

## Entry points → shipped files

Sources are relative to this folder; outputs are relative to `Jellyfin.Plugin.JellyfinEnhanced/` and declared in `client/entries/seerr-core.json`, `client/entries/seerr-details.json`, `client/entries/discovery-recommendations.json`. Load position is the 1-based index among the scripts in `js/component-scripts.json` (`–` = not in that list; loaded by its page or another script). `tests/frontend/architecture/feature-readme.test.mjs` checks this table against `client/generated-manifest.json`: update it whenever an entry source moves or an output is added.

| source | output | load position |
|---|---|---|
| `core/api-entry.ts` | `js/jellyseerr/api.js` | 101 |
| `core/modal-entry.ts` | `js/jellyseerr/modal.js` | 113 |
| `core/request-manager-entry.ts` | `js/jellyseerr/request-manager.js` | 100 |
| `core/search-entry.ts` | `js/jellyseerr/jellyseerr.js` | 102 |
| `core/status-entry.ts` | `js/jellyseerr/seerr-status.js` | 99 |
| `core/ui/badges-entry.ts` | `js/jellyseerr/ui/ui-badges.js` | 106 |
| `core/ui/buttons-entry.ts` | `js/jellyseerr/ui/ui-buttons.js` | 108 |
| `core/ui/cards-entry.ts` | `js/jellyseerr/ui/ui-cards.js` | 107 |
| `core/ui/icons-entry.ts` | `js/jellyseerr/ui/ui-icons.js` | 103 |
| `core/ui/popover-entry.ts` | `js/jellyseerr/ui/ui-popover.js` | 105 |
| `core/ui/quota-entry.ts` | `js/jellyseerr/ui/ui-quota.js` | 109 |
| `core/ui/request-modals-entry.ts` | `js/jellyseerr/ui/ui-request-modals.js` | 111 |
| `core/ui/results-entry.ts` | `js/jellyseerr/ui/ui-results.js` | 110 |
| `core/ui/season-modal-entry.ts` | `js/jellyseerr/ui/ui-season-modal.js` | 112 |
| `core/ui/styles-entry.ts` | `js/jellyseerr/ui/ui-styles.js` | 104 |
| `details/details-page/item-details-entry.ts` | `js/jellyseerr/item-details.js` | 125 |
| `details/hss-discovery-entry.ts` | `js/jellyseerr/hss-discovery-handler.js` | 124 |
| `details/issues/issue-reporter-entry.ts` | `js/jellyseerr/issue-reporter.js` | 126 |
| `details/moreinfo/actions-entry.ts` | `js/jellyseerr/moreinfo/more-info-modal-actions.js` | 121 |
| `details/moreinfo/actions-tv-entry.ts` | `js/jellyseerr/moreinfo/more-info-modal-actions-tv.js` | 120 |
| `details/moreinfo/badges-entry.ts` | `js/jellyseerr/moreinfo/more-info-modal-badges.js` | 118 |
| `details/moreinfo/data-entry.ts` | `js/jellyseerr/moreinfo/more-info-modal-data.js` | 115 |
| `details/moreinfo/init-entry.ts` | `js/jellyseerr/moreinfo/more-info-modal-init.js` | 122 |
| `details/moreinfo/more-info-entry.ts` | `js/jellyseerr/moreinfo/more-info-entry.js` | 117 |
| `details/moreinfo/render-entry.ts` | `js/jellyseerr/moreinfo/more-info-modal-render.js` | 119 |
| `details/moreinfo/seasons-entry.ts` | `js/jellyseerr/moreinfo/more-info-modal-seasons.js` | 116 |
| `details/moreinfo/styles-entry.ts` | `js/jellyseerr/moreinfo/more-info-modal-styles.js` | 114 |
| `details/scroll/seamless-scroll-entry.ts` | `js/jellyseerr/seamless-scroll.js` | 127 |
| `details/seerr-detail-link-entry.ts` | `js/jellyseerr/seerr-detail-link.js` | 123 |
| `discovery/collection-discovery.ts` | `js/jellyseerr/discovery/collection-discovery.js` | 135 |
| `discovery/discovery-base.ts` | `js/jellyseerr/discovery/discovery-base.js` | 130 |
| `discovery/discovery-entry.ts` | `js/jellyseerr/discovery/discovery-entry.js` | 128 |
| `discovery/discovery-filter-utils.ts` | `js/jellyseerr/discovery/discovery-filter-utils.js` | 129 |
| `discovery/genre-discovery.ts` | `js/jellyseerr/discovery/genre-discovery.js` | 133 |
| `discovery/network-discovery.ts` | `js/jellyseerr/discovery/network-discovery.js` | 131 |
| `discovery/person-discovery.ts` | `js/jellyseerr/discovery/person-discovery.js` | 132 |
| `discovery/tag-discovery.ts` | `js/jellyseerr/discovery/tag-discovery.js` | 134 |
| `recommendations/recommendations-catalog.ts` | `js/jellyseerr/recommendations/recommendations-catalog.js` | 138 |
| `recommendations/recommendations-category.ts` | `js/jellyseerr/recommendations/recommendations-category.js` | 142 |
| `recommendations/recommendations-custom-tab.ts` | `js/jellyseerr/recommendations/recommendations-custom-tab.js` | 144 |
| `recommendations/recommendations-data.ts` | `js/jellyseerr/recommendations/recommendations-data.js` | 139 |
| `recommendations/recommendations-entry.ts` | `js/jellyseerr/recommendations/recommendations-entry.js` | 137 |
| `recommendations/recommendations-init.ts` | `js/jellyseerr/recommendations/recommendations-init.js` | 143 |
| `recommendations/recommendations-page.ts` | `js/jellyseerr/recommendations/recommendations-page.js` | 141 |
| `recommendations/recommendations-render.ts` | `js/jellyseerr/recommendations/recommendations-render.js` | 140 |
| `recommendations/recommendations-styles.ts` | `js/jellyseerr/recommendations/recommendations-styles.js` | 136 |

## Public API and global slots

`public-api.ts` is the only module another feature may import, and only with `import type` (feature-boundaries rule 1). It holds types only, no runtime code.

- Facades this feature publishes on `window.JellyfinEnhanced`: `jellyseerrAPI`, `jellyseerrUI`, `jellyseerrMoreInfo`, `requestManager`, `seamlessScroll`, `discoveryEntry`, `discoveryAddress` (the filters in a page's address, upstream's `discovery-address.js`), `discoveryFilter` and, from `discovery/discovery-filter-utils.ts` before `discoveryFilter` (upstream ships each as a script of its own), the discovery section's parts `discoveryStyles`, `discoveryBusy`, `discoveryMenu`, `discoveryRoles`, `discoverySection` and `discoveryFilters`.
- `JE.internals` slots it owns (`tests/frontend/architecture/internals-owners.json`): `jellyseerrUi`, `moreInfoModal`, `recommendationsPage`.
- Upstream ships its QR encoder for the TV layout's phone links as a script of its own (`js/jellyseerr/moreinfo/more-info-qr.js`, setting `JE.internals.moreInfoModal.qrcode`). Here it is `details/moreinfo/qr-code.ts`, bundled into `more-info-modal-init.js`, which sets the same slot.

## Component groups

The scripts load in groups (`js/component-groups.json`; the rules are in `client/src/bootstrap/loader/group-rules.ts`):

- `seerr` on Seerr's search, details and list pages. It holds what the next two groups build on: the scroll engine with the card batches (`details/scroll/`, `JE.seamlessScroll`), `discovery/discovery-entry.ts` and `details/moreinfo/more-info-entry.ts`.
- `seerr-discovery`, the discovery sections, on the pages they draw on: a genre's, studio's or tag's list page (the loader's rule), a Person's or BoxSet's details page (`discovery-entry.ts`, once it knows the item) and the Recommendations page. `discovery-entry.ts` also keeps the record of earlier navigations (`discovery/navigation-record.ts`), so a section that loads late does not draw on the page being left.
- `seerr-more-info`, the More Info modal, in idle time once a page with `seerr` has settled. A click before that goes to the stand-in `open()` of `more-info-entry.ts`, which loads the modal and then opens it; the latest click wins, and a view change or user switch drops it.
- `recommendations-entry` and `recommendations`: the page's sidebar link, and the page itself once it is opened.

## Settings / admin UI

None in this folder. Any toggles are in the settings-panel shell (`settings-panel/ui-panel-settings.ts`) until step A5 moves them into per-feature `settings/` sections.

## Tests

```bash
node --test tests/frontend/pages/pages-seerr-*.test.mjs tests/frontend/pages/pages-{moreinfo,scroll}.test.mjs tests/frontend/pages/pages-tv-{qr*,trailer*}.test.mjs tests/frontend/pages/pages-{discovery,recommendations}*.test.mjs tests/frontend/requests/*.test.mjs tests/frontend/features/spoiler-guard/features-seerr-spoiler-guard.test.mjs
```

[`docs/feature-map.json`](../../../../docs/feature-map.json) lists this feature's test folders. `npm test` runs them all.

## Generated files here (do not edit)

None.
