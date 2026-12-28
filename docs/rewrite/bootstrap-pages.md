# Loader and standalone pages

Status: typed replacement, published as generated outputs. It is not a claim of real-host parity. See "Not verified".

`js/plugin.js` and the seven `PluginPages/*.html` scripts are generated from strict TypeScript. Do not edit the outputs.

| Source | Output |
| --- | --- |
| `client/src/bootstrap/loader/entry.ts` | `js/plugin.js` (`client/entries/bootstrap-pages.json`) |
| `client/src/pages/<page>-page.ts` and `client/html/bootstrap-pages/<Page>.html` | `PluginPages/<Page>.html` (`client/html-entries/bootstrap-pages.json`) |
| `client/src/host/bootstrap-pages-host.ts` | The only module that reads these window globals |
| `client/src/host/component-groups-host.ts` | The loader's component-group globals (`window.__JE_BUNDLES`, the whole bundle's module list, the module counter, the `window.JE` alias) and the `JE.loader` type. Only the loader imports it, so nothing of it is bundled into the standalone pages |

## Loader

`plugin.js` is one entry, so `createBootstrapClient` and `createConfigLoader` exist once. Nothing else may import them: another entry would get a second copy of the bootstrap promise, prefetched answers and private-key list. `js/contracts/bootstrap.js` stays a lazily loaded script, and only its types are imported.

Behaviour that must not regress:

- Identity is host-derived: user, server, URL, token and an epoch advanced by `je:user-changed`. A response that resolves under a different identity is dropped. Shared promises and prefetched answers are scoped to it.
- With a sign-in saved in the browser, the loader does not wait for the host's own (`stored-session.ts`). It asks for that session's bootstrap, user record, strings and first component groups at once (on Home the groups run after the first posters, `first-view.ts`), with the saved token and only at the address this page came from. Until the host has signed in, none of it reaches `JE` and no module runs. It is used only when the host then has the same user, server, URL and token, and the bootstrap is at most ten seconds old; otherwise it is dropped and asked for again. Of a dropped answer only the downloaded code, which is nobody's, is kept.
- With the same saved sign-in the loader also asks the three questions the host asks one after another before it draws (`ask-ahead.ts`), and hands the host the server's own answers. Only to the same address, the two for the signed-in user with the same token, while that is the one saved in this browser, and once each; only good ones that are JSON, and for ten seconds; then `fetch` and `setTimeout` are the browser's own again. A refused sign-in is therefore always seen by the host itself.
- With nobody signed in (the login page), the loader downloads the validator, the strings in the page's language and the groups that the anonymous `public-config` and the administrator's defaults need, while the user types. That answer has the switches those rules read and what the page draws (`Features/Platform/Services/SignedOutConfig.cs`); a rule that reads another switch at boot needs it named there, which `tests/frontend/bootstrap/bootstrap-signed-out-config.test.mjs` checks. Nothing runs, and the sign-in asks only for the user's own data and for groups that data adds.
- Authority comes from the server's user record for the session (`getCurrentUser()`, or `/Users/{id}` with the saved token), never from a JE response. A missing or non-boolean policy rejects the whole bootstrap, which then uses the per-endpoint fallback.
- The validator global is untrusted until all three parsers exist.
- The boot bundle is fetched at low priority as soon as a configuration says which groups the page needs (`prepareComponents`), before the sign-in where possible. The boot runs exactly those groups; what the address has added since follows once their features have started. A bundle that failed is asked for once more before the files are loaded one by one. Modules run in manifest order in short idle slices. A module that throws is logged, rethrown asynchronously, and does not stop the run.
- Component modules load in groups, on demand (upstream abcaa16d; `docs/advanced/project-structure.md`, "Component groups"). `group-loader.ts` holds what is loaded and runs the batches in the order they were asked for; `group-rules.ts` says when a group is needed (`FEATURE_GROUPS`, `FEATURE_PAGES`); `features.ts` is stage 6 as a table (`FEATURE_INITIALIZERS`); `group-triggers.ts` asks again on navigation, tab, video and user switch, installs the stand-in exports and publishes `JE.loader`; `page-rules.ts` says where each JE page is delivered and `page-opener.ts` opens one that loads on demand (`JE.loader.openPage`, `prefetch`). The page somebody looks at (its address, or its Home tab) is asked for ahead of Jellyfin's pictures and its modules do not wait for idle time; a Home tab's own button and its header link have it asked for when the pointer or the focus reaches them. The boot groups' features start before anything the resolved settings or a changed address add is fetched: Hidden Content and Spoiler Guard never wait on a second download.
- A page with its own address that is delivered standalone (upstream 1764418f) boots only its entry group: the page's CSS and a `*-page-entry.ts` stand-in built on `features/shared/standalone-page.ts`, which adds the sidebar link and intercepts the address until the page has run. A click, a hash change and Back open the page through `JE.loader.openPage`; an address set with `history.pushState`, a direct link and `Emby.Page.show` load it through the page's own rule, and its start-up then shows it. From the press on its link until its code is there, the page's name and blocks stand on the screen over the view that was open (`page-frame.ts`); that view is untouched and back at once when the page cannot be fetched or the user goes elsewhere. A page that could not be fetched says so in a toast, and the next open asks again. At its own address, where Jellyfin's router shows "Page not found", its name and blocks stand instead (`page-wait.ts`); on a first load its name alone does, from the settings on until the features of the start have begun. When Jellyfin does not answer, a sentence says so: the group is asked for at once, then every five seconds, after two minutes every thirty, and not while the browser tab is hidden, and the page opens once Jellyfin answers. Not for a page that is a Home tab or one of Plugin Pages and does not open at its own address.
- A prefetch runs beside the queue of batches, never in it: a batch waits for it only when it needs one of its groups.
- Without a usable groups file every module is `core` and the whole manifest loads as one bundle, as before. A component-script manifest that cannot be read is fatal only when files must be loaded one by one (dev mode, or the whole bundle failed too).
- A session change during component loading resets user-scoped globals, then reloads for the live session. With nobody signed in, nothing is reloaded.

## Standalone pages

Plugin Pages fetches the page and calls `container.append(createContextualFragment(html))`, so the script runs during insertion and `document.currentScript` is valid. `mountPluginPage` must be called synchronously from the entry. It walks back from the script to find its own markup. Ids cannot do this: the three cached view slots keep earlier copies, and `getElementById` returns the first.

jellyfin-web restores a cached view on back navigation without running its script again. Leaving a page therefore suspends the mount and returning resumes it. A mount ends on `viewdestroy`, on the document's own `pagehide` (not at `beforeunload`, which the viewer can cancel), or when its container is found disconnected. `sync()` is the only state transition: active means connected, shown, on the mount's route and not awaiting a new user's data.

### Borrowing unique selectors

Calendar, Downloads and Hidden Content look their container up with `getElementById`, and bookmark modals use the first `.sections.bookmarks`. A mounted page borrows that token. Other holders lose it while the page is active and get it back when it is left, so nothing is deleted. A suspended view holds no token. It therefore misses feature resets, and the mount clears it on `je:user-changed`.

`renderPage()` in Calendar and Hidden Content creates a hidden standalone page with the same id on first use. `view.reclaim()` displaces and empties that duplicate. If it took the render, the page renders again.

### Rules for a new page

- Add a template with the marker and an entry that calls `mountPluginPage`. The entry must not touch globals.
- Set `exclusive` only if the feature looks its container up globally. Passing the container explicitly is better.
- Tie listeners and timers to `view.signal`.
- A `suspend` hook must not stop a poller another surface may own. A custom tab can take over the single Downloads and Activity pollers while the page is being left.

The Calendar click listener is the one deliberate exception to `view.signal`. The feature registers the same function outside Plugin Pages mode, and removing it could remove the feature's registration. Adding it again changes nothing, so there is one listener per page load.

## Validation

```sh
node --test tests/frontend/bootstrap/bootstrap-loader-rewrite.test.mjs tests/frontend/bootstrap/bootstrap-loader-groups.test.mjs tests/frontend/bootstrap/bootstrap-groups.test.mjs tests/frontend/bootstrap/bootstrap-seerr-groups.test.mjs tests/frontend/pages/pages-standalone-entries.test.mjs tests/frontend/pages/pages-plugin-pages.test.mjs tests/frontend/pages/pages-plugin-pages-features.test.mjs
npx playwright test --config tests/browser/playwright.config.cjs plugin-pages-rewrite --project=chromium
```

jsdom does not run scripts from contextual fragments, has no layout, and its `getElementById` is not document-ordered. Ownership claims therefore rest on the Chromium spec, which uses the unmodified path.

## Not verified

The Plugin Pages insertion path comes from that plugin's public source and is exercised in Chromium with a fixture host. These pages have not run on a Jellyfin 12 server with the plugin installed. jellyfin-web's view events, including `viewdestroy` and restore behaviour, are modelled from its source, not observed.
