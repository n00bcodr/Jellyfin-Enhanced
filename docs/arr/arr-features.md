# *arr Features

Connect Sonarr and Radarr for item links, metadata tags, upcoming releases, and download monitoring. Administrators can also search for, monitor, and add titles from Jellyfin's item menu. Bazarr adds subtitle-management links; Shoko adds anime events to **Calendar**.

## Features

!!! note "Who can use these features"
    Service links and the item-menu **Search and Manage** actions are available to Jellyfin administrators. Signed-in viewers can use tag links and enabled **Calendar** and **Requests** pages. What they see depends on library access, request ownership, section settings, and Seerr permissions.

Configure connections under **Jellyfin Enhanced** → [**\*arr**](../open-in-jellyfin.md?tab=arr). Configure the pages under **Pages**. See [*arr settings](arr-settings.md) for every control and its default, or [troubleshooting](troubleshooting-support.md) if results are missing.

## ARR Links

Open a movie or series in Sonarr, Radarr, or Bazarr from its Jellyfin detail page. Sonarr and Radarr links appear only for servers that contain the title.

### Setup

1. Open **Jellyfin Enhanced** → [**\*arr**](../open-in-jellyfin.md?tab=arr).
2. Use **+ Add Sonarr instance** or **+ Add Radarr instance** and enter **URL** and **API Key**. The URL must be reachable from the Jellyfin server.
3. Optionally enter **Bazarr URL**.
4. Turn on **Enable \*arr Links on Detail Pages** and choose the link presentation below.
5. Click **Apply**. Open pages show the links at once.

### Usage

1. Sign in as an administrator and open a movie or series detail page.
2. Look beside Jellyfin's external links, such as TMDB or TheTVDB.
3. Click a service icon, text link, or dropdown entry to open a new browser tab.

With **Show links as text** and **Show status badge for single-instance** on, a Sonarr link shows downloaded/total episode counts and a colored status border.

![Single-instance Sonarr text link with an amber border, an 8/16 episode badge, and a status tooltip](../images/arr/status-link.webp)

!!! note "Detail-page requirements"
    The detail page must show at least one of Jellyfin's external links, such as TMDB, TheTVDB or IMDb. These service links do not appear on individual season or episode pages. Bazarr opens the series or movies overview rather than the specific title.

### Link settings

These are admin (server) settings; every option and default is in [*arr settings → Link Behaviour](arr-settings.md#link-behaviour).

!!! note "Metadata icons override text links"
    **Enable Metadata Icons (Druidblack)** under [**Extras**](../open-in-jellyfin.md?tab=extras&card=metadata-icons-sidebar-links) forces service links into icon mode. It overrides **Show links as text**.

??? info "Title matching and request-card links"
    Sonarr requires a TVDB provider ID; Radarr uses the movie's TMDB ID. Bazarr opens `/series/` or `/movies/`.

    Administrators can also get **Open in Sonarr** and **Open in Radarr** icons on Seerr request cards when **Enable \*arr Links on Detail Pages** is on. Movie cards require TMDB; TV cards require both TMDB and TVDB. These use the first matching instance, with no dropdown or Bazarr link. See [Seerr features](../seerr/seerr-features.md) for request-card actions and **View on Seerr**.

    Shoko's **Open in Shoko** link is on anime Calendar events; see [Anime Calendar Events (Shoko)](#anime-calendar-events-shoko).

### Multi-Instance Support

Add separate servers (instances) for TV, anime, HD, or 4K libraries. Give them distinct names so you can tell them apart. Each has its own connection and browser URL mappings.

1. Add an instance under [**Sonarr**](../open-in-jellyfin.md?tab=arr&card=sonarr) or [**Radarr**](../open-in-jellyfin.md?tab=arr&card=radarr).
2. Give it a distinct name.
3. Click **Apply**.

Use the checkbox in a card's summary to enable or disable that instance. Click **Apply** after changing the checkbox, adding a card, or confirming **Remove**.

With one matching instance, you get a direct link. With multiple matches, click the service button to open a dropdown containing instance names, download status, and available sizes. Sonarr includes episode-file counts.

| Color | Meaning |
|---|---|
| Green | Sonarr's reported episode-file total is complete, or Radarr has a movie file. |
| Amber | Sonarr has some episode files, but fewer than its reported episode total. |
| Gray | The title exists in the instance, but reports no downloaded episode files or movie file. Missing Sonarr statistics also use this color. |

Instances without the title are omitted. For one match, turn on both **Show status badge for single-instance** and **Show links as text** to see the episode count or **Downloaded**/**Missing** badge.

??? info "Instance names, disabled connections, and status details"
    Names appear in links, Calendar badges, and tooltips on source icons for ordinary download cards. With several Sonarr or several Radarr instances, the Calendar, download cards and History name the instance only to administrators and to users without any library or parental limit; others read **Sonarr** or **Radarr**. On the Calendar this follows **Filter by Library Access**. Grouped **Season** cards show only **Sonarr**.

    Disabled instances keep their credentials. JE skips them for lookups, Calendar, queue/history retrieval, and tag sync.

    If Sonarr reports no statistics, the badge reads `0/0` with gray status. Icon-mode tooltips retain available status details.

### URL Mappings

Use mappings when the server connects to an internal service address but your browser needs a public address. The left side is the Jellyfin address used by the client; the right side is the service address to open.

1. Open that instance's **URL Mappings (optional)**.
2. Enter one pair per line, as in the example below.
3. Use **Validate Mappings** to check URL syntax and that the two addresses differ.

```text
https://jellyfin.example.com|https://sonarr.example.com
http://192.168.1.10:8096|http://192.168.1.20:8989
```

??? info "How mappings are matched"
    Matching ignores case and trailing slashes, but otherwise compares the full Jellyfin server address, including its base path. The first matching pair wins. If none matches, the browser link uses the instance's **URL**. Each instance's mappings are independent; they do not inherit a global mapping.

    Bazarr and Shoko have their own mapping fields with the same format.

!!! note "Keep the server connection address"
    Mappings change browser links only. Keep **URL** reachable from Jellyfin, especially when the public address requires an interactive proxy login. **Validate Mappings** does not test connectivity or API authentication.

### Legacy Single-Instance Fields

Keep a configuration backup if you may need to restore an earlier setup.

??? info "Compatibility and recovery"
    An explicitly empty instance list can fall back to the legacy connection fields. Saving cards copies the first complete card into the legacy URL, API key, and mappings, even if that card is disabled. Removing all cards and saving clears the legacy fields.

    An unreadable instance list does not fall back to legacy fields; see [instance recovery](troubleshooting-support.md#connection-errors-and-instance-recovery).

## Search and Manage

Start a Sonarr or Radarr search, pick a release yourself, or change what an instance monitors, straight from Jellyfin's item menu. These are administrator tools and are off by default.

### Setup

1. Configure at least one enabled, named Sonarr (TV) or Radarr (movies) instance under [**\*arr**](../open-in-jellyfin.md?tab=arr).
2. In [**Search & Manage**](../open-in-jellyfin.md?tab=arr&card=search-manage), turn on **Enable Search in the item menu**.
3. Optionally turn on **Enable Manage (monitor and add)**.

### Usage

1. Sign in as an administrator.
2. Open the **⋮** menu of a movie, series, season, or episode: on a card, a list row, or the details page's **More** button.
3. Choose one of the rows JE adds:

| Row | What it does |
|---|---|
| **Search in Sonarr** / **Search in Radarr** | Asks every instance that has the title to search its indexers, as the arr's own automatic search does. A message says how many instances started. |
| **Interactive Search** | Movies, seasons, and episodes only. Opens a list of releases to choose from; see below. |
| **Manage in Sonarr** / **Manage in Radarr** | Needs **Enable Manage (monitor and add)**. Opens the Manage dialog; see below. |

The rows appear whether or not an instance has the title yet. The dialog tells you what the tracking check found. Movies need an enabled Radarr instance and TV items an enabled Sonarr instance. Menus for several selected items don't get these rows.

### Interactive Search

Interactive Search lists the releases one instance's indexers return for the movie, season, or episode, so you can choose the one to download.

1. Choose **Interactive Search**. Searching indexers often takes a minute and can take up to 90 seconds; after 5 seconds a hint and **Cancel** appear. A reverse proxy in front of Jellyfin may need a longer timeout; see [troubleshooting](troubleshooting-support.md#search-and-manage-not-working).
2. With more than one instance tracking the title, choose it under **Instance**.
3. Narrow the list with **Filter releases…** and **Sort** (**Best match**, **Size**, **Age**, **Seeders**, or **Format score**).
4. Click a release's download button to grab it. Sonarr or Radarr sends it to its download client, and the button turns into a check mark.

Each release shows its title, quality, size, age, indexer, seeders and leechers (torrents), release group, custom format score, and languages. **Hide rejected** is on by default; when it hides every release, **Show** brings them back. Rejected releases show the arr's reasons and can still be grabbed, as in the arr's own interface. Long lists show 100 releases at a time; use **Show more** for the rest. JE lists at most 2,000 releases; when the indexers return more, a notice says so, and the count, filter, and sort cover only the listed ones.

??? info "When a release list expires"
    JE keeps each release list on the server for 30 minutes. A list also expires after many newer searches, when you save JE's settings, or when the arr no longer has the release. Grabbing from an expired list shows **This release list has expired.** with **Search again**; nothing reloads by itself. A grab result that arrives after you switch to another instance or search again names the instance it came from and offers no **Search again**.

### Manage

Manage shows what each instance has for the title and lets you change it.

- **Tracked in** lists each instance that has the title: **Downloaded** for a movie or episode with a file, or how many episodes it has for a series or season (for example **8 of 16 episodes**). Its switch (**Monitor this movie**, **Monitor this series**, and so on) turns monitoring on or off in that instance. Manage reloads the tracking check when it detects a destination or tracking change, even with an empty download queue. If a switch still points to an old destination, JE refuses the change and reloads the tracking check.
- **Add to** lists the instances that don't have a movie or series yet. **Add** opens a form with **Quality profile**, **Root folder** (with its free space), **Minimum availability** (Radarr; **Released** by default), **Series type** (Sonarr; **Automatic** keeps the type Sonarr's lookup suggests), **Monitored**, and **Search on add**. Add a season or episode from its series’ menu. If the selected instance’s destination changed while the form was open, JE refuses the add and reloads the options.
- **Downloads** lists the title's rows in the tracking instances' download queues, with status, quality, progress, time left, and instance. Three or more episodes of one season-pack download show as one **Season N · k episodes** row; episodes queued separately stay separate rows. When two rows would read the same, such as two releases of one season pack, each also shows its release title. The instances and switches show as soon as they are read; **Checking the download queue…** shows until the queue is read. When an instance's queue can't be read, its earlier rows for the same destination stay, dimmed and marked **Last known**, beside **Some Sonarr or Radarr instances couldn't be read.**
- **Search now** starts the same automatic search as **Search in Sonarr/Radarr**. **View in Downloads** opens the [Downloads page](#downloads-page) when it is on and the queue has rows.

JE gives the tracking check up to 15 seconds. Manage shows the instances it found alongside errors for unfinished checks. When Manage finds no tracking targets and could not finish checking the instances, choose **Try again** to reload the tracking check. Manage also retries the check while its refresh window is active.

Manage reads additional queue pages for the title within a ten-second budget and up to 1,000 records per instance. If a read stops early, Manage shows the rows already fetched and reports the incomplete read. Queue rows refresh every 10 seconds for about 10 minutes after the dialog opens, after **Search now**, or after an add, and pause while the browser tab is hidden. After **Search now**, or an add with **Search on add**, **Sent. Waiting for Sonarr or Radarr to pick it up…** shows until a row appears or three refreshes pass.

| Status | Meaning |
|---|---|
| **Downloading**, **Queued**, **Paused**, **Delayed** | The transfer is running, waiting for the download client, paused, or held by a delay profile. |
| **Fallback** | The arr is holding a release because the preferred download client is unavailable. |
| **Waiting for import** | The transfer has finished and is awaiting import. |
| **Importing** | The arr is importing the file. |
| **Import needs attention** | The import is blocked or reported a warning or error. Check the arr's queue. |
| **Failed**, **Download client unavailable**, **Unknown** | The download failed, the arr can't reach its download client, or the arr reported another state. |

??? info "Messages, phones, and TV"
    While a dialog is open, results appear in its status line. **Search in Sonarr/Radarr** reports with a toast, or a Jellyfin alert when toasts are off. A result that arrives after you close the dialog appears as a toast.

    If the server or an instance doesn't answer in time after the request was sent, or drops the connection before answering, or a reverse proxy or CDN answers that it stopped waiting or lost the server (HTTP 408, 502, 504, or Cloudflare's 520 or 524), or the connection to Jellyfin fails with no answer, a search, grab, add, or monitoring change may still have gone through, so JE warns instead of reporting a failure. JE’s grab and add failure responses include `outcomeUnknown: false` on HTTP 502. The warning says to check Downloads before retrying:

    - A grab or add shows **Couldn't confirm the result. The action may still have gone through — check Downloads before retrying.** That release's download button stays off until the list is searched again.
    - A search names the instances it couldn't confirm: **Couldn't confirm the search on {instance}. It may still have started there…**
    - A monitoring change keeps the switch and reads the instance again, so the switch shows what the instance reports.

    After an HTTP 500 on **Add** or a Sonarr season or episode monitoring change, JE checks the upstream state. It reports success if the title or the requested flags are present. When a season flag still shows its old value, JE also checks that season’s episodes. Episodes showing the requested flag, conflicting episode flags, or a failed episode check leave the outcome unknown.

    On a phone the dialogs fill the screen and the Back button closes them. On the TV layout, a remote's menu button or the details page's **More** button opens the item menu; a dialog opens with its first control focused so the arrow keys move between controls, drop-down lists open as a list inside the dialog, and Back closes it.

??? info "How titles are matched"
    Radarr matches a movie by its TMDB id. Sonarr matches a series by its TVDB id and, when the series has none, by its TMDB id and then its IMDb id. TVDB is a separate plugin since Jellyfin 10.9, so TMDB-only libraries use this fallback. JE remembers the fallback identity match for up to a minute and reads the series from Sonarr each time it checks monitoring and episode counts. Seasons and episodes use Jellyfin's season and episode numbers; an episode with its own TVDB id matches by that id.

    A file holding several episodes (S01E01-E02) searches and monitors the resolved range. Interactive Search uses the first resolved episode. If Sonarr’s TVDB match for the first episode has a different season or episode number from Jellyfin, use Sonarr directly for that file. A season can be searched or monitored only if it exists in Sonarr. Changing a season's monitoring saves the whole series. JE applies its own series and season changes one at a time for that series, but an edit made in the Sonarr interface at the same moment can be overwritten. If a series or season monitoring change has an unknown outcome, JE waits up to two minutes before allowing another series or season change for that title on the same Sonarr instance.

    Instances are picked by name. Each must have a name that no other instance of the same service uses; instances that don't are skipped and named in the dialog's errors.

??? info "Privacy"
    Search, Interactive Search, and Manage run on the server: their answers never contain Sonarr or Radarr addresses or API keys, and the server refuses these actions for anyone who isn't an administrator. (JE's settings page and arr links still load instance addresses in an administrator's browser.) Release links, which can carry indexer passkeys, stay on the server; a grab sends only an opaque key that works for the administrator who listed the releases, this item and this list. For a series that Spoiler Guard protects, the dialogs show the series name instead of the episode title. Release titles are not hidden: Interactive Search lists them, and Manage shows a download's release title when two of its rows would otherwise read the same, such as two downloads of one season pack.

## Download progress and import pickup

While Sonarr or Radarr downloads something an administrator can see in Jellyfin, JE draws its progress on the artwork, and when the file is imported JE brings the open page up to date without a reload. Both are administrator-only and part of [Search and Manage](#search-and-manage): they work once **Enable Search in the item menu** is on and at least one Sonarr or Radarr instance is enabled. Each has its own switch, on by default; see [settings](arr-settings.md#search-manage).

### Download progress on artwork

A ring sits over the poster of a movie, series, season, or episode that is in a download queue, on cards and on the details page.

| Ring | Meaning |
|---|---|
| A ring that fills, with **Downloading N%** | One download has a known percentage, including a season pack or a file that covers multiple episodes. |
| A spinning ring, **Downloading** | The download is queued or has no percentage yet, or several downloads cover the item and at least one is running (a series or season with episodes queued separately). |
| A pulsing ring, **Almost ready** | The file is downloaded and waiting for import or for Jellyfin to read it. |
| A still ring with a clock, **Delayed** | A delay profile is holding the release, or it is a fallback release. |
| A still ring with a pause sign, **Paused** | The download is paused. |
| A still ring with a crossed-out cloud, **Download client unavailable** | Sonarr or Radarr can't reach the download client. |
| A still amber ring, **Needs attention** | Sonarr or Radarr report a warning or error, such as a blocked import. A blocked import shows only for movies or episodes that are still missing. |

When several downloads cover an item and none is running, the ring shows the first of **Needs attention**, **Download client unavailable**, **Paused** and **Delayed** that applies. A failed download shows no ring. While Jellyfin reads a newly imported movie or episode, **Almost ready** takes priority over a waiting download.

The artwork is dimmed behind the ring, except when the item already has a playable file, such as an upgrade or a re-download: then only the ring shows. A series also counts an upgrade as playable when Sonarr numbers the episode differently from Jellyfin, for example with absolute anime numbering, as long as both have the same TVDB episode. The ring goes away when the download leaves the queue. A season or series rolls up its episodes' downloads. With two copies of a title, for example an HD and a 4K library, the ring shows on the copy whose folder matches the download, using the instance's [Path Mappings](arr-settings.md#path-mappings-per-instance); without a match it shows on every copy.

??? info "How often the ring updates"
    Cards are checked while they are on or near the screen, at most 200 at a time. When you scroll, JE also reads the rest of the page once, so the next rows have their rings right away. JE checks for changes every 3 seconds while a download is moving or Jellyfin is taking in a file. Otherwise it uses **Poll Interval (seconds)** under [Requests Page Settings](arr-settings.md#requests-page-settings). Visible cards are re-read when something changes. A details page checks every 2 seconds during pickup and up to every 5 seconds during a moving download. Checks pause while the browser tab is hidden. After a search, grab, add, or monitoring change from Search and Manage, JE re-reads the affected item right away and checks every 3 seconds for a minute. Animations stop off screen and follow the system's reduced-motion setting.

### Import pickup and page refresh

When Sonarr or Radarr imports a file for a movie or series that is already in Jellyfin, Jellyfin adds it at once instead of waiting for a library scan. Other new video files that are already in the same folder are read in with full metadata at the same time. If something is still missing then, such as a picture, JE asks Jellyfin to read the item once more. If Jellyfin could not finish its first read, because a provider did not answer or the folder took too long, that first read is done again. When the provider stays away longer, Jellyfin reads the item again after 1, 5 and 30 minutes, whenever it has nothing else to read, until a read succeeds or somebody gives the item a title; after that the next library scan does it. If the wait for metadata ends first, the item is shown under the name of its file. What an NFO file with a title beside the video says is kept, except in a library where Jellyfin both saves NFO files itself and prefers embedded titles: there the metadata providers win. If that title's details page is open, JE refreshes it in place: the play button, versions, and episode list appear without a reload.

- A movie or episode page redraws when the item becomes playable, gains a version, or its file is replaced. A season or series page redraws once per visit when its count of playable episodes changes, or when Jellyfin removes one of its episodes, such as the old file of an upgrade Sonarr renamed; open the page again, or come back to it, to pick up later episodes. A page you return to with Back catches up once on what arrived or was removed while you were away.
- When the import replaces the item with a new one, so the open item no longer exists, JE moves to its successor: the episode with the same number in the same series, or the movie in the same folder (on Jellyfin 12, the movie that now groups it as a version). With no single successor the page stays as it is.
- JE waits while you are typing, tapping, or clicking, while a menu or dialog is open, and while something is playing, and refreshes once you are done. Scroll position and focus are kept, including focus on an episode, season, cast member, or "More like this" entry that the refresh draws again, even when the refresh adds an entry before it. If you move focus yourself meanwhile, including by pointing at another entry with a pointer remote or mouse on the TV layout, it stays where you put it.
- Brand-new movies and series are still left to Jellyfin's library scan or real-time monitoring. So is an import whose folder Jellyfin doesn't track on its own, such as a movie in a mixed-content library or a file directly in a library's top folder: JE never refreshes a whole library.
- When Jellyfin and Sonarr or Radarr see your media under different folders, add [Path Mappings](arr-settings.md#path-mappings-per-instance) on each instance so the import can be found.

??? info "How often JE asks Sonarr and Radarr"
    Background reads require Search and Manage, at least one enabled Sonarr or Radarr instance, and either **Show download progress on artwork** or **Pick up Sonarr/Radarr imports right away and refresh open pages**.

    The server reads each enabled instance's queue on this schedule:

    - Every 3 seconds for a minute after a search or grab from Search and Manage.
    - Every 5 seconds while a download is moving and an administrator's tab is checking progress.
    - Once per **Poll Interval (seconds)** when either a download is moving or an administrator's tab is checking progress.
    - Every 5 minutes otherwise.

    History is read only with import pickup enabled. The server reads history every 5 seconds while an import is due, for up to two minutes after a queue row disappears, or while finishing a catch-up. It reads history every 15 seconds while a download is moving and every 5 minutes otherwise. A search or grab prompts one extra history read. The initial replay reads pages of recent history. Subsequent polls ask for changes since the last ARR history record, with a one-second overlap.

    At the default 30-second poll interval with both features enabled, the baseline is 0.4 requests per minute with stuck downloads and no administrator tab checking progress, or 2.2 with the tab open. With a moving download it is 6 without a tab and 16 while a tab checks progress. These rates are per instance and assume one request per queue or history read. Extra queue pages, newly seen titles and imports can add requests. While pickup's intake is full, for example after a large pack is imported during a library scan, the refused imports keep history at 5 seconds. Each refused import's episode and series is looked up once. An episode Sonarr can't resolve is looked up again after one minute and after five more. While a tab checks progress, each title in the queue is also looked up again every ten minutes, which adds one request a minute for every ten queued titles. With no tab open, a cached title is looked up again only when an import needs it.

## ARR Tags

Copy Sonarr and Radarr tags into Jellyfin metadata, then display them as clickable links on detail pages. Clicking a tag opens Jellyfin's list of items carrying that full prefixed tag.

![Synced JE Arr Tag: imdbpopular tag rendered as a detail-page link and in the normal Tags line](../images/arr/tag-links.webp)

### Setup

1. Configure at least one complete, enabled Sonarr or Radarr instance under [**\*arr**](../open-in-jellyfin.md?tab=arr).
2. In [**Tags Sync**](../open-in-jellyfin.md?tab=arr&card=tags-sync), turn on **Enable Tags Sync**, choose a nonempty **Tag Prefix**, and review cleanup and filters.
3. The change saves on its own.
4. Open Jellyfin's **Scheduled Tasks** and run **Sync Tags from \*arr to Jellyfin**, in the **Jellyfin Enhanced** category.
5. Add a task trigger if you want recurring synchronization, then open the item pages again to see the updated tags.

!!! note "Run or schedule the task yourself"
    Saving does not run the task, and it has no default triggers. Tag sync does not require **Enable \*arr Links on Detail Pages**.

### Tag Settings

These are admin (server) settings:

![*arr UI Links and Tags Sync settings with the Tag Filters expander open](../images/admin/arr-tags.webp)

Every option and default is in [*arr settings → Tag synchronization](arr-settings.md#tag-synchronization).

??? info "How tags are matched"
    Radarr matches movies by TMDB ID; Sonarr tag sync matches series by IMDb ID. Sync updates movies and series in your library, excluding virtual placeholders, combines tags from enabled instances, and avoids duplicates regardless of letter case. Bazarr and Shoko do not supply tags.

!!! warning "Cleanup can remove tags without replacements"
    **Clear old tags before sync** also affects unmatched items, and items whose service answered with no tags. When a Radarr or Sonarr instance cannot be read (unreachable, an error answer, an unreadable answer or a damaged instance list), that service's items (movies for Radarr, series for Sonarr) keep their tags for that run; tags from the instances that did answer are still added, and the run then shows as failed in Scheduled Tasks. Disable an instance you no longer use, or its service's tags are never cleaned. Turning cleanup off preserves stale tags; changing **Tag Prefix** leaves tags bearing the previous prefix in place.

??? note "Prefix behavior"
    Keep **Tag Prefix** nonempty and its spelling/case consistent. The factory default is `JE Arr Tag: `, and settings save a blank value as that default. When the stored prefix is blank or unset, sync and displayed tag links both use `JE Arr Tag: `. Links require matching prefix capitalization; cleanup ignores capitalization.

### Tag Filtering

Choose which tags to sync or show as links. Link filters change what you see without changing stored metadata.

1. Open **Tag Filters** under [**Tags Sync**](../open-in-jellyfin.md?tab=arr&card=tags-sync).
2. Enter source tag names without the prefix. Matching is exact and ignores letter case.
3. Use commas or semicolons for **Sync to Jellyfin Filter**, and one name per line for the two link filters.

Every option and default is in [*arr settings → Tag synchronization](arr-settings.md#tag-synchronization).

For **Sync to Jellyfin Filter**, use:

```text
in-netflix,in-disney,4k-upgrade
```

!!! warning "Use commas or semicolons for the sync filter"
    The form says one per line, but putting each name on a new line does not work for **Sync to Jellyfin Filter**.

For **Show as Links Filter**, use:

```text
in-netflix
in-disney
4k-upgrade
```

For **Hide Specific Links Filter**, use:

```text
internal-tag
do-not-show
```

??? info "Existing metadata tags"
    Existing prefixed tags can appear as links without enabling sync or running another task. The visible link text includes the prefix.

### Custom Styling

Use custom CSS to rename a visible tag label, hide a link, or change its color. The examples below show the supported hooks.

??? info "CSS hooks and examples"
    Tag links expose `.arr-tag-link`, `.arr-tag-link-text`, and `.arr-tag-link-icon`, plus `data-tag` (full tag), `data-tag-name` (unprefixed name), `data-tag-prefix`, and `data-id` (slugified name).

    Rename a visible label:

    ```css
    .itemExternalLinks a.arr-tag-link[data-tag-name="1 - n00bcodr"] .arr-tag-link-text {
      display: none !important;
    }
    .itemExternalLinks a.arr-tag-link[data-tag-name="1 - n00bcodr"]::after {
      content: " N00bCodr";
    }
    ```

    Hide a link or give it a service color:

    ```css
    .itemExternalLinks a.arr-tag-link[data-id="internal-tag"] {
      display: none !important;
    }
    .itemExternalLinks a.arr-tag-link[data-id="in-netflix"] {
      background: #d81f26;
      color: #fff;
    }
    ```

    See [CSS customization](../advanced/css-customization.md) for more recipes.

## Calendar Page

See upcoming episodes and cinema, digital, and physical movie releases in one Calendar. Enabled Sonarr and Radarr instances and a configured Shoko server supply events independently. Spoiler Guard hides episode titles here for protected series until you play the episode; see [What Spoiler Guard protects](../spoiler-guard/spoiler-guard-features.md#what-spoiler-guard-protects).

![Month calendar with release events and status legend](../images/arr/calendar-month.webp)
*This example uses **Month** with Monday first; the default view is **Agenda**.*

**Agenda** lists releases by date across a 30-day range. Use **Today** to start the range at the current date.

![Agenda calendar with upcoming movie and episode releases](../images/arr/calendar-agenda.webp)

### Setup

1. Configure an enabled Sonarr or Radarr instance, or enter **Shoko URL** and **Shoko API Key**, under **\*arr**.
2. Open [**Pages** → **Calendar Page**](../open-in-jellyfin.md?tab=pages&card=calendar-page) and turn on **Enable Calendar Page**.
3. Choose a navigation mode.

!!! note "Calendar data needs no companion plugin"
    Calendar data does not require **Enable \*arr Links on Detail Pages** or a companion plugin. Placement through Plugin Pages or Custom Tabs requires the corresponding plugin.

??? info "Navigation and plugin requirements"
    By default, JE adds **Calendar** where its navigation section is available. With placement modes off, you can also open `/web/index.html#/calendar`, prefixed by your Jellyfin base path.

    For a Home tab, enable **Add Calendar as a native Home tab**; this requires no companion plugin. Alternatively use **Use Plugin Pages** or **Use Custom Tabs** with the corresponding installed plugin. Native and Custom Tabs modes cannot both be enabled for Calendar. Use the generated navigation link rather than a fixed Home tab index. On Jellyfin 12's experimental layout, header access can open a tab whose tab-strip button is hidden.

    Plugin Pages 3.0+ supports live registration on save; older versions or a failed live update need a server restart. When a detected Plugin Pages integration is selected, use its page entry instead of the standalone URL. Entry locations depend on layout and viewport; the Modern Layout sidebar is mobile-only. See [JE pages and tabs](../getting-started/pages-and-tabs.md) for placement instructions.

### Usage

1. Open **Calendar** from your configured entry point.
2. Choose **Day**, **Week**, **Month**, or **Agenda**.
3. Use the previous/next arrows to move by a day, week, month, or 30-day Agenda period. Click **Today** to return to the current date.
4. Click legend chips to filter events. On phones, expand the initially collapsed filter panel to see the legend.

**Week** shows seven days of releases. Use the previous/next arrows to move one week at a time.

![Week calendar showing upcoming releases](../images/arr/calendar-week.webp)

For one date, choose **Day** and use the previous/next arrows to change dates. In **List** and **Backdrop** presentation, timed releases are grouped by hour.

![Day calendar with release entries grouped by hour](../images/arr/calendar-day.webp)

Choose **List**, **Backdrop**, or **Cards** to change presentation in **Day**, **Week**, or **Month**. These controls are disabled in **Agenda**.

![The same Week calendar dates in List, Backdrop and Cards presentation](../images/arr/calendar-display-modes.webp)

Colors represent **Cinema Release**, **Digital Release**, **Physical Release**, **Episode**, and **Anime**. Badges identify service/instance names. There is no source-service selector or text search.

Click legend chips to select release categories or **Available**, plus **Requests** when Seerr is enabled. **Watchlist** and **Watched** appear when their highlight settings are on. With no selected chips, all otherwise eligible monitored events appear.

<figure class="je-video">
  <video autoplay loop muted playsinline controls preload="metadata" aria-label="Switching calendar views and filtering release events">
    <source src="../../images/arr/calendar-view-flow.mp4" type="video/mp4">
  </video>
  <figcaption>Switch from Month to Week to Agenda, then select and clear the Episode filter.</figcaption>
</figure>

Event times use your browser's local timezone. Click a series event to open the matching series in Jellyfin. A movie event needs a file in Radarr before you can open it. The **Available** arrow and available time labels open episode or movie details without starting playback.

Your controls have personal defaults, saved through Calendar itself:

Every option and default is in [*arr settings → Personal settings](arr-settings.md#personal-settings).

??? info "Combine Calendar filters"

    - **OR** matches any selected chip; **AND** requires every selected chip. These controls need at least two selected chips.
    - **NOT** inverts the combined match and needs at least one selected chip.
    - **Unmonitored** is a separate inclusion toggle. **NOT** does not override it, library access, or forced requested-only filtering.

    For example, select **Episode** and **Available**, then **AND** to show available episodes. Selecting mutually exclusive release categories with **AND** can yield no events. Your selected filter chips are not saved as personal preferences.

??? info "Event availability and duplicate releases"
    Time labels have different styles for upcoming unavailable events, past unavailable events, and those at least 24 hours late. Available files have their own styling. A source file may exist before Jellyfin has scanned or matched it, so clicking may do nothing yet.

    Duplicate Sonarr events merge by TVDB ID, season, episode, and UTC date; Radarr events merge by TMDB ID, release category, and UTC date. Titles are the fallback when provider IDs are missing. JE prefers an accessible match, then one with a file, and retains distinct instance names in the badge. Cinema/digital/physical releases stay separate, as do Shoko events from Sonarr events.

### Calendar Settings

These are admin (server) settings; users cannot override them as personal defaults. Every option and default is in [*arr settings → Calendar Page Settings](arr-settings.md#calendar-page-settings).

To show watchlisted episodes on a phone, expand the filter panel, select **Episode** and **Watchlist**, then choose **AND**. The **Watchlist** chip requires **Highlight Favorites/Watchlist**.

![Phone calendar with Episode and Watchlist filters combined using AND and a watchlist-marked release](../images/arr/calendar-filters-phone.webp)

??? info "Highlighting, library access, and requested-only limits"
    Watchlist highlighting uses Jellyfin's like (Likes) flag, not the favorite (heart) flag. Under [**Seerr**](../open-in-jellyfin.md?tab=seerr&card=watchlist), **Requested media goes on the requester's watchlist** and **Seerr to Jellyfin: add Seerr watchlist items to Jellyfin** set this flag for matching library items; see [Seerr settings](../seerr/seerr-settings.md). Watching another episode of a series does not mark an upcoming episode watched. An event belongs to the library item of its own kind (movie, series or episode) with its provider IDs, and to a copy the viewer can open when there are several.

    Library filtering infers unmatched-title access from matched Calendar events sharing an upstream root folder. Unknown roots remain visible; unmatched Shoko events have no root folder for this inference. Turning the option off broadens Calendar results without granting playback access.

    Requested-only modes need Seerr request data for your linked account, matched by media type and TMDB ID. Missing request data can leave an empty Calendar; Shoko events lack TMDB IDs and are excluded. These options only change what you see in Calendar; they do not restrict access to Calendar data from the server.

### Anime Calendar Events (Shoko)

Shoko adds pink **Anime** events from its server collection. Use it to include anime in Calendar.

1. Configure the one supported Shoko connection under [**\*arr** → **Shoko**](../open-in-jellyfin.md?tab=arr&card=shoko).
2. Enable Calendar under [**Pages**](../open-in-jellyfin.md?tab=pages&card=calendar-page).
3. Under **Episode Types to Show on Calendar**, enable the types you want.

Every option and default is in [*arr settings → Shoko](arr-settings.md#shoko).

??? info "Anime event limits, matching, and air dates"
    With all six off, no anime events appear. Missing and restricted Shoko content is excluded; selecting episode types does not include restricted content.

    Jellyfin matches use the `Shoko Series` and `Shoko Episode` provider IDs, normally supplied by Shokofin. Matched events can use Jellyfin poster artwork. Unmatched events may lack artwork and cannot open a matched Jellyfin detail page, but administrators can use **Open in Shoko** on the source icon when a Shoko series ID and URL are available. This opens `/webui/collection/series/<id>` using **Shoko URL** and **Shoko URL Mappings**. These connection details and links are available only to administrators.

    A Shoko event is **Available** when Shoko reports an episode file. A Shoko air time is shown in your browser's local time. When Shoko knows only the day, the event stays on that day in every timezone and shows no time.

## Downloads Page

Downloads are part of the shared **Requests** page, alongside Seerr **Requests**, optional **Issues**, and **History**. Sonarr and Radarr provide queue/history data; see [Seerr features](../seerr/seerr-features.md) for request lists, request actions, issues, and request statuses such as **Coming Soon** and **Orphaned**. Spoiler Guard hides episode titles here for protected series until you play the episode; see [What Spoiler Guard protects](../spoiler-guard/spoiler-guard-features.md#what-spoiler-guard-protects).

### Setup

1. Configure complete, enabled Sonarr/Radarr instances under **\*arr**.
2. Open [**Pages** → **Requests Page**](../open-in-jellyfin.md?tab=pages&card=requests-page) and turn on **Enable Requests Page**.
3. Keep **Show Downloads in Requests Page** on and review ownership and History controls below.
4. Choose standalone, native Home tab, Plugin Pages, or Custom Tabs placement.

??? info "Placement and connection requirements"
    With placement modes off, open **Requests** from JE navigation or `/web/index.html#/downloads`, including any Jellyfin base path. **Add Requests as a native Home tab** needs no companion plugin. **Use Plugin Pages for Requests** and **Use Custom Tabs for Requests** require their respective plugins. Native and Custom Tabs modes are mutually exclusive for Requests; Plugin Pages live registration/restart rules are the same as Calendar. See [JE pages and tabs](../getting-started/pages-and-tabs.md).

    **Enable \*arr Links on Detail Pages** is not required for queue/history data. Seerr is optional for administrator queue monitoring, but default viewer ownership filtering needs enabled/configured Seerr and a linked account. Configure the Seerr connection under [**Seerr**](../open-in-jellyfin.md?tab=seerr&card=seerr-connection-setup); it does not create a second Requests page.

### Features

Download cards show title, progress, downloaded/total size, ETA where available, and status. Use them to follow a transfer through to import.

![Downloads section with Radarr movies and Sonarr season packs in the queue](../images/arr/downloads-queue.webp)

**How to use**

1. Open **Requests** from your configured entry point.
2. Check the cards under **Downloads**.
3. Use the status tabs or **All** to filter. Click the search icon to search title, subtitle, and instance name (**Sonarr** or **Radarr** where the name is not told); matching ignores letter case. The tabs and search toggle appear while the queue has downloads, while a status is picked, or while search is open.

Statuses include **Downloading**, **Queued**, **Paused**, **Delayed**, **Importing**, **Completed**, **Warning**, **Failed**, **Download client unavailable**, **Fallback**, and **Unknown**. A selected tab stays selected after a refresh, even when the queue is empty; if its rows have moved on it shows a count of 0 next to **All** until you pick another tab. On an empty queue the search toggle shows only if search is already open.

### Downloads settings

Admin (server) section and refresh settings; every option and default is in [*arr settings → Requests Page Settings](arr-settings.md#requests-page-settings).

??? info "Card details, status priority, and queue limits"
    Hover the source icon on an ordinary card to see the instance name. Grouped **Season** cards show only **Sonarr**. Cards do not show quality.

    A tracked failure (failed or failing) shows **Failed**. Otherwise a tracked warning or error, or an import Sonarr/Radarr has blocked, shows **Warning**. Then import states show **Importing**, and anything else shows the transfer status. A completed transfer can still be importing or require intervention before Jellyfin can show it.

    Three or more Sonarr entries sharing title, season, progress, instance name and status collapse into a **Season** card, labelled with their episodes (gaps shown, for example `E01-E03, E05`). Grouped entries may still be separate downloads. Sizes are counted once only if every grouped entry has identical total and remaining sizes; otherwise they are summed. JE reads one queue page of up to 1,000 records per instance.

### Download History

History shows recent import results so you can check what reached your library. Cards show source/instance, title, relative time, and **Imported**, **Import Failed**, or **Partially Imported**.

1. Open **History** below the other sections.
2. Use its pagination to browse recent results; History has no search control.

![Read-only download history and pagination](../images/arr/download-history.webp)

Mixed Sonarr groups include imported/total counts.

??? info "History limits"
    JE reads the latest 200 history records per enabled instance, keeps import/failure records, groups Sonarr records by download ID and season, and retains at most 200 merged cards before viewer filtering. Pagination covers this bounded pool, not the complete upstream archive. Other history events, such as grabs, renames, and deletions, are omitted. When an instance's history cannot be read and there are no other rows to show, the section says **Unable to load history**. With rows from other instances it shows those without a notice. The server logs give the cause.

### Who sees downloads

Administrators see downloads without request-ownership filtering. With **Filter Downloads by User Requests** on, other viewers see titles they requested through Seerr.

??? info "How request ownership is matched"
    Titles match by TMDB ID and media type. This is title-level filtering, not downloader ownership. Missing Seerr configuration, an unlinked account, no requests, or queue/history entries lacking usable TMDB IDs can yield no results.

!!! warning "Turning off ownership filtering shares download titles"
    Turning off **Filter Downloads by User Requests** exposes other users' queue/history titles to signed-in viewers, subject to the independent administrator-only History option. A viewer with Jellyfin parental controls still sees only titles within their limit; titles that cannot be checked are hidden.

Seerr request-list and issue permissions remain separate. For differences caused by hidden items, see [Hidden Content filtering](troubleshooting-support.md#hidden-content-filtering).

### Refresh behavior

Requests loads data when you open it, even with auto-refresh off. Use the refresh button at the right of the **Requests** title to reload all enabled sections.

??? info "Polling and caching"
    Polling stops when you leave the standalone page or switch away from its native Home or Custom Tabs tab. With Plugin Pages, it can keep refreshing after you navigate away, until you reload or close the browser page. Hidden browser tabs are always skipped.

    Queue and History use separate shared server caches. Their lifetime follows the configured poll interval, clamped internally to 5–300 seconds; even a manual refresh may return cached data.

If a transfer has finished but the item is missing from Jellyfin, check upstream import and library scanning. Reaching 100% progress does not mean the item is available in your library.
