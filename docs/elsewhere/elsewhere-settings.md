# Elsewhere & Reviews Settings

Configure providers, TMDB reviews, release dates, and local reviews in **Dashboard** → **Plugins** → **Jellyfin Enhanced** → [**Elsewhere & Reviews**](../open-in-jellyfin.md?tab=elsewhere). Settings on this page are admin settings for the server unless marked per user. The [**TMDB**](../open-in-jellyfin.md?tab=elsewhere&card=tmdb) and [**AniList**](../open-in-jellyfin.md?tab=elsewhere&card=anilist) cards also appear on the **Services** tab as linked copies, so changing one changes the other. For viewer workflows, see [Elsewhere Integration](elsewhere-features.md).

## Prerequisites

Use a compatible Jellyfin web client with Jellyfin Enhanced loaded. See [Compatibility](../getting-started/compatibility.md) to check your client.

!!! note "A compatible web client is required"

    These panels depend on the web client's detail-page elements. Installing the server plugin does not add them to every native or third-party app.

!!! note "TMDB key and internet access"

    TMDB reviews and release dates need a TMDB API key; provider lookup and Seerr poster logos can instead use Seerr's streaming-provider data when no TMDB key is set and the Seerr integration is enabled (per-season providers still need TMDB). TMDB-backed features need outbound internet access from your Jellyfin server. Get the v3 API key from your [TMDB account's API settings](https://www.themoviedb.org/settings/api). Local reviews need no key, but the item still needs a TMDB identity.

??? info "How items are identified"

    Ordinary provider lookup finds a title through a TMDB external link in the detail section. A metadata ID alone is not enough to show this panel. Eligible season pages have a parent-series exception described under [Per-season providers](#per-season-providers). Reviews and release-date chips use IDs from Jellyfin item metadata instead.

## Setup

[Elsewhere & Reviews > TMDB](../open-in-jellyfin.md?tab=elsewhere&card=tmdb){ .je-open }

Set up the shared TMDB key first, then choose the Elsewhere features you want. The same key also serves JE's TMDB-dependent Seerr features.

1. Enter your **TMDB API Key**. Click **Test** beside it and read the feedback. This checks the entered key through Jellyfin, including an unsaved key; it does not save configuration.
2. Turn on **Enable Elsewhere**. Enter the key first if this checkbox is disabled.
3. Choose **Default Region**, such as `US`, `GB`, `DE`, or `AU`. Optionally configure **Default Providers**, **Ignore Providers**, and **Custom Branding**.
4. Turn on any review or release-date features you want, then click **Apply** to save the key.
5. Open a supported item detail page.

??? note "Configured key versus tested key"

    **Enable Elsewhere** ships on, but providers cannot work until a key is configured. Its checkbox depends on that key requirement. The server's configured-key flag only means the key is nonempty and non-whitespace; it does not mean the key passed **Test**.

## Configuration Options

[Elsewhere & Reviews > Elsewhere (Streaming Providers)](../open-in-jellyfin.md?tab=elsewhere&card=elsewhere-streaming-providers){ .je-open }

Use **Elsewhere (Streaming Providers)** to choose what appears in automatic detail-page results. The country and provider filters also affect logos on JE's Seerr cards.

Follow [Setup](#setup) to apply these server settings, then use the sections below to adjust countries and filters.

![Elsewhere provider and region settings](../images/admin/elsewhere.webp)

| Setting | Default | What it does |
| --- | --- | --- |
| **Enable Elsewhere** | On | Enables the detail-page provider panel with a configured TMDB key or, without one, the Seerr integration. |
| **TMDB API Key** | Empty | Supplies the server-side key shared by TMDB-backed features. |
| **Default Region** | `US` | Sets the automatic search country and the release-date country unless the viewer chooses a personal default. Empty falls back to `US`. |
| **Default Providers** | Empty | Shows all subscription providers when empty; otherwise permits only exact provider names. |
| **Ignore Providers** | Empty | Hides matching provider names after **Default Providers** is applied. |
| **Use each user's Seerr streaming region** | Off | Uses each user's Seerr **Streaming Region** (their own Seerr setting, else Seerr's global one, else US as Seerr does) ahead of the user's own Elsewhere country and the Default Region; needs the Seerr integration. If Seerr cannot be read, the Elsewhere country or the Default Region applies. Applies to the Elsewhere panel, Seerr poster logos, the More Info modal's streaming row, and release dates on item details and the Requests page. |
| **Per-season providers** | On | Enables automatic season lookup for default/aired-order series; users can opt out. |
| **Custom Branding Message** | Empty | Replaces the unavailable heading when no filtered automatic providers or season groups remain. |
| **Custom Branding Icon URL** | Empty | Adds an optional icon beside a nonempty custom message. |
| **Upload Icon** | None | An icon stored on the server, used in place of the icon URL. |

### Default Region

Choose the main country for your server's provider results.

Choose **Default Region**. Viewers inherit it until they save **Default Search Country** in the provider panel's [Search Settings](#search-settings).

??? info "Country defaults and suggestions"

    Seerr provider logos and movie release-date preference use the admin country. Your personal country override does not affect them.

    The admin selector and personal suggestions offer country names and codes. The linked [region suggestion list](https://cdn.jsdelivr.net/gh/n00bcodr/Jellyfin-Elsewhere/resources/regions.txt) helps you select a country; it does not guarantee provider data in every country.

### Default Providers

Limit automatic results and Seerr poster logos to the services you want. Leave **Default Providers** blank to allow all TMDB subscription providers.

1. Enter provider names, separated by commas or newlines. Copy names exactly, including capitalization.
2. The change saves on its own.

For example:

```text
Netflix,Amazon Prime Video,Disney Plus
```

The [provider suggestion list](https://cdn.jsdelivr.net/gh/n00bcodr/Jellyfin-Elsewhere/resources/providers.txt) can help you find names. Availability and names depend on the TMDB data returned.

??? info "Exact matching and list handling"

    **Default Providers** uses case-sensitive full-name equality, rather than a regular expression or a partial-name match. A list with no matching names removes every provider.

    Both admin lists accept comma-separated or newline-separated entries. Leading and trailing whitespace is trimmed, empty entries are discarded, and apostrophes are removed. A pattern containing a comma is split into multiple entries and cannot remain one pattern.

    Manual searches bypass **Default Providers** and **Ignore Providers**. They use your personal **Providers (leave empty to show all available)** selection instead, so a manual search in the same country can show different services.

### Ignore Providers

Hide services from automatic results and Seerr poster logos. **Ignore Providers** applies after **Default Providers**, so an exclusion wins even if you allowed that service.

1. Enter names or patterns in **Ignore Providers**, separated by commas or newlines.
2. The change saves on its own.

For simple exclusions:

```text
Apple TV,Google Play Movies
```

??? info "Pattern matching"

    A provider whose full name you enter is always hidden, whatever signs the name holds: `Disney+` works as it is written. Upper and lower case make no difference.

    Each entry is also a case-insensitive regular expression, which matches anywhere in a name. To hide only the exact name, anchor the pattern:

    ```text
    ^Apple TV$,^Google Play Movies$
    ```

    To match a sign such as `+`, `.`, or a parenthesis inside a longer name, escape it with a backslash. For example, `\+` matches a literal plus sign. A pattern such as `.*with Ads` hides matching subscription-provider names; it does not filter a separate ad-supported availability category.

    An entry that is not a valid regular expression hides the names that contain its text. The other entries keep working. With **Default Providers** set to `Netflix,Amazon Prime Video` and **Ignore Providers** set to `^Netflix$`, only Amazon Prime Video survives when both services are returned.

## Usage

The provider panel shows services for your saved **Default Search Country**, or the admin **Default Region** until you set one. Automatic lookup uses the admin provider lists and, when enabled, season lookup.

### On Item Detail Pages

Read provider badges to see which subscription services carry a title. The badges show names and logos; they do not link to playback.

1. Open a supported movie or series page. Find the provider panel, normally directly below external links.
2. Look for **Also available in {region} on:** or **Not available on any streaming services in {region}**. Custom branding can replace the unavailable heading.
3. Click an available heading to open TMDB's regional availability URL in a new tab, when supplied. Both automatic and manual-country headings use the **JustWatch** tooltip.

??? note "Other display states"

    When raw providers exist but an active **Default Providers** list leaves no matching automatic providers, the panel can also show **No configured services available**. Broken badge logos are hidden while names remain.

### Manual country searches

Compare subscription availability in other countries using your personal provider selection. Manual searches check the whole title, including when you start from a season page.

1. Open the gear icon's **Search Settings** and choose countries and providers.
2. Click **Save**, then use the panel's magnifying-glass icon. It shows **Searching…** while fetching.
3. Read the available-country blocks and the combined unavailable-country block. Use their close icons to dismiss them; searching again replaces all previous manual blocks.

??? info "Which countries and providers are searched"

    A nonempty **Search Other Countries (leave empty to use default)** list replaces the fallback country list. Your default country is not automatically added. With that list empty, the search checks your effective default country only.

    Personal provider selection uses case-sensitive full-name matching. Empty shows all available subscription providers. Manual results bypass both admin lists.

## Search Settings

Use the provider panel's gear icon to choose your country and manual-search preferences. These settings belong to your Jellyfin account and are saved on the server, so they are not limited to one browser.

### How to use

1. Open **Search Settings** and choose **Default Search Country** from the dropdown. Its **Reset to plugin default** icon selects the current admin country.
2. Type in the country or provider autocomplete field, then select a suggestion to add a removable chip. While suggestions are open, use ++arrow-up++ or ++arrow-down++ to navigate, ++enter++ to add, and ++esc++ to dismiss suggestions. Remove a chip with its × control.
3. Set **Show providers per season (when seasons differ)** if available.
4. Click **Save** to submit your selections. **Cancel** or a click on the backdrop closes the dialog without saving. The page shows the results for your new choices at once.

<figure class="je-video">
  <video autoplay loop muted playsinline controls preload="metadata" aria-label="Changing streaming countries and providers in Search Settings">
    <source src="../../images/elsewhere/provider-region-flow.mp4" type="video/mp4">
  </video>
  <figcaption>Save Canada, Australia, and Netflix in Search Settings, then search for matching providers.</figcaption>
</figure>

Per-user settings:

| Setting | Default | What it does |
| --- | --- | --- |
| **Default Search Country** | Empty; inherits admin country | Sets your automatic country, the manual-search fallback country, and your release-date country. |
| **Search Other Countries (leave empty to use default)** | Empty list | Replaces the manual-search country list when nonempty. |
| **Providers (leave empty to show all available)** | Empty list | Selects exact provider names for manual searches only. |
| **Show providers per season (when seasons differ)** | On | Enables your automatic season lookup; shown only when the admin permits it. |

??? note "Saving, resetting, and reopening the dialog"

    Preferences are saved in `elsewhere.json`. **Save** updates the manual-search variables and closes the dialog, but does not rebuild automatic results already on the page.

    Closing without saving does not reset the dialog's unsaved controls; they can still be present when you reopen it. The country reset selects the admin country rather than clearing your saved override back to an inherited empty value.

    If loading or saving preferences fails, the dialog shows an error and keeps the controls available for recovery. Failed loads do not become editable empty defaults. A failed save keeps your choices so you can retry; it does not report success or close the dialog.

## Per-season providers

Show which services carry different parts of a series. A series page groups different provider sets under labels such as **Seasons 1–6** and **Season 7**; a season page shows that season's filtered providers.

![Series providers grouped by season, with the Season 3 page showing its own providers below](../images/elsewhere/provider-seasons.webp)
*Top: series groups; bottom: the Season 3 page.*

### How to use

1. Use a default/aired-order series with a TMDB ID and numbered Jellyfin seasons visible to your account, or an eligible season page with its parent-series ID and season number.
2. Keep the admin **Per-season providers** on.
3. In the panel's **Search Settings**, leave **Show providers per season (when seasons differ)** on and click **Save**. The open series or season page follows.

| Setting | Default | What it does |
| --- | --- | --- |
| **Per-season providers** | On (admin) | Permits automatic season lookup. |
| **Show providers per season (when seasons differ)** | On (per user) | Lets you opt out when the admin permits season lookup. |

??? info "Grouping, display orders, and fallbacks"

    Grouping considers integer-numbered Jellyfin seasons returned for you, rather than every season TMDB knows about. If all considered seasons have the same provider set, that set is shown without season labels.

    Admin filters run before grouping and fallback. A regular season without subscription data for the country falls back to the filtered series providers. A season that is only on providers the filters remove shows none; it does not show the series' providers, which may not carry it. In series grouping, specials (season 0) without matching providers are omitted; they do not inherit series providers. A specials detail page without season data can still fall back to the title-level panel. Different raw season data can collapse to the same set after filtering.

    DVD, absolute, and other alternate display orders keep title-level results because their numbers may not match TMDB's aired order. Manual searches and Seerr cards are always title-level. A season page without a TMDB external link can show the panel through its parent series only when both season settings permit lookup and the parent uses default/aired order.

## Custom Branding

Show your own heading when no filtered automatic providers or season groups remain. The message describes the current country and filters; it does not establish that the title is exclusive to your server.

### How to use

1. Expand [**Custom Branding** in **Elsewhere & Reviews**](../open-in-jellyfin.md?tab=elsewhere&card=elsewhere-streaming-providers).
2. Enter a message.
3. Optionally add an icon, either way:
    - **Upload Icon:** drop or pick a PNG, JPG, GIF, WebP or SVG file. It is stored on the server straight away and used instead of the icon URL; the bin button removes it.
    - **Custom Branding Icon URL:** each viewer's browser loads the icon, so use a web address it can open, such as `https://example.com/logo.png`, or a path Jellyfin serves, such as `/web/favicons/touchicon.png`. A file path on the server, such as `/config/logo.png`, doesn't work. If the admin page can't load the image, a warning appears under the field.

| Setting | Default | What it does |
| --- | --- | --- |
| **Custom Branding Message** | Empty | Replaces only the automatic unavailable heading. Empty keeps the standard unavailable heading. |
| **Custom Branding Icon URL** | Empty | Adds a 24 × 24 CSS-pixel icon beside the custom message. Any image type browsers show works, such as PNG, SVG or WebP. Ignored while an icon is uploaded. Empty supplies no icon. |
| **Upload Icon** | None | An icon stored on the server, used in place of the icon URL. |

!!! tip "Check your touch devices"

    With a custom message in the unavailable automatic state, search and settings controls appear on hover. Test this state on the touch devices you use before relying on hover instructions.

??? info "Icons, headings, and hidden controls"

    An icon without a message has no effect. Failed icons are hidden, and the browser console logs a warning naming the URL. Paths starting with `/web/` or `/JellyfinEnhanced/` are resolved against your server address, so they keep working when Jellyfin runs under a base path such as `/jellyfin`; other root-relative paths are used as entered. There is no default branding logo. Manual-country results retain their own availability headings.

    With a custom message in the unavailable automatic state, search and settings controls initially have zero opacity. Pointer entry reveals them and pointer exit hides them; their click handlers remain.

## TMDB Reviews

[Elsewhere & Reviews > TMDB Reviews](../open-in-jellyfin.md?tab=elsewhere&card=tmdb-reviews){ .je-open }

Read TMDB community reviews on movie and series pages. See [TMDB Reviews](elsewhere-features.md#tmdb-reviews) for card behavior and limits.

### How to use

1. Configure and test **TMDB API Key**. **Enable Elsewhere** can stay off.
2. Turn on **Show TMDB Reviews** and, optionally, **Expand reviews by default**.

| Setting | Default | What it does |
| --- | --- | --- |
| **Show TMDB Reviews** | Off | Enables TMDB review cards for movies and series with TMDB IDs and a configured key. |
| **Expand reviews by default** | Off | Sets the admin default for opening the shared reviews section. A stored viewer preference overrides it. |

Opening or closing **Reviews ({count})** saves your expansion choice, including for local-only reviews. Opening a writing form also opens the section.

??? info "Control dependencies and loading limits"

    TMDB reviews and both controls work without **Enable Elsewhere**. The admin UI disables **Show TMDB Reviews** until a TMDB key is set, and **Expand reviews by default** only while TMDB, user written and AniList reviews are all off.

    Your expansion choice is stored in `settings.json`. TMDB requests use `en-US`, page 1, and show at most ten TMDB cards. The count includes all fetched TMDB reviews plus visible local reviews and can exceed the cards shown. Failed or empty lookups can leave **Reviews (0)**.

## AniList Reviews

[Elsewhere & Reviews > AniList](../open-in-jellyfin.md?tab=elsewhere&card=anilist){ .je-open }

Show the top AniList user reviews for anime on movie and series pages. See [AniList Reviews](elsewhere-features.md#anilist-reviews) for card behavior and limits.

### How to use

1. Make sure AniList is a metadata provider for your anime library, so items have an AniList ID.
2. Turn on **Show AniList Reviews**.

| Setting | Default | What it does |
| --- | --- | --- |
| **Show AniList Reviews** | Off | Enables AniList review cards for movies and series that have an AniList ID. |

![AniList Reviews setting in the Elsewhere & Reviews tab](../images/elsewhere/anilist-reviews-settings.webp)

??? info "Dependencies and privacy"

    This needs no API key and is independent of **Enable Elsewhere**, the TMDB key and **Show TMDB Reviews**. Items without an AniList ID show no AniList cards.

    Your Jellyfin server sends the item's AniList ID to AniList's public GraphQL API (`graphql.anilist.co`) and caches the response in memory. No user information is sent.

## Review Translation

[Elsewhere & Reviews > Review Translation](../open-in-jellyfin.md?tab=elsewhere&card=review-translation){ .je-open }

Add a **Translate** button to English TMDB and AniList reviews. See [Review Translation](elsewhere-features.md#review-translation) for how it behaves.

!!! warning "Only shown when the user's display language is not English"

    The button appears only for users whose Jellyfin display language is **not English**. Users on an English display language never see it, even with this setting on.

### How to use

1. Turn on **Enable Review Translation** in [**Elsewhere & Reviews**](../open-in-jellyfin.md?tab=elsewhere&card=review-translation).
2. Optionally enter your **LibreTranslate URL** (and **API Key** if your instance needs one) for browsers without a built-in translator.
3. Click **Apply**.

| Setting | Default | What it does |
| --- | --- | --- |
| **Enable Review Translation** | Off | Turns the **Translate** button on. The browser's built-in translator needs nothing else. |
| **LibreTranslate URL (optional)** | Empty | Base address of your LibreTranslate instance, for example `http://localhost:5000`. Used when the browser cannot translate. A redirect to another host is not followed. |
| **LibreTranslate API Key (optional)** | Empty | Sent with each request to your instance. Needed only if the instance requires a key. |

![Review Translation settings in the Elsewhere & Reviews tab](../images/elsewhere/review-translation-settings.webp)

??? info "Privacy, limits and requirements"

    With the browser's built-in translator, the review text stays on the device. With LibreTranslate, your Jellyfin server sends only the review text (English source, your language as target) to the URL you set. The API key is never sent to the browser, which only learns whether a server is configured.

    The URL goes through the same address checks as the Sonarr and Radarr URLs. Reviews over 20,000 characters are rejected. The button only shows for languages the browser or your instance offers.

    The browser's built-in translator is limited to desktop Chromium browsers (such as Chrome and Edge) on HTTPS or `localhost`. Firefox, Safari, most mobile browsers and the Jellyfin apps do not have it, so set a **LibreTranslate URL** if those users should be able to translate. See [the browser translator's limits](elsewhere-features.md#review-translation).

## User Reviews

[Elsewhere & Reviews > User Reviews](../open-in-jellyfin.md?tab=elsewhere&card=user-reviews){ .je-open }

Let viewers share text reviews and/or star ratings on your server. Local reviews need no TMDB API key or enabled provider panel.

### How to use

1. Turn on **Enable User Written Reviews** in [**Elsewhere & Reviews**](../open-in-jellyfin.md?tab=elsewhere&card=user-reviews).
2. On an eligible detail page, expand **Reviews ({count})** and click **Write a Review** if you have no review for that item, or **Edit** on your existing review.

See [User Reviews](elsewhere-features.md#user-reviews) for writing, editing, deletion, character limits, and the picker limitation.

| Setting | Default | What it does |
| --- | --- | --- |
| **Enable User Written Reviews** | Off | Enables local review UI independently of provider lookup and TMDB reviews. |
| **Hide reviews from hidden users** | On | Hides reviews by hidden Jellyfin authors from other non-admin viewers. |
| **Hide reviews from disabled users** | On | Hides reviews by disabled Jellyfin authors from other non-admin viewers. |
| **Also save review star ratings as the user's Jellyfin rating** | Off | Copies movie/series review stars to the author's Jellyfin rating at twice the star value. |
| **Show average user rating on poster cards** | Off | Adds visible local-review averages to eligible posters when rating tags are enabled. |
| **Show a dash on posters for unrated items** | On | Uses a dash when no visible rated-review average exists and poster averages are enabled. |

!!! note "Item requirements"

    Movies and series need TMDB IDs. Seasons and episodes need the parent-series TMDB ID and the relevant numbering.

??? note "Admin control dependency"

    The admin UI disables the controls below **Enable User Written Reviews** while it is off. The two **Hide reviews** switches stay usable while the Activity Feed is on: the feed leaves out entries of deleted accounts when either of them is on.

### Author visibility and moderation

Choose whose reviews other viewers can see, and remove reviews when needed. Local reviews are shared server data, rather than private personal notes.

1. Use **Hide reviews from hidden users** and **Hide reviews from disabled users** to set author visibility.
2. Authors can **Edit** or **Delete** their own cards. Admins can use **Delete as admin** on other authors' cards, with confirmation and failure feedback. The web UI does not let admins edit another author's review.

??? info "Visibility rules and deleted accounts"

    The two author-hide settings filter reviews for other non-admin viewers. They use Jellyfin account policies for hidden/disabled users, rather than your **Hidden Content** list. Existing authors always see their own reviews, and admins bypass author filtering.

    Reviews whose authors were deleted are hidden from non-admins while either filter is enabled. With both filters off, those reviews are visible. These rules also govern review averages. Hiding an author leaves the review stored. Deleting a Jellyfin account does not erase its stored reviews.

    Account updates, deletion, and lockout invalidate cached authors for subsequent requests.

### Averages and poster controls

Detail pages show the average of visible rated local reviews out of ten. For example, 3- and 4-star reviews average to 7; text-only reviews do not contribute.

1. Keep **Enable User Written Reviews** on and turn on **Show average user rating on poster cards**.
2. Enable rating tags: use the admin **Enable Rating Tags** in **Media Tags** → **Groups** → **Rating**, or your personal **Show Rating Tags** preference.
3. Choose whether **Show a dash on posters for unrated items** should show a dash when no visible rated-review average exists.

See [Tags](../enhanced/tags.md) for rating-tag placement and supported card contexts.

??? note "Rating-tag defaults and the dash"

    Poster averages require local reviews, poster averages, and effective rating tags to be enabled. The admin **Enable Rating Tags** defaults off. A stored per-user **Show Rating Tags** value overrides that default, including a saved off value.

    The dash means there is no visible rated-review average. It does not mean the current viewer has not rated the item.

### Jellyfin rating mirroring

Copy movie and series review stars to the author's Jellyfin rating. The Jellyfin value is twice the star value; seasons and episodes are excluded.

To use this, turn on **Also save review star ratings as the user's Jellyfin rating**. Saving movie/series stars then copies the rating.

!!! warning "Existing Jellyfin ratings are overwritten"

    Saving review stars with this setting on replaces a Jellyfin rating set elsewhere.

??? note "Removing stars, deleting reviews, and failures"

    Removing stars or deleting the review clears the Jellyfin rating only while mirroring is enabled and the current rating still matches the previous review stars ×2. A value changed elsewhere is preserved.

    On a title that was deleted and has just come back, the stars are copied once Jellyfin has given back what the person had on it before, usually within seconds. When another copy of the title was deleted, that can take up to 13 minutes from a refresh of the title. Stars that still wait when Jellyfin is restarted are not copied; the review itself stays.

    A mirroring failure is logged and does not undo the review save or deletion.

### Spoiler Guard

Hide both local and TMDB reviews of guarded series, and of guarded movies, seasons and episodes until the viewer has watched them.

1. Use the admin **Enable Spoiler Guard** and **Hide reviews on Spoiler Guard series** settings in [**Display**](../open-in-jellyfin.md?tab=display&card=spoiler-guard).
2. Set your personal **Reviews** preference in Spoiler Guard to override the admin policy, or leave it unset to inherit that policy.

| Setting | Default | What it does |
| --- | --- | --- |
| **Enable Spoiler Guard** | Off (admin, [**Display**](../open-in-jellyfin.md?tab=display&card=spoiler-guard)) | Enables Spoiler Guard, including its review-suppression checks. |
| **Hide reviews on Spoiler Guard series** | On (admin, [**Display**](../open-in-jellyfin.md?tab=display&card=spoiler-guard)) | Permits suppression of local and TMDB review panels for guarded items. |
| **Reviews** | Unset; inherits admin policy (per user) | Controls personal review hiding in Spoiler Guard preferences. Off allows reviews once state loads successfully. |

See [Spoiler Guard settings](../spoiler-guard/spoiler-guard-settings.md).

??? note "State-loading failures and API access"

    If Spoiler Guard state fails to load, reviews of what you have not watched are hidden before your personal override is checked. The review API leaves the hidden texts out as well, except your own.

## Release Dates

[Elsewhere & Reviews > Release Dates](../open-in-jellyfin.md?tab=elsewhere&card=release-dates){ .je-open }

Show movie release dates and television air dates beside detail-page metadata. See [Release Dates](elsewhere-features.md#release-dates) for how each item's date is chosen.

### How to use

1. Configure the shared **TMDB API Key**.
2. Turn on **Show Release/Air Date** under [**Release Dates**](../open-in-jellyfin.md?tab=elsewhere&card=release-dates).
3. Open an identifiable movie, series, season, or episode.

| Setting | Default | What it does |
| --- | --- | --- |
| **Show Release/Air Date** | Off | Enables release/air-date chips with a configured key and resolvable date data. |
| **Default Region** | `US` | Sets the movie release-date country for users who have not chosen their own, followed by US and then other available regions. |

Dates use your locale's format and preserve the calendar day. Missing dates leave out the chip. This feature does not require **Enable Elsewhere**.

??? note "Country preference and child items"

    Movie release dates follow your Seerr **Streaming Region** when the admin turns on **Use each user's Seerr streaming region**, otherwise your **Default Search Country**, otherwise the **Default Region**. The Requests page's cinema and digital dates follow the same order. Child pages need a parent-series TMDB ID, even when an episode uses its Jellyfin premiere date.

## Integration with Seerr

Show subscription-provider logos on JE's Seerr cards inside Jellyfin, including Seerr results in Jellyfin search. This setting does not configure the external Seerr website.

### How to use

1. Complete [Seerr connection setup](../seerr/seerr-settings.md).
2. Configure the shared **TMDB API Key** in [**Elsewhere & Reviews**](../open-in-jellyfin.md?tab=elsewhere&card=tmdb).
3. Open [**Seerr**](../open-in-jellyfin.md?tab=seerr&card=discovery-ui-extras), turn on **Show Streaming Providers on Posters**.
4. Browse JE's Seerr cards. For Jellyfin search cards, keep **Show Seerr Results in Search** on.

Admin settings in **Seerr**, except the TMDB key:

| Setting | Default | What it does |
| --- | --- | --- |
| **Enable Seerr integration** | Off | Enables JE's Seerr features. |
| **Seerr URL(s) (One per line)** | Empty | Supplies the Seerr instance addresses used by JE. |
| **Seerr API Key** | Empty | Authenticates JE's requests to Seerr. |
| **TMDB API Key** | Empty ([**Elsewhere & Reviews**](../open-in-jellyfin.md?tab=elsewhere&card=tmdb)) | Enables server-side watch-provider lookups. |
| **Show Streaming Providers on Posters** | Off | Adds at most four valid subscription-provider logos to JE's Seerr cards. |
| **Show Seerr Results in Search** | On | Enables JE's Seerr results in Jellyfin search when connection and access requirements are met. |

??? info "Country, filters, and logos"

    Cards use the admin **Default Region**, **Default Providers**, and **Ignore Providers**, with title-level availability. They can differ from personal or season-specific item-page results. These cards have no personal country-search/settings panel.

    Logos have provider-name tooltips; failed logos are removed. The logo setting does not require **Enable Elsewhere**.

## Privacy & Data

TMDB lookups send the queried title identifiers and your server's API key to TMDB over HTTPS. User-written reviews stay in Jellyfin's local storage and are not posted to TMDB.

The plugin does not upload your full library inventory or viewing history to TMDB. Individual TMDB IDs identify the titles being looked up. Encryption between your browser and Jellyfin depends on your deployment's HTTPS configuration.

??? info "Request handling and external images"

    Jellyfin handles TMDB API requests through authenticated JE routes. Watch-provider responses contain all available regions. Ordinary detail requests select the country in the browser; Seerr batches send the country to Jellyfin for server-side extraction. The selected country is not added to ordinary upstream watch-provider requests.

    Browsers load provider logos from `image.tmdb.org` and custom branding images from the host in the configured URL. Country/provider suggestions use JE's local CDN route, backed by jsDelivr, with hardcoded fallbacks if loading fails. Clicking an external availability heading opens the URL supplied by TMDB.

### Cache freshness and storage

Cached results can take time to reflect changes on TMDB. Reloading clears results temporarily saved in your browser, but your Jellyfin server may still return its saved results.

??? info "Cache lifetimes and requests"

    Title-level provider and TMDB-review requests use a shared 30-minute client cache. Successful JSON server lookup responses have a six-hour lifetime; JSON 404 responses are cached for ten minutes. Non-JSON responses and HTTP 401, 429, and 5xx outcomes are not stored in that server response cache.

    Concurrent identical lookups share upstream work. Eligible title requests without cached data can bundle providers, reviews, and other title data. Each upstream attempt has a 30-second timeout budget; that does not guarantee a 30-second limit for the entire browser operation.

    Season-provider and TMDB season-number promises stay cached for the lifetime of the initialized Elsewhere script, across detail-page navigation, without time-based expiry. Failed entries are removed. Release-date results have a separate one-hour client cache.

??? note "Stored files and backups"

    JE stores these files under `<PluginsPath>/configurations/Jellyfin.Plugin.JellyfinEnhanced/`:

    | File | Contents |
    | --- | --- |
    | `<userId>/elsewhere.json` | Personal country, manual-search countries/providers, and season preference. |
    | `<userId>/settings.json` | Personal Enhanced settings, including review expansion. |
    | `reviews.json` | Shared local reviews; back this up separately from per-user preferences. |
    | `tmdb-cache.json` | Persistent shared TMDB response cache, without the answers to searches; not the local-review store. |

    User-directory IDs are normalized lowercase GUIDs without dashes. See [Settings Overview](../getting-started/settings-overview.md) for the broader settings and backup reference.

### API access

You can use authenticated JE routes to access provider data, preferences, and reviews. See the [API reference](../advanced/api.md) for integration examples.

??? info "Provider, settings, and review routes"

    All routes below use the `/JellyfinEnhanced` prefix and require authentication. Admin-only actions check administrator status in their handlers.

    | Method and route | Access and limits |
    | --- | --- |
    | `GET tmdb/{**apiPath}` | Authenticated TMDB proxy; missing configured key returns 503. Parental restrictions can refuse lookups. |
    | `GET tmdb/validate` | Admin-only test of the key in the `X-Arr-ApiKey` header (or the `apiKey` query parameter), including an unsaved key. |
    | `GET watch-providers?items=movie:603,tv:1399&region=US` | At most 100 distinct valid titles; `items` at most 2,048 characters. IDs are positive, one to nine digits. An explicit nonempty region must be two uppercase letters. Omitted/empty uses normalized admin country, falling back to US if invalid. |
    | `GET user-settings/{userId}/elsewhere.json` | Own preferences, or another user's preferences for an admin. |
    | `POST user-settings/{userId}/elsewhere.json` | Same access rules; saves personal preferences. |
    | `GET reviews/{mediaType}/{tmdbId}` | Returns reviews visible to the authenticated viewer. |
    | `POST reviews/{mediaType}/{tmdbId}` | Creates or updates the caller's review. |
    | `DELETE reviews/{mediaType}/{tmdbId}` | Deletes the caller's review. |
    | `GET reviews/ratings?keys=…` | Averages and counts of visible rated reviews; at most 200 distinct valid keys. |
    | `GET reviews/admin/all` | Admin list/export; supports `since`, `userId`, `limit`, and `offset`. Limit defaults to 500, accepts 1–1,000; offset defaults to 0 and must be nonnegative. |
    | `POST reviews/admin/{userIdN}/{mediaType}/{tmdbId}` | Admin upsert on another author's behalf. |
    | `DELETE reviews/admin/{userIdN}/{mediaType}/{tmdbId}` | Admin moderation deletion. |

    Review media types are `movie` and `tv`. Season keys use `<seriesTmdbId>:s<n>`; episode keys use `<seriesTmdbId>:s<n>:e<n>`. Reviews are keyed by author, media type, and item key. POST accepts `content` and/or `rating`, with the same 2,000-character limit and half-star ratings (0.5–5) as the UI.

    Provider batches return a `region` and a `results` map. An empty array means no usable regional subscription entries after server extraction, which also validates names and logo paths. `null` can mean a blocked/failed lookup or an unusable response. Parental restrictions apply to TMDB proxy and provider-batch requests. A missing TMDB key returns 503 for provider batches too.

    The review-ratings response maps keys to `{average, count}` or `null` when no visible rated review exists; its API average is on the five-star scale. **Enable User Written Reviews** governs the client UI, not authorization or availability of the review endpoints. **Show average user rating on poster cards** governs poster inclusion, not access to the direct ratings endpoint.

## Troubleshooting

If the whole client enhancement is absent, start with [installation troubleshooting](../installation/troubleshooting.md). Elsewhere's panels are added to the web client.

### Elsewhere Not Showing

Check the key and the item's TMDB link first. The server also needs a working connection to TMDB.

1. Check **Enable Elsewhere**, test **TMDB API Key**, and click **Apply**.
2. Confirm the detail section has a matching TMDB movie/TV external link. A metadata ID alone is not enough.
3. For a season without that link, check the parent TMDB ID, aired/default order, season number, and both season settings.
4. Check DNS, internet connectivity, and firewall rules on the server or inside its container. TMDB API access starts from Jellyfin.
5. Check parental restrictions, the browser console, and Jellyfin logs.

??? note "Client layouts and device VPNs"

    A web-client layout without the expected detail elements can prevent the panel from appearing. A VPN applied only to your viewing device does not change the server's outbound connection.

### No Providers Showing

Check the country and filters before assuming a title has no subscription providers. TMDB data can also be incomplete or outdated, and cached results can delay changes.

1. Check your effective default country and both admin lists. **Default Providers** can remove everything through unmatched names or capitalization; **Ignore Providers** can exclude all matches.
2. Try a manual search with an empty personal provider list to compare unfiltered subscription data in another country.
3. If names show without logos, check browser access to `image.tmdb.org`. For a missing branding icon, check the warning under **Custom Branding Icon URL** and the browser console; the URL must be a web address, not a server file path. An uploaded icon replaces the URL.

??? note "Subscription categories"

    No matching subscription (`flatrate`) providers does not mean the title is unavailable to rent, buy, or watch through another category.

### Provider errors

Use the message shown in the panel to choose your next check.

| Message | What to check |
| --- | --- |
| **Invalid TMDB API Key.** | Re-enter the v3 key and use **Test** before saving. |
| **The requested item could not be found on TMDB.** | Verify the item's TMDB identity and metadata match. |
| **Too many requests. Please wait a moment and try again.** | Allow the rate limit to recover before retrying. |
| **The TMDB service is temporarily unavailable. Please try again later.** | Check Jellyfin logs and server/container connectivity; retry after the temporary failure. |
| **Received an unexpected response from the server. Check your reverse proxy or Jellyfin configuration.** | Inspect reverse-proxy/middleware responses for a non-JSON error page. |
| **TMDB API is unreachable.** | Check the browser-to-Jellyfin request as well as the server's outbound TMDB connection. |

??? note "Missing keys and other errors"

    The missing-key proxy response is 503, so the temporary-service message can also mean no key is configured. Other errors can show their underlying HTTP message, including parental-policy refusals.

    Review retrieval failures are logged and can appear as an empty review section rather than a provider error.

### Reviews or dates missing

Check the feature's own setting and the item's metadata. Local reviews need no key; TMDB reviews and dates do.

1. Check the relevant feature toggle and **TMDB API Key** for TMDB reviews or dates. For local reviews, check **Enable User Written Reviews**.
2. Verify item IDs and child numbering. If the review panel is absent, check [Spoiler Guard](#spoiler-guard).
3. Check author filtering, which can reduce reviews and averages. Poster average chips also need rating tags enabled; check **Show Rating Tags** and see [Averages and poster controls](#averages-and-poster-controls) for the admin default and your personal override.
4. If a preference change has not appeared, check that **Search Settings** closed after **Save**: it stays open and says so when the choices could not be saved.

Missing release data simply leaves out date chips.

??? note "Preferences that do not persist"

    If changes do not persist, inspect the logged save failure. The search dialog does not display that error.

## Limitations

Availability depends on TMDB's data quality, country coverage, and update timing. Displays use subscription-provider data only, and your filters can narrow it further.

!!! note "Availability is informational"

    Logos and headings do not verify your subscriptions or start playback. TMDB lookups and external images require internet access. Local reviews remain local, and cached results can lag behind upstream changes.

## Support

Check the [FAQ](../faq-support/faq.md), [installation troubleshooting](../installation/troubleshooting.md), and your browser/Jellyfin logs. For an unresolved issue, use the [issue-reporting guide](../faq-support/report-issues.md) or [GitHub issues](https://github.com/n00bcodr/Jellyfin-Enhanced/issues).

Include the client, item type, country, and relevant settings. Redact API keys.
