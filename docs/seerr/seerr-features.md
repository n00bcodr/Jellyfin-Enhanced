# Seerr Integration

Search, request, and discover media from Jellyfin using your Seerr instance. Start with [Seerr setup](seerr-settings.md#setup), then check your accounts with [Permission Audit](permission-audit.md).

!!! note "Client and connection requirements"

    These interfaces run in the Jellyfin web client. Server playback automations can also react to native clients. External Seerr links need to be accessible from your device.

??? info "How it works"

    JE proxies API calls through the Jellyfin server, keeping the Seerr API key out of the browser and avoiding browser CORS requirements.

    JE is independent of Seerr. Report integration problems to the [Jellyfin Enhanced project](../faq-support/report-issues.md).

## Features

- [Search and requests](#search-integration), including seasons, 4K, collections, advanced destinations, and quotas.
- [More Info](#more-info), [item-specific recommendations](#item-details), [discovery](#discovery-pages), and the [Recommendations page](#recommendations-page).
- [Issue reporting](#issue-reporting) and the shared [Requests page](#requests-page).
- [Watchlist sync](#watchlist-sync) and [automatic requests](#auto-request-settings).

### Search Integration

Seerr adds movies and series you can request alongside Jellyfin's own search results. Cards show request and availability status; person results are excluded.

![Library matches and Seerr results for a Spider-Man search](../images/seerr/search-results.webp)

#### Requesting

**How to use:**

1. Enter a query in Jellyfin search. **Discover on Seerr** appears alongside library results; Seerr-only mode uses **Seerr Results**.
2. Hover a card on desktop, or use its touch/keyboard controls, to reveal the overview and request actions. Press **Request** for an unrequested title; TV opens season selection. Movie requests open **Request Movie** when advanced options are enabled for your account; otherwise they submit immediately.
3. Open a poster for details. Title links for library matches open Jellyfin, including partially available series. Other results open More Info or Seerr, depending on the admin settings.
4. Scroll the Seerr row sideways to load more results. Use the refresh icon beside its heading to reload the row.

<figure class="je-video">
  <video autoplay loop muted playsinline controls preload="metadata" aria-label="Searching Seerr and filling a movie request dialog">
    <source src="../../images/seerr/search-request.mp4" type="video/mp4">
  </video>
  <figcaption>The demonstration stops before submission.</figcaption>
</figure>

Double-click or double-tap the Seerr icon to switch between three views: mixed results (the default), Seerr results only, and library results only, where the icon changes to your server's custom branding icon (Media branding upload), or the Jellyfin logo when none is set. With the icon focused, ++enter++ or ++space++ does the same. On a TV the icon stands above the search field: press up, then OK. A new search returns to mixed results. You need a linked account.

To narrow results by year, search for `Title (YYYY)`, including the closing parenthesis.

![Seerr-only search with a year in the query](../images/seerr/year-filter.webp)

Admin settings under [**Seerr** → **Search & Requests**](../open-in-jellyfin.md?tab=seerr&card=search-requests); every option and default is in the [full reference](seerr-settings.md#search-and-collection-results).

!!! note "Search exclusions"

    Search exclusion can hide a movie you want in 4K or a series with missing seasons. Use **Request More** on the series detail page or request directly in Seerr. Discovery/recommendation exclusion is a separate setting. [Hidden Content](#hidden-content-on-seerr-results) can also affect which cards you see.

??? info "How it works"

    A library match needs a Jellyfin media ID and available/partially available status, with TV season data also considered.

    The year filter uses a movie's release year or a series' first-air year. Unknown or nonmatching years are excluded. Jellyfin's native results are unaffected.

#### Season selection

Choose which seasons to request when Seerr allows partial TV requests.

**How to use:**

1. Open a TV request to see season selection.
2. Choose requestable seasons or **Select All Seasons**.
    With [Only Allow Requesting One Season at a Time](seerr-settings.md#only-allow-requesting-one-season-at-a-time) on, **Select All Seasons** is removed and each request is limited to one season (needs partial requests enabled in Seerr).
3. Press **Request** to submit your selection.

![Series request dialog for Reacher with Season 3 selected; Seasons 1 and 2 are marked Available](../images/seerr/series-season-request.webp)

!!! note "Seerr controls season selection"

    TV requests depend on Seerr's partial-request and special-episode settings. Without partial requests, the checkboxes are disabled, and submission requests every regular season number returned by Seerr, or the whole series if none are returned.

??? info "How it works"

    **Specials** appear only when enabled upstream and are excluded from **Select All Seasons**. Seasons with zero episodes are hidden. The request dialog refreshes status every ten seconds while retaining your selections.

    If upstream settings cannot be read, JE uses its last successful settings. Without those, it treats partial requests and specials as disabled.

    Library season-presence checks can make deleted seasons requestable again even while Seerr still reports them available. Request eligibility also depends on the selected quality's status and Seerr's authorization.

#### 4K TV Requesting

Request series in 4K when your Seerr setup supports it.

**How to use:**

1. Turn on the admin setting **Enable 4K TV Requests**.
2. Choose **Request in 4K** from a TV request dropdown.
3. In **Request Series - 4K**, choose seasons and submit with **Request in 4K**.

Movie cards also offer **Request in 4K** when **Enable 4K Requests** is on. Choose 4K from the dropdown before opening an advanced movie request dialog.

![Request split button with the Request in 4K choice on a Seerr card](../images/seerr/request-4k-popup.webp)

Admin settings under [**Seerr** → **Search & Requests**](../open-in-jellyfin.md?tab=seerr&card=search-requests); every option and default is in [Seerr settings → Enable 4K TV Requests](seerr-settings.md#enable-4k-tv-requests).

Normal and 4K statuses are separate. These switches expose actions; Seerr still decides whether a request is accepted. See [4K settings](seerr-settings.md#enable-4k-tv-requests).

??? note "Details"

    In More Info, unrequested series can show **Request**, follow-up requests can show **Request More**, and **Request in 4K** can be a dropdown choice or a standalone button when normal requests are unavailable.

    Nobody is offered what Seerr would refuse them: somebody without Seerr's right to request films, series or 4K does not see that button, on cards and series pages either. A right given in Seerr brings the button without a reload, a few minutes after JE asks Seerr about the account again (**User ID Cache TTL**, 30 minutes unless you change it).

#### Series without a TVDB match

You can match a series manually when its TMDB metadata has no TVDB ID.

**How to use:**

1. In the season dialog, select the correct series from the Sonarr search candidates.
2. If needed, enter **TVDB ID**: the numeric ID in the series' thetvdb.com address.
3. Request normally.

??? note "Details"

    When neither upstream metadata nor Seerr's stored media record supplies a match, the season dialog offers Sonarr search candidates. Manual entry also works when candidates cannot be retrieved or Sonarr is not configured in Seerr.

    Series with an existing TVDB match do not show this block. This matching workflow has no separate JE setting.

#### Advanced request options

Choose where and how Seerr downloads a request when your account has access to advanced options.

**How to use:** In the request dialog, choose **Destination Server**, **Quality Profile**, and **Root Folder**. Fill every required choice before submitting.

Admin settings under [**Seerr** → **Search & Requests**](../open-in-jellyfin.md?tab=seerr&card=search-requests); every option and default is in the [full reference](seerr-settings.md#show-advanced-request-options).

??? info "How it works"

    Linked Jellyfin/Seerr administrators and users with `REQUEST_ADVANCED` or `MANAGE_REQUESTS` can use advanced options. Other users' advanced fields are hidden and stripped if sent.

    **Request As** is there for Jellyfin administrators whose linked Seerr account may request for others (`MANAGE_USERS` and `MANAGE_REQUESTS`, or a Seerr administrator). A request is your own unless you choose somebody else, and under **Approve with options** it stays with whoever asked for it unless you choose another person. The list has everybody in Seerr. With more than 1,000 people the first 1,000 are there at once and the others join them when Seerr has sent them; if it does not send them all within 10 seconds, the window says that the list is not complete, and asks again the next time. When a request for somebody else was not taken and its window is opened again, it is still for them, also while Seerr's servers cannot be loaded (the request then goes to Seerr's default server); if Seerr does not have them any more, the window says that the request is in your own name again.

    Servers are sorted alphabetically, and a 4K request lists only 4K servers (a normal request only normal ones), because Seerr ignores a server of the other kind and falls back to its default. JE selects the matching normal/4K default and any supplied profile/folder defaults. Folder labels can include free space. Override rules follow Seerr's own formats (comma-separated genre, keyword and tag ids, pipe-separated languages) and the most specific matching rule wins; only rules of the default normal server count, and when JE cannot judge a title (for example a series whose keywords are unknown) it sends nothing and Seerr decides, as it does for 4K requests. Values you pick in the dialog win.

    Users with any library or parental limit read **Radarr 1**, **Radarr 2** and **Root Folder 1**, **Root Folder 2**, in Seerr's order, instead of the names and paths an administrator gave them; one server alone is **Radarr** or **Sonarr**. Quality profiles and tags keep their names.

#### Request quotas

Quota information helps you see how many requests you have left and when another slot may become available.

**How to use:** Check the quota chip when requesting a title. It shows the movie or series quota for that title. A next-slot estimate can appear while you still have requests left.

![Movie request quota shown above the Request button in the More Info view](../images/seerr/quota.webp)

Admin settings under [**Seerr** → **Search & Requests**](../open-in-jellyfin.md?tab=seerr&card=search-requests); every option and default is in the [full reference](seerr-settings.md#show-advanced-request-options).

??? note "Details"

    Unlimited quotas show no chip. One or two remaining slots show a warning; exhausted quotas show a restricted state.

    A recognized quota-exceeded HTTP 403 opens **Request limit reached** with recovery guidance. Turning quota information off gives simpler errors without changing the upstream limit.

#### Collection requests

Request several movies from a collection in one place.

**How to use:**

1. Open a collection card or a movie's collection membership badge to use **Request Collection**.
2. Choose movies individually or with **Select All Movies**.
3. Press **Request Selected Movies**.

Admin settings under [**Seerr** → **Search & Requests**](../open-in-jellyfin.md?tab=seerr&card=search-requests); every option and default is in [Seerr settings → Search and collection results](seerr-settings.md#search-and-collection-results).

??? note "Details"

    Available movies and entries with normal-quality Pending/Processing media status are disabled. Other entries start checked, including partially available or blocklisted entries whose requests may fail upstream. Requests are sequential and normal quality; feedback reports successful and failed counts. A quota error recognized while quota information is enabled stops the remaining batch. A separate TMDB key supplies fallback collection metadata if Seerr returns no collection.

#### Request Status Indicators

Status labels help you see whether a title is available or a request needs attention. Cards, More Info chips, season rows, and Requests cards summarize related but different Seerr states.

| Status | Meaning |
| --- | --- |
| **Available** | Seerr reports availability. |
| **Partially Available** | Some series content is available; season rows use **Partial**. |
| **Pending Approval** | A request is waiting for approval. |
| **Requested** | A request is in progress without active transfer information. |
| **Processing** | Active download activity on shared cards/season displays. The Requests page filter has the broader meaning described [below](#usage). |
| **Declined** | The request was declined. This is separate from blocklisting the media. |
| **Blocklisted** | Seerr has blocked the media. |
| **Deleted** | Previously tracked media was removed; it can become requestable again. |
| **Not Requested** | No request recorded, used in season/collection displays. |

??? note "Details"

    These are fetched/cached snapshots, not a continuous live feed. Local checks can correct stale availability. An upgrade download can retain **Available** while showing activity. A pending request can coexist with partially available media. Season rows also use **Requested** for Pending/Processing media without active downloads.

    **Request**, **Request Missing**, and **Request More** are actions, not status names. Series controls can include counts of available/requested seasons. More Info displays normal and 4K chips independently. Request actions update their interface; the season request dialog polls, the Requests page can auto-refresh, and More Info has manual refresh. See [cache settings](seerr-settings.md#debug-and-caching) when a state looks stale.

### Item Details

Find more to watch in **Similar** and **Recommended** rows on movie and series detail pages. Season and episode pages show the rows of their series. You can open details and request titles just as you do in search.

![Recommended and Similar rows on a movie detail page](../images/seerr/detail-recommendations.webp)

#### Configure

**How to use:**

1. Turn on either row under [**Seerr** → **Discovery & UI Extras**](../open-in-jellyfin.md?tab=seerr&card=discovery-ui-extras) → **Item Pages Discovery**.
2. Open an eligible movie or series detail page and browse the rows.
3. To request more seasons, press **Request More** beside the season list when it is available. On Jellyfin 12, this list is headed **Series**. This opens season selection.

![Request More action beside a series season list](../images/seerr/request-more.webp)

Admin settings; every option and default is in the [full reference](seerr-settings.md#item-pages-discovery).

!!! note "Requirements"

    The rows need a TMDB-identified movie or series and working Seerr user access.

??? info "How it works"

    JE places the rows after Jellyfin's **More Like This** region. Each row has up to 20 items before filtering, without unlimited additional pages.

    **Request More** appears for requestable additional regular seasons containing episodes. Local season-presence and Seerr status checks can make deleted seasons eligible again.

    JE also adds a Seerr link to the **External Links** row independently of *arr links. It opens More Info when enabled, otherwise Seerr in a new tab; the [detail-link settings](seerr-settings.md#more-info-and-detail-links) control its visibility and icon/text appearance.

### More Info

More Info lets you read about a title, check its availability, and request it without leaving Jellyfin.

![Movie More Info dialog with metadata and external links](../images/seerr/more-info-movie.webp)

**How to use:**

1. Open a result poster or the Seerr detail link.
2. Choose a request action. Where a season availability badge links to Jellyfin, use it to open that library season.
3. Press the refresh icon (**Refresh status**) to update request, status, download data, and seasons.

![Two phone views of Reacher in More Info, showing Request More and season availability badges](../images/seerr/more-info-phone.webp)

Admin settings under [**Seerr** → **Discovery & UI Extras**](../open-in-jellyfin.md?tab=seerr&card=discovery-ui-extras); every option and default is in the [full reference](seerr-settings.md#more-info-and-detail-links).

??? note "Details"

    More Info shows metadata, content rating, overview, requester names/avatars, and normal/4K status. Depending on upstream data, it includes download bars, cast/crew, trailers, keywords, collection membership, external links, and TV seasons with availability badges that link to the library when a Jellyfin season ID is resolved.

    Movies list their cinema, digital, and physical release dates, each for your streaming country (your Seerr region when followed, else your Elsewhere region, else the server default) and otherwise for the US. Hover over a date to see its type and country. Festival premieres are left out. **Read More** under **Studios** lists the rest when there are more than three.

    It does not continuously poll. It shows up to 20 cast entries, 20 keywords, and six trailers. **View on SIMKL** is available when an IMDb ID exists, with no separate switch.

    On TV layouts, a TV app cannot open another site, so the IMDb, TMDB, TheTVDB, Rotten Tomatoes, Trakt, Letterboxd and SIMKL links and rating badges open a QR code to scan with a phone instead. Links to other pages are shown as text. YouTube trailers play in More Info with Previous/Next controls and a remembered Auto next preference (on by default, per user on that device). The player is YouTube's privacy-enhanced embed (`www.youtube-nocookie.com`) in a sandboxed frame: the browser contacts it only when you open a trailer, and no YouTube script runs in Jellyfin's page. (Trailer thumbnails come from `img.youtube.com` when More Info opens, on every layout.) Any other trailer is listed as unavailable.

    On other layouts a trailer opens its own page in a new window; one that is not a valid web link is listed as unavailable.

    On a title protected by Spoiler Guard, More Info and result cards follow your [Spoiler Guard settings](../spoiler-guard/spoiler-guard-features.md#what-spoiler-guard-protects), wherever you open them from. External links in More Info, such as **View on Seerr**, lead to the unprotected pages on those sites.

    The modal's **Streaming** section is independent of poster icons. With TMDB configured, it shows up to six unique subscription providers using your per-user Elsewhere region, then the server region (US by default). If the selected region is absent from supplied data, it tries US and then the first supplied region. See [provider settings](seerr-settings.md#streaming-providers).

#### Spoiler Guard before library arrival

Protect a title from spoilers before it arrives in your library. This is a **per-user** choice.

**How to use:** Press **Enable Spoiler Guard** in More Info. The button becomes **Spoiler Guard (pending)**, or **Spoiler Guard: On** if the title is already in your library, and More Info reloads with the protected details. You can disable it again from there. A movie protected through a collection shows **Spoiler Guard: On** without a way to change it here; change it on the collection.

Related admin settings ([Spoiler Guard reference](../spoiler-guard/spoiler-guard-settings.md)):

| Setting | Default | What it does |
| --- | --- | --- |
| **Enable Spoiler Guard** | Off | Enables protection and the More Info toggle. |
| **Auto-enable Spoiler Guard on Seerr request** | Off | Arms successful JE requests for their requester, within the configured content-type scope. Manual arming does not require this switch. |

!!! note "Requires Spoiler Guard"

    A server admin must enable Spoiler Guard. Your choice is stored with your pending protected titles.

#### Hidden Content on Seerr results

Hide a title for your Jellyfin account, even before it reaches your library.

**How to use:** Use **Hide** on an enabled Seerr card. Use **Unhide** or restore it through Hidden Content. See [Hidden Content](../enhanced/enhanced-features.md#content-management) for management and [its settings](../enhanced/enhanced-settings.md) for personal overrides.

The server master switch is under [**Pages** → **Hidden Content**](../open-in-jellyfin.md?tab=pages&card=hidden-content). The following are admin defaults that users can override, except for the master switch:

| Setting | Default | What it does |
| --- | --- | --- |
| **Enable Hidden Content** | Off | Server master switch; required for the feature. |
| **Show "Hide" button on Seerr search results** | On | Default visibility of Seerr hide buttons. Your personal Hidden Content enablement and hide-button visibility must also be on (both default on). |
| **Filter Search results** | Off | Default removal of hidden titles from search. |
| **Filter Discovery** | On | Default removal from discovery. |
| **Filter Suggestions / recommendations** | On | Default removal from recommendation rows. |
| **Filter Requests page** | On | Default removal from the Requests page. |

??? note "Details"

    These personal defaults also apply in new user configuration. Hiding a title and filtering it out of a particular surface are separate choices.

### Discovery Pages

Find related movies and series beyond your library on Jellyfin genre, studio/network, tag, person, and collection pages. You can request them from the same cards used elsewhere in Seerr integration.

**How to use:**

1. Enable the relevant discovery switch below.
2. Open the corresponding page from your library.
3. Where both media types are available, choose **All**, **Movies**, or **Series**. Choose the order with the sort button beside them: **Popular**, **Top rated**, **Most votes**, **Newest**, or **Oldest**.
4. To narrow the list further, press **Filters** (the filter icon) and set what you want. See [Filters, sort and roles](#filters-sort-and-roles).

![More from the genre "Crime" section with All, Movie and Series filters, below the library's Crime results](../images/seerr/discovery-genre.webp)

#### Available Discovery Types

Admin settings under [**Seerr** → **Discovery & UI Extras**](../open-in-jellyfin.md?tab=seerr&card=discovery-ui-extras) → **"More" Discovery**; every option and default is in the [full reference](seerr-settings.md#more-discovery).

Network/studio pages can combine movies and series. Studio-produced series come from TMDB and require the separate TMDB key; those cards initially show status only for series already in the library, so open a card for fuller status. Some networks have no matching movie-company feed. Seerr-backed genre, keyword, and person discovery do not require a separate TMDB key.

![More from Pixar section with All, Movie and Series filters, below the studio's library results](../images/seerr/discovery-network.webp)

Open a person page to find more titles featuring that actor or crew member.

![Person filmography with additional Seerr titles](../images/seerr/discovery-person.webp)

Tag discovery prefers an exact TMDB keyword match, otherwise the first keyword result. No match gives no discovery results; a non-exact match can represent a different keyword. Arbitrary Jellyfin tags do not automatically define TMDB catalogs.

![Tag results with related Seerr keyword discovery](../images/seerr/discovery-tag.webp)

Collection details show **Missing from** followed by the collection name and availability counts. Fully available movies are excluded and remaining parts are sorted by release date. This is a fixed set without the general discovery filter/sort controls. Use its cards to request missing movies. Collection parts remain subject to shared exclusions, Hidden Content, and [parental filtering](#parental-ratings).

![Missing from Harry Potter Collection section with seven requestable movies](../images/seerr/discovery-collection.webp)

#### Filters, sort and roles

The section's header holds its title, then one row: what the list shows, the **All** / **Movies** / **Series** tabs, the **Filters** button and the sort button, which names the current order. The sort button opens a menu with the current order ticked. **Most votes** puts the titles with the most TMDB votes first.

**Filters** opens a menu of groups. Each group's row says what is set in it; open a group to set it. A change takes effect at once and the menu stays open until you close it, so you can set several. While the new list loads, the old one stays on screen, dimmed, and a loading circle appears if it takes a moment.

| Filter | What you set |
| --- | --- |
| **Released** | A range: a year (`2015`), a month (`2015-06`) or a day (`2015-06-30`), for either end or both. |
| **Score** | A range of TMDB user scores, from 0 to 10, with one decimal at most. |
| **Votes** | A range for the number of TMDB user votes. |
| **Runtime** | A range in whole minutes. |
| **Genres** | Titles in all of the genres ticked, or in any of them (chosen under the list). On a genre page, that genre is always applied (its row says **Included by this page**), and the others ticked are added to it as all of them or any of them. |
| **Without genres** | Titles in none of the genres ticked (a genre page's own genre is not offered). Seerr can't leave genres out, so the titles it returns are narrowed in the browser by the genres each one has. |
| **Original language** | Titles originally in any of the languages ticked. |
| **Without language** | Titles originally in none of the languages ticked, narrowed in the browser like **Without genres**. |
| **Content rating** | Titles with any of the ratings ticked, from the ratings used in the admin's **Default Region** (US ratings where TMDB has none for it). |
| **Streaming services** | Titles on any of the services ticked, or on all of them (chosen under the list), in the admin's **Default Region**. |
| **Keywords** / **Without keywords** | Search TMDB keywords; titles must have all of the ones ticked under **Keywords** (or any of them, chosen under the list) and none of the ones under **Without keywords**. On a tag page, its keyword is already applied and the others are added to it as all of them. |
| **Role** | Person pages only: titles where the person did any of the roles ticked, **Acting** or a crew department such as **Directing** or **Writing**. |

What is set shows on a line under the header, each with a button to remove it (several of a list say their rule between them: **and** for all of them, **or** for any of them), and **Clear filters** removes them all. If nothing matches, the section says so and offers **Clear filters**.

**Saved filters**, the menu's first group, keeps sets of filters under a name: type a name and press **Save** to keep what is set now (the type, the sort, every filter and how each list matches), and choose a saved set to apply it at once, on any discovery page or the Recommendations page (each page takes the filters it offers). Each says what it sets under its name. The bin beside one deletes it, and **Undo** saves it again. They are your own, kept on the server, so they follow you to every device; you can keep up to 30.

The tabs, the sort and the filters are kept in the page's address, after a second `#` at its end (for example `#/details?id=…&serverId=…#jeType=movies&jeScore=7..&jeSort=vote_average.desc`, with `&jeAny=keywords` where keywords are matched by any of them), so reloading the page, coming **Back** to it or opening a copied link shows the same list. Jellyfin's own part of the address stays as it is, so it keeps the page as it was when a dialog or **More Info** closes. A link with the same pairs in the address's query (`#/details?id=…&jeType=movies`) works too. A change replaces the address rather than adding a step to **Back**. A page opened without them starts with no filters, on **All** and **Popular**.

On list pages (genre, studio/network and tag), Seerr applies the filters to its feeds. A person page already has the person's titles, so it filters them in the browser and offers only **Role**, **Released**, **Score**, **Votes**, **Genres**, **Without genres**, **Original language** and **Without language**. There, a title with no date is outside every period, and one with no score or votes is under every minimum.

On a person page, each card says what the person did in that title, on a line under its name: the part played (**as** the character) and the jobs held, each on its own line when the person did both. A line that does not fit the card drops whole parts or jobs from its end and says how many it left out (`Director, Writer +1`); hover the card for all of them. With **Role** set to a crew department, the jobs come first and the jobs in that department lead.

!!! note "Spoiler Guard"

    For a title protected by [Spoiler Guard](../spoiler-guard/spoiler-guard-features.md#what-spoiler-guard-protects), the part played is left out when titles or descriptions are hidden, and a hidden score or vote count still sorts the title under **Top rated** and **Most votes** without being shown. The **Score** and **Votes** filters treat a hidden score or vote count as missing.

Admin settings under [**Seerr** → **Discovery & UI Extras**](../open-in-jellyfin.md?tab=seerr&card=discovery-ui-extras) → **Filters in the "More" sections** ([full reference](seerr-settings.md#discovery-filters)) turn each filter off for everyone. All are on by default.

#### Configure

Discovery and recommendation cards share these admin filters under **Item Pages Discovery**; every option and default is in [Seerr settings → Item Pages Discovery](seerr-settings.md#item-pages-discovery).

These are separate from **Exclude search items already in library**. Availability still depends on matching metadata, configured services, and linked user access.

#### Features

??? info "How it works"

    Sort scope varies: Recommendations categories sort the entire upstream catalog, and a studio or network page merges its movies and series into that one order. Trending, and the upcoming categories while no filter is set, only sort each fetched page. Person credits are deduplicated and shown in chunks of 40.

    Discovery is added to these Jellyfin routes:

    | Page | Route |
    | --- | --- |
    | Studio/network | `#/list?studioId=<Jellyfin studio ID>` |
    | Genre | `#/list?genreId=<Jellyfin genre ID>` |
    | Tag | `#/list?type=tag&tag=<encoded tag>` |
    | Person | `#/details?id=<Jellyfin person ID>` |
    | Collection | `#/details?id=<Jellyfin BoxSet ID>` |

### Recommendations page

Browse trending, popular, and upcoming titles in **Seerr Recommendations**. This dedicated discovery page is separate from item-specific **Similar**/**Recommended** rows.

**How to use:**

1. Open the configured Recommendations navigation entry.
2. To narrow the whole page, use **All** / **Movies** / **Series** and **Filters** at the end of its title bar. They work as in the [discovery sections](#filters-sort-and-roles); what is set shows on a line under the bar, and if nothing matches, the page says so and offers **Clear filters**.
3. Select a row heading or tile to open a category. It opens with the page's filters and has the same controls, plus its sort; filters changed there are the page's too.
4. Scroll for further pages, and use the category's own back arrow to return.

![Movie genre, TV genre and studio tiles on the Seerr Recommendations page](../images/seerr/recommendations-tiles.webp)

Admin settings under [**Pages** → **Seerr Recommendations Page**](../open-in-jellyfin.md?tab=pages&card=seerr-recommendations-page); every option and default is in the [full navigation reference](seerr-settings.md#seerr-recommendations-page).

!!! note "Addresses"

    On the Home tab, the filters are in the page's address, and an open category has an address of its own with its filters and its sort, for example `#/home?tab=2&jeTab=recommendations#jeCategory=trending&jeType=movies` (`&jeCategory=trending` in the query works too). **Back** and **Forward** move between the tab and its categories, and a reload or a copied link opens the same view. Home's address names the tab only when it was opened from a link that does (`?tab=2&jeTab=recommendations`): reached by clicking it, the tab leaves Home's address as it is, so a reload opens Home on its first tab, and the Recommendations tab has its filters when you go back to it. On the page of its own (`#/recommendations`) the filters are in its address, but a category is not; with Plugin Pages, neither is.

    **Movies** or **Series** leaves out the other kind's rows and tiles. **Trending** takes no filters from Seerr, so its titles are kept by what each one says of itself: its category offers only **Released**, **Score**, **Votes**, **Genres**, **Without genres**, **Original language** and **Without language**, and it shows nothing while a filter it can't check is set. With filters set, the upcoming rows are asked for titles from today on.

??? info "How it works"

    The built-in page URL is `/web/index.html#/recommendations`; preserve your web/base path.

    The landing page previews are **Trending**, **Popular Movies**, **Popular TV Shows**, **Upcoming Movies**, and **Upcoming TV Shows**. It also has **Movie Genres**, **TV Show Genres**, **Studios**, and **Networks** tiles.

    Landing rows are page-one previews; only category views load further pages. Search and Recommendations insert results after their initial fetches complete. Studio and network logos are bundled, so they show with or without a TMDB key and fall back to the styled name if one fails to load; studio-produced TV requires the separate TMDB key.

### Seamless Scrolling

JE loads results ahead to reduce gaps as you scroll, while keeping their feed order. This works in search rows, paged discovery sections, and Recommendations categories.

**How to use:** Scroll horizontally in search or down a category to load more. If loading pauses, press the circular-arrow button to continue or **Try again** after a failed load.

<figure class="je-video">
  <video autoplay loop muted playsinline controls preload="metadata" aria-label="More discovery results load as the page scrolls">
    <source src="../../images/seerr/discovery-scroll.mp4" type="video/mp4">
  </video>
  <figcaption>More genre results appear as you scroll.</figcaption>
</figure>

There is no separate setting. Active search/discovery/page settings and their exclusions determine the feed.

??? info "How it works"

    Recommendations landing previews and item-detail rows do not gain unlimited paging.

    - The client shows cards ahead and prefetches further pages; posters load as cards approach the screen.
    - Empty filtered pages advance automatically. After 40 consecutive empty pages, loading pauses with a circular-arrow button. Press it to continue from the same position. Other stalled-buffer pauses can also occur.
    - Failed loads retry with backoff, then offer **Try again**.
    - Upstream pagination limits apply, including TMDB's 500-page cap. Filtering, pauses, and failures can still produce gaps or fewer results.

### Parental Ratings

JE applies your Jellyfin parental policy to protected Seerr browsing and request paths. You do not need a separate JE switch.

**How to use:** Configure the user's parental policy in Jellyfin.

**Ignore library tags when browsing Seerr**

A requester tag such as `JE Arr Tag: 42-alice` can restrict Alice's library to her approved movies.
TMDB keywords do not identify requesters. If this is Alice's only allowed tag, JE can hide every Seerr result.

In **Seerr → Search & Requests → Ignore matching allowed tags for Seerr**, enter one .NET regular expression per line.
For example, these patterns match numeric requester tags and internal library tags.

```regex
^JE Arr Tag: \d+-.+$
^library:(movies|series)-\d+$
```

Choose **Apply**. JE ignores case, trims spaces around each line, and skips blank lines. Use `^` and `$` to match the entire tag.
If any line is invalid, JE identifies the line and keeps the previous configuration.
Clear the field and choose **Apply** to use every allowed tag again.

The patterns apply to every viewer across all of JE's Seerr and TMDB parental checks: searches, discovery, title details, manual requests, and the TMDB lookups behind them.
If Alice also has the allowed tag `family`, JE still requires that keyword.
If all her allowed tags match a pattern, JE requires no keyword. A broad pattern such as `.*` removes that requirement for everyone.
Blocked tags, rating limits, unrated rules, and Jellyfin library access still apply.

??? info "How it works"

    These rules apply the current user's parental rating, movie/series unrated policy, and blocked/allowed tags. They filter search, discovery, recommendations, person credits/known-for entries, collection parts, request lists, watchlist responses, and issues. They also gate protected title details, seasons, Sonarr title lookups, requests, additions to the watchlist, and TMDB helper access.

    Users without a maximum rating, movie/series block-unrated preference, or blocked/allowed tags need no additional parental metadata lookups.

    - Titles for adults only are never shown under a maximum rating. Seerr does not say this about a series, so JE asks TMDB with the **TMDB API Key**, also when the series was opened from Seerr first. Without a key, or while TMDB does not answer (asked again after five minutes), a series is judged by its rating alone.
    - A title's rating is picked the way Jellyfin's TMDB metadata picks it for library items: the server's metadata country (US when none is configured), else the US rating, and for a series else the first one listed. It is scored with Jellyfin's rating table for the server's country, so a US-only R film is refused for a child limited to 12 on a German server, as it would be in the library. More Info can display another region's rating through your Elsewhere preference without changing enforcement.
    - Successfully fetched titles with no usable rating follow the user's unrated policy for that media type. Failed/unresolved lookups remain hidden until verified. Search/discovery can re-fetch once delayed lookups finish.
    - Resolved ratings/keywords are cached server-wide for 24 hours; failed lookups retry after five minutes. With a TMDB key, certification lookups use TMDB; otherwise JE uses Seerr title details.
    - Blocked tags match TMDB keywords and genre names. Allowed tags form an allow-list against keywords only; blocked tags win. Matches compare the full value, ignoring case: `Sci-Fi` matches `sci-fi`, but not `sci fi`. Community keyword coverage can be incomplete.
    - The Downloads and History sections of the Requests page follow the same rules; a title that cannot be checked is hidden.
    - Collection cards remain visible without a rating; their movies are filtered when opened.

!!! note "Server automation boundary"

    Automatic movie/season requests go directly to Seerr. They follow the watcher's parental limit and the **Blocked Users** list, but no other request check of JE. Scheduled watchlist matching is not limited to each user's library access. Review [automation limits](#auto-request-settings) and [watchlist access limits](#retention-and-access-limits) before relying on parental filtering for them.

### Issue Reporting

Report video, audio, subtitle, or other media problems to Seerr without leaving an eligible Jellyfin detail page. The modal also shows existing reports and comments grouped by type, and you can comment on them. Administrators can also close and reopen them.

#### How to Report

**How to use:**

1. Open a movie, series, regular season, or episode detail page and press the report icon (**Report issue**).
2. Select **Issue Type**. Optionally enter **Description (Optional)**.
3. For TV, use **Season**/**Episode** as appropriate. Selectors use local library entries; season/episode pages attempt to preselect and lock the corresponding fields.
4. Press **Submit Issue**.

<figure class="je-video">
  <video autoplay loop muted playsinline controls preload="metadata" aria-label="Opening and filling a Seerr issue report without submitting it">
    <source src="../../images/seerr/issue-modal-flow.mp4" type="video/mp4">
  </video>
  <figcaption>The demonstration fills an episode report and cancels before submission.</figcaption>
</figure>

#### How to Comment, Close or Reopen

1. Open the report modal and find the report under the existing issues.
2. Type in **Add a comment…** under it and press **Comment**.
3. Administrators also get **Close Issue**, which reads **Close with Comment** once you have typed something. A resolved issue offers **Reopen Issue** or **Reopen with Comment**.

Seerr lists the issues of all titles together, so the modal looks through the newest 250 for this title's. When there are more, it says that not all of them were checked. The number on the report icon comes from the newest 50 open issues and ends in **+** when there may be more.

The comment box shows only where Seerr accepts a comment: on your own report if you can create issues, or on any report if you can manage issues. Closing and reopening are further limited to Jellyfin administrators.

Admin settings under [**Seerr** → **Discovery & UI Extras**](../open-in-jellyfin.md?tab=seerr&card=discovery-ui-extras); every option and default is in the [full reference](seerr-settings.md#show-report-issue-button).

!!! note "Reporting requirements"

    You need a linked account and permission to create issues. Viewing reports needs viewing permission, and commenting needs both. Only administrators close or reopen issues.

#### Issue Types

Choose **Video**, **Audio**, **Subtitles**, or **Other** in **Issue Type**.

??? info "How it works"

    Specials (season zero) and other item types are excluded. The item needs TMDB identification. Movies and series use their own TMDB ID. Season and episode pages always use the parent series' TMDB ID, because Seerr tracks TV media only by series, and send the selected season and episode numbers with the report. Submission also needs a Seerr media record (`mediaInfo.id`). Ordinary users need `CREATE_ISSUES` or `MANAGE_ISSUES`; reads need `VIEW_ISSUES` or `MANAGE_ISSUES`. Linked Jellyfin/Seerr administrators bypass those local permission checks.

    Missing linkage can fail submission while the button remains visible. If Seerr is inactive at initialization, the reporter is not added; if availability fails later, an eligible identified item can show a disabled reporting button. Missing identification can also make reporting unavailable.

    Existing-report and indicator fetches each inspect at most 50 global issue entries, filtered locally by title, so older matching reports can be absent. The modal has no delete control. The open issue count on the report button updates when the page is next loaded.

## Requests Page

The shared Requests page combines Seerr requests and optional issues with *arr downloads/history. This page is the guide to its Seerr parts; see [*arr features](../arr/arr-features.md) for download progress, search, import outcomes, and history. Spoiler Guard's **Hide air date** setting also hides dates here for protected titles.

![Requests page with status filters and request cards](../images/arr/requests-overview.webp)

### Setup

Enable the shared page to browse requests in Jellyfin.

**How to use:**

1. Open **Dashboard** → **Plugins** → **Jellyfin Enhanced** → [**Pages**](../open-in-jellyfin.md?tab=pages) → [**Requests Page**](../open-in-jellyfin.md?tab=pages&card=requests-page).
2. Turn on **Enable Requests Page**.
3. The change saves on its own.

Every option and default: [Seerr settings → Requests Page Management](seerr-settings.md#enable-requests-page).

These are admin settings under [**Pages**](../open-in-jellyfin.md?tab=pages&card=requests-page), not **Seerr**. See [Requests Page Management](seerr-settings.md#requests-page-management) for navigation choices, manual Custom Tabs HTML, and download/history visibility settings.

!!! note "Connection requirements"

    Seerr requests need enabled/configured Seerr and linked accounts. Only the download sections need *arr configuration.

??? note "Details"

    Native Home tabs and built-in navigation need no companion plugin. Plugin Pages 3.0 or newer applies integration on save. Older versions need a restart after first enabling it; failed live registration also needs a restart.

### Polling Settings

Auto-refresh keeps the page updated while you browse.

Admin settings under [**Pages** → **Requests Page**](../open-in-jellyfin.md?tab=pages&card=requests-page); every option and default is in [Seerr settings → Auto-Refresh Settings](seerr-settings.md#auto-refresh-settings).

??? info "How it works"

    Polling stops when you leave the standalone page or switch away from its native Home or Custom Tabs tab. With Plugin Pages, it can continue after navigation until you reload or close the browser page. Hidden browser tabs are skipped. An issue-read HTTP 403 suppresses repeated issue polling while the permission-denied state persists. Updates refresh sections in place; cached upstream state can still be stale.

### Pending count badge

With **Show Pending Count on the Requests Tab** on, people who can approve requests see how many are waiting as a number on the Requests tab (and on its header link, or inside the header's More menu with a dot on More when the header is full). **Colour the Requests Tab While Requests Are Waiting** also tints the tab. It disappears at zero. See [Seerr settings](seerr-settings.md#show-downloads-section) for who sees it.

### Request updates badge

With **Show Request Updates on the Requests Tab** on, people see how many of their own requests changed since they last opened the Requests page, in the same places as the pending count. Opening the page clears it across open tabs. Page visits are only recorded while the setting is on, so after turning it off and on again the first number can include changes from in between.

- Approved, declined and available count. A request that was approved and then arrived counts once. For a show, available means every requested season is in.
- Downloading, partly available, failed and deleted do not count, nor does anything the user did themselves, such as an auto-approved request.
- People who see the pending count keep that number, also while it is zero.
- The first time the badge runs for a user it only records where their requests stand, so old requests are not counted.
- It covers the 100 most recently changed requests of that user, leaves out what a rating limit or Hidden Content hides, and keeps its last number while Seerr cannot be reached.
- Users can turn it off for themselves with **Show Request Updates** under **UI Settings** in the Enhanced panel. **Colour the Requests Tab While There Are Updates** also tints the tab.

### Usage

#### Access Requests Page

Open the page to check your requests.

**How to use:** Open **Requests** in the configured navigation or Requests Home tab.

??? note "Details"

    The built-in URL is `/web/index.html#/downloads`; preserve your actual web/base path. Navigation placement depends on the selected integration, layout, and viewport. See [page navigation](seerr-settings.md#enable-requests-page).

#### Request browsing and management

Browse your requests by status and remove requests you no longer want. If you have management permission, you can also approve or decline pending requests.

**How to use:**

1. Choose **All**, **Pending Approval**, **Processing**, **Coming Soon**, or **Available**.
2. Use the pagination arrows to browse more cards.
3. Follow a card's link to Seerr or an available Jellyfin item.
4. If authorized, press **Approve** or **Decline** on a pending request.
5. Press **Remove request** (the bin icon) and confirm to delete a request from Seerr. The media itself is not deleted.

![Requests section on a phone with status filter tabs and request status badges](../images/arr/request-statuses.webp)

??? info "How it works"

    Page size adjusts to the viewport and fits whole card rows. There is no Declined filter tab; declined cards can appear in **All**. The Downloads search control does not search requests or issues.

    Linked ordinary users see their own requests. Linked Jellyfin administrators and Seerr accounts with `ADMIN`, `REQUEST_VIEW`, or `MANAGE_REQUESTS` can see all requests. Request cards show requester information and status. Authorized Jellyfin/Seerr administrators and `MANAGE_REQUESTS` users can press **Approve** or **Decline** on pending requests. Controls follow the raw pending request status even if some media is already available.

    **Remove request** shows on your own requests in any status (pending, approved or completed), and on every request for Jellyfin administrators and Seerr `ADMIN`/`MANAGE_REQUESTS` users. JE checks who made the request and deletes it with the Seerr API key, so a requester can also remove an approved request, which Seerr alone only allows managers to do. Only the request record is deleted; files, Radarr/Sonarr entries and Seerr's availability stay as they are. To remove requests automatically once watched, see [Auto Request Removal](#auto-request-removal).

    **Coming Soon** uses future movie release or TV air dates and displays countdowns. A movie that is out digitally or on disc, or was shown on TV, in any country is not coming soon, also when your own country gets it later. One with no such date stays there until 180 days after its cinema date (up to two years while such a release is still announced): the one in [your release country](../elsewhere/elsewhere-settings.md#release-dates), else in the US, else the movie's first release anywhere. The limits are there because many films never get a home release date on TMDB, and because the new edition of an old film is not its release. With a Sonarr instance connected, a show's next episode uses Sonarr's air time, shown on your own calendar day. Otherwise, and for shows Sonarr has nothing monitored still to air for, it uses TMDB's air date. **Processing** excludes Coming Soon and orphaned requests; the client additionally excludes **Partially Available** entries. Processing/Coming Soon read at most 500 upstream requests before local pagination.

    **Orphaned** means an eligible approved/processing request is older than ten minutes from creation and every relevant configured, enabled *arr instance successfully reports no matching title. Missing instances or failed checks do not establish orphaning. Orphaned cards remain in **All** and are excluded from **Processing**/**Coming Soon**.

If your account has no visible requests, the section shows **No requests found**. Download progress, completion/import status, and paginated history use the same page. Their separate visibility/privacy controls are in [Requests settings](seerr-settings.md#show-downloads-section); see [*arr features](../arr/arr-features.md) for their behavior.

![Phone view with No active downloads, No requests found, and Could not load issues](../images/arr/requests-viewer-empty.webp)

### Issues on the Requests page

Browse Seerr issues in Jellyfin when your account has viewing permission. Your parental policy also filters the results.

**How to use:**

1. Choose **Open** or **Resolved** and use pagination to browse.
2. Press an issue's eye button to open the report modal.
3. Click its card to open the Jellyfin item when a library ID exists.

Admin setting under [**Pages** → **Requests Page**](../open-in-jellyfin.md?tab=pages&card=requests-page); every option and default is in [Seerr settings → Show Seerr Issues Section](seerr-settings.md#show-seerr-issues-section).

??? note "Details"

    Ordinary linked users need `VIEW_ISSUES` or `MANAGE_ISSUES`; linked Jellyfin/Seerr administrators bypass the local viewing check. Users without viewing permission cannot load issue data; the section shows **Could not load issues**, with a **No permission to view issues** toast for an HTTP 403 response. The modal lets you read existing reports/comments, [comment on them](#how-to-comment-close-or-reopen) (administrators can also close and reopen them) or submit another report when authorized.

### Watchlist Sync

JE adds items between your Seerr and Jellyfin watchlists. You can sync in either direction; removing an item from one watchlist does not remove it from the other.

**How to use:**

1. Enable the desired direction under [**Seerr** → **Watchlist**](../open-in-jellyfin.md?tab=seerr&card=watchlist) and save.
2. Adjust or run its task under **Dashboard** → **Scheduled Tasks**.
3. Requested media is added when library items arrive or change, from the moment the option is on.

Admin settings ([full reference](seerr-settings.md#add-requested-media-to-watchlist)):

![Watchlist synchronization and recently added scan settings](../images/admin/watchlist.webp)

Every option and default: [Seerr settings → Watchlist settings](seerr-settings.md#add-requested-media-to-watchlist).

??? info "How it works"

    Jellyfin watchlisting sets the user's `Likes` value, displayed as a watchlist by the [KefinTweaks plugin](https://github.com/ranaldsgift/KefinTweaks).

#### Seerr → Jellyfin

Bring Seerr watchlist entries into Jellyfin once they match items in the Jellyfin library.

**How to use:** Enable **Seerr to Jellyfin: add Seerr watchlist items to Jellyfin**. **Sync Watchlist from Seerr to Jellyfin** runs daily at 03:00 by default.

Requests are included only when **Requested media goes on the requester's watchlist** is also on. The event monitor is separate from this scheduled sync.

??? info "How it works"

    Incoming sync tries configured URLs until a user-list fetch succeeds, reads each user's whole watchlist, and examines up to 500 requests. The event monitor uses the first configured URL that gives its request list. When a title arrives in the library, it reads the whole list, so the request can be years old; this lasts for a day after it arrived, in case its TMDB ID is found only later. When a title that is already there is edited or refreshed, only the newest 1000 requests count. A request older than those counts only while Seerr itself does not have the title yet, in either quality, and has neither completed nor declined the request: Jellyfin takes a title that was moved, renamed or added again for a new one, and Seerr knows better. An account that may not see a new title yet, because its age rating or a tag is still missing, gets it at the next save of the title after it may, for the same day, as long as Jellyfin is not restarted and the file is not replaced. So when Seerr finds a new title before Jellyfin has its TMDB ID, such an old request does not bring it to the watchlist. An old request does not bring back a movie its requester has already watched either. Apart from that, both exclude blocked users and do not check watched status before setting `Likes`. When the library holds a title more than once, the scheduled sync uses a copy the user can open.

    When a title that was deleted comes back, Jellyfin gives each person back what they had on it (watched, play count, date, rating, favorite, position) once it has read the title in. The title goes on the watchlist after that, usually within seconds and also when Jellyfin is restarted in between, and everything the person had stays. It can take up to 13 minutes from a refresh of the title when another copy of it was deleted, because what the person had on that copy stays aside for as long as 90 days, and about an hour when a metadata source fails each time. A title that is on the watchlist already does not wait. One that a person takes off their watchlist meanwhile is not put back. In Jellyfin the watchlist and the personal rating are one number, so a title somebody rated below 6.5 keeps its rating and is not put on their watchlist. A rating of exactly 1 is also what Jellyfin saves for a title that was taken off the watchlist: it is kept only when the person's own review here gives half a star.

#### Jellyfin → Seerr

Bring Jellyfin movie and series watchlist entries into Seerr.

**How to use:** Enable **Jellyfin to Seerr: add Jellyfin watchlist items to Seerr**. **Sync Watchlist from Jellyfin to Seerr** runs daily at 03:30 by default.

??? info "How it works"

    It uses the first configured URL whose user list loads, linked accounts, and TMDB-identified movie/series watchlist items. It skips entries already on Seerr's watchlist and excludes blocked users. It never removes anything; see Watchlist Removal Sync below.

#### Watchlist Removal Sync

Copy removals between the two watchlists. Adding and removing are separate choices.

**How to use:** Pick an option under **Removing items**: **Jellyfin decides** (default) removes an item from Seerr when it leaves the Jellyfin watchlist; **Seerr decides** does the opposite; **Both stay in sync** copies a removal in either direction; **Never** copies none. **Sync Watchlist Removals between Jellyfin and Seerr** runs daily at 04:00 by default, after the two add syncs.

Watching an item counts as a removal, because KefinTweaks drops watched items from the Jellyfin watchlist. Turn on at least one adding option too; with none on, the removal sync does nothing.

??? info "How it works"

    After each pass the plugin remembers, per user, the items that were on both watchlists. An item from that list that is now missing from one side was removed there; an item on only one side that was never on both is a pending addition and is never deleted. The first run only records what is on both lists. This task uses only the first configured URL, because what it remembers belongs to that Seerr, and to the person's account there: one that was deleted and made again starts as a first run. Before a title is taken off the Jellyfin watchlist, Seerr's list is read a second time. If Seerr or a user's list cannot be read, that user is skipped. The same goes for a list with fewer titles than Seerr says it has, which stays so as long as a title without a TMDB id is on a Plex watchlist that Seerr shows; the Jellyfin Enhanced log says for whom. Items missing from the Jellyfin library are not treated as removals. The add syncs skip an item that was removed on the side whose removals are followed, so they do not put it back.

#### Retention and access limits

Re-addition prevention remembers processed items for a limited time.

??? note "Details"

    Processed-item memory is stored in `processed-watchlist-items.json` using processing timestamps, not removal dates. Incoming sync cleans expired entries when prevention is enabled. After expiry, a still-eligible item can be added again; watched items are not exempt from incoming addition. Scheduled library matching is not scoped to the user's library access, so review this automation separately from protected UI parental filtering.

### Icon States

The Seerr search icon shows whether your connection and account link are working. An active icon does not itself grant request permission.

| Icon | State | Meaning |
| :---: | --- | --- |
| <img alt="Active Seerr connection" src="https://cdn.jsdelivr.net/gh/selfhst/icons/svg/seerr.svg" style="width:30px;height:50px;filter:drop-shadow(2px 2px 6px #000);" /> | Active | Connected and linked. Tooltip: **Seerr is active** followed by **Double-click to show only Seerr results**. In Seerr-only mode: **Showing Seerr results only**, **Double-click to show only library results**. |
| <img alt="Library results only" src="https://cdn.jsdelivr.net/gh/selfhst/icons/svg/jellyfin.svg" style="width:30px;height:50px;filter:drop-shadow(2px 2px 6px #3b82f6);" /> | Library only | Seerr results are hidden. Tooltip: **Showing library results only**, **Double-click to show all results**. |
| <img alt="Seerr user not found" src="https://cdn.jsdelivr.net/gh/selfhst/icons/svg/seerr.svg" style="width:30px;height:50px;filter:hue-rotate(125deg) brightness(100%);" /> | Unlinked | Hue-shifted icon; tooltip **User not found on Seerr**. Check import/linkage and **Blocked Users**. |
| <img alt="Inactive Seerr connection" src="https://cdn.jsdelivr.net/gh/selfhst/icons/svg/seerr.svg" style="width:30px;height:50px;filter:grayscale(1);opacity:.8;" /> | Inactive | Grayscale icon; tooltip **Seerr is not connected.** Check integration and server connectivity. |

## Troubleshooting

### Connection Issues

Check the connection when the Seerr icon is inactive or links fail to open.

**How to use:**

1. Verify **Enable Seerr integration**, URLs, and API key. Press **Test** in [connection setup](seerr-settings.md#step-3-configure-plugin).
2. If API calls work but external Seerr links fail, configure [URL Mappings](#url-mappings). Use an internal URL for API calls and a public mapping for browser links.
3. For **User not found on Seerr**, check Seerr's Jellyfin connection, the stored Jellyfin user ID, and JE's **Blocked Users** selection. Use [user import](seerr-settings.md#step-4-configure-user-import-optional) and [Permission Audit](permission-audit.md).

??? info "How it works"

    Use the Jellyfin server/container's network context: a loopback address refers to that environment, not your browser's device. A public URL that requires an interactive proxy login may return HTML instead of API JSON.

    Logs distinguish non-JSON, authentication, and Cloudflare failures and can include `status`, `Content-Type`, and `cf-ray` diagnostics. Container host names such as `host.docker.internal`/`host.containers.internal` can use allowed host mappings; literal link-local/metadata destinations remain blocked by the URL guard.

    Identical usernames do not establish linkage. An upstream outage can also prevent user resolution.

### Search Not Working

Check search settings and filters when results are missing or slow.

**How to use:**

1. Check the icon's active tooltip, **Show Seerr Results in Search**, and the current query.
2. Remove a trailing year filter to compare results.
3. For slow results, check server-to-Seerr connectivity, upstream response time, and server logs/browser console.

??? note "Details"

    Library exclusion, Hidden Content, blocklisting, and parental policies can reduce the row. A loading/retry/continuation control can indicate filtered or failed pages, rather than an empty upstream catalog. Search waits for initial data. See [Seamless Scrolling](#seamless-scrolling) and [Debug and caching](seerr-settings.md#debug-and-caching).

### Request Issues

Check account access and Seerr setup when a request fails or its status looks stale.

**How to use:**

1. Check the linked account's media/quality-specific permissions, quota, Seerr Sonarr/Radarr configuration, and current request status.
2. Fill required advanced choices and any TVDB match.
3. For stale status, refresh the relevant page or dialog and inspect Seerr's queue.
4. To help Seerr discover newly added library media, use [Recently Added Sync to Seerr](seerr-settings.md#recently-added-sync-to-seerr).

??? note "Details"

    [Permission Audit](permission-audit.md) checks selected permission gaps, but does not validate quotas or every request-specific permission.

    Saving a changed Seerr, TMDB, Sonarr or Radarr connection, Shoko setting, Seerr cache setting or Seerr user import setting clears the Seerr server caches; other browser caches can persist. Triggering the recently-added scan does not finish a download/import or guarantee an immediate update.

### TMDB API Issues

Ordinary Seerr search uses Seerr's TMDB access. Automatic movie requests, studio-produced series, and provider displays also need JE's shared **TMDB API Key**.

**How to use:** Test the key beside its input, then check server connectivity and logs. See [installation troubleshooting](../installation/troubleshooting.md) for network and proxy problems.

## Advanced Configuration

### URL Mappings

Map the Jellyfin server address used by your client to a browser-accessible Seerr address. These mappings affect displayed links; proxy calls continue to use **Seerr URL(s) (One per line)**.

**How to use:**

1. Open [**Seerr** → **Seerr Connection Setup**](../open-in-jellyfin.md?tab=seerr&card=seerr-connection-setup) → **Advanced URL Mappings**.
2. Enter one `jellyfin_url|seerr_url` pair per line.
3. Press **Validate Mappings**, then save.

Admin setting:

| Setting | Default | What it does |
| --- | --- | --- |
| **Seerr URL Mappings** | Empty | Selects a browser-facing Seerr URL from the client server address. |

??? note "Details"

    ```text
    https://jellyfin.example.com|https://seerr.example.com
    http://192.168.1.10:8096|http://192.168.1.10:5055
    https://example.com/jellyfin|https://example.com/seerr
    ```

    Matching uses `ApiClient.serverAddress()` or the browser origin, ignores case and trailing slashes, requires equality rather than a prefix, and takes the first matching line. Without a match, external links use the first configured Seerr URL, which may differ from the URL that successfully answered a proxy request. See [connection settings](seerr-settings.md#step-3-configure-plugin).

### Auto-Request Settings

Server automations can request the next season or collection movie based on playback events. They use the playback user's linked Seerr account and Seerr's request authorization, without injected web controls.

**How to use:**

1. Enable the desired feature under [**Seerr** → **Auto Season Requests**](../open-in-jellyfin.md?tab=seerr&card=auto-season-requests) or **Auto Movie Requests**.
2. Playback counts from the moment the option is saved.

!!! warning "Review automation access"

    These are server-wide settings without personal opt-out switches. Automatic movie/season requests follow the watcher's parental limit, and nothing is requested for a user on the **Blocked Users** list. Review the accounts and permissions used for these automations separately.

??? note "Details"

    Automatic movie/season services send requests directly to Seerr, as the watcher's user at the address that gets the request. With several Seerr addresses, the next one gets the request only when it could not be sent to the one before: a request that Seerr refused or never answered is not made a second time.

    Requested-media watchlist monitoring follows its switch at once, without a restart. It excludes blocked users too.

#### Auto Season Request

Request the next numeric season as you approach the end of the current one.

**How to use:** Enable the automation and choose the remaining-episode threshold below. In a ten-episode season with threshold 2, episode 8 meets the threshold.

Admin settings ([full reference](seerr-settings.md#auto-season-requests)):

![Automatic season and movie request configuration](../images/admin/automatic-requests.webp)

Every option and default: [Seerr settings → Auto Season Requests](seerr-settings.md#auto-season-requests).

??? info "How it works"

    Remaining episodes are the upstream season total minus the current episode number, clamped to zero. Seasons numbered by year (2025, 2026) count like any other, also when a year is left out. Specials are not followed by a season, so watching them requests nothing.

    Start detection requires playback at most two minutes in and below 5%; stop detection requires completion or at least 90%. The series needs a TMDB ID; counts are read through Seerr without a separate TMDB key. The next season must contain episodes, and Seerr must not already have it in regular quality: requested, pending, processing, partly or fully available, blocklisted, or deleted and already downloading again. A season whose latest request was declined is not asked for again; one that arrived and was deleted since is. Recent season requests are deduplicated across users for about an hour.

#### Auto Movie Request

Request the next collection movie when you play a movie from that collection.

Admin trigger settings; every option and default is in the [complete trigger and destination reference](seerr-settings.md#auto-movie-requests).

??? info "How it works"

    JE considers the entry immediately after the watched movie in Seerr's returned collection parts. It does not locally sort that array or search farther ahead if that next entry is already available/pending/processing or skipped by release checking. A deleted entry is requested again, unless it is downloading already.

    User/movie checks are throttled to about once per hour. When TMDB or Seerr gives no answer (also about the age rating, for a user with a parental limit), the check is made again after 30 seconds, 2 minutes and 10 minutes while the movie plays. **Original** copies Seerr request settings rather than the watched file's quality. Unusable original settings and an empty **Custom** configuration fall back to **Default**. The default **Use default instead of 4K fallback** behavior also falls back when original settings were 4K.

    Seerr tracks 4K and non-4K copies separately. A movie you have only in 4K is still requested in non-4K unless **Skip movies already in 4K** is on.

#### Auto Request Removal

Delete a request from Seerr once the person who asked for it has watched it.

**How to use:** Open [**Seerr** → **Auto Request Removal**](../open-in-jellyfin.md?tab=seerr&card=auto-request-removal) and enable **Remove Watched Requests**. The **Remove watched requests from Seerr** scheduled task does the removal once a day: a request goes on the first run after its requester has watched it.

!!! warning "Destructive: use with caution"

    A deleted request cannot be restored, and its history is gone from Seerr. If request quotas are enabled in Seerr, removing a request also gives that quota back to the user, because Seerr counts quota from the requests that still exist. The same applies to the **Remove request** button on the Requests page.

Admin settings; every option and default is in the [full reference](seerr-settings.md#auto-request-removal).

??? info "How it works"

    Only the request record is deleted. The media stays available in Seerr and in the Jellyfin library, and nothing is removed from Radarr/Sonarr. Pending, declined and failed requests are never removed.

    Only the requester's own viewing counts. A movie counts once any library version is watched. A series request counts once every requested season is available in Seerr (for the request's quality, 4K or not), is present in the library, and every episode of it is watched. Specials that were requested count as a season too.

    Each request is judged on its own. When several people asked for the same title, every request is removed only after the person who made it has watched it, and removing one never touches the others. A series can have separate requests for different seasons, and each one is checked against its own seasons.

    The task reads the whole Seerr request list before deleting anything, from the first configured URL that gives all of it, and stops without changes if none does. Requests from users on the **Blocked Users** list are skipped. Deletes use the Seerr API key, so no Seerr permission is needed from the requester.
