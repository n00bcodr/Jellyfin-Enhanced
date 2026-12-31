# Troubleshooting installation

Use this page when JE is missing, its web scripts fail to load, or an update leaves old behavior behind. For the installation sequence, use the [Installation Guide](installation.md). Check [Compatibility](../getting-started/compatibility.md) before diagnosing a client or layout issue.

## Plugin Not Appearing After Installation

Check that Jellyfin has loaded the server plugin first. If it has, troubleshoot the personal panel next.

1. Check Jellyfin's installed plugins for **Jellyfin Enhanced**. Confirm it is enabled and that you restarted Jellyfin after installation or an enable/disable change.
2. Check the Jellyfin server log for plugin-loading errors. Record the running Jellyfin version and the build you installed.
3. Check the loaded JE version using the address in the details below.
4. If the server plugin loads, continue with [Scripts Not Loading](#scripts-not-loading).

??? note "Details"

    Open `/JellyfinEnhanced/version` on the same server. Include your Jellyfin base URL prefix if configured. A successful response reports the loaded JE version; you do not need to sign in. A 404 can mean the plugin did not load or your proxy did not send the request to Jellyfin.

    Clearing browser caches cannot repair a server plugin that failed to load.

### Unsupported Jellyfin version

This release supports Jellyfin 12.x. On Jellyfin 13 and newer the administrator page shows **This Jellyfin version is not supported yet** and the startup log reports `UNSUPPORTED JELLYFIN VERSION`. Replacing the file or restarting won't help. Stay on Jellyfin 12.x until a JE release lists Jellyfin 13 support.

??? info "How it works"

    For administrator diagnostics, authenticated `GET /JellyfinEnhanced/host-compat` reports the build target, server version, whether the server is unsupported and whether the plugin file changed after it was loaded. A signed-out request or an ordinary user cannot use it. There is no configuration switch to disable the compatibility check.

## Scripts Not Loading

Check the page Jellyfin sends to your browser, then check whether JE's scripts load.

1. Open browser developer tools with ++f12++.
2. Select the **Network** tab and reload the web client.
3. Follow the page and request checks below.

!!! note

    Keep your server's base URL prefix on all requests below.

### Check the served page

Look for JE's script in the original page response. Scripts may change the page after it loads, so inspect the response in **Network**.

1. Inspect the HTML response and look for `/JellyfinEnhanced/script?v=…`.
2. If it is missing, compare direct Jellyfin access with access through your proxy. The proxy may serve an old saved page or a separately hosted web interface.
3. Check server logs and the loading setting described below.

An independently served web client does not automatically receive JE's injection. See [Compatibility](../getting-started/compatibility.md) for the client requirements.

??? info "How it works"

    Normal injection applies to GET requests whose paths end in `/web`, `/web/`, or `/web/index.html`, including a base URL prefix. The response must be HTTP 200 with an HTML content type and a closing `</body>`. JE skips injection if a JE script reference is already present.

    Check server logs for `Script injection middleware error`. Also check whether `DisableScriptInjectionMiddleware` was deliberately changed in the configuration file. Its default is `false`. Setting it to `true` makes JE add its script to `index.html` when Jellyfin starts. There is no control for it on the administrator settings page. See [Permission Issues](#permission-issues) for this older loading method.

### Check client requests

Check the script requests for a failed download or a response that contains the wrong kind of content.

1. Filter **Network** requests by `JellyfinEnhanced`.
2. Check the status, response type, and response body of the script request and the `/JellyfinEnhanced/bundle.js?g=…&v=…` requests. JE makes one when the page loads and more later, as you open pages or features that need other scripts.
3. Check browser messages for blocked scripts, browser extensions, content-security-policy errors, or failed assets.

A TV or another browser from before Chromium 80 first reports a syntax error in `/JellyfinEnhanced/script`, then asks for it again with `old=1` at the end of the address. That is normal: the second answer is the copy for older browsers. If JE is missing on such a device only, check that your proxy passes the whole address on, and that the browser is [new enough](../getting-started/compatibility.md#older-browsers-and-smart-tvs).

Administrator diagnostic setting, under [**Admin** → **Developer Settings**](../open-in-jellyfin.md?tab=admin&card=developer-settings):

![Developer Settings with the Dev Mode switch](../images/admin/developer.webp)

| Setting | Default | What it does |
| --- | --- | --- |
| **Dev Mode** | Off | Stops reusing saved scripts and loads them individually so you can diagnose loading errors. |

Leave **Dev Mode** off for normal use. If you change it for diagnosis, save and reload the client. After an update, start with a hard refresh. Use the targeted controls below if only scripts, translations, tags, or images remain out of date.

??? info "How it works"

    JE loads its scripts in groups, several at a time, from `/JellyfinEnhanced/bundle.js?g=…&v=…`; `g` lists the groups in that request. It loads the groups a page needs when the page loads, and the rest only when you open a page or use a feature that needs them, so a failure can appear later in a session rather than at sign-in. If a request fails, JE tries loading that request's scripts individually. If you see individual requests, check the console for the original failure and whether loading recovered. You do not need to sign in to request the bundles or their diagnostic source map at `/JellyfinEnhanced/bundle.js.map`.

    A 404 suggests a missing route or proxy path problem. An HTML login page returned for a JavaScript request suggests proxy authentication or rewriting.

### Background tasks are separate

Run **Jellyfin Enhanced Startup** manually after fixing an error that stopped JE's background services from starting. For a missing script with normal settings, use the page and request checks above.

??? info "How it works"

    **Jellyfin Enhanced Startup** runs when Jellyfin starts. On a slow start Jellyfin may pass over the task, and the task list then still shows the run of an earlier start; JE does the same work without it, as soon as Jellyfin is ready. The first run by hand within a minute of that adds nothing, the next one does all of it again. The task starts JE's background services and runs **Refresh Tag Cache** if the server tag cache is enabled and empty, unless the cache is idle because nothing reads it (then nothing is loaded or built until something does). JE normally adds its script when Jellyfin serves the web page.

    If you deliberately chose the older method that writes to `index.html`, running the task also retries that operation.

## Update Not Working

Confirm Jellyfin restarted with the updated plugin, then check for an old page or script in your browser or proxy cache.

1. Compare `/JellyfinEnhanced/version` with the version shown by the installed plugin. Confirm the server restarted after the update.
2. Check [Unsupported Jellyfin version](#unsupported-jellyfin-version) if you upgraded Jellyfin.
3. Hard-refresh the browser, then compare the served script tag and script/bundle responses using [Scripts Not Loading](#scripts-not-loading). Check proxy caching if local access works but remote access does not.
4. If the installed plugin files are still wrong, back up configuration/data, remove the affected JE installation through the plugin manager, and restart. Use the [Installation Guide](installation.md) to install it again.

??? note "Details"

    Uninstalling JE attempts to remove any old script added to the web files and leaves your saved user data in place. Reinstalling or downgrading the plugin does not restore earlier settings; restore a backup separately if you need them. See [Settings Overview](../getting-started/settings-overview.md) for backups and restoration.

### Preferences changed after an upgrade

If your preferences, bookmarks or hidden titles disappeared after an upgrade on Linux, update JE and restart Jellyfin. JE then puts back what an earlier version left in a `.case-rename-…` folder. Of two copies of a file it keeps the newer one, so settings you have saved since are not replaced by older ones.

If something is still missing:

1. Look for `Failed to migrate` in the server log. It names the user folder and the reason, for example a full disk. JE leaves such a folder as it is, so once the reason is gone another restart brings the rest back. If it does not, go on.
2. Stop Jellyfin and back up the lowercase folder and every folder whose name starts with the same ID.
3. Compare their files and copy the versions you want to keep into the lowercase folder. Replacing a file replaces all the settings or bookmarks inside it; keep the backups.
4. Start Jellyfin and reload your client to check the restored data.

??? info "How it works"

    JE stores each user's data in a folder named with their lowercase ID, without hyphens. When Jellyfin starts, JE checks older uppercase or hyphenated folders and renames them if the lowercase folder is missing. If a hyphenated old folder and the lowercase folder both exist, JE tries to keep the newer copy of each file; the lowercase folder's copy wins when modification times match. It chooses whole files rather than combining the bookmarks or settings inside them. Keep `.pre-case-merge-…` file backups and `.migrated-…` copies of old folders when investigating unexpected changes.

    On a case-sensitive filesystem, such as a typical Linux installation, you can have separate uppercase and lowercase folders for the same user. JE merges them in the same way. Earlier versions could move the uppercase folder to a `.case-rename-…` name and then stop because the lowercase folder already existed; JE recognizes those folders at every start and merges them too.

## Plugin Restart Required

If the configuration page shows **Plugin restart required** or the logs contain `STALE PLUGIN BUILD:`, the plugin file on disk was replaced after Jellyfin loaded it. Jellyfin's **Dashboard** → **Restart** restarts the server inside the same process and keeps the previous build loaded in memory. Do a full process restart:

- Linux service: `sudo systemctl restart jellyfin`
- Docker: `docker restart <container>`
- Windows: stop and start the Jellyfin service

Refresh the configuration page after Jellyfin starts again. If the warning is still there, reinstall the plugin from the catalog, then restart the process again.

## Permission Issues

Find the path and operation in the full error before changing permissions. The account running Jellyfin needs write access to plugin configuration/data and log storage.

Normal script loading does not need a writable web directory. Use the table to check the affected storage.

| Failing path or operation | What to check |
| --- | --- |
| User document, such as `settings.json` or `bookmark.json` | Write access to JE's user-data directory for the account running Jellyfin. |
| `custom_branding` upload | Administrator access and write access to branding storage. |
| `cdn-cache` | Write access to JE's asset-cache storage. |
| `JellyfinEnhanced_yyyy-mm-dd.log` | Write access to Jellyfin's configured log directory. |
| `index.html` | Whether the operation is old-tag cleanup or deliberately enabled legacy injection. |

See [Settings Overview](../getting-started/settings-overview.md) for actual storage locations and backup boundaries.

### Old-tag cleanup and the legacy fallback

Check whether JE was removing an old script tag or using the older method that writes a new one. An `index.html` error does not mean every installation needs that older method.

1. Find Jellyfin's configured web directory and inspect its `index.html` for the old JE tag.
2. Identify whether the error is reading the file or writing the cleaned version.
3. Back up the file before removing an old tag or making a narrowly scoped permission change.

??? info "How it works"

    JE can attempt to remove an old JE script tag from the configured web directory's `index.html`. An error such as `Error during cleanup of old script from index.html` does not mean every installation needs on-disk injection.

    JE only writes its script to `index.html` at startup if you deliberately set `DisableScriptInjectionMiddleware=true`. To return to normal script loading, restore the default `false` and restart. File Transformation is not required for JE's normal loading method; see [Compatibility](../getting-started/compatibility.md) for companion-plugin roles.

### Platform-Specific Permission Issues

These checks apply to the failing storage path, or to web-file cleanup/legacy injection when those operations are actually involved. Paths and service identities vary by installation.

#### Docker

Check the container's actual Jellyfin UID/GID, the affected bind mount or volume, host ownership, and whether the mount is read-only.

Normal JE installations do not require an `index.html` bind mount.

??? note "Details"

    A path such as `/jellyfin/jellyfin-web/index.html` is an example, not a requirement for every image.

    If you deliberately maintain an `index.html` bind mount for the older script-loading method, update it when you upgrade the container's web interface. An old copied page can break after a Jellyfin upgrade. To return to normal loading, set `DisableScriptInjectionMiddleware=false` and restart Jellyfin.

#### Windows

Identify the account that actually runs the Jellyfin service or process. Check that account's permissions on the specific failing configuration, log, or web file. Do not assume the account is `NETWORK SERVICE` or grant write access to the entire installation tree.

#### Linux

Identify the service user and configured data, log, and web paths. Check ownership, parent-directory access, mount flags, and any service or security-policy restrictions for the failing operation. Avoid recursive ownership or permission changes across system installation directories.

## Stale caches or missing assets

Use the action that matches the stale or missing content. Clearing all browser storage is not routine maintenance and does not replace saved server preferences.

| Symptom | Targeted action |
| --- | --- |
| Old scripts after an update | Hard-refresh; inspect the script version and proxy cache using [Scripts Not Loading](#scripts-not-loading). |
| Stale translation strings | Personal **Language Settings** → **Clear Translation Cache** has this browser fetch its translations again. **Refresh Translation Cache** does so for all clients. See [Translation Updates](../faq-support/contributing-translations.md#translation-updates) for bundled-locale limits. |
| Stale browser tag data | With **Server-Side Tag Cache** off, use administrator **Overview** → **Quick Actions** → **Clear all client tag caches**, or [**Media Tags** → **Server** → **Clear All Client Caches**](../open-in-jellyfin.md?jeSection=media-tags&tab=server). Open pages drop their tags at once, others when they are opened. |
| Stale server tag data | **Refresh Tag Cache** updates changed entries and rebuilds the cache when needed. [**Media Tags** → **Server**](../open-in-jellyfin.md?jeSection=media-tags&tab=server) → **Rebuild Server Tag Cache** starts a full rebuild. |
| Missing locally mirrored icons or other CDN assets | Check asset requests and server logs; run **Refresh CDN Assets** after repairing upstream connectivity. See the details below for the request path. |

The admin controls for tag caching, under [**Media Tags → Tag cache & native posters**](../open-in-jellyfin.md?jeSection=media-tags&tab=server), are:

| Setting | Default | What it does |
| --- | --- | --- |
| **Server-Side Tag Cache** | On | Enables the server cache and its background maintenance. While no poster tag type, Native Poster Tags or the audio language sync is on for anyone, the cache stays idle (not loaded or maintained) until something reads it. |
| **Exclude libraries from the tag cache** | Off; no libraries selected | Excludes the selected libraries when the switch is on. Both the switch and a selection are needed. |
| **Persist Tag Fallback Cache in Browser Storage** | Off | Saves tag data in your browser when the server cache is off. |

See [Media tags](../enhanced/tags.md) if tags are missing or show incorrect information.

??? note "Details"

    **Clear all client tag caches** and **Clear All Client Caches** are both hidden while server caching is on. Use the server-cache actions instead.

    Turning off **Server-Side Tag Cache** checks **Persist Tag Fallback Cache in Browser Storage** automatically. Saving enables it whenever the server cache is off.

    **Refresh Tag Cache** runs daily at 03:00 by default. While the cache is idle it only checks whether something now reads it. Starting background services, updating the server cache, rebuilding it completely, and clearing browser caches are separate actions. Choose the one that matches your problem.

    For missing CDN assets, check `/JellyfinEnhanced/cdn/{source}/{path}` and server logs.

### CDN connectivity and limits

Restore your server's internet connection, then run **Refresh CDN Assets** if locally served images or icons are missing. JE serves saved copies through Jellyfin, but it still needs internet access to fetch assets it has not saved yet.

!!! note

    A fresh offline installation may be missing those files. Material Symbols fonts are included with the plugin.

??? info "How it works"

    JE downloads supported external images and other assets, stores copies, and serves them through your Jellyfin server.

    **Refresh CDN Assets** runs at startup and every 24 hours. JE and your browser keep downloaded assets for 24 hours before checking for updates. If JE cannot download an asset and has no saved copy, it waits five minutes before trying again. It can keep serving an older saved copy if the download fails. Each asset can be up to 8 MiB; JE removes older files to keep its saved copies within 512 MiB. These limits are fixed. If one download times out, the task continues with the remaining files unless you cancel it.

## Admin Config Page Tabs Not Switching

Compare direct local access with your remote URL. If the tabs work locally, check your proxy before changing plugin settings.

1. If you use Cloudflare **Rocket Loader**, try disabling it for your Jellyfin hostname and reload. It modifies script execution and can interfere with the admin page.
2. If the problem remains, check browser console and **Network** errors.

??? note "Details"

    The current tabs are [**Overview**](../open-in-jellyfin.md?tab=overview), [**Display**](../open-in-jellyfin.md?tab=display), [**Playback**](../open-in-jellyfin.md?tab=playback), [**Pages**](../open-in-jellyfin.md?tab=pages), [**Seerr**](../open-in-jellyfin.md?tab=seerr), [**\*arr**](../open-in-jellyfin.md?tab=arr), [**Elsewhere & Reviews**](../open-in-jellyfin.md?tab=elsewhere), [**Extras**](../open-in-jellyfin.md?tab=extras), [**Keyboard**](../open-in-jellyfin.md?tab=keyboard&card=keyboard-shortcuts), [**Admin**](../open-in-jellyfin.md?tab=admin), and **Docs**.

    A proxy authentication page returned in place of JSON or JavaScript is a different failure from an unreachable service. For Seerr and *arr, server connection URLs must be reachable by Jellyfin without an interactive browser sign-in; user-facing URL mappings are separate. Follow [Seerr settings](../seerr/seerr-settings.md) or [*arr troubleshooting](../arr/troubleshooting-support.md) for service-specific diagnosis.

### Plugin detection issue

Fix the failed plugin-list request, then click **Retry**. **Plugin detection issue** means JE could not reliably check optional plugins; it does not by itself prove a companion is missing.

After enabling or disabling a companion, restart Jellyfin so detection reflects the running plugins. See [JE Pages & Tabs](../getting-started/pages-and-tabs.md) for placement and registration requirements.

## Getting Help

Collect the failed request, console error, and relevant server log using [How do I gather logs for bug reports?](../faq-support/faq.md#how-do-i-gather-logs-for-bug-reports). Then [report an issue](../faq-support/report-issues.md) or use the [support channels](../faq-support/support.md).
