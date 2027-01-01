# Spoiler Guard

Spoiler Guard helps you avoid accidental spoilers while browsing shows and movies. You choose which series, movies, or movie collections to protect. Server admins decide how images and metadata are shown.

## Turning Spoiler Guard on

Protect the titles you want to browse without spoilers. Your choices apply to your account.

!!! note "Admin requirement"

    A server admin must turn on **Enable Spoiler Guard** first.

    Admins: [Display > Spoiler Guard](../open-in-jellyfin.md?tab=display&card=spoiler-guard){ .je-open }

### Per series (TV shows)

Protect a series to cover its unwatched episodes and eligible later seasons.

![Spoiler Guard action on a series detail page with the off-state tooltip](series-button.webp)

**How to use:**

1. Open the series detail page in the JE web interface.
2. Click the dotted blur icon in the action row, normally just before the three-dot menu. The icon changes and a toast confirms the change. Its tooltip and accessibility label become **Spoiler Guard: On**.
3. Click again to turn direct protection off.

<figure class="je-video">
  <video autoplay loop muted playsinline controls preload="metadata" aria-label="Enabling Spoiler Guard and viewing protected episodes">
    <source src="../series-toggle.mp4" type="video/mp4">
  </video>
  <figcaption>The toggle, and then the protected episodes. The page no longer loads again after the toggle, as it does in this recording.</figcaption>
</figure>

| Setting | Default | What it does |
|---|---|---|
| **Enable Spoiler Guard** (admin) | Off | Makes protection and the JE controls available. |
| **Spoiler Guard: Off** / **Spoiler Guard: On** (per title, per user) | Off; automatic modes can enable it | Toggles your direct series, movie, or collection entry. These labels appear in the detail button's tooltip and accessibility label. |

??? info "How it works"

    The entry is stored on the server for your account. Other clients can use it when they fetch fresh metadata and supported image responses; see [Multi-client support](#multi-client-support).

### Per movie

Protect a movie to hide applicable metadata while it is unplayed. The movie title stays visible.

![Movie artwork and metadata before protection](movie-before.webp)

**How to use:** Open the movie detail page and click the same dotted blur icon.

![Protected movie with its poster retained and metadata hidden](movie-default.webp)
*The poster stays visible with **Keep movie posters visible** enabled, while quality and rating overlays follow their separate policies.*

Server admins can turn off **Keep movie posters visible** to protect movie posters and thumbnails too. Replacing titles also removes trailers from eligible protected items. Movies and series keep their external links, so the Seerr and \*arr links beside them keep working; protected seasons and episodes lose theirs.

??? note "Image exceptions"

    Movie Primary/poster and Thumb images remain visible by default. Turning off **Keep movie posters visible** applies image replacement to them. Chapter thumbnails, screenshots, and optionally backdrops follow their own protection rules.

!!! note "Several versions or files of one title"

    A guard covers every version of a movie (1080p, 4K, an extended cut), whichever version's page you turn it on or off from, and also on the Seerr pages that show the movie. It stays when one version is deleted, and lists and counts show the movie once. A movie counts as watched once you have watched any version. A guard also covers every file of a movie or episode split into parts. Playing a split title lifts the protection from all of its files.

!!! note "Replaced and deleted files"

    A guard stays when a movie gets another file, as when Radarr upgrades it, and when the folder of a movie or series is renamed. JE recognizes the new file by the movie's own folder or by its TMDB ID. A movie without a TMDB ID that also changes its folder, or that lies directly in the library's folder, is a new title for JE. If several copies are added within a day, as in an HD and a 4K library, all of them are guarded; you can switch the guard off for each. A copy that was there before you guarded the movie or series keeps the guard you gave it, or none.

    If you delete a protected movie or series, its protection waits as a [pending entry](#pre-arming-for-titles-not-yet-in-your-library) and applies again when a title with the same TMDB ID is added to your library. It does not wait if you still have another copy: that one stays as you left it. Deleted titles use at most half of the pending entries.

### Per collection

Protect a collection to cover its movies according to each movie's played state. It makes no difference whether the collection links to them or is a folder in a library that holds them. The collection's own name, art, and description stay visible.

![Collection and member posters before protection](collection-before.webp)

**How to use:** Open the movie collection's detail page and click the dotted blur icon.

![Protected collection with unchanged collection artwork, a clear played movie, and blurred unplayed member posters](collection-after.webp)
*With **Keep movie posters visible** off and **Blur images** selected, unplayed member posters blur while the played movie stays clear.*

The off-state collection button alone does not establish whether a member has direct protection.

!!! note "A movie can have more than one source of protection"

    Turning a movie's direct entry off does not override collection protection. Turning a collection off preserves direct movie entries and protection from other collections.

??? info "How it works"

    Collection protection uses membership rather than copying entries into your movie list. A movie is protected if you enabled it directly **or** it belongs to any guarded collection. Its tooltip can show **Spoiler Guard: Off** while inherited protection remains.

    Membership changes can take up to the 30-second scope-cache window to appear.

### Pre-arming (for titles not yet in your library)

You can register protection before a title arrives, even if another user requested it.

**How to use:**

1. Open a movie or TV title's **More Info** modal in the [Seerr integration](../seerr/seerr-features.md).
2. Click **Enable Spoiler Guard**. The button changes to **Spoiler Guard (pending)**. The toast says **Spoiler Guard will engage when this title arrives in your library.**
3. When the title arrives, it is protected from the moment it appears in the library. Until Jellyfin has found out which title a new show or movie is, it could be the one you wait for, so you see it protected too; that ends as soon as Jellyfin knows it is another one.
4. To remove pending or matching direct protection, reopen the modal and click the enabled button again. The usual disable confirmation applies.

![Spoiler Guard pre-armed for a non-library Seerr title, with the pending button and confirmation toast](pending.webp)

!!! note "Requirements"

    Turn on **Enable Spoiler Guard** in the admin [**Display** tab under **Spoiler Guard**](../open-in-jellyfin.md?tab=display&card=spoiler-guard). You also need a working Seerr connection, access to the modal, and a title with a positive TMDB ID.

These are admin Seerr settings:

| Setting | Default | What it does |
|---|---|---|
| **Enable Seerr integration** | Off | Enables the integration. |
| **Seerr URL(s) (One per line)** | Empty | Supplies your Seerr instance URLs. |
| **Seerr API Key** | Empty | Authenticates the connection. |
| **Show Seerr Results in Search** | On | Makes Seerr results available through search. |
| **Open results in "More Info" modal** | On | Opens eligible non-library results in the modal. |

Manual pre-arming works independently of automatic enablement and its type/library scope.

??? note "Seerr setup details"

    In the admin [**Seerr**](../open-in-jellyfin.md?tab=seerr) tab, configure the connection under [**Seerr Connection Setup**](../open-in-jellyfin.md?tab=seerr&card=seerr-connection-setup), search results under [**Search & Requests**](../open-in-jellyfin.md?tab=seerr&card=search-requests), and **Open results in "More Info" modal** under [**Discovery & UI Extras**](../open-in-jellyfin.md?tab=seerr&card=discovery-ui-extras). See [Seerr settings](../seerr/seerr-settings.md).

??? info "How pending protection works"

    When a matching Series or Movie is added or updated, its metadata must contain the same TMDB ID and the item must be accessible to you. Promotion is scheduled after a two-second settling delay. Protection becomes active after the state write succeeds.

    If an accessible match already exists, clicking the button can create a real entry immediately. The modal still labels it **Spoiler Guard (pending)**.

    Pending entries survive restarts. Startup reloads their keys for later library events; it does not sweep every existing library match.

    Each account has a fixed limit of 500 normal pending entries. At the limit, new inserts fail with HTTP 429. Existing entries can still be updated, removed, or promoted. You can also manage them through the [authenticated endpoints](spoiler-guard-settings.md#inspection-and-automation-endpoints).

!!! warning "If the update fails"

    A failed modal update shows **Couldn't update Spoiler Guard for this title. See console.** Try again, and check that the button says **Spoiler Guard: On** before relying on protection.

## What Spoiler Guard protects

Spoiler Guard hides images and information that could reveal what happens next. The table below applies to eligible items when the server admin has enabled the policy and you have not opted out.

**How to use:** Protect a title, then use the [metadata settings](spoiler-guard-settings.md#hide-metadata-on-unwatched-episodes) to choose which fields to hide.

![Season episode rows with original artwork and metadata before Spoiler Guard is enabled](season-before.webp)

With **Blur images** selected, unplayed episodes lose their original artwork and protected metadata. Played episodes keep theirs.

![Played episodes remain clear while unplayed episodes have blurred images, generic titles, placeholder descriptions, and hidden ratings and badges](blur-season.webp)

| Surface | Treatment |
|---|---|
| Episode images | Unplayed episodes use parent artwork or blur, unless **Keep episode thumbnails visible** is on. Played episodes keep their images. |
| Season images | Season 0 (specials) and Season 1 stay visible. Later seasons use replacement until any episode in that season is played. |
| Movie images | Unplayed, guarded movies follow image policy. Posters and thumbnails stay visible by default. |
| Descriptions | Nonempty descriptions become your configured placeholder, initially `Spoiler Guard activated`. Series descriptions have a separate control. |
| Episode and season titles | Numbered protected episodes become `Season X, Episode Y`; eligible numbered seasons become `Season N`, also where an episode names its season. One without those numbers (a daily show, an unsorted special) shows the Spoiler Guard placeholder instead. Further files of a split episode become `Part N`. |
| Story tags and JE overlays | Story tags, genre, language, quality, logo and custom overlays follow **Hide tags**. Score overlays follow **Hide ratings**. |
| Chapters | Protected names become `Chapter N`, keeping timestamps. Thumbnail images have separate rules. |
| Trickplay previews | Protected preview sheets use image replacement while [**Hide trickplay seek previews**](spoiler-guard-settings.md#image-replacement-mode) is on. Saved progress can reveal whole sheets. You can opt out with [**Seek previews**](spoiler-guard-settings.md#per-user-overrides). |
| Taglines, ratings, air date | Removes taglines, community/critic scores, and premiere dates. |
| Cast | Hides guest stars or the entire cast, depending on your settings. |
| Search hints | Protected episode and season hints use generic titles or the placeholder. |
| Downloads | A protected episode downloads under a neutral file name, such as `Show S02E03.mkv`. The file itself is unchanged. |
| JE Reviews panel | Hides reviews on guarded series, on the pages of their seasons you have not started and episodes you have not watched, and on guarded movies you have not watched, including movies guarded through a collection. |
| More Info and Seerr cards | Follow the same settings for protected titles, on every page that shows them. See below. |
| Release date chips | Follow **Hide air date**. |
| Calendar, Downloads, Active Streams and Leaving Soon | Episode titles follow **Replace episode titles**, until you play the episode. Calendar dates stay. |
| Hidden Content list | Episodes you removed from Continue Watching or Next Up are listed by a generic title until you play them. |
| Requests page | Dates follow **Hide air date**. |
| MDBList ratings row | Follows **Hide ratings**. |
| Metadata editor | Shows the same hidden fields as every other page, so a protected title's ratings, tagline or tags look empty there and its description shows the Spoiler Guard placeholder. Saving keeps the stored value of every hidden field you left as shown and saves the ones you change. Cast members and tags you couldn't see are kept, and a renamed cast member keeps their character name. This holds whatever happens before you save: you watch the title, take it off your list, or Spoiler Guard is turned off for the server. Because of that, you can't clear a hidden field, remove a cast member or tag you couldn't see, or set a field to exactly what Spoiler Guard shows in its place (such as "Season 2, Episode 3") in an editor that was opened while the title was protected. If a person has two credits of the same kind, both look the same in it, and deleting one removes the later credit. An editor that showed the real values saves exactly what you enter. To tell the two apart, Jellyfin Enhanced adds an entry named `JeSpoilerGuard` to the provider IDs that administrators receive with a protected title, and takes it out again before anything is stored. A save without that entry whose description is the Spoiler Guard placeholder is refused and nothing is stored, unless Spoiler Guard is off for the server or the title has no description: it comes from an app that read the title from a list or doesn't send the provider IDs back, or from an editor that was opened before Jellyfin Enhanced was updated. So that text can't be typed as a description either. If the title has no description, or descriptions aren't hidden, nothing tells such a save apart and its blanks are stored. If the check can't run, the save is refused too. Jellyfin's editor stays open without a message when a save is refused; the reason is in the plugin's log. To see and edit everything freely, turn Spoiler Guard off for the title, then open the editor. |

??? note "Item eligibility and extra metadata"

    Advanced mode can reveal the next episode's Primary/Thumb image. Those image types are also exempt by default for movies. An episode or season without its numbers is named by the placeholder text instead.

    **Hide tags** empties story tags and controls JE genre, language, logo, custom and stream-derived quality overlays. **Hide ratings** separately controls community/critic score overlays.

    **Guest stars only (recommended)** removes entries marked as guest stars. **Entire cast (regulars + guest stars)** removes every People entry, including crew.

    Search hints can also have matched-term echoes cleared. Advanced reveals do not relax this path.

    The reviews of a movie or an episode show once you have watched it, by the same rule as its description, and hide again when you mark it unwatched. Those of a season show once you have watched an episode of it. Season 1 and the specials are no exception here, though their descriptions always show. The reviews of a guarded series stay hidden, however much of it you have watched.

    More Info and Seerr cards apply your settings to the data Seerr and TMDB send, which Jellyfin's own filters never see. A title counts as protected on the same terms as above, and also while it is pending. An answer that can't be checked is not shown: the request fails instead. The description becomes your placeholder, and these follow their own settings: taglines, keywords, ratings, air dates (the year stays), and the cast, including a series' creators with **Entire cast**. Trailers and character names go with title protection, including the part a person played, which a person's "More with" section otherwise shows under each title. Top Rated and Most votes still sort protected titles by their hidden score and vote count. Later seasons lose their names, descriptions, and posters until you start them, as they do in your library, along with their dates, though the year stays. A season counts as started when your library holds its TMDB or TVDB ID, so one with neither stays hidden. Jellyfin usually stores a TVDB ID for episodes, not a TMDB one, so with **Hide air date** on, the series and season release chips stay hidden even for episodes you've played. An episode's own chip uses your library's date, so it appears once you've played that episode. Episode stills are hidden unless **Keep episode thumbnails visible** is on.

    Metadata scope varies by item type:

    | Item | Metadata eligibility |
    |---|---|
    | Guarded series | Applicable fields are protected without a played-state exemption. Series title and images remain visible. |
    | Season 0 or 1 | Season metadata passes through; unplayed episodes within it remain independently eligible. |
    | Later season | Applicable fields are protected until any episode in that season is played. |
    | Unplayed episode | Protected when its parent series is guarded. Played episodes are exempt from normal item stripping. |
    | Unplayed movie | Protected by a direct entry or guarded collection membership. Movie title remains visible. |
    | Trailer, deleted scene or other extra | An extra of a series or season is protected while the series is guarded; one of a movie or episode until you play that title. With **Replace episode titles** it is listed by its kind, such as "Deleted Scene". Theme songs and theme videos are left alone. |
    | Collection | Its own metadata passes through; the toggle covers member movies. |

    **Hide episode descriptions** also controls eligible movie, later-season, and extra descriptions. Title replacement can additionally clear paths, links, stream/attachment text, surviving character roles, and chapter image-path metadata. These effects can persist even when you opt out of cast or chapter-name hiding; see [Auxiliary metadata](spoiler-guard-settings.md#auxiliary-metadata).

### Saved progress: chapters and trickplay

Saved progress can reveal movie chapters and preview sheets you have already reached. Spoiler Guard uses Jellyfin's saved position, so hovering or seeking does not reveal more.

**How to use:** Resume from your saved playback position. Episode chapters stay protected until the episode is played, subject to your separate chapter-name preference.

The trickplay rules below apply while the server's [**Hide trickplay seek previews**](spoiler-guard-settings.md#image-replacement-mode) is on and you have not unchecked [**Seek previews**](spoiler-guard-settings.md#per-user-overrides). Otherwise seek previews are shown in full.

??? info "How saved-progress boundaries work"

    The saved position is Jellyfin's `PlaybackPositionTicks`.

    For movies, chapter names and thumbnails are revealed only when their start is **strictly before** saved progress. A chapter starting exactly at the resume point remains protected. Chapter image responses use a private 30-second cache window.

    For both movies and episodes, a trickplay sheet is revealed only when its calculated exclusive end is at or before saved progress. A sheet crossing the resume point stays protected. Padding in the final sheet can keep it protected until the item is played.

    Missing trickplay metadata or lookup failures retain protection. Advanced next-episode image reveals do not reveal chapter images or trickplay.

## Image replacement mode

Protected images can use parent artwork or blur, depending on the server admin's setting.

**How to use:** As an admin, select **Image replacement mode** and **Blur intensity**. The complete [image settings table](spoiler-guard-settings.md#image-replacement-mode) lists defaults and exceptions.

=== "Stock cards"

    **Show stock cards (hide images entirely, default)** replaces eligible episode images with the series backdrop, season images with the series poster, and collection-only movie images with collection art.

    ![Unplayed episodes use the same series backdrop with generic titles and placeholder descriptions, while played episodes remain unchanged](stock-series.webp)

=== "Blur images"

    **Blur images** blurs the original image. Higher **Blur intensity** values produce stronger blur, but recognizable silhouettes or colors can remain.

??? info "How it works"

    Eligible protected images on supported responses are replaced on the server before delivery. **Blur images** uses Gaussian blur.

    In stock-card mode, missing parent artwork or a direct movie entry falls back to blur. A direct movie entry uses this fallback even when a guarded collection also covers the movie. Recognized processing failures, an image file that reads as empty or missing, and an image another plugin answers with a redirect use dark fallback images.

    Unsupported response shapes, unresolved identity, and configured exemptions can still return originals.

## After toggling — what happens on your screen

Toggling protection draws an open detail page of that title again, without loading the page: images, descriptions, titles, and ratings follow as soon as the change is saved. Pages open on your other devices follow too.

??? info "How it works"

    A toggle asks for the matching Jellyfin item images again, in image sources, source sets, and inline backgrounds, and has the open detail page drawn again. It also invalidates JE tag data. It does not refresh every image or trickplay URL.

    A toggle in the Seerr dialog, a personal preference and a change of the administrator's Spoiler Guard settings take the same path.

## When you mark an episode watched

Played episodes regain their images in the injected JE web interface. Marking them unplayed makes them eligible for protection again.

**How to use:** Mark the episode played or unplayed, or watch it to its end. Images, titles, descriptions, and ratings on the open detail page follow by themselves, also when you mark it on another device. With Jellyfin open in several tabs of one browser, only one of them hears of that; the others follow when you open the page again. Other clients need fresh metadata and image requests to show the change.

<figure class="je-video">
  <video autoplay loop muted playsinline controls preload="metadata" aria-label="Marking an episode played reveals its image, and marking it unplayed restores blur">
    <source src="../watched-flow.mp4" type="video/mp4">
  </video>
  <figcaption>Images change after each played-state update. The episode title and description follow too; this recording is from before they did so by themselves.</figcaption>
</figure>

??? info "How it works"

    Successful supported mark-played or mark-unplayed requests schedule an image refresh after about 200 ms, and an open detail page that names the title is drawn again. A page you left is drawn again when you go back to it. Fetching and showing the updated content add time.

    The hook recognizes POST/DELETE requests to `/Users/<id>/PlayedItems/<id>` and `/UserPlayedItems/<id>`. A title watched to its end, or marked on another device, is heard of through Jellyfin's own `UserDataChanged` message. When no such message follows the player's own report that it stopped (`Sessions/Playing/Stopped`) within 1.5 seconds, for example behind a proxy without WebSocket, the page of that title is drawn again anyway. Nothing is drawn again if loaded Spoiler Guard state is empty.

## Auto-enable options (optional, admin-controlled)

Automatic modes can add protection for you when you start a show, request a title, or add titles to the library.

**How to use:** As an admin, turn on **Enable Spoiler Guard**, choose the automatic modes you want, and save.

Every option and default is in [Spoiler Guard settings → Auto-enable options](spoiler-guard-settings.md#auto-enable-options).

??? note "Scope and existing titles"

    The **TV shows** and **Movies** scope applies to automatic modes, although first play only supports shows. Library scope applies to first play, library add, and apply-existing; it does not restrict Seerr pending intent or its promotion. Automatic writes can fail, so check refreshed state when needed. Open web pages take additions over by themselves.

    A new title is protected from the moment it appears in the library. Its entry in each user's list follows about ten seconds after the first addition of a batch.

    Rescans do not arm existing titles. An admin can use **Apply to existing titles now…** or **Spoiler Guard: apply to existing titles** under scheduled tasks. See [automatic settings and existing-title protection](spoiler-guard-settings.md#auto-enable-options) for eligibility, saved scope, skips, preview, and cancellation.

## Disable-confirm dialog

Turning protection off normally asks you to confirm, helping you avoid an accidental reveal. The dialog is titled **Disable Spoiler Guard?** and says:

> Original images and episode details will be visible again straight away.

![Disable Spoiler Guard confirmation with the temporary snooze checkbox and Cancel and OK buttons](disable-confirm.webp)

**How to use:**

1. Turn protection off and confirm the dialog.
2. To snooze future prompts, check **Don't ask again for 15 minutes** before confirming.
3. For a permanent preference, enable **Don't ask me to confirm when turning Spoiler Guard off** in your personal settings.

??? note "Confirmation and refresh details"

    Matching images and the text of an open detail page follow after the confirmation. Collection inheritance can still protect a movie after its direct entry is removed.

    The 15-minute snooze expires and applies to your account in that browser. It is stored separately for each user in browser local storage. If the Jellyfin dialog is unavailable, a native confirmation appears without the snooze checkbox.

## Per-user overrides

You can reveal selected information for your account without changing anyone else's protection.

**How to use:**

1. Open **Enhanced Panel** from the sidebar, or **Jellyfin Enhanced** from the user menu.
2. Select **Spoiler Guard**.
3. Under **Show me this even with Spoiler Guard on**, uncheck a category to reveal that information. Checked boxes inherit admin protection. Rows appear only for categories the admin enabled.

The [per-user settings table](spoiler-guard-settings.md#per-user-overrides) covers every category and its default. Changes save immediately, and open web pages follow.

??? note "Override limits"

    Metadata opt-outs do not directly turn off image replacement. Images retain their admin policy, played/progress rules, and exemptions. **Episode thumbnails**, **Season posters** and **Seek previews** are the exceptions: unchecking them shows episode pictures (including Seerr stills), unstarted season posters, and trickplay thumbnails while you seek through protected unwatched items. Chapter images, screenshots and seek previews keep their own rules when you show episode thumbnails.

    **Use Spoiler Guard for my account** pauses protection for you and keeps your saved titles. While you are paused, first play adds nothing, but the other automatic modes (Seerr requests, new library titles and apply-existing) still add titles to your saved list, so those are protected when you resume. If a file is replaced while you are paused, your guard moves to the new file as usual.

    **Advanced per-category reveals** works in the other direction: unchecking it restores uniform metadata protection and disables the next-episode image exception for your account.

## Advanced per-category reveals (optional, admin-controlled)

Server admins can reveal selected information for your next unwatched episode and the rest of its season. With advanced mode enabled and otherwise default settings, only the next episode's real title is revealed.

![Next unplayed episode titled Squash with its image blurred and description protected, while later episodes retain generic titles](advanced.webp)

**How to use:** Ask a server admin to enable advanced mode and choose what to reveal in the [advanced settings table](spoiler-guard-settings.md#advanced-per-category-reveals). To opt out, uncheck **Advanced per-category reveals** in your own settings.

??? info "How the next episode is selected"

    The boundary is the first unplayed, nonvirtual episode ordered by season number, episode number, then sort name, excluding Season 0. An in-progress episode remains eligible while unplayed. This can differ from Jellyfin's rewatch-aware Next Up selection.

    Only the boundary item ID receives next-episode reveals. Alternate versions sharing its numbering receive the current-season category. Other seasons and specials retain the normal enabled protections.

    A missing boundary, missing episode number, nonpositive/missing season number, or resolver failure gives no category reveal.

    Advanced mode can relax titles, descriptions, and ratings in supported episode metadata. Unchecking **Next episode: keep image hidden** can also reveal the next episode's Primary/Thumb image. Search hints and card score overlays retain their separate, stricter policies. Chapter/trickplay protection still follows its own rules.

    Watched-data events normally evict the boundary cache immediately. Library changes can wait for its five-minute lifetime.

## Multi-client support

Native apps and external players can benefit from server protection when they use supported Jellyfin APIs with a resolvable user identity. JE's buttons and other web controls require the injected web interface.

**How to use:** Fetch fresh item metadata and images in your client after changing protection.

??? info "Supported responses and client limits"

    The server filters supported image and item-metadata responses. It covers common item lists/details, episode and season lists, Next Up, upcoming/resume/latest items, search hints, suggestions/similar items, playlists, movie recommendations, Home Screen Sections rows, the session list (`GET /Sessions`: what each device is playing or viewing), the dashboard's activity list (the titles in who plays what), the extra files of a multi-part episode, trailers and special features, image information, playback information, item images, and trickplay images on recognized routes and response shapes.

    JE's toggle buttons, preferences, confirmation, automatic page-image refresh, and Reviews-panel suppression require the injected web interface. That interface suppresses its Reviews panel according to your preferences and to what you have watched. The server leaves the texts of those reviews out of its answers by the same rule, so other clients using JE's Reviews API get none either.

    The session list Jellyfin pushes over its web socket (`Sessions` messages: jellyfin-web's remote-control bar and the dashboard's device list) is filtered like `GET /Sessions`.

    Spoiler Guard does not rewrite metadata embedded in media files or information obtained outside supported APIs. Raw-path consumers can be affected by metadata stripping. Client caching and unsupported responses can change what you see. This page does not establish a versioned test matrix for individual apps.

## What's not protected (by design)

Series titles/images, collection metadata/art, and Season 0/1 season metadata/art remain available for navigation. Movie titles and, by default, posters stay visible. Unplayed episodes inside Season 0/1 remain eligible for protection.

??? note "Other visible information"

    Ordinary item responses retain episode numbering, runtime, production year, counts, genres, and official age ratings. JE overlays can hide genres separately and retain the series age classification. Logo and Banner image types are outside image replacement. An episode without a season or episode number is named by the placeholder text; search hints have separate fallback logic, and description hiding can replace their names even with title replacement off.

## Per-user isolation

Your stored lists and preferences belong to your account. Spoiler Guard changes what you see; it is not an access-control boundary against someone deliberately seeking original content.

**How to use:** Fetch fresh authenticated metadata after changing protection. Native clients need fresh metadata to receive changed image tags; other browsers with JE open follow by themselves.

??? info "How the server identifies your account"

    When **Enable Spoiler Guard** is on, recognized authenticated-user metadata responses receive per-user image identity markers. Clients that echo those image tags let the server select your policy without relying on your IP address. Userless API-key responses do not automatically receive a user marker.

    Requests resolve identity in this order:

    1. Authenticated user.
    2. Image marker.
    3. Single-user-server shortcut.
    4. Session-validated browser cookie.
    5. Session users matching the request IP.

    No candidates means no per-user protection. Ambiguous metadata identity passes through. For ambiguous images, the filter covers what any of the candidates guards. When several of them guard the item, the one who has seen the least of it decides: the picture stays covered until each of them has watched that far. Those who unchecked **Episode thumbnails**, **Season posters** or **Seek previews** do not count for that kind of picture, so it is covered exactly when one of the candidates would see it covered. Ambiguity does not guarantee replacement. Identity markers select presentation policy and are not credentials.

## Troubleshooting

If protection does not look right, start with the checks that match what you see.

### The toggle is missing

1. Ask a server admin to enable **Enable Spoiler Guard** under [**Display** → **Spoiler Guard**](../open-in-jellyfin.md?tab=display&card=spoiler-guard).
2. Open a series, movie, or collection detail page in the injected JE web interface.
3. Confirm that Spoiler Guard state loaded successfully. [Store problems](spoiler-guard-settings.md#health-spoiler-state-corruption-recovery) can affect the controls.

### Images or text still look unchanged

1. Check the dotted icon's tooltip. In a native client, load the item's metadata again.
2. Check played-state exemptions, **Keep movie posters visible**, artwork policy, seek-preview settings, advanced reveals, and collection inheritance.
3. If old images remain in a native client, use its image-cache clearing function. In a browser, try a reload or ++ctrl+f5++ for a stale cache.

??? note "Native client refreshes"

    Restart behavior depends on the client. Later state changes still require fresh metadata and changed image tags.

### Protection looks wrong behind a proxy or shared IP

1. Fetch fresh authenticated metadata and check that the client uses the returned image tags.
2. Clear stale client image caches if necessary.
3. Check your Jellyfin reverse-proxy/networking configuration.

??? info "Why old image URLs can cause problems"

    Old URLs without markers use fallback identity resolution. This can mix plausible users on a shared IP or resolve none.

### Preferences cannot be saved, or reviews disappear broadly

Check server logs and [recorded health events](spoiler-guard-settings.md#health-spoiler-state-corruption-recovery). If your list is damaged, your Spoiler Guard settings say so and offer **Start anew**; an administrator can repair the file instead. Open web pages ask for it again by themselves, at the latest after five minutes.

??? info "What happens when state loading fails"

    A failed initial state load disables personal preference controls to avoid overwriting unknown state. Reviews can be suppressed broadly on eligible page types when state loading fails.

## Internal property names

??? info "Configuration property for each setting"

    | Setting | Property |
    |---|---|
    | **Enable Seerr integration** | `JellyseerrEnabled` |
    | **Seerr URL(s) (One per line)** | `JellyseerrUrls` |
    | **Seerr API Key** | `JellyseerrApiKey` |
    | **Show Seerr Results in Search** | `JellyseerrShowSearchResults` |
    | **Open results in "More Info" modal** | `JellyseerrUseMoreInfoModal` |
