# *arr Settings

Use **Jellyfin Enhanced** → [**\*arr**](../open-in-jellyfin.md?tab=arr) for connections, item links, item-menu Search and Manage, and tag sync, and **Pages** → [**Calendar Page**](../open-in-jellyfin.md?tab=pages&card=calendar-page) or [**Requests Page**](../open-in-jellyfin.md?tab=pages&card=requests-page) for page controls.

Administrator settings apply server-wide unless marked personal. For workflows, see [*arr features](arr-features.md); for missing links, data, or navigation, see [troubleshooting](troubleshooting-support.md).

## Setup

Connect only the services your chosen features need; the table shows which.

1. Configure your services under **Jellyfin Enhanced** → [**\*arr**](../open-in-jellyfin.md?tab=arr).
2. Choose the features you want to enable.
3. Addresses and keys wait for **Apply**; everything else saves on its own. Pages that are open follow each saved change.

!!! note "Back up your connections"
    Keep a configuration backup before replacing connections.

| Feature | Connection needed |
|---|---|
| Item links | Enabled Sonarr/Radarr instance with URL/key, or a Bazarr URL; administrator account and detail-page metadata prerequisites. |
| Search and Manage | Enabled, named Sonarr/Radarr instance with URL/key; administrator account. |
| Tag sync | Enabled Sonarr/Radarr instance with URL/key and a scheduled-task run. |
| Calendar | Enabled Sonarr/Radarr instance with URL/key, or both Shoko URL and key. |
| Downloads and History | Enabled Sonarr/Radarr instance with URL/key; default non-admin ownership filtering also needs Seerr and account linkage. |

??? info "How API keys are used"
    API keys are stored in Jellyfin's plugin configuration and used for server requests. Administrators can view and edit them in settings. JE's browser features receive Sonarr/Radarr connection details without the API keys.

### CSS Customization

See [tag-link styling](arr-features.md#custom-styling) and [CSS customization](../advanced/css-customization.md) for supported hooks and examples.

## Multi-Instance Configuration

[\*arr > Sonarr](../open-in-jellyfin.md?tab=arr&card=sonarr){ .je-open }

Add one card per Sonarr or Radarr server so you can manage each connection separately.

### Adding an Instance

1. Click **+ Add Sonarr instance** or **+ Add Radarr instance**.
2. Expand the card and enter its name, **URL**, and **API Key**.
3. Optionally add **URL Mappings (optional)**.
4. Click **Test** to check the current **URL** and **API Key**.
5. Click **Apply**.

!!! note "Complete both connection fields"
    An instance needs both **URL** and **API Key**. While one is missing, **Apply** refuses the changes and names the instance: fill it in or remove it. A new card with nothing in it is ignored.

### Instance Fields

Use a distinct name to recognize each server in links and pages. The checkbox beside the collapsed card's name enables or disables the instance.

![Sonarr and Radarr instance configuration](../images/admin/arr.webp)

| Setting | Default | What it does |
|---|---|---|
| Instance name (unlabeled input) | Empty | Optional. Distinct names make sources easier to identify; Search and Manage skips instances that share a name. |
| Summary enable checkbox | On | Includes the instance in service lookups, Search and Manage, Calendar, queue/history, and tag sync. |
| **URL** | Empty | Required with the key to save a card. Server-side API address, including the service base path if needed. |
| **API Key** | Empty | Required with the URL. Get it from the service's **Settings** → **General** → **Security** → **API Key**. |
| **URL Mappings (optional)** | Empty | Maps Jellyfin access addresses to this instance's browser address. |
| **Path Mappings (optional)** | Empty | Maps Jellyfin library folders to this instance's folders when the two see your media under different paths. See [Path Mappings](#path-mappings-per-instance). |

??? info "Instance defaults and connection testing"
    Both instance lists default to empty (`[]`). Saving a blank name substitutes **Sonarr** or **Radarr**. The summary checkbox's accessible label is `Enable <name> instance`.

    **Test** checks unsaved values against `/api/v3/system/status` without saving them. A successful test confirms that the service answered, but does not guarantee that queue, Calendar, or title lookups will work.

### Import from Seerr

Copy Sonarr/Radarr connections from Seerr to save entering them manually. This is a one-time copy, not ongoing synchronization.

!!! note "Seerr key permission"
    The configured Seerr key needs Administrator permission to read service settings.

1. Save an enabled, complete Seerr connection under [**Seerr**](../open-in-jellyfin.md?tab=seerr&card=seerr-connection-setup). It needs **Enable Seerr integration** (default off), **Seerr URL(s) (One per line)** (default empty), and **Seerr API Key** (default empty). See [Seerr settings](../seerr/seerr-settings.md).
2. Under [**Sonarr**](../open-in-jellyfin.md?tab=arr&card=sonarr) or [**Radarr**](../open-in-jellyfin.md?tab=arr&card=radarr), click **Import from Seerr**.
3. Select the instances and review the **Internal** and **External** Jellyfin addresses used for mapping rows.
4. Click **Import Selected**, review the resulting cards, then click **Apply**. **Cancel** closes the picker without importing.

??? info "What the import copies"
    Import uses the first nonempty newline-separated Seerr URL. It copies name, hostname/port/base-path URL, API key, and mapping rows into enabled cards. Exact URL duplicates are marked **already imported** and cannot be selected.

### Disabling an Instance

Disable an instance to skip it while keeping its connection.

1. Uncheck the summary checkbox.
2. Click **Apply**.

??? info "Editing and removing a disabled instance"
    The card body becomes disabled. Re-enable the checkbox to edit it or use **Remove**. Removal asks for confirmation and takes effect only after **Apply**.

### URL Mappings (per-instance)

Use mappings when your browser needs a different service address from the Jellyfin server.

1. Open **URL Mappings (optional)** on the instance.
2. Enter one `jellyfin_url|service_url` pair per line. Put the Jellyfin address on the left and the browser-facing service address on the right.
3. Click **Validate Mappings**, then **Apply**.

For example:

```text
https://jellyfin.example.com/jellyfin|https://sonarr.example.com
http://192.168.1.10:8096|http://sonarr:8989
```

??? info "Mapping rules and validation"
    The left side must match the Jellyfin server address used by the client, including the base path. Matching ignores case and trailing slashes; the first match wins. If nothing matches, the instance's **URL** becomes the browser address. Mappings are independent per instance, with no inherited global mapping.

    The server continues using **URL** for API calls. **Validate Mappings** checks syntax and that both sides differ; it does not test network access or credentials. See [URL mapping usage](arr-features.md#url-mappings).

### Path Mappings (per-instance)

Use path mappings when Jellyfin and Sonarr or Radarr reach the same media under different folders, for example because they run in different containers. [Download progress](arr-features.md#download-progress-on-artwork) uses them to tell two copies of a title apart (HD and 4K libraries), and [import pickup](arr-features.md#import-pickup-and-page-refresh) uses them to find the imported file in Jellyfin.

1. Open the instance card and find **Path Mappings (optional)** under **URL Mappings (optional)**.
2. Enter one `jellyfin_path|arr_path` pair per line: the folder as Jellyfin sees it on the left, the same folder as this instance sees it on the right.
3. Click **Apply**.

For example:

```text
/media/tv|/data/tv
/media/movies|/data/movies
```

??? info "Path mapping rules"
    Each line needs exactly one `|` and a path on both sides. Both paths must be absolute: `/media/tv` or `\media\tv`, `D:\Movies` or `D:/Movies`, or a network share such as `\\nas\tv`. A path may not have `.` or `..` as a folder name (`/media/./tv`, `/media/../tv`) and may not contain a control character such as a tab. Blank lines and spaces around a line are dropped. The card flags a bad line as you type and **Apply** names it; the setting is still saved, and the server ignores that line until it is fixed. Mappings are independent per instance. When Jellyfin and the instance use the same paths, leave the field empty.

## Link Behaviour

[\*arr > \*arr UI Links](../open-in-jellyfin.md?tab=arr&card=arr-ui-links){ .je-open }

Add service links so you can open a title in Sonarr, Radarr, or Bazarr from Jellyfin. These links are for administrators.

1. Turn on **Enable \*arr Links on Detail Pages** and choose icons or text.
2. Open a movie or series.

| Setting | Default | What it does |
|---|---|---|
| **Enable \*arr Links on Detail Pages** | Off | Adds administrator-only Sonarr/Radarr/Bazarr links on Movie/Series detail pages and Sonarr/Radarr icons on request cards. |
| **Show links as text** | Off | Uses text instead of service icons. |
| **Show status badge for single-instance** | Off | Adds status styling for a single Sonarr/Radarr match. Visible badges also require **Show links as text**. |

??? info "Title-matching requirements"
    The detail page must show at least one of Jellyfin's external links, such as TMDB, TheTVDB or IMDb. Sonarr needs the series' TVDB ID; Radarr uses the movie's TMDB ID. Unmatched titles have no Sonarr/Radarr link.

### Single Instance

One matching instance opens directly. Enable **Show status badge for single-instance** and **Show links as text** to see Sonarr episode-file counts or Radarr **Downloaded**/**Missing** badges.

Hover the link for its instance name, status, file size, and root folder when supplied, even with **Show status badge for single-instance** off.

![Single Radarr detail link with a tooltip showing Downloaded status, file size and root folder](../images/arr/single-link.webp)

??? info "Icon mode and missing statistics"
    Icon-mode tooltips retain available details. If Sonarr reports no statistics, the badge reads `0/0` with gray status.

### Multiple Instances (Dropdown)

Multiple matching instances produce a dropdown with names, status dots, counts/download status, and file sizes when supplied. Green means complete, amber means partially downloaded Sonarr episodes, and gray means a matching title with no downloaded files. Instances that do not contain the title are omitted.

![Radarr instance dropdown with status and file size](../images/arr/dropdown.webp)

!!! note "Metadata icons override text links"
    Under [**Extras**](../open-in-jellyfin.md?tab=extras&card=metadata-icons-sidebar-links), **Enable Metadata Icons (Druidblack)** defaults off. Turning it on forces **Show links as text** off. It is a server setting, not a personal service-link override.

## Search & Manage

[\*arr > Search & Manage](../open-in-jellyfin.md?tab=arr&card=search-manage){ .je-open }

Add Sonarr and Radarr actions to the item menu of movies, series, seasons, and episodes. Only administrators see them, and the server refuses them for anyone else.

1. Configure an enabled, named Sonarr or Radarr instance under [**Sonarr**](../open-in-jellyfin.md?tab=arr&card=sonarr) or [**Radarr**](../open-in-jellyfin.md?tab=arr&card=radarr).
2. Turn on **Enable Search in the item menu**, and **Enable Manage (monitor and add)** if you want it.

| Setting | Default | What it does |
|---|---|---|
| **Enable Search in the item menu** | Off | Adds **Search in Sonarr/Radarr** (automatic search) and **Interactive Search** (pick a release yourself) to the item menu. |
| **Enable Manage (monitor and add)** | Off | Also adds **Manage in Sonarr/Radarr**: turn monitoring on or off, add a movie or series an instance doesn't have yet, start a search, and follow its downloads. Available once **Enable Search in the item menu** is on. |
| **Show download progress on artwork** | On | Draws a ring with the download's progress over the artwork of titles in a Sonarr or Radarr queue, on cards and details pages. Administrators only. Available once **Enable Search in the item menu** is on. |
| **Pick up Sonarr/Radarr imports right away and refresh open pages** | On | When Sonarr or Radarr imports a file for a movie or series already in Jellyfin, Jellyfin adds it at once instead of waiting for a library scan, and an open details page refreshes in place. Brand-new movies and series still wait for the library scan, and so do imports into a folder Jellyfin doesn't track on its own, such as a movie in a mixed-content library. Add [Path Mappings](#path-mappings-per-instance) when Jellyfin and the instance see your media under different folders. The pickup runs on the server for everyone who can see the library, with or without an administrator signed in; only the download ring and the open-page refresh are administrator-only. Available once **Enable Search in the item menu** is on. |
| **Poll Interval (seconds)** | 30 | Sets how often the ring and import pickup check Sonarr and Radarr; see "How often JE asks Sonarr and Radarr" under [Download progress and import pickup](arr-features.md#download-progress-and-import-pickup). The same setting as **Poll Interval (seconds)** under [Requests Page Settings](#requests-page-settings), shown here while either switch above is on, so you can change it with the Requests page or its auto-refresh off. Form range 30–300 seconds. |
| **Wait for a finished file (seconds)** | 3 | Under **Pickup timing**, shown while import pickup is on. An imported file is picked up once it has stopped changing for this long. Range 0–60 seconds. |
| **Wait for metadata (minutes)** | 10 | Under **Pickup timing**. How long pickup waits for Jellyfin to read an imported file and its metadata. After that, a file Jellyfin has read is shown as it is, and any other import is left to the library scan. Range 1–120 minutes. |

Leave Manage off to keep Search without changing the Sonarr and Radarr libraries from Jellyfin. See [Search and Manage](arr-features.md#search-and-manage) for how the dialogs work. See [Download progress and import pickup](arr-features.md#download-progress-and-import-pickup) for the ring and the page refresh.

??? info "Matching and connection rules"
    Radarr finds a movie by its TMDB id. Sonarr finds a series by its TVDB id, or by its TMDB and then IMDb id when there is no TVDB id. The actions use each instance's **URL** and **API Key**, but don't follow HTTP redirects, so enter the address the arr answers on directly. Give every instance a name that no other instance of the same service uses. See [troubleshooting](troubleshooting-support.md#search-and-manage-not-working).

## Legacy Single-Instance Fields

JE keeps older connection fields for compatibility. Restoring an older configuration requires a backup; downgrading alone does not restore it.

??? info "Stored fields and compatibility"
    Legacy `SonarrUrl`, `SonarrApiKey`, `SonarrUrlMappings`, `RadarrUrl`, `RadarrApiKey`, and `RadarrUrlMappings` all default empty. These are stored compatibility fields, not separate controls in the current tab.

    Explicitly empty instance lists can use complete legacy URL/key pairs. Saving a readable list mirrors its first collected instance into the legacy fields, including a disabled first instance. Saving no instances clears them. Unreadable stored lists and their legacy fields are preserved on ordinary save, without legacy fallback.

## Bazarr

[\*arr > Bazarr](../open-in-jellyfin.md?tab=arr&card=bazarr){ .je-open }

Bazarr adds links to its movie and series overviews so you can manage subtitles. You can configure one Bazarr connection.

1. Enter **Bazarr URL** and, if needed, **Bazarr URL Mappings**.
2. Click **Apply**.

| Setting | Default | What it does |
|---|---|---|
| **Bazarr URL** | Empty | Base browser address for Movie/Series overview links. |
| **Bazarr URL Mappings** | Empty | Uses the same Jellyfin-address-to-service-address format as instance mappings. |

??? info "Bazarr link requirements and limits"
    Bazarr has no API-key input, tag sync, Calendar source, queue, or History integration. Its detail links require administrator service links and at least one of Jellyfin's external links on the page. They open `/movies/` or `/series/`, not a specific item.

## Shoko

[\*arr > Shoko](../open-in-jellyfin.md?tab=arr&card=shoko){ .je-open }

Connect Shoko to include anime events in Calendar. You can use Shoko as the only Calendar source.

!!! note "Enter both Shoko connection fields"
    Both **Shoko URL** and **Shoko API Key** must be present. Partial configuration produces a Calendar error.

### Generating a Shoko API Key

1. In Shoko's web UI, open **Settings** → **API Keys** → **Add API Key**.
2. Copy the key into **Shoko API Key**.

### Setup

1. Open [**\*arr** → **Shoko**](../open-in-jellyfin.md?tab=arr&card=shoko) and enter **Shoko URL** and **Shoko API Key**.
2. Optionally configure **Shoko URL Mappings**.
3. Click **Apply**.
4. Enable Calendar under [**Pages**](../open-in-jellyfin.md?tab=pages&card=calendar-page). No Sonarr/Radarr connection is needed for a Shoko-only Calendar.

### Instance Fields

| Setting | Default | What it does |
|---|---|---|
| **Shoko URL** | Empty | Server-side Shoko address; also the browser-link fallback. |
| **Shoko API Key** | Empty | Key for Shoko API v3 requests. |
| **Shoko URL Mappings** | Empty | Browser-link mappings under **Advanced URL Mappings**. |
| **Episodes** | On | Includes regular anime episodes on Calendar. |
| **Specials** | Off | Includes special episodes. |
| **Credits (OP/ED)** | Off | Includes opening/ending credits. |
| **Trailers** | Off | Includes trailers. |
| **Parodies** | Off | Includes parodies. |
| **Other** | Off | Includes other AniDB episode types. |

The six type switches are under **Episode Types to Show on Calendar**.

??? info "Shoko matching and event limits"
    Shoko supports one server and has no instance-name or enable-checkbox control. Connections use **Shoko API Key** and time out after 15 seconds. With all six episode types off, no anime events appear. Missing and restricted Shoko content is excluded; selecting episode types does not include restricted content.

    Matching uses `Shoko Series` and `Shoko Episode` provider IDs, normally supplied by Shokofin. Unmatched anime may lack Jellyfin artwork and navigation, but administrators can still get **Open in Shoko** on the Calendar source icon. See [anime event limits](arr-features.md#anime-calendar-events-shoko).

## Tag synchronization

[\*arr > Tags Sync](../open-in-jellyfin.md?tab=arr&card=tags-sync){ .je-open }

Copy Sonarr/Radarr tags into Jellyfin metadata and show them as clickable links. Run the scheduled task to sync them.

1. Turn on **Enable Tags Sync**.
2. Choose a nonempty **Tag Prefix** and review cleanup. Filters are under **Tag Filters**.
3. The change saves on its own.
4. Run **Sync Tags from \*arr to Jellyfin** from **Scheduled Tasks**.
5. Add your own trigger for recurring runs; there are no default triggers.

| Setting | Default | What it does |
|---|---|---|
| **Enable Tags Sync** | Off | Permits **Sync Tags from \*arr to Jellyfin** to update Movie/Series metadata. It does not run or schedule the task. |
| **Tag Prefix** | `JE Arr Tag: ` | Prepended to source tags; preserve the trailing space and use a nonempty value. |
| **Clear old tags before sync** | On | Removes tags starting with the current prefix before adding replacements. |
| **Show synced tags as links** | On | Shows existing prefixed metadata tags as links for viewers, independently of sync and administrator service links. |
| **Sync to Jellyfin Filter** | Empty | Comma/semicolon-separated unprefixed names to sync; empty syncs all. |
| **Show as Links Filter** | Empty | Newline-separated unprefixed names to show; empty shows all tags with the prefix. |
| **Hide Specific Links Filter** | Empty | Newline-separated names to hide; hiding wins over the show filter. |

Without a Sonarr or Radarr instance this card stays available: tags of earlier syncs are still shown as links, and a sync with **Clear old tags before sync** on removes them.

!!! warning "Review cleanup and filter format"
    **Clear old tags before sync** also removes tags on unmatched items and on items whose source answered with no tags. A Radarr or Sonarr instance that cannot be read leaves that service's movies or series as they are for the run, and the run shows as failed in Scheduled Tasks; disable an instance you no longer use. Use commas or semicolons for **Sync to Jellyfin Filter**, even though the form says one per line.

??? info "Prefix and matching details"
    Settings save a blank **Tag Prefix** as the default, `JE Arr Tag: `. When the stored prefix is blank or unset, sync and displayed tag links both use `JE Arr Tag: `. Avoid blank prefixes. Changing the prefix leaves previously prefixed metadata in place.

    Filters ignore capitalization in tag names, but displayed links require matching prefix capitalization. Movies match by TMDB, series by IMDb. See [ARR Tags](arr-features.md#arr-tags) for cleanup limits, working filter examples, and styling.

## Calendar Page Settings

[Pages > Calendar Page](../open-in-jellyfin.md?tab=pages&card=calendar-page){ .je-open }

Choose how Calendar looks and which releases it shows. These are admin (server) settings.

1. Turn on **Enable Calendar Page**.
2. Choose page placement and display options.

![Calendar weekday, time and visibility defaults](../images/admin/calendar-options.webp)

| Setting | Default | What it does |
|---|---|---|
| **Enable Calendar Page** | Off | Enables the Calendar surface using configured Sonarr/Radarr/Shoko sources. |
| **Add Calendar as a native Home tab** | Off | Adds a Home tab without a companion plugin. |
| **Use Plugin Pages** | Off | Uses the installed Plugin Pages integration. |
| **Use Custom Tabs** | Off | Embeds Calendar in a Custom Tabs tab. |
| **Add the Custom Tabs entry for me** | Off | Creates a matching entry on save when the page and Custom Tabs mode are also enabled. |
| **First Day of Week** | **Monday** | Selects any weekday as the grid's first column. |
| **Time Format** | **5pm/5:30pm** | Chooses 12-hour or **17:00/17:30** 24-hour format; times use the browser timezone. |
| **Highlight Favorites/Watchlist** | Off | Adds watchlist indicators and a **Watchlist** filter. |
| **Highlight Watched Series** | Off | Marks the event's matched played/started episode (movie events also use played/started state) and adds a **Watched** filter. |
| **Filter by Library Access** | On | Filters releases by your library access. A future title whose root folder cannot be tied to an accessible library is hidden from accounts limited to some libraries. |
| **Show Requested Only (Default)** | Off | Initially selects **Requests**; viewers can change filters, and their own choice is kept. |
| **Force Only Requested Items** | Off | Always limits the displayed Calendar to your requested titles and hides the **Requests** chip. |

??? info "Highlighting and access limits"
    Watchlist highlighting uses Jellyfin's like (Likes) flag, not the favorite (heart) flag. Library filtering checks matched-item access and infers unmatched-title access from Calendar root folders. Unknown roots remain visible.

    Under [**Seerr**](../open-in-jellyfin.md?tab=seerr&card=watchlist), **Requested media goes on the requester's watchlist** and **Seerr to Jellyfin: add Seerr watchlist items to Jellyfin** set the like flag for matching library items; see [Seerr settings](../seerr/seerr-settings.md).

    Requested-only display requires Seerr data for the linked viewer and matches TMDB ID plus media type. It excludes Shoko events and can be empty when request data is unavailable. These options only change what you see in Calendar; they do not restrict access to Calendar data from the server. Library filtering is best-effort for future titles; unmatched Shoko events have no root folder to check. Broader Calendar visibility does not grant playback access.

Standalone address: `/web/index.html#/calendar`, including your Jellyfin base path. Use the Plugin Pages entry when that installed integration is selected. See [Calendar usage](arr-features.md#calendar-page) and [page placement](#page-placement).

## Requests Page Settings

[Pages > Requests Page](../open-in-jellyfin.md?tab=pages&card=requests-page){ .je-open }

Use one shared Requests page to follow downloads, requests, and import results. Sonarr/Radarr supply Downloads and History; Seerr supplies Requests and optional Issues.

1. Turn on **Enable Requests Page**.
2. Choose sections, access rules, placement, and refresh options.

These are admin (server) settings:

![Requests page downloads, issues and history settings](../images/admin/requests-options.webp)

| Setting | Default | What it does |
|---|---|---|
| **Enable Requests Page** | Off | Enables the shared Requests surface. |
| **Show Downloads in Requests Page** | On | Shows the queue; turning it off also hides History on the page. |
| **Filter Downloads by User Requests** | On | Filters non-admin queue/history results to titles they requested through Seerr. Administrators bypass it. |
| **Show Seerr Issues Section** | Off | Adds Issues when Seerr is enabled. |
| **Show Download History Section** | On | Shows recent import/failure results. |
| **Restrict Download History to Admins** | Off | Hides History from non-admins other than Trusted users, enforced on the server. |
| **Show Pending Count on the Requests Tab** | Off | Shows how many requests wait for approval as a number on the Requests tab. Jellyfin administrators see it, and so do Seerr users with Admin or Manage Requests when the Requests page lists every request for them (the number must match that list) and they have no rating limit. It needs the native or Custom Tabs tab. Recounted every Poll Interval, but at most every 15 seconds (even with Auto-Refresh off), while Home or the header link is shown, and at once after you approve, decline or remove a request. |
| **Colour the Requests Tab While Requests Are Waiting** | Off | Shown when the count is on. Also colours the tab label with the theme accent while the number is above zero. |
| **Show Request Updates on the Requests Tab** | Off | Shows each user how many of their own requests were approved, declined or became available since they last opened the Requests page. Opening the page clears it. People who see the pending count keep that number instead. Each user can turn it off under **UI Settings** in their Enhanced panel (**Show Request Updates**). It needs the native or Custom Tabs tab and is recounted every Poll Interval (at most every 15 seconds). |
| **Colour the Requests Tab While There Are Updates** | Off | Shown when the updates count is on. Also colours the tab label with the theme accent until the user opens the page. |
| **Add Requests as a native Home tab** | Off | Adds a Home tab without a companion plugin. |
| **Use Plugin Pages for Requests** | Off | Uses the installed Plugin Pages integration. |
| **Use Custom Tabs for Requests** | Off | Embeds Requests in a Custom Tabs tab. |
| **Add the Custom Tabs entry for me** | Off | Creates a matching entry on save when the page and Custom Tabs mode are also enabled. |
| **Enable Auto-Refresh** | On | Refreshes enabled sections; hidden browser tabs are skipped. |
| **Poll Interval (seconds)** | 30 | How often enabled sections refresh while **Enable Auto-Refresh** is on, how often the number on the Requests tab is read, and how long the server keeps Sonarr's and Radarr's answers; form range 30–300 seconds. Saving enforces a minimum of 30. It also sets how often the download ring and import pickup check Sonarr and Radarr, with or without auto-refresh; while either is on, the same field is also shown under [Search & Manage](#search-manage). |

!!! note "Download sources and viewer access"
    Queue/history require complete enabled Sonarr/Radarr credentials, not **Enable \*arr Links on Detail Pages**. Default viewer filtering also requires enabled/configured Seerr, a linked account, and matching requests. Without them, viewers can receive empty results.

!!! warning "Turning off ownership filtering shares download titles"
    Turning off **Filter Downloads by User Requests** exposes all queue/history titles to authenticated viewers, subject to the History administrator restriction. Viewers with Jellyfin parental controls still see only titles within their limit.

Opening the page loads data independently of polling. Use the refresh button at the right of the Requests title to reload enabled sections.

??? info "Ownership, refresh behavior, and History limits"
    Ownership matches use TMDB ID and media type. History retains at most 200 merged cards before user filtering and pagination.

    Auto-refresh stops when you leave the standalone page or switch away from its native Home or Custom Tabs tab. Plugin Pages can keep refreshing after navigation until you reload or close the browser page. Hidden browser tabs are skipped.

    Queue and History have separate shared caches whose lifetimes follow the interval, clamped to 5–300 seconds internally. Manual refresh may return cached results.

Standalone address: `/web/index.html#/downloads`, including your Jellyfin base path. Use the configured integration entry in Plugin Pages mode. See [downloads and History](arr-features.md#downloads-page), [Seerr features](../seerr/seerr-features.md), and [page placement](#page-placement).

## Page placement

Choose where you open each enabled page. Native Home tabs need no companion plugin; Plugin Pages and Custom Tabs need their corresponding plugins.

### Native Home tabs

Use **Add Calendar as a native Home tab** or **Add Requests as a native Home tab** for navigation without a companion plugin. See [JE Pages & Tabs](../getting-started/pages-and-tabs.md#choose-a-placement) for setup, layout behavior, and generated Home links.

### Plugin Pages

Use **Use Plugin Pages** for Calendar or **Use Plugin Pages for Requests** with the companion installed. Follow [Plugin Pages setup and fallback](../getting-started/pages-and-tabs.md#plugin-pages-setup-and-fallback) for registration, restart requirements, and navigation.

### Custom Tabs

Use **Use Custom Tabs** for Calendar or **Use Custom Tabs for Requests** to embed the page on Home. Follow [Custom Tabs setup](../getting-started/pages-and-tabs.md#custom-tabs-automatic-or-manual-entries) for prerequisites, managed entries, manual HTML markers, and detection recovery.

## Personal settings

Choose your preferred Calendar view and presentation directly in Calendar. These controls save personal preferences; they are not admin defaults or settings-panel toggles.

1. Open **Calendar**.
2. Choose a view and presentation, or turn on **Unmonitored** to include unmonitored events.

| Setting | Default | What it does |
|---|---|---|
| **Day** / **Week** / **Month** / **Agenda** | **Agenda** | Saves your preferred Calendar view in your personal settings. Agenda covers 30 days. |
| **List** / **Backdrop** / **Cards** | **List** | Saves your preferred presentation in your personal settings; unavailable in Agenda. |
| **Unmonitored** | Off | Includes unmonitored events; remembered for your account in this browser, without syncing to other browsers. |

??? info "What personal preferences cover"
    Your selected filter chips are not saved as personal preferences. Service connections, service-link settings, tag-sync settings, and Calendar access/highlight options are controlled by the administrator.

### Hidden Content settings

Hide matching items from Calendar, Downloads, and Requests. The administrator sets starting values, and you can change your personal filters.

1. As an administrator, enable **Enable Hidden Content** and review defaults under [**Pages** → **Hidden Content**](../open-in-jellyfin.md?tab=pages&card=hidden-content) → **More Settings**.
2. In your personal **Hidden Content** settings, enable **Enable Content Hiding** and choose the surface filters.

Admin (server) settings:

| Setting | Default | What it does |
|---|---|---|
| **Enable Hidden Content** | Off | Enables the feature server-wide, including personal filters. |
| **Hidden Content enabled by default** | On | Sets the starting personal hiding state for new users. |
| **Filter Calendar** | On | Sets the starting personal Calendar filter; users can override it. |
| **Filter Requests page** | On | Sets the starting personal Requests filter; users can override it. |

!!! note "Both hiding switches must be on"
    **Enable Hidden Content** and your personal **Enable Content Hiding** must both be enabled for filtering. Ordinary saves preserve existing personal choices.

Personal controls in **Hidden Content**:

| Setting | Default | What it does |
|---|---|---|
| **Enable Content Hiding** | On | Enables your own hiding and surface filters when the server feature is enabled. |
| **Filter Calendar** | On | Starts with the admin default. Hides matching hidden items in **Month**, **Week**, and **Agenda**; hidden items remain visible in **Day**. |
| **Filter Requests** | On | Starts with the admin default. Hides matching hidden items in **Downloads** and **Requests**; **History** and **Issues** remain unchanged. |

See [Hidden Content filtering](troubleshooting-support.md#hidden-content-filtering) for these surface differences and [Enhanced features](../enhanced/enhanced-features.md#content-management) for the full Hidden Content workflow.
