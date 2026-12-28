# *arr Troubleshooting

Start with the symptom you see, then work through the checks. See [*arr settings](arr-settings.md) for controls and [*arr features](arr-features.md) for expected behavior.

## Troubleshooting

### Links Not Appearing

Service links let you open a title in Sonarr, Radarr, or Bazarr. Check your account, connection, and detail page if they are missing.

1. Sign in as a Jellyfin administrator. Sonarr/Radarr/Bazarr links and request-card service icons are administrator-only.
2. Under **Jellyfin Enhanced** → **\*arr** → [**\*arr UI Links**](../open-in-jellyfin.md?tab=arr&card=arr-ui-links), turn on **Enable \*arr Links on Detail Pages**.
3. Check that the relevant Sonarr/Radarr card is enabled and has both **URL** and **API Key**. Use **Test** to check the current connection.
4. Open a movie or series detail page with at least one of Jellyfin's external links, such as TMDB, TheTVDB or IMDb. Season and episode pages do not get these service links.
5. Confirm the title exists in that upstream instance. Instances without a matching title are omitted.

??? note "Matching, browser addresses, and badges"
    Sonarr needs a TVDB provider ID; Radarr uses the movie's TMDB ID. An answer counts for five minutes; a page opened after that asks again, and one opened after a failed lookup asks at once.

    Bazarr needs **Bazarr URL** and the same detail-page prerequisites, but no API key. Its links open a movie/series overview. Shoko's **Open in Shoko** link appears on anime Calendar events, rather than item detail pages.

    If a link appears but opens the wrong address, check **URL Mappings (optional)**, **Bazarr URL Mappings**, or **Shoko URL Mappings**. The left side must be the Jellyfin server address used by the client, including any base path. The right side is the browser-facing service address. A successful API test does not establish browser reachability; mappings do not change the server's API destination.

    If the single-instance status badge is missing, enable **Show status badge for single-instance** and **Show links as text**. If Sonarr reports no statistics, the badge reads `0/0` with gray status. **Enable Metadata Icons (Druidblack)** under [**Extras**](../open-in-jellyfin.md?tab=extras&card=metadata-icons-sidebar-links) forces icon mode, where visible badges are omitted and details remain in tooltips.

### Connection errors and instance recovery

Check each connection before investigating individual features. **Test** helps you find which server needs attention.

1. Open the affected Sonarr/Radarr card.
2. Click **Test** to check the current **URL** and **API Key**.
3. Use the result to choose a check below.

| Symptom | What to check |
|---|---|
| Authentication failure | Confirm the service API key. Check whether a reverse proxy is rejecting the request before it reaches the service. |
| Timeout or network error | Check DNS, port, scheme, TLS, and reachability from the Jellyfin server/container. A working browser URL does not establish server connectivity. |
| Invalid response | Inspect upstream/proxy logs. A public URL may return an HTML login or Cloudflare page instead of JSON, even after an HTTP-success test. |
| Redirected to another address | The URL, or a login page in front of it, sends requests to another host. The API key never goes there. Enter the final address, or let the Jellyfin server past the login page. A redirect within the same host, such as `http` to `https`, is followed for tags, links, Calendar and Requests, but not by **Test**, Search and Manage. |
| URL rejected | Use an absolute HTTP(S) service URL. Check the URL limits in the details below. |
| One source missing, others working | Inspect the named instance error and that card's enable checkbox, URL, and key. Healthy instances can still supply results. |

??? info "Connection testing, URL limits, and error reporting"
    **Test** checks the unsaved URL/key against `/api/v3/system/status` without saving. **Validate Mappings** checks syntax only. Authentication failures can return 401/403.

    For services behind interactive login proxies, use an internal API address in **URL**, **Shoko URL**, or the relevant connection field, and put the public address in browser mappings. Loopback addresses are allowed, but `localhost` refers to the Jellyfin server/container, not your browser's machine. LAN addresses are not generally prohibited.

    The URL guard rejects specified cloud-metadata hosts/IPs, unspecified addresses such as `0.0.0.0`, IPv4 `169.254.0.0/16`, and IPv6 link-local addresses (`fe80::`). A computer name that leads to a normal address as well is used by the normal one. The container aliases `host.containers.internal` and `host.docker.internal` have limited exceptions for host mappings in that range; metadata ranges remain blocked. Use the alias rather than a literal link-local IP where your container runtime provides it.

    Queue, Calendar, and title-lookup errors identify the affected instance for administrators. Everyone else reads only that some downloads or releases can't be shown right now and that an administrator can see why. The same error notification will not keep repeating until the connection recovers, so check the browser console and server logs even if you see no new notification. History errors appear in server logs rather than the named instance errors shown for the queue.

If settings show an unreadable Sonarr/Radarr instance list, saving other settings preserves its stored value. Corrupt lists do not trigger legacy fallback. Recover from a backup where possible.

!!! warning "Reset replaces the unreadable configuration"
    **Reset Sonarr instances (clears stored value)** or **Reset Radarr instances (clears stored value)** asks for confirmation. Saving afterward clears the unreadable entries. Recreate the cards and save only when you are ready to replace that configuration.

### Tags Not Syncing

Tag sync copies source tags into Jellyfin metadata. Check the task first, then distinguish missing metadata from missing tag links.

1. Under [**\*arr** → **Tags Sync**](../open-in-jellyfin.md?tab=arr&card=tags-sync), turn on **Enable Tags Sync**, configure complete enabled Sonarr/Radarr instances, then click **Apply**.
2. Run **Sync Tags from \*arr to Jellyfin** from **Scheduled Tasks**. Saving alone does not run it, and the task has no default triggers. Add your own trigger for recurring runs.
3. Check that source tags exist.
4. If **Sync to Jellyfin Filter** is set, use comma- or semicolon-separated source names without the prefix. Putting each name on a new line does not work for sync, even though the form suggests it.
5. Inspect the Jellyfin item's metadata tags. **Tag Prefix** is added during sync; source tags do not need to contain it.
6. Check task/server logs for a failed or disabled instance and review cleanup before running again. A run that could not read Radarr or Sonarr shows as failed in Scheduled Tasks, logs `Radarr could not be read` or `Sonarr could not be read`, and leaves that service's tags as they are. An instance that is retired but still enabled keeps doing this: disable it.

!!! warning "Preserve tags while investigating"
    **Clear old tags before sync** removes tags starting with the current prefix even on unmatched items or when a source answers with no tags. A source that cannot be read keeps its items' tags for that run. Turn it off if you need to preserve existing tags. Changing the prefix does not remove tags bearing the old prefix.

If tags are present in metadata but missing as links:

1. Check **Show synced tags as links**, the exact prefix spelling/case, and **Tag Filters**.
2. Use one unprefixed name per line for **Show as Links Filter** and **Hide Specific Links Filter**. The hide filter wins.
3. After updating metadata, open the title again. Changed filters apply at once.

Seeing existing tag links does not require administrator status or **Enable Tags Sync**.

??? info "Tag matching and prefix behavior"
    Movie sync matches TMDB IDs; series sync matches IMDb IDs, not the TVDB ID used by Sonarr item links. Sync updates movies and series in your library, excluding virtual placeholders.

    Keep **Tag Prefix** nonempty. Settings save a blank value as the default, `JE Arr Tag: `, and sync and displayed tag links also use `JE Arr Tag: ` for a blank or unset stored prefix. See [tag settings and examples](arr-features.md#arr-tags).

### Calendar Not Loading

A blank Calendar page and a Calendar with no events need different checks. Start by confirming the page is enabled and opens from the right place.

1. Under [**Pages** → **Calendar Page**](../open-in-jellyfin.md?tab=pages&card=calendar-page), turn on **Enable Calendar Page**.
2. Verify at least one source: a complete enabled Sonarr/Radarr instance, or both **Shoko URL** and **Shoko API Key**. A Shoko-only Calendar needs neither Sonarr nor Radarr. **Enable \*arr Links on Detail Pages** is not required.
3. Check how you are opening it: standalone, Plugin Pages, native Home tab, or Custom Tabs. Use the matching entry point; see [page placement](arr-settings.md#page-placement).
4. Distinguish a blank/unready page from **No upcoming releases**. The former points to client injection or placement; the latter can be successful loading with no visible events.

??? info "Page entry points and loading diagnostics"
    For standalone mode, use `/web/index.html#/calendar`, including the deployment's Jellyfin base path. When a detected Plugin Pages integration is selected, open its registered Calendar entry instead. Plugin Pages 3.0+ supports live registration; restart for older versions or if logs say live registration failed.

    Plugin Pages loads an authenticated Calendar fragment from `/JellyfinEnhanced/calendarPage`, registered as `Jellyfin.Plugin.JellyfinEnhanced.CalendarPage`. Requests uses `/JellyfinEnhanced/downloadsPage`, registered as `Jellyfin.Plugin.JellyfinEnhanced.DownloadsPage`. These fragments are not replacements for the standalone hashes. They wait up to five seconds for the JE module before showing **Jellyfin Enhanced not ready.** Check script injection, failed asset loads, and browser-console errors separately from service credentials.

    For Custom Tabs, use your browser's developer tools to check the active Home tab for `.jellyfinenhanced.calendar` or `.jellyfinenhanced.requests`. A missing marker means the tab needs its Calendar or Requests HTML; a present but empty marker means JE has not loaded or displayed the page. If automatic creation failed, use **Retry** on the plugin detection banner or reload and save again. A saved JE configuration does not guarantee that the companion tab was created.

    Native tabs use generated Home links containing a current `tab` index and stable `jeTab=calendar` or `jeTab=requests`. Do not reuse a fixed tab index. Jellyfin 12's experimental layout can hide the tab-strip button; use header access. Companion-plugin navigation depends on layout and viewport; Modern Layout sidebar access is mobile-only.

#### Empty or incomplete Calendar results

Filters can hide events even when a source loads successfully. Check the visible controls first, then access and source settings.

1. Return to **Today**, change the view, and clear selected chips and **NOT**. **AND** between mutually exclusive release categories can show nothing.
2. Turn on **Unmonitored** if the missing upstream event is unmonitored; it is excluded by default.
3. Check **Filter by Library Access** and your Jellyfin library permissions. For an account limited to some libraries, a future title whose root folder cannot be tied to an accessible library is hidden, as are unmatched Shoko events.
4. Review **Show Requested Only (Default)** and **Force Only Requested Items**. These need request data for your linked Seerr account; they exclude Shoko events. Forced mode hides the **Requests** chip.
5. For Shoko, verify the six episode-type switches; only **Episodes** defaults on. Enter both **Shoko URL** and **Shoko API Key**. A URL without a key, or a key without a URL, produces an error. Check Shoko API v3 access and server logs.
6. Check [Hidden Content filtering](#hidden-content-filtering) and named source failures.

??? info "Highlighting, matching, and event times"
    Watchlist highlighting uses Jellyfin's like (Likes) flag, not the favorite (heart) flag. Under [**Seerr**](../open-in-jellyfin.md?tab=seerr&card=watchlist), **Requested media goes on the requester's watchlist** and **Seerr to Jellyfin: add Seerr watchlist items to Jellyfin** set this flag for matching library items; see [Seerr settings](../seerr/seerr-settings.md). Watched markers reflect whether you have played or started the matched episode or movie; watching other episodes does not mark an upcoming episode.

    If an available event does nothing when clicked, confirm Jellyfin has scanned and matched it. The **Available** arrow opens details rather than starting playback. A Shoko event is **Available** when Shoko reports an episode file. Shoko matching needs `Shoko Series`/`Shoko Episode` provider IDs. Unmatched anime may still offer an administrator's **Open in Shoko** link. Event dates use your browser's local time. Shoko air dates are also converted to your browser's local time, so depending on your timezone an event can show a time or appear on the previous day.

#### Blank screen / Cannot find module error

If Calendar or Requests is blank and the console shows `Cannot find module './'`, Cloudflare Rocket Loader may be interfering with JavaScript module loading. This symptom alone does not prove the cause.

1. In the Cloudflare dashboard, select your domain.
2. Open **Speed** → **Settings** → **Content Optimization** and turn **Rocket Loader** off. Use a configuration rule for your Jellyfin hostname if you need to limit the change.
3. Reload and compare the result.

See [Cloudflare's Rocket Loader instructions](https://developers.cloudflare.com/speed/optimization/content/rocket-loader/enable/) and [issue #570](https://github.com/n00bcodr/Jellyfin-Enhanced/issues/570).

### Requests Page Issues

The shared **Requests** page combines **Downloads**, Seerr **Requests**, optional **Issues**, and **History**. For request-list permissions, approval/decline, issues, or **Coming Soon**/**Orphaned** states, see [Seerr features](../seerr/seerr-features.md).

There is no independently enabled second Seerr Requests page.

#### Downloads Not Showing

Check the queue source and your access rules if Downloads is empty. Administrators and viewers can get different results.

1. Under [**Pages** → **Requests Page**](../open-in-jellyfin.md?tab=pages&card=requests-page), enable **Enable Requests Page** and **Show Downloads in Requests Page**.
2. Verify complete enabled Sonarr/Radarr cards and use **Test**. Confirm the upstream queue contains records.
3. Compare administrator and viewer results. With **Filter Downloads by User Requests** on, administrators bypass filtering. Viewers need enabled/configured Seerr, a linked account, and requested titles.
4. Clear download search/status selections and check Hidden Content filtering.
5. As an administrator, inspect named queue errors and server logs; other users aren't told which instance failed. Healthy instances can return data despite another source failing.

Auto-refresh is not required for the initial load. Neither queue nor History requires **Enable \*arr Links on Detail Pages**.

!!! warning "Turning off ownership filtering shares download titles"
    Turning off **Filter Downloads by User Requests** exposes other users' queue/history titles to authenticated viewers, subject to the independent History administrator restriction.

??? info "Queue limits and ownership matching"
    JE reads one queue page of up to 1,000 records per instance. Viewer requests match by TMDB ID and media type. No linkage/requests or missing upstream TMDB IDs can produce empty results.

#### Status Not Updating

Requests can refresh itself while you follow a download. If its status looks stale, check refresh settings and the upstream service.

1. Check **Enable Auto-Refresh** and **Poll Interval (seconds)**.
2. Use the refresh button at the right of the **Requests** title to reload enabled sections.
3. If the upstream queue is stale too, investigate the downloader or upstream import.

| Setting | Default | What it does |
|---|---|---|
| **Enable Auto-Refresh** | On | Refreshes enabled sections. |
| **Poll Interval (seconds)** | 30 | Sets the refresh interval; form range 30–300 seconds. |

??? info "Polling and server caching"
    Polling stops when you leave the standalone page or switch away from its native Home or Custom Tabs tab. With Plugin Pages, it can keep refreshing after you navigate away, until you reload or close the browser page. Hidden browser tabs are always skipped.

    Queue and History have separate shared server caches with a lifetime tied to the interval, clamped to 5–300 seconds internally. A manual refresh may still return cached data.

**Completed** describes transfer completion; **Importing**, **Warning**, and **Failed** come from upstream tracking. A finished download that Sonarr/Radarr won't import (import blocked) or flags as an error shows as **Warning**, not **Completed**; one they have marked as failed shows **Failed**. **Delayed**, **Download client unavailable** and **Fallback** are shown as Sonarr/Radarr report them. Check Sonarr/Radarr's import errors and Jellyfin scanning when 100% progress does not become library availability. Seerr availability updates are separate; see [Seerr settings](../seerr/seerr-settings.md) for its library-sync controls.

#### Rows with a message over them

Requests, Calendar, Recommendations, Bookmarks and Leaving Soon open with what they showed you last and update it as soon as the answers are there. When an answer does not come, the rows stay and the usual message, such as **Unable to load requests**, stands above them until it can be read again.

The rows are kept in your browser, for your account only, in the calendar with the marks for what you have watched or put on your watchlist, and shown for up to 36 hours (the download queue for 10 minutes). They are deleted when you sign out, when Jellyfin opens there and asks you to sign in, for example because the device was removed or the password changed, when another user signs in there, and when your rights, a JE setting or the titles you hide or guard change. Otherwise they are deleted when you next open Jellyfin in that browser, signed in, more than 36 hours after you last had one of these pages open. The rows of Requests are kept with who asked for a title, if you may see that. A title that you may no longer see because its own rating or tags were changed can stand there until the current answer has come.

JE cannot delete anything while Jellyfin is closed. If you close the window without signing out and nobody opens Jellyfin there again, the rows stay on that computer. On a computer you share, sign out.

#### History missing or shorter than expected

History shows recent import results, rather than a full archive. Check section and access settings if it is missing.

1. Keep **Show Downloads in Requests Page** and **Show Download History Section** on.
2. Check **Restrict Download History to Admins**. It hides History from ordinary viewers and is enforced server-side.
3. Check ownership filtering; it also applies to History.

??? info "History record limits"
    JE reads the latest 200 history records per instance, retains import/failure events, groups Sonarr records by download ID and season, and keeps at most 200 merged cards before viewer filtering and pagination. **Imported**, **Import Failed**, and mixed **Partially Imported** groups are shown; grabs, renames, and deletions are omitted. This is a recent window, not a full archive. **Unable to load history** means an instance's history could not be read and there was nothing else to show. When other instances still returned rows, no notice appears. The server logs give the cause.

### Search and Manage not working

The item-menu **Search in Sonarr/Radarr**, **Interactive Search**, and **Manage** rows are administrator tools. Check the switches and the item first if they are missing.

1. Sign in as a Jellyfin administrator.
2. Under [**\*arr** → **Search & Manage**](../open-in-jellyfin.md?tab=arr&card=search-manage), turn on **Enable Search in the item menu**. **Manage** also needs **Enable Manage (monitor and add)**.
3. Check that an enabled Sonarr card (for series, seasons, and episodes) or Radarr card (for movies) has **URL** and **API Key**.
4. Open the menu of a single movie, series, season, or episode. Menus for several selected items, and other item types, don't get the rows. **Interactive Search** isn't offered for a whole series; open a season or an episode.
5. On the TV layout, if a card's menu has no rows, open the item's details page and use its **More** button.

| Message or symptom | What to check |
|---|---|
| **This item has no TMDB, TVDB or IMDb id…** | Identify the item in Jellyfin. Sonarr matches by TVDB id, then TMDB, then IMDb; since Jellyfin 10.9 TVDB ids need the separate TVDB plugin, so TMDB-only libraries rely on the TMDB or IMDb id. |
| **This item isn't in any configured Sonarr or Radarr instance yet.** | Add the movie or series with **Manage** → **Add to**, or in the arr. For a season or episode, add its series first. |
| Interactive Search, **Add**, or a Monitored switch fails after about 60 seconds, often with HTTP 504 (524 behind Cloudflare) | A reverse proxy stopped waiting for Jellyfin. The server gives Interactive Search up to about 2 minutes (indexers alone can take 90 seconds), **Add** up to 60 seconds, which is exactly nginx's default `proxy_read_timeout`, and a monitoring change or **Search** up to 45 seconds. Raise the proxy's read timeout for `/JellyfinEnhanced/arr/search/` to at least 120 seconds (for nginx, `proxy_read_timeout 120s;` in that location). Cloudflare's proxy waits at most 100 seconds on most plans, so a long Interactive Search can still end with 524 there. An add or a monitoring change cut off by the proxy may still have gone through; JE says so instead of reporting a failure. |
| `redirected (redirects are not followed)` | Search and Manage don't follow HTTP redirects, so the API key never goes to another address. Enter the final address in the instance's **URL**: the right scheme (`https://`), host, port, and base path. Item links and Downloads may still work with the old address because they follow redirects. |
| `two instances share this name; rename one in the *arr settings` | Give each Sonarr or Radarr instance its own name and save. Instances that share a name are skipped. |
| **This release list has expired.** | Click **Search again**. Lists expire after 30 minutes, after many newer searches, when JE's settings are saved, or when the arr no longer has the release. |
| **Couldn't confirm the result. The action may still have gone through…** or **Couldn't confirm the search on {instance}…** | The action may have reached the arr. Check **Downloads** or the arr's queue before trying again. |
| **Add** or a Sonarr season or episode switch says it **couldn't confirm** the change after an upstream HTTP 500 | JE received an error on the write and could not confirm the result by reading the title or monitoring state back. Check the title or switch directly in Sonarr or Radarr. |
| **A monitoring change was refused because the instance settings changed** | Manage reloads the tracking check. Review the new instance’s switch before trying again. |
| **A previous change to this series hasn't settled yet** | JE deferred a series, season or episode monitoring change because Sonarr may still apply the earlier write for that series. Wait about two minutes after the original warning, then check the series and retry if needed. |
| **Some Sonarr or Radarr instances couldn't be read.** | The named lines below the message identify the incomplete tracking or queue checks. The tracking check has 15 seconds to resolve instances and returns the ones it found by then. Use **Test** on that card. Manage keeps the rows it already read if a later page fails or it reaches the 1,000-record read limit or ten-second budget for an instance. The combined response can show up to 500 matching rows. |
| Season or episode actions hit the wrong season | Jellyfin's season and episode numbers differ from Sonarr's, for example DVD order against aired order. Episodes with their own TVDB id still match correctly. |

??? info "What Search and Manage read and send"
    Every action runs on the Jellyfin server with the instance's **URL** and **API Key**; URL mappings only change browser links. Search and Manage answers never contain arr addresses or keys. A search, grab, add, or monitoring change is sent once and not retried; a timeout, a dropped connection, or a proxy's gateway timeout or bad gateway (408, 502, 504, 520, 524) after the request was sent shows the "no answer" message instead of an error. JE’s definite grab and add failures use HTTP 502 with `outcomeUnknown: false`. Manage refreshes the tracking instances’ download queues every 10 seconds for about 10 minutes while the dialog is visible. If the tracking check is incomplete and found no targets, use **Try again** to reload it.

### Download progress or page refresh not working

The download ring and the import pickup are administrator tools that ride on Search and Manage.

1. Sign in as a Jellyfin administrator.
2. Under [**\*arr** → **Search & Manage**](../open-in-jellyfin.md?tab=arr&card=search-manage), check that **Enable Search in the item menu** is on, and **Show download progress on artwork** or **Pick up Sonarr/Radarr imports right away and refresh open pages** is on.
3. Check that an enabled Sonarr or Radarr card has **URL** and **API Key**, and that the title is in that instance's download queue (**Downloads** page or the arr's **Activity** → **Queue**).

| Symptom | What to check |
|---|---|
| No ring on any card or poster | The switches and administrator sign-in above. |
| The ring shows on both copies of a title (HD and 4K) | Add [Path Mappings](arr-settings.md#path-mappings-per-instance) on each instance so JE can match the download to one copy. |
| The ring stays after the download finished | It shows **Almost ready** until the arr imports the file and Jellyfin reads it. An import that needs attention in the arr's queue keeps it there. |
| The file was imported but the open page doesn't change | JE waits while you type, click, have a dialog or menu open, or play something. A season or series page refreshes once per visit; open it again, or come back to it with Back, for later episodes. Check [Path Mappings](arr-settings.md#path-mappings-per-instance) when Jellyfin and the arr use different folders. |
| A brand-new movie or series doesn't appear | Imports are picked up only for titles already in Jellyfin. New titles wait for Jellyfin's library scan or real-time monitoring. |
| **Path Mappings** shows a line in red, or **Apply** names a line | Each line needs exactly one `|` and an absolute path on both sides, with no `.` or `..` folder name and no control character such as a tab. The server ignores that line until it is fixed. |

??? info "What the ring and the refresh read"
    The browser asks JE's server, never Sonarr or Radarr. Answers carry only Jellyfin item ids and progress, no titles, addresses, or keys, and the server refuses them for anyone who isn't an administrator. When a switch is off, or Search is off, the server answers that the feature is disabled and the browser stops asking until it is switched on again. When the server doesn't answer, the browser retries after 5, 15, and 60 seconds.

### Hidden Content filtering

Hidden Content filters remove matching hidden items from selected parts of Calendar and Requests. You can change your personal filters.

1. Check that the server's **Enable Hidden Content** and your personal **Enable Content Hiding** are both on.
2. Open your personal **Hidden Content** settings and review **Filter Calendar** and **Filter Requests**. Open pages follow at once.

| Setting | Default | What it does |
|---|---|---|
| **Filter Calendar** | On | Admin starting value; you can override it with personal **Filter Calendar**. |
| **Filter Requests page** | On | Admin starting value; you can override it with personal **Filter Requests**. |

**Filter Calendar** hides matching items in **Month**, **Week**, and **Agenda**; hidden items remain visible in **Day**. **Filter Requests** hides matching items in **Downloads** and **Requests**, while **History** and **Issues** remain unchanged. See [Hidden Content](../enhanced/enhanced-features.md#content-management).

### Diagnostic endpoints

Use the signed-in web client's network panel to inspect responses when the checks above do not explain the problem. The routes and limits below help identify where a request fails.

??? info "Authenticated routes and response limits"
    These routes use the `/JellyfinEnhanced` prefix and Jellyfin authentication. Inspect responses from the signed-in web client's network panel; use [the API reference](../advanced/api.md) for broader API details.

    | Endpoint | Access / diagnostic use |
    |---|---|
    | `GET arr/validate/sonarr?url=…`, `GET arr/validate/radarr?url=…` | Administrator; the **Test** action sends the service key in `X-Arr-ApiKey`, not the URL. |
    | `GET arr/identify-url?url=…` | Administrator; probes a supplied URL to identify its service, not an owning instance. |
    | `GET arr/series-slug?tvdbId=…` | Administrator; one title against the first enabled Sonarr instance. |
    | `GET arr/series-slugs?tvdbId=…` | Administrator; one title across enabled Sonarr instances, with matches/errors. |
    | `GET arr/movie-instances?tmdbId=…` | Administrator; one movie across enabled Radarr instances, with matches/errors. |
    | `GET arr/links?tmdbIds=…&tvdbIds=…` | Administrator; batches comma-separated positive IDs, ignoring malformed/duplicate entries; requires at least one and permits at most 100 distinct parsed IDs combined. |
    | `GET arr/search/context?itemId=…`, `GET arr/search/status?itemId=…` | Administrator, with **Enable Search in the item menu** on (otherwise `404`); what the Search and Manage dialogs read: matched instances with per-instance errors, and the item's queue rows. |
    | `GET arr/queue` | Signed-in viewer while **Enable Requests Page** is on, administrators always (others get `404`); applies request-ownership filtering. |
    | `GET arr/history?take=…&skip=…` | As `arr/queue`; empty while **Show Downloads in Requests Page** or the history is off; applies administrator restriction and ownership gates. `take` defaults 20, capped at 50; `skip` defaults 0 and cannot be negative. |
    | `GET arr/requests?take=…&skip=…&filter=…&userOnly=…&fields=…` | Signed-in linked viewer with configured Seerr for data; `take` defaults 20, capped at 200, `skip` defaults 0/nonnegative, `userOnly` defaults false; `fields=keys` returns only `type` and `tmdbId` per request (not for `processing`/`comingsoon`). See Seerr features for visibility permissions. |
    | `POST arr/requests/{requestId}/approve`, `POST arr/requests/{requestId}/decline` | Linked Jellyfin administrator or Seerr user with `ADMIN`/`MANAGE_REQUESTS`; missing identity/link/permission can fail separately. |
    | `DELETE arr/requests/{requestId}` | Linked user who made the request, or a linked Jellyfin administrator or Seerr user with `ADMIN`/`MANAGE_REQUESTS`; others get `403`. Deletes only the request record. |
    | `GET arr/calendar?start=…&end=…` | Signed-in viewer; library filtering applies. Defaults to today UTC through 90 days; invalid dates keep defaults, reversed ranges swap, and ranges over 365 days are capped. Releases may be up to a minute old; **Try again** on the page (`anew=true`) asks Sonarr and Radarr anew. |
    | `POST arr/calendar/user-data` | Signed-in viewer; reads caller-specific watchlist/watched flags for supplied events, without saving preferences. The Calendar page gets them with the events (`GET arr/calendar?states=true`). |

    Enabling or disabling a page controls its display and navigation. With the Calendar or Requests page off, `arr/calendar`, `arr/queue` and `arr/history` answer only administrators; other data-reading APIs stay on. Batch links return per-ID `matches`/`errors`; absent instances yield empty results, while all-disabled or corrupt configuration can report errors. Bazarr has no dedicated integration endpoint; Shoko data is available through Calendar.

## Support

Check the [FAQ](../faq-support/faq.md) and [issue-reporting guide](../faq-support/report-issues.md). You can report issues on [GitHub](https://github.com/n00bcodr/Jellyfin-Enhanced/issues).

Include:

- Plugin and Jellyfin versions.
- Layout and page-placement mode.
- Affected service and instance.
- Differences between administrator and viewer results.
- Relevant browser, server, and upstream errors.

!!! warning "Remove credentials before sharing"
    Remove API keys and authentication tokens from logs or screenshots.
