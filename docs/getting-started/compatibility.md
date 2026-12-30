# Compatibility

JE supports Jellyfin Server 12.x. You'll get the web features in clients that load your server's web interface. Native apps can use some server features too.

## Jellyfin versions

Install JE from the plugin catalog, then restart Jellyfin (see [installation](../installation/installation.md)). The release file is `Jellyfin.Plugin.JellyfinEnhanced_12.0.0.zip` (.NET 10).

Jellyfin 12's Modern Layout adds a **Jellyfin Enhanced** entry to the avatar menu but has [navigation limits](#modern-and-legacy-layouts).

!!! note "Older Jellyfin servers"

    | Server | Last JE release | Build file |
    | --- | --- | --- |
    | Jellyfin 10.11.x | 12.19 | `Jellyfin.Plugin.JellyfinEnhanced_10.11.0.zip` |
    | Jellyfin 10.10 | 10.11.1.0 | See the release assets |

    These releases get no new features or fixes. The catalog keeps offering them to those servers.

??? info "Build and API details"

    Script loading and branding use built-in request-time middleware. The authenticated, administrator-only `/JellyfinEnhanced/host-compat` diagnostic reports whether the server is supported and whether the plugin file changed after Jellyfin loaded it.

## Support policy

New features and fixes are built and tested for Jellyfin 12.x. If you're on 10.11, plan your move to Jellyfin 12: 10.11 runs on .NET 9, which no longer gets security updates from Microsoft after November 10, 2026.

Jellyfin 13 isn't supported yet. It's expected to change server interfaces JE is built against, and Jellyfin still loads older plugin builds, so features could fail or return the wrong items without an error. On Jellyfin 13, the admin page shows **This Jellyfin version is not supported yet** and the startup log reports `UNSUPPORTED JELLYFIN VERSION`. Stay on Jellyfin 12.x until a JE release lists Jellyfin 13 support. See [troubleshooting](../installation/troubleshooting.md#unsupported-jellyfin-version).

## Clients and playback

For the panel, tags, and browser playback tools, open the web interface served by your Jellyfin server. Check the table below if you prefer an app or a separate player.

| Client | What to expect |
| --- | --- |
| Jellyfin web served by your server | The injected panel, page navigation, tags, search integration, and browser playback tools are available when their settings and requirements are met. |
| Official Android and iOS apps using the embedded web interface | Web enhancements can run when the app loads the server's injected web page. Playback tools need browser playback. |
| The browser of a smart TV, and LG's Jellyfin app | The same web enhancements, on LG TVs from 2016 on and Samsung TVs from 2017 on. See [older browsers and smart TVs](#older-browsers-and-smart-tvs). |
| Jellyfin Desktop and other desktop web wrappers | Web enhancements depend on loading the server's web interface. With Jellyfin Desktop's built-in mpv player, player shortcuts and bookmarks work through Jellyfin's own player controls (frame stepping and Subtitle Sync excepted); JE's other browser playback tools aren't available in an external or native player. |
| Android TV, Roku, Swiftfin, and other native clients | JE's injected panel, pages, buttons, and shortcuts aren't added to their native interface. Enabled server features can still affect their Jellyfin requests, images, and saved user data. |
| Independently hosted web clients | Connecting to a JE server alone doesn't add JE's web enhancements to a separately hosted client. |

Browser playback tools include the pause screen, subtitle styling, long-press speed changes, automatic skipping, and picture-in-picture. What you can use also depends on your browser's playback capabilities.

![Enhanced movie details in a phone browser: the top of the page and further down](../images/enhanced/phone-detail.webp)

??? note "Playback limits"

    JE's browser playback tools (the ones listed above) control a browser video element, which external and native players don't provide. Player shortcuts and bookmarks are the exception for Jellyfin Desktop's built-in mpv player: they work through Jellyfin's own player controls instead. Independently hosted web clients don't automatically pass through JE's injection middleware; connecting to a JE server alone doesn't install JE's client scripts in a separately served web shell.

    Auto-skip seeks a browser video element. Progressive transcoding can limit seeking. In a SyncPlay group a skip moves everybody.

### Older browsers and smart TVs

JE's web interface features need **Chromium 38 or newer**. A browser older than Chromium 80 can't read JE's normal scripts, so your server sends it a copy written for older browsers. There's nothing to turn on, and other browsers get the same files as before.

| TV | Its browser | What to expect |
| --- | --- | --- |
| LG webOS 6 (2021), Samsung Tizen 5.5 and 6.0 (2020 and 2021) | Chromium 69 to 79 | As in a current browser, apart from small visual differences. |
| LG webOS 5 (2020), Samsung Tizen 5.0 (2019) | Chromium 63 to 68 | The same. |
| LG webOS 4 (2018 and 2019), Samsung Tizen 4 (2018) | Chromium 53 to 56 | Works. Some boxes are arranged more simply. |
| LG webOS 3 (2016 and 2017), Samsung Tizen 3 (2017) | Chromium 38 to 47 | Works, with a slow start and simpler looks. Bookmarks, Calendar and JE's other pages don't open if the separate Plugin Pages plugin delivers them. |

This was tested with these versions of Chromium on a computer, not on the TVs themselves. The TV has to load the web interface **from your server**, as its own browser and LG's Jellyfin app do. An app that brings its own copy of the web interface, such as most Jellyfin apps for Samsung TVs, doesn't load JE's scripts at any version; [server features](#what-works-for-native-clients) still apply there. JE's admin pages need Chromium 80 or newer. TVs from before 2016 aren't supported.

### What works for native clients

Native apps can benefit from JE's server features even though they don't show its panel or buttons. Set your personal policies in the web interface first.

| Server feature | What can work in native clients |
| --- | --- |
| Automatic requests | Season and movie requests triggered by qualifying playback activity, plus server-side watchlist monitoring when enabled. |
| Native Poster Tags | Personalized supported artwork for identified native clients when admin **Enable Native Poster Tags** and personal **Show Tags in Native Clients** are on. |
| Hidden Content | Filtering on supported item, search, **More Like This**, movie **Suggestions**, and Home-row responses when the server feature and your applicable filters are on. |
| Spoiler Guard | Filtering of supported images and Jellyfin metadata. |
| Saved Jellyfin data | Watched status and configured MDBList community/critic rating synchronization. Watchlist synchronization also stores Jellyfin data. |

??? note "Native-client limits"

    Image caching can delay Native Poster Tag changes. A native app's locally cached Hidden Content results may also need refreshing.

    JE's Reviews panel is additionally suppressed by injected web code. Server protection doesn't promise review suppression in a separate client. Displaying a synchronized watchlist requires a suitable client interface.

    These effects don't guarantee that every native screen uses a filtered endpoint. The [tag guide](../enhanced/tags.md), [Hidden Content guide](../enhanced/enhanced-features.md#content-management), [Spoiler Guard guide](../spoiler-guard/spoiler-guard-features.md), and [Seerr guide](../seerr/seerr-features.md) describe the switches and limits.

## Modern and Legacy layouts

Your layout changes where you'll find JE's settings and pages. Native Home tabs work on Jellyfin 12's Modern and Legacy layouts.

| Layout | How to reach JE |
| --- | --- |
| Jellyfin 12 Modern Layout, desktop | Open your avatar menu's **Jellyfin Enhanced** entry for personal settings. Use Home tabs for pages, or JE's header shortcut tray if a native tab button is hidden. |
| Jellyfin 12 Modern Layout, mobile | Use sidebar links, including Plugin Pages links. |

!!! note "Modern Layout has no desktop sidebar links"

    Its header and drawer differ from the Legacy layout. Sidebar links are only visible on mobile. JE adds header shortcut-tray links when Modern Layout hides native Home tab buttons.

See [page placement](pages-and-tabs.md#choose-a-placement) to choose navigation that suits your layout.

??? info "How native links stay usable"

    Generated links carry a stable `jeTab` identity as well as the current numeric `tab` index. This lets them recover when other tabs change position.

## Companion plugins

Companion plugins add optional navigation and playback tools. You don't need File Transformation for normal JE script loading or branding.

1. Install and activate the companion for the feature you want, along with its prerequisites.
2. Check **Overview → Optional Dependencies** for detection status.
3. If **Plugin detection issue** appears, use **Retry**. A failed probe isn't proof that a plugin is missing.

| Companion | Used for | Without it |
| --- | --- | --- |
| File Transformation | Prerequisites of other web modifications, including page/tab companions shown by JE's dependency dashboard | Normal JE script loading and branding still work. |
| Plugin Pages | The **Use Plugin Pages** variants under [**Pages**](../open-in-jellyfin.md?tab=pages) | Its registered navigation entries aren't available. JE's standalone implementations for Bookmarks, Hidden Content, Requests, Calendar, and Recommendations can provide navigation when their other placement settings permit it; Activity and Catch Up need a tab or Plugin Pages. |
| Custom Tabs | The **Use Custom Tabs** variants under [**Pages**](../open-in-jellyfin.md?tab=pages) | It can't create the Home containers those options expect. Custom Tabs mode can suppress JE's standalone sidebar links, so turn it off and select a native Home tab or another available placement. |
| Intro Skipper or TheIntroDB | Timestamp source and admin dependency check for **Auto-Skip** | Auto-skip controls are unavailable in the admin UI when both plugins are known to be absent. |
| In-Player Episode Preview | **Open Episode Preview** player shortcut | JE can't open the companion's preview interface. |
| KefinTweaks | Watchlist interface for Seerr/Jellyfin watchlist features | Server-side watchlist data and monitoring don't provide a built-in JE watchlist browser. KefinTweaks is detected as a web modification, rather than a normal server plugin. |

??? info "How script loading and auto-skip work"

    Either plugin is enough. Intro Skipper is also detected as SkipIntro. The playback engine reads Jellyfin Media Segments and needs valid intro/outro boundaries.

    JE doesn't automatically switch to an on-disk rewrite when File Transformation is absent. The hidden configuration flag `DisableScriptInjectionMiddleware` defaults to `false`. Setting it to `true` explicitly selects legacy startup injection into `WebPath/index.html`, which needs write access there. This is separate from File Transformation detection. Normal injection and branding need writable JE configuration/data storage, not a writable web directory. Startup may still clean an old JE script tag from `index.html`.

## External services by feature

Connect only the services your chosen features need. The table shows where to set each one up.

1. Open the admin page and enter credentials and instance settings in the relevant tab.
2. Use addresses reachable from the Jellyfin server for API calls. Set browser-facing URL mappings separately.
3. Click **Apply**. Open pages follow by themselves.

!!! tip "Addresses inside containers"

    In a container, `localhost` means that container.

| Feature | Requires | Where to configure |
| --- | --- | --- |
| Seerr search, requests, issues, and discovery | Enabled Seerr integration, reachable Seerr URL and API key; a linked, unblocked user with the relevant Seerr permissions | [**Seerr → Seerr Connection Setup**](../open-in-jellyfin.md?tab=seerr&card=seerr-connection-setup) and **Users**; [Seerr settings](../seerr/seerr-settings.md) and [permission audit](../seerr/permission-audit.md) |
| Automatic season requests | Configured Seerr and the automatic request switches, eligible playback, and permitted linked users | [**Seerr → Auto Season Requests**](../open-in-jellyfin.md?tab=seerr&card=auto-season-requests); [Seerr features](../seerr/seerr-features.md) |
| Automatic movie requests | Configured Seerr plus **TMDB API Key** for movie discovery, eligible playback, and permitted linked users | [**Seerr → Seerr Connection Setup**](../open-in-jellyfin.md?tab=seerr&card=seerr-connection-setup) and **Auto Movie Requests** |
| Requests page | **Enable Requests Page**; Seerr for requests/issues, enabled Sonarr/Radarr instances with API keys for downloads/history | [**Pages → Requests Page**](../open-in-jellyfin.md?tab=pages&card=requests-page), **Seerr**, and **\*arr**; [*arr settings](../arr/arr-settings.md) |
| Calendar | **Enable Calendar Page** and at least one configured source: enabled Sonarr/Radarr instance with API key, or Shoko URL and API key | [**Pages → Calendar Page**](../open-in-jellyfin.md?tab=pages&card=calendar-page) and [**\*arr → Sonarr / Radarr / Shoko**](../open-in-jellyfin.md?tab=arr&card=sonarr); [*arr features](../arr/arr-features.md) |
| Sonarr/Radarr item links and tag synchronization | Enabled instances with **URL** and **API Key**. Item links also need a Jellyfin administrator account and **Enable \*arr Links on Detail Pages**. Sync needs **Enable Tags Sync** and its scheduled task. | [**\*arr → Sonarr / Radarr**](../open-in-jellyfin.md?tab=arr&card=sonarr), **\*arr UI Links**, and **Tags Sync** |
| Sonarr/Radarr Search and Manage in the item menu | A Jellyfin administrator account, **Enable Search in the item menu** (and **Enable Manage (monitor and add)** for Manage), and an enabled, uniquely named instance with **URL** and **API Key** that answers without an HTTP redirect | [**\*arr → Search & Manage**](../open-in-jellyfin.md?tab=arr&card=search-manage); [*arr features](../arr/arr-features.md#search-and-manage) |
| Bazarr link | A Jellyfin administrator account, one **Bazarr URL**, and **Enable \*arr Links on Detail Pages**; optional **Bazarr URL Mappings**. No API key is needed. | [**\*arr → Bazarr**](../open-in-jellyfin.md?tab=arr&card=bazarr); [*arr settings](../arr/arr-settings.md) |
| Shoko anime Calendar entries | **Shoko URL**, **Shoko API Key**, and selected episode types; Sonarr/Radarr aren't required | [**\*arr → Shoko**](../open-in-jellyfin.md?tab=arr&card=shoko) |
| Recommendations page | **Enable Recommendations Page**, enabled/configured Seerr, and a linked user; studio-produced TV discovery also needs a TMDB key | [**Pages → Seerr Recommendations Page**](../open-in-jellyfin.md?tab=pages&card=seerr-recommendations-page) and **Seerr**; [Seerr features](../seerr/seerr-features.md) |
| Elsewhere streaming providers and TMDB reviews | **TMDB API Key**, the relevant switches, and appropriate TMDB item IDs | [**Elsewhere & Reviews**](../open-in-jellyfin.md?tab=elsewhere&card=tmdb); [Elsewhere & Reviews Settings](../elsewhere/elsewhere-settings.md) |
| MDBList ratings and rating synchronization | **MDBList API Key** and the relevant display/fetch/sync switches; fetching depends on the account's available allowance | [**Display → MDBList Ratings**](../open-in-jellyfin.md?tab=display&card=mdblist-ratings); [MDBList settings](../other/other-settings.md#mdblist-ratings) |
| Standalone Letterboxd links | **Enable Letterboxd Links**; movies need an IMDb ID. No Letterboxd account/API key is configured in JE | [**Extras → External Links**](../open-in-jellyfin.md?tab=extras&card=external-links); [Other settings](../other/other-settings.md) |
| Ordinary poster rating tags | Stored Jellyfin community or critic ratings; no JE TMDB/MDBList key merely to display those values | [**Media Tags**](../open-in-jellyfin.md?jeSection=media-tags) or personal **Media Tags**; [Tags & badges](../enhanced/tags.md) |

??? note "Service and network details"

    **Show synced tags as links** displays existing prefixed tags for viewers independently of service connections, synchronization, and administrator item links.

    Bazarr links open the movies/series overview, rather than a specific item. Letterboxd links for people use a name-derived actor link; JE has no TV-series Letterboxd link. Ordinary poster rating tags display Jellyfin's stored `CommunityRating` or `CriticRating`.

    JE also fetches allow-listed assets through its server-side CDN cache. A fresh installation needs upstream connectivity for uncached assets. The admin **Docs** tab loads this hosted documentation in your browser. Optional **Share Anonymous Usage Statistics** is off by default and is separate from service and asset requests; see [Community Analytics](../advanced/community-analytics.md).
