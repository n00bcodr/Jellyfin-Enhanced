# Jellyfin Enhanced's API

Use Jellyfin Enhanced (JE)'s API to manage bookmarks, reviews, and personal settings, retrieve metadata, and work with integrations through HTTP(S) requests. Install and enable the plugin on your server first.

To use these APIs from a custom Jellyfin client, you need an HTTP client and a Jellyfin credential. You do not need the injected JE scripts.

This reference covers the 260 method/path entries in plugin version **12.20.0.0**. Use the endpoint tables to check access requirements, inputs, responses, and limits.

Paths in endpoint tables are relative to `/JellyfinEnhanced/`. Braces mark path parameters; replace them before making a request. The catch-all routes serve only the resources described below.

??? note "Which IDs to use"

    Reviews use author + media type + TMDB key as their identity. Bookmarks use bookmark IDs and contain a Jellyfin item ID, with optional TMDB/TVDB metadata.

    Seerr request, issue, user, and service IDs belong to Seerr; they are not Jellyfin GUIDs or TMDB IDs.

## Series and season quality summaries

`SeriesQualityAggregation` is an administrator default and per-user `settings.json` preference. Its fixed values are `representative` (default), `latest`, `best`, `shared` and `mixed`; unknown values normalize to `representative`. Null personal values inherit the admin default. The public configuration includes the normalized default; new-user seeding and resetting all users copy it.

Series and Season entries in `GET /JellyfinEnhanced/tag-cache/{userId}` and items in `POST /JellyfinEnhanced/tag-data/{userId}` include `QualitySummary`:

```json
{
  "EpisodeCount": 2,
  "Categories": {
    "resolution": { "Best": "4K", "Latest": "1080p", "Values": ["1080p", "4K"], "AllAgree": false },
    "source": { "Best": "BluRay", "Latest": "WEB", "Values": ["WEB", "BluRay"], "AllAgree": false },
    "dynamicRange": { "Best": "HDR10", "Latest": null, "Values": [null, "HDR10"], "AllAgree": false },
    "videoCodec": { "Best": "HEVC", "Latest": "H264", "Values": ["H264", "HEVC"], "AllAgree": false },
    "audioInfo": { "Best": "ATMOS 7.1", "Latest": "DTS 5.1", "Values": ["DTS 5.1", "ATMOS 7.1"], "AllAgree": false }
  },
  "AudioByLanguage": {},
  "AudioRegionFallback": {},
  "LatestExtras": []
}
```

Each category keeps at most four distinct values (including null for missing metadata). `Best`, `Latest` and `AllAgree` are computed over every episode independently of that bound. `AudioByLanguage` maps available track language codes and base-language fallbacks to audio category facts; clients select exact-region matches first, then `AudioRegionFallback` (generic tracks for an unavailable region), then the base language and `Categories.audioInfo`. `Categories.source` summarises every version's source of every episode (ranked by copy quality: REMUX, BluRay, WEB, HD DVD, HDTV, DVD, SDTV, VHS, then SCR, TC, TS, CAM). `LatestExtras` contains edition and special-format labels for the newest probed aired non-virtual episode. Unknown/future air dates cannot supply latest values.

The current persisted cache schema includes the summary, the server-only `QualityEpisodeIds`, and for a title of several files the server-only `OtherFileIds`: the further files its facts came from. Contributor IDs never appear in either response. As in Jellyfin's own list of versions, a file the caller may not open is left out of the streams, sources, languages, quality and naming labels. Access filtering rebuilds summaries from visible contributors and replaces representative streams when necessary; the existing `filterRevision` changes when visibility changes. Spoiler Guard removes the summary whenever it removes quality streams. Missing summaries support legacy representative fallback. Collections are unchanged.

## Quick Start: Normal User vs Admin

Start here to set up your URL and credential. Use a user token for personal data or administrator credentials for admin routes.

Set one base URL, including any Jellyfin or reverse-proxy base path and without a trailing slash:

```bash
JELLYFIN_URL='https://jellyfin.example.com/jellyfin'
JE_URL="$JELLYFIN_URL/JellyfinEnhanced"
TOKEN='YOUR_JELLYFIN_ACCESS_TOKEN_OR_API_KEY'
USER_ID='9285e8b54149414941494edb9e464dcd'
```

Every authenticated example uses the same header:

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/version"
```

!!! note "Jellyfin 12 and legacy authorization headers"

    Use `Authorization: MediaBrowser Token="…"` on Jellyfin 12. Acceptance of legacy headers such as `X-Emby-Token` and `X-Emby-Authorization` is controlled by Jellyfin Server. Jellyfin 12 disables legacy authorization by default. JE does not require different header names for different features.


### As a normal user

Log in as the user whose personal data you want to manage. Jellyfin's own `POST /Users/AuthenticateByName` returns `AccessToken` and a `User` object containing the user's `Id`. Supply client identification for this pre-login request:

```bash
curl -X POST "$JELLYFIN_URL/Users/AuthenticateByName" \
  -H 'Authorization: MediaBrowser Client="MyApp", Device="MyApp", DeviceId="my-app-1", Version="1.0.0"' \
  -H 'Content-Type: application/json' \
  --data '{"Username":"YOUR_USERNAME","Pw":"YOUR_PASSWORD"}'
```

Use the returned access token as `TOKEN`. You can manage your bookmarks and reviews, and read other authors' reviews that are visible to you. Caller-scoped actions always use the identity in your token.

### As an administrator

A Jellyfin administrator token or server API key can call administrator routes. Use explicit target-user routes to manage another user's bookmarks, documents, or reviews.

A server API key grants administrator authority but has no user. It does not impersonate one for Seerr, Activity, or caller-scoped writes, and routes that answer for the signed-in person, such as `bootstrap` and `item-page/{itemId}`, refuse it with `403` (`arr/calendar/user-data` and `catchup/event` with `401`).

Use a consistent lowercase, 32-character hexadecimal GUID without dashes (N format) for user IDs. You can obtain a target user's ID from Jellyfin's user API or the `userId` in that user's dashboard profile URL.

Ordinary document routes also accept parseable dashed GUIDs and normalize them; admin review and dedicated admin Hidden Content routes require N format.

### Authentication and identity

Use the access label in each endpoint table to check which credential you need. Some routes also require an existing user account or a linked Seerr identity.

| Access label | Effective requirement |
|---|---|
| Anonymous | No JE authorization attribute. A reverse proxy can impose its own access rules. |
| Authenticated | Jellyfin accepts the credential; no additional caller-account check unless stated. |
| Own/admin | Target is the token's user, or the principal has the `Administrator` role. Malformed document user IDs return `400`; cross-user denial returns `403`. An empty GUID falls back to the caller. |
| Caller | Uses the token's `Jellyfin-UserId` claim; there is no target-user override. Most writes require a nonempty ID. |
| Administrator | Jellyfin's rule for every signed-in account (it may connect from where it is) and its administrator policy (`RequiresElevation`) let the credential through, and then the principal has the `Administrator` role or its account has administrator permission. |
| Seerr-linked | Authenticated caller with a parseable user-ID claim and a linked Seerr identity, plus the stated permissions and setup. |

??? note "Account checks by route"

    - Bootstrap requires only a parseable user-ID claim, even an empty GUID; it does not verify an existing account.
    - Self review writes require a nonempty claim, but do not require account lookup before saving.
    - Activity and calendar user-data resolve an existing account.
    - Catch Up resolves an existing account when recording is enabled.
    - Spoiler Guard enable actions resolve the caller and check library access.
    - Own/admin tag and statistics routes additionally resolve the target account (`404` if absent).

Per-user document authorization uses the role check, rather than the broader administrator-account check used by most admin actions. Every route that answers administrators only declares both of Jellyfin's rules, the default one and `RequiresElevation`, so a request without that right ends before the action runs. `X-Jellyfin-User-Id` does not supply caller identity or select a Seerr user.

A request body has a size limit: 1 MiB, unless a route needs more (16 MiB for whole settings and the calendar's marks, 30 MB for a user's bookmarks or hidden titles, which is what Jellyfin takes by itself, 10 MB for a branding image). A larger one is `413`, and nothing of it is stored. A user's file ends at 64 MiB; one that is larger already can only get smaller. Spoiler Guard's file has no such end.

### Response conventions

Check the HTTP status before reading a response body. The notes below cover request content types, field names, and error formats.

Send `Content-Type: application/json` for JSON bodies. Form endpoints specify their own content type. Successful JSON responses normally use `200`; exceptions include Catch Up (`204`), starting the Spoiler Guard task (`202`), and conditional reads (`304`, no body).

Examples use the field names declared by JE: document models use PascalCase; explicit envelopes usually use camelCase. Jellyfin's output formatter can affect wire casing and omit null model properties. Handle optional values as either missing or null; do not rely on universal null omission.

Typed request binding accepts property names case-insensitively. Bodies inspected as `JsonElement`, including Seerr requests and usage tracking, use the exact property names shown.

Invalid JSON or parameter types can fail MVC model binding with `400` before an action runs. Missing/invalid credentials normally produce `401`, and permission failures `403`.

Error bodies vary: some are strings, some have `message`, some have `success:false`, and proxy errors can include `code`. Inspect status before parsing a success schema. `499` indicates a canceled GET after the client disconnected.

### Check version

`GET /JellyfinEnhanced/version` is anonymous. It returns unquoted text such as `12.12.0.0`, or `unknown` if the plugin instance is unavailable.

```bash
curl "$JE_URL/version"
```

## Bookmarks API

Use these routes to bookmark a playback position and build a personal bookmarks screen. They use own/admin authorization, and do not check the client feature toggle, a TMDB API key, or a nonempty TMDB ID.

| Setting | Default | What it does |
|---|---|---|
| **Enable Bookmarks Feature** | `true` | `BookmarksEnabled`; enables the web client feature. |

### Bookmarks Storage Directory

Each user's file is stored at:

```text
{PluginsPath}/configurations/Jellyfin.Plugin.JellyfinEnhanced/{userIdN}/bookmark.json
```

`PluginsPath` is Jellyfin's configured plugins directory, commonly `{JELLYFIN_DATA_DIR}/plugins`. The user folder is a lowercase N-format GUID. The filename is `bookmark.json`, singular.

The dictionary key is the bookmark ID. This is a complete example of one entry:

```json
{
  "Bookmarks": {
    "Bm_1767441600000_a1b2c3d4e": {
      "ItemId": "9285e8b54149414941494edb9e464dcd",
      "TmdbId": "603",
      "TvdbId": "",
      "MediaType": "movie",
      "Name": "The Matrix",
      "Timestamp": 123.45,
      "Label": "Favorite scene",
      "CreatedAt": "2026-01-03T12:00:00.000Z",
      "UpdatedAt": "2026-01-03T12:00:00.000Z",
      "SyncedFrom": "",
      "SeasonNumber": null,
      "EpisodeNumber": null
    }
  }
}
```

| Field | Type/default | Meaning |
|---|---|---|
| `ItemId` | String, `""` | Jellyfin item ID; required and nonblank for add. |
| `TmdbId`, `TvdbId` | Strings, `""` | Optional provider metadata. |
| `MediaType` | String, `""` | Client convention: `movie` or `tv`; the server does not enforce these values. |
| `Name`, `Label` | Strings, `""` | Item name and bookmark label. |
| `Timestamp` | Number, `0` | Playback position in **seconds**. |
| `CreatedAt`, `UpdatedAt` | Strings, `""` | UTC ISO timestamps; generated by add. |
| `SyncedFrom` | String, `""` | Source item ID when copying a bookmark. |
| `SeasonNumber`, `EpisodeNumber` | Nullable integers, `null` | Episode identity for matching replacement items. |

For episode bookmarks, JE's client prefers the parent series' TMDB ID and the episode's own TVDB ID, falling back to the series' TVDB ID. The API accepts the metadata you send; it does not look these IDs up.

### Bookmarks API endpoints

Use add/remove for individual bookmarks. Use the document routes to read or replace the complete set.

| Method | Path | Access | Request → response |
|---|---|---|---|
| GET | `user-settings/{userId}/bookmark.json` | Own/admin | No body → bookmark document; a missing or empty file gives `{"Bookmarks":{}}`; a [damaged one](#per-user-settings-files) returns `500` once and is kept under another name. |
| POST | `user-settings/{userId}/bookmark.json` | Own/admin | Complete document → `{"success":true,"file":"bookmark.json"}`; when the stored one is damaged, `500` once and it is kept under another name. A single bookmark is not measured here, but one over 16,384 characters cannot be moved, copied or shifted later. |
| POST | `user-settings/{userId}/bookmark.json/add` | Own/admin | One entry, excluding timestamps, of at most 16,384 characters → `{"success":true,"id":"Bm_…"}`. |
| DELETE | `user-settings/{userId}/bookmark.json/{bookmarkId}` | Own/admin | Bookmark dictionary key → `{"success":true,"removed":true}`. |
| GET | `user-settings/{userId}/bookmark-document` | Own/admin | No body → `{Revision, Document}`, where `Document` is the bookmark document as a JSON string. `no-store`. An unreadable stored document returns `500` and is preserved. |
| POST | `user-settings/{userId}/bookmark-document` | Own/admin | `{Revision, Operations:[{Kind, Id?, SourceId?, ExpectedItemId?, Offset?, Fields?}]}` → `{Revision}`. `Kind` is `create`, `copy`, `replace`, `edit`, `backfill`, `offset`, `delete` or `delete-all`; operations apply in order in one write. Missing revision, an invalid operation or a bookmark field that cannot be read as what it is (`"seasonNumber":"abc"`) returns `400`; a stale revision returns `409` without writing; an unreadable stored document returns `500` and is preserved. |

Add accepts all entry fields except `CreatedAt` and `UpdatedAt`; lowercased equivalents such as `itemId`, `seasonNumber`, and `episodeNumber` also bind. Only a nonblank `ItemId` is required at action level.

Add does not validate library access, provider IDs, media type, season existence, or timestamp range.

Omitted strings default to `""`; optional null strings are normalized to `""`. Every add generates a distinct ID, even for identical data.

```bash
curl -X POST "$JE_URL/user-settings/$USER_ID/bookmark.json/add" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '{"itemId":"9285e8b54149414941494edb9e464dcd","tmdbId":"603","mediaType":"movie","name":"The Matrix","timestamp":123.45,"label":"Favorite scene"}'

curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/user-settings/$USER_ID/bookmark.json"

BOOKMARK_ID='ID_RETURNED_BY_ADD'
curl -X DELETE -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/user-settings/$USER_ID/bookmark.json/$BOOKMARK_ID"
```

Missing removal returns `404`:

```json
{"success":false,"removed":false,"message":"No matching bookmark to remove."}
```

Missing `ItemId` on add returns `400`:

```json
{"success":false,"message":"ItemId is required."}
```

Add/remove use locked, strict read-modify-write operations. Corruption triggers preservation/recovery handling and a `500` error, such as:

```json
{"success":false,"message":"Failed to add bookmark."}
```

!!! warning "Replacing the document"

    Whole-document POST replaces all bookmarks and can overwrite changes made since your GET. It does not strict-read the previous file. Prefer add/remove for individual changes.

## Reviews API

Build star ratings or written reviews shared according to author visibility settings. One server-wide file holds every item's reviews:

```text
{PluginsPath}/configurations/Jellyfin.Plugin.JellyfinEnhanced/reviews.json
```

The store key is `{userIdN}:{mediaType}:{tmdbKey}`. These are local user reviews; TMDB reviews use the separate TMDB proxy.

| Setting | Default | What it does |
|---|---|---|
| **Enable User Written Reviews** | `false` | `ShowUserReviews`; shows the web review panel, without gating these routes. |
| **Show TMDB Reviews** | `false` | `ShowReviews`; separate external review panel, requiring TMDB configuration. |
| **Hide reviews from hidden users** | `true` | `HideReviewsFromHiddenUsers`; filters authors for non-admin readers. |
| **Hide reviews from disabled users** | `true` | `HideReviewsFromDisabledUsers`; filters authors for non-admin readers. |
| **Also save review star ratings as the user's Jellyfin rating** | `false` | `MirrorReviewRatingsToJellyfin`; optional rating mirroring described below. |
| **Show average user rating on poster cards** | `false` | `ShowUserRatingOnPosters`; governs poster/tag-cache inclusion, without gating `reviews/ratings`. |

Existing authors always see their own reviews. Administrators bypass author filtering, including deleted/orphaned authors, and read the reviews of every library. Non-admin readers see orphaned reviews only when both author filters are disabled. The author's name is then empty and the page shows **User**; the administrator's list of all reviews shows the stored ID. Spoiler Guard leaves out what others wrote about a guarded series, and about a guarded movie, season or episode until the caller has watched it (of a season, an episode of it).

### Rating and content rules

You can submit text, stars, or both. All self/admin POSTs accept the same body:

| Property | Type | Validation |
|---|---|---|
| `content` | Optional string | Trimmed; at most 2000 characters after trimming. Missing/null becomes `""`. |
| `rating` | Optional nullable number | `0.5..5`, in `0.5` increments; missing/null means no stars. |

Empty/whitespace text with no rating returns `400 {"success":false,"message":"A rating or review text is required."}`. Invalid ratings return `400` with `message:"Rating must be between 0.5 and 5, in 0.5 increments."`.

Upsert replaces text and rating and preserves the original `createdAt`; omitting either clears that field rather than preserving it.

### Reviewing a season or episode of a TV show

Use an extended TMDB key to identify a season or episode separately from the whole title.

`mediaType` must be exactly `movie` or `tv`. The independent `tmdbId` key accepts `^\d+(:s\d+(:e\d+)?)?$`:

| Key | Intended use |
|---|---|
| `1399` | Whole title |
| `1399:s1` | Season |
| `1399:s1:e1` | Episode |

No positive-ID or season/episode-existence check runs. Leading zeros are retained.

Extended keys are accepted for either media type: `reviews/movie/603:s1` passes validation; `reviews/movie:s1/603` returns a media-type error; `reviews/movie/603:s` returns `Invalid TmdbId.`. Use consistent keys and URL-encode colons if needed.

### Get reviews for an item

Read an item's visible reviews, or fetch rating aggregates for a batch of keys.

| Method | Path | Access | Response |
|---|---|---|---|
| GET | `reviews/{mediaType}/{tmdbId}` | Authenticated, parental policy | `{"reviews":[<review>]}`; empty array when no visible review exists. Of a title, season or episode Spoiler Guard hides the reviews of, and of a title, season or episode that is in the library but not open to the caller, only the caller's own. An episode that is not in the library goes by its season, when that is. `403` with `code:"parental_block"` for a title above the caller's parental limit, unless it is in a library they can open. `500` when `reviews.json` cannot be read. |
| GET | `reviews/ratings` | Authenticated, parental policy | Query `keys`; visible rated-review aggregates, null for a title above the caller's parental limit. For a title, season or episode that is in the library but not open to them only their own rating counts, as for one that is not here and that nobody else has rated. `500` when `reviews.json` cannot be read. |

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/reviews/movie/603"
curl -G -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  --data-urlencode 'keys=movie:603,tv:1399:s1' "$JE_URL/reviews/ratings"
```

A review has this shape:

```json
{
  "userId": "9285e8b54149414941494edb9e464dcd",
  "userName": "alice",
  "tmdbId": "603",
  "mediaType": "movie",
  "content": "Great movie!",
  "rating": 4.5,
  "createdAt": "2026-01-03T12:00:00.000Z",
  "updatedAt": "2026-01-05T09:30:00.000Z"
}
```

Text-only reviews have a missing or null `rating`; rating-only reviews have `content:""`. The per-item response contains no aggregate fields.

The batch route accepts comma-separated `mediaType:tmdbKey` values. It ignores malformed entries and collapses duplicates. No valid keys or more than 200 distinct valid keys returns `400`.

```json
{"ratings":{"movie:603":{"average":4.5,"count":2},"tv:1399:s1":null}}
```

`count` counts visible reviews with a nonzero, non-NaN rating, rather than all written reviews. `null` means no visible rated review. The direct aggregate route has no display-toggle gate.

### Write and delete reviews

Use the caller routes for your own reviews. As an administrator, use the explicit author routes to write or delete another author's review.

| Method | Path | Access | Response |
|---|---|---|---|
| POST | `reviews/{mediaType}/{tmdbId}` | Caller, nonempty ID, parental policy | Review body → `{"success":true,"updatedAt":"…"}`. `403` as for reading, `409` below. |
| DELETE | `reviews/{mediaType}/{tmdbId}` | Caller, nonempty ID | `{"success":true}`, even when no review existed. `409` below. Not closed by a parental limit: what somebody wrote earlier stays theirs to remove. |
| POST | `reviews/admin/{userIdN}/{mediaType}/{tmdbId}` | Administrator | Review body → `{"success":true,"updatedAt":"…"}`, or `409` below. |
| DELETE | `reviews/admin/{userIdN}/{mediaType}/{tmdbId}` | Administrator | `{"success":true,"removed":true}`, or `404` and `409` below. |
| GET | `reviews/admin/all` | Administrator | Filtered/paged export described below. |

```bash
curl -X POST "$JE_URL/reviews/tv/1399:s1:e1" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' --data '{"rating":4.5}'

curl -X POST "$JE_URL/reviews/admin/$USER_ID/movie/603" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' --data '{"content":"Great movie!","rating":5}'
```

Admin author IDs must parse as N-format GUIDs, but the account need not exist and the supplied ID string is retained in the store key. Use canonical lowercase IDs to avoid casing-dependent duplicates. Missing admin deletion returns:

```json
{"success":false,"removed":false,"message":"No matching review to delete."}
```

A save replaces the whole review, text and stars. To keep one that another device has stored since you read it, say which one yours was made from: its `updatedAt`, exactly as it was received, as `madeFrom` in the body (`""` when there was none), or in the header `X-JE-Made-From` of a deletion. When another one is stored by now, or the one you read was deleted, nothing is changed and the answer is `409`: read it again and put your change on it. Without the value a save or deletion always goes through.

With rating mirroring enabled, whole-movie/series stars are written to an accessible matching Jellyfin item as `stars × 2`. New stars overwrite its previous Jellyfin rating.

Removing stars or deleting a review clears that rating only if it still matches the previous mirrored value within `0.01`. Season/episode keys are excluded. Missing accounts/items or mirror failures do not undo the review operation.

### Admin export and polling

Use `reviews/admin/all` to export reviews or poll for updates. The filters and pagination rules below apply to this administrator route.

| Query | Default | Rules |
|---|---|---|
| `since` | Unset | Parseable ISO 8601; inclusive `updatedAt >= since`; invalid value returns `400`. |
| `userId` | Unset | One N-format author ID; invalid value returns `400`. |
| `limit` | `500` | `1..1000`; out-of-range returns `400`. |
| `offset` | `0` | Nonnegative; negative returns `400`. |

```bash
curl -G -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  --data-urlencode 'since=2026-01-01T00:00:00Z' \
  --data-urlencode 'limit=100' --data-urlencode 'offset=0' "$JE_URL/reviews/admin/all"
```

Response: `{"reviews":[<review>],"total":1,"offset":0,"limit":100}`. `total` counts all matching rows.

Results sort by `updatedAt` ascending (oldest matching reviews first), then store key in ordinal order. Unparseable update timestamps are included regardless of `since` and sort first. Admin exports bypass author filters.

De-duplicate polling results by author + media type + TMDB key because `since` is inclusive. Pagination is not a snapshot; changes during paging can move rows. There is no deletion/tombstone stream.

A store that cannot be read is never an empty one: reads answer `500` too, and the tag cache leaves `reviewRatings` out. Mutations strict-read the shared store, refuse to overwrite unreadable data, keep one `.corrupt-<timestamp>` copy of each corrupt content, and return `500` on failure. For example: `{"success":false,"message":"Failed to save review."}`.

## Per-User Settings Files

Use these routes to read or change a user's saved preferences and state. The Enhanced panel uses the revisioned settings pair. Six legacy typed document pairs remain available; unknown request properties do not become arbitrary stored data.

All use own/admin authorization and GETs are `no-store`. For `settings-document`, GET returns `{Revision, Settings}` from one locked snapshot. POST accepts `{Revision, Settings}` and returns `{Revision}`. Send the revision loaded with the edited settings: a stale revision returns `409` without writing. Missing request fields return `400`; an unreadable stored document returns `500` and is preserved. Read the document again and resolve the conflict before submitting again. Unknown fields already on disk are retained, and `IsAdmin` is computed from the caller.

Legacy `.json` POSTs replace the typed document and normally return `{"success":true,"file":"<filename>"}`. Such writes also invalidate earlier content revisions. These routes are not an arbitrary file service.

| Method | Path | Document |
|---|---|---|
| GET | `user-settings/{userId}/settings-document` | Read Enhanced settings and their revision |
| POST | `user-settings/{userId}/settings-document` | Save Enhanced settings only if the loaded revision still matches |
| GET | `user-settings/{userId}/settings.json` | Enhanced settings |
| POST | `user-settings/{userId}/settings.json` | Replace Enhanced settings; `500` once, with the file kept under another name, when the stored one is damaged |
| GET | `user-settings/{userId}/shortcuts.json` | Shortcut list |
| POST | `user-settings/{userId}/shortcuts.json` | Replace shortcut list; `500` once, with the file kept under another name, when the stored one is damaged |
| GET | `user-settings/{userId}/elsewhere.json` | Provider preferences |
| POST | `user-settings/{userId}/elsewhere.json` | Replace provider preferences |
| GET | `user-settings/{userId}/ddd-triggers.json` | Picked DoesTheDogDie trigger IDs, `{Triggers:[int]}` |
| POST | `user-settings/{userId}/ddd-triggers.json` | Replace picked trigger IDs |
| GET | `user-settings/{userId}/hidden-content.json` | Hidden Content state |
| POST | `user-settings/{userId}/hidden-content.json` | Replace Hidden Content state |
| GET | `user-settings/{userId}/spoilerblur.json` | Raw Spoiler Guard state, without series and movies its owner cannot see at the moment |
| POST | `user-settings/{userId}/spoilerblur.json` | Replace raw Spoiler Guard state, keeping the entries the GET leaves out |

The bookmark GET/POST pair is listed in [Bookmarks API endpoints](#bookmarks-api-endpoints). All documents live in the same user directory. Save failures generally return `500 {"success":false,"message":"…"}`.

Settings, shortcuts, and bookmark whole-file saves read the stored document first. One that cannot be opened answers `500` and stays as it is; one that does not parse answers `500` once, is moved aside to `.corrupt-<timestamp>`, and the next save works.

The GETs of `shortcuts.json`, `elsewhere.json`, `ddd-triggers.json` and `hidden-content.json` say in the header `X-JE-Live` how current their answer is. Send that header with the POST that is made from it: when anything of this user's own was saved since, it answers `409` and writes nothing. Without the header it replaces what is stored.

A damaged `hidden-content.json` or `spoilerblur.json` is not moved aside. It stays where it is, and every read and save answers an error until the file is repaired or its owner starts it anew, so nobody's hidden or guarded titles show because of it. The answer then has `damaged: true`: `500` for the Hidden Content GET, which also gives the entries that can still be read as `readable`, and `503` for the Spoiler Guard GET and for every save. To start anew, POST `{"StartAnew":true}` to the same address; JE keeps a copy as `.corrupt-<timestamp>` and saves what can still be read. A file that is not damaged is left alone.

Except in Hidden Content and Spoiler Guard, an empty file counts as none, and a value that does not fit its field, such as `"abc"` for a number, is that field's default while everything else counts. The file stays as it is until a save writes over it; then a copy of it is kept as `.corrupt-<timestamp>`. When that copy cannot be written, the save answers `500` and changes nothing. JE keeps the newest five such copies of each file.

The Hidden Content, shortcuts and `ddd-triggers.json` GETs, and the first two documents in `bootstrap`, never answer an empty document for a stored file they cannot read, because clients save them whole. A read error returns `500` (`null` in `bootstrap`) and leaves the file as it is. Except for Hidden Content, content that does not parse is first moved aside to `.corrupt-<timestamp>`, as a save would, so the next read returns the defaults. The same goes for `bookmark.json`, `settings-document`, `bookmark-document`, `elsewhere.json`, the filter profiles and the Media Tags presets, for reads and saves alike; a read of the settings answers the defaults at once.

Hidden Content, `ddd-triggers.json` and raw Spoiler Guard saves lock and strict-read first: corruption returns `503`, temporary I/O failures `500`. For Spoiler Guard, `GET /spoiler-blur/health` then lists the damaged file.

Raw Spoiler Guard POST has a **2 MiB** request limit and at most **1000 entries in each** of `Series`, `Movies`, `Collections`, `PendingTmdb`; exceeding the dictionary cap returns `413`.

It maintains pending-promotion registrations. Its GET answers `503` for a damaged file, as the [caller-facing Spoiler Guard reads](#spoiler-guard) do.

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/user-settings/$USER_ID/settings.json"

curl -X POST "$JE_URL/user-settings/$USER_ID/elsewhere.json" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '{"Region":"US","Regions":["US"],"Services":[],"SeasonProviders":true}'
```

### Settings document

GET can create a first settings file using saved administrator defaults. It adds `IsAdmin`, computed for the **caller**, even when reading another user's document. POST ignores that derived field. POST normalizes the tag layout fields before saving: an unknown layout or density falls back to `corners` / `full`, unknown groups and slots are dropped, caps are clamped to 0–10 and the group order is deduplicated.

Read the current document, modify the needed properties, and send it back to preserve other preferences.

The table below gives the `UserSettings` **model defaults** used when properties are omitted in a replacement body. They differ from initial values seeded by saved server configuration. For example, first GET seeds `LastOpenedTab:"shortcuts"`, and server defaults can enable features whose model defaults are false. See [settings overview](../getting-started/settings-overview.md) for the settings workflow.

| Field | Type | Model default |
|---|---|---|
| `AutoPauseEnabled` | Boolean | `false` |
| `AutoResumeEnabled` | Boolean | `false` |
| `AutoPipEnabled` | Boolean | `false` |
| `LongPress2xEnabled` | Boolean | `false` |
| `SubtitleSyncButtonEnabled` | Boolean | `false` |
| `PipButtonEnabled` | Boolean | `false` |
| `JumpBackButtonEnabled` | Boolean | `false` |
| `PauseScreenEnabled` | Boolean | `false` |
| `PauseScreenDelaySeconds` | Integer | `5` |
| `AutoSkipIntro` | Boolean | `false` |
| `AutoSkipOutro` | Boolean | `false` |
| `AutoSkipRecap` | Boolean | `false` |
| `AutoSkipPreview` | Boolean | `false` |
| `AutoSkipCommercial` | Boolean | `false` |
| `DisableCustomSubtitleStyles` | Boolean | `false` |
| `SelectedStylePresetIndex` | Integer | `0` |
| `SelectedFontSizePresetIndex` | Integer | `0` |
| `SelectedFontFamilyPresetIndex` | Integer | `0` |
| `SelectedTextEffectPresetIndex` | Integer | `0` |
| `CustomSubtitleTextColor` | String | `"#FFFFFFFF"` |
| `CustomSubtitleBgColor` | String | `"#00000000"` |
| `UsingCustomColors` | Boolean | `false` |
| `SubtitleVerticalPosition` | Integer | `85` |
| `SubtitleHorizontalPosition` | Integer | `50` |
| `RandomButtonEnabled` | Boolean | `false` |
| `RandomUnwatchedOnly` | Boolean | `false` |
| `RandomIncludeMovies` | Boolean | `false` |
| `RandomIncludeShows` | Boolean | `false` |
| `RandomScopeCurrentContainer` | Boolean | `false` |
| `RandomSourceId` | String | `""` |
| `ShowWatchProgress` | Boolean | `false` |
| `WatchProgressMode` | String | `"percentage"` |
| `WatchProgressTimeFormat` | String | `"hours"` |
| `ShowFileSizes` | Boolean | `false` |
| `ShowItemBitrate` | Boolean | `false` |
| `RequestsStatusBadgeEnabled` | Boolean | `true` |
| `ItemBitrateMode` | String (`video`, `total`) | `"video"` |
| `ShowAudioLanguages` | Boolean | `false` |
| `UseNativePosterTags` | Nullable boolean | `null` |
| `QualityTagsEnabled` | Boolean | `false` |
| `ShowResolutionTag` | Boolean | `true` |
| `ShowSourceTag` | Boolean | `true` |
| `ShowEditionTag` | Nullable boolean (inherits admin default `true`) | `null` |
| `ShowLowQualitySourceTag` | Nullable boolean (inherits admin default `false`) | `null` |
| `EditionTagOrder` | Nullable integer (inherits admin default `7`) | `null` |
| `ShowDynamicRangeTag` | Boolean | `true` |
| `ShowSpecialFormatTag` | Boolean | `true` |
| `ShowVideoCodecTag` | Boolean | `true` |
| `ShowAudioInfoTag` | Boolean | `true` |
| `ResolutionTagOrder` | Nullable integer (inherits the admin default) | `null` |
| `SourceTagOrder` | Nullable integer (inherits the admin default) | `null` |
| `DynamicRangeTagOrder` | Nullable integer (inherits the admin default) | `null` |
| `SpecialFormatTagOrder` | Nullable integer (inherits the admin default) | `null` |
| `VideoCodecTagOrder` | Nullable integer (inherits the admin default) | `null` |
| `AudioInfoTagOrder` | Nullable integer (inherits the admin default) | `null` |
| `GenreTagsEnabled` | Boolean | `false` |
| `LanguageTagsEnabled` | Boolean | `false` |
| `RatingTagsEnabled` | Boolean | `false` |
| `AgeRatingTagsEnabled` | Boolean | `false` |
| `LogoTagsEnabled` | Boolean | `false` |
| `StatusTagsEnabled` | Boolean | `false` |
| `PeopleTagsEnabled` | Boolean | `false` |
| `TagsHideOnHover` | Boolean | `false` |
| `QualityTagsPosition` | String | `"top-left"` |
| `QualityTagsPreferredAudioLanguage` | String | `""` |
| `SeriesQualityAggregation` | Nullable string: `representative`, `latest`, `best`, `shared`, `mixed`; null inherits the admin default | `null` |
| `GenreTagsPosition` | String | `"top-right"` |
| `LanguageTagsPosition` | String | `"bottom-left"` |
| `RatingTagsPosition` | String | `"bottom-right"` |
| `RatingTagsOnMovies` | Boolean | `true` |
| `RatingTagsOnSeries` | Boolean | `true` |
| `RatingTagsOnSeasons` | Boolean | `true` |
| `RatingTagsOnEpisodes` | Boolean | `true` |
| `RatingTagsOnContinueWatching` | Boolean | `true` |
| `RatingTagsOnNextUp` | Boolean | `true` |
| `TagGroupScopes` | Object or null: per group (`Quality`, `Genre`, `Language`, `AgeRating`, `Status`, `Awards`, `Logos`, `Custom`) an object of nullable Booleans `Movies`, `Series`, `Seasons`, `Episodes`, `ContinueWatching`, `NextUp`. Administrator defaults: an unset switch means on (the page stores only switches turned off); Rating's administrator switches stay `RatingTagsOn…`. Personal document: an unset switch follows the administrator, Rating included (`TagGroupScopes.Rating`); an older personal `RatingTagsOn…` set to `false` still counts as the user's choice and `true` follows (`TagLayoutRules.RatingScope`). New users are no longer given copies of the administrator's Rating switches. People Tags have none. Native posters apply the item types (`TagLayoutRules.ScopeAllows`), and a switch that hides a group enters the native settings digest (`scope.<group>`), so poster URLs retire. Empty sets are normalized away; portable documents carry it. | `null` |
| `TagHiddenValues` | Object or null: per group (`Quality`, `AgeRating`, `Rating`, `Genre`, `Status`, `Language`, `Awards`, `Logos`, `Custom`) a string array of Tag Styles labels whose chips never draw (the **Hide** switches of the Look and feel tab). Only catalog labels are kept (`TagHiddenRules.Normalize`; the language `flag` and `code` styles are not hideable); an empty result is `null`. A label hides exactly the chips it colours: a genre label every spelling (`other`: every genre without an icon), an age board every rating on it, a logo style every logo of that kind. The public configuration also returns `TagHiddenAgeRatings`, the ratings on the hidden boards. Native posters apply it (`TagHiddenRules`); a shown group that hides something enters the native settings digest (`hidden.<group>`), so poster URLs retire. | `null` |
| `RatingTagsShowCommunity` | Boolean | `true` |
| `RatingTagsShowCritic` | Boolean | `true` |
| `AgeRatingTagsPosition` | String | `"bottom-right"` |
| `LogoTagsPosition` | String | `"bottom-left"` |
| `StatusTagsPosition` | String | `"top-right"` |
| `StatusTagsJustAdded` | Boolean | `true` |
| `StatusTagsNewRelease` | Boolean | `true` |
| `StatusTagsTrending` | Boolean | `true` |
| `StatusTagsSchedule`, `StatusTagsMilestones` | Boolean | `true` |
| `StatusTagsSeriesStatus` | Boolean | `false` |
| `StatusTagsLeaving`, `StatusTagsDirectPlay` | Boolean (Leaving soon; web direct-play warning) | `false` |
| `StatusTagsOnCollections` | Boolean (admin only: whether a collection can carry a status badge) | `true` |
| `TagLayout` | String: `corners`, `bands`, `caption`, `summary` or `minimal` | `"corners"` |
| `TagLayoutSettingsVersion` | Integer; `0` = saved before layouts (keeps corners, positions, arrival order and the original limits), `1` = layout settings apply | `0` (new users: `1`) |
| `TagLayouts` | Nullable object `{Corners,Bands,Caption,Summary,Minimal}`, each `{Groups:[{Group,Slot}]}` | `null` |
| `TagGroupOrder` | Nullable array of group ids (`status`, `quality`, `rating`, `ageRating`, `language`, `genre`, `awards`, `logos`, `custom`) | `null` |
| `TagGroupCaps` | Nullable object `{Quality,Genre,Language,Rating,AgeRating,Status,Awards,Logos,Custom}` of integers 0–10, `0` = unlimited | `null` |
| `TagLabelDensity` | String: `full` or `compact` | `"full"` |
| `TagScale` | Nullable string: `smaller`, `default`, `larger`, `largest` (85%, 100%, 115%, 130%) | `null` (admin: `"default"`) |
| `TagGap` | Nullable string: `tight`, `default`, `roomy` (75%, 100%, 150% spacing) | `null` (admin: `"default"`) |
| `TagEdgeSpacing` | Nullable string: `default` (6px), `tight` (3px) or `flush` (0px), the Corners layout's distance from the card edge; unknown values are stored as `default`. `null` inherits the administrator's `TagEdgeSpacing` (version `1` documents only; version `0` always uses `default`, and promotion writes `default`) | `null` (new users: the admin default) |
| `TagStylePreset` | Nullable string: `default`, `glass`, `outline`, `dark`, `light`, `mono` or `poster`; unknown values are stored as `null` | `null` (follow the admin's preset; only used while the admin allows user presets) |
| `TagLookRules` | Nullable array of `{Id,Enabled,When:[{Field,Value}],Layout,Density,ColourPreset,Slots,Shapes}`; `Field` is `library` (32-hex library id), `type`, `genre` or `ageRating`; at most 50 rules of 1–5 conditions; `Slots` nullable `[{Group,Slot}]`; `ColourPreset` reserved, `null`. `null` inherits the administrator's rules (version `1` documents only) | `null` (new users: the admin rules) |
| `TagShapeOverrides` | Nullable `{Landscape,List}`, each null or `{Layout,Density,TagScale,TagGap,Slots:[{Group,Slot}],Caps:{Quality,Genre,Language,Rating,AgeRating,Status}}`. Optional fields inherit the default look. Unknown layouts/densities become null, invalid groups/slots are dropped, caps clamp to 0–10. Null inherits admin defaults only for version `1`; `{Landscape:null,List:null}` explicitly turns both off | `null` |
| `TagLayoutLocks` | Nullable object keyed by item id (32 lowercase hex) of `{Layout,Density,ColourPreset,Slots,Shapes,Caps,TagScale,TagGap,EdgeSpacing,Scope,LockedAt}`; at most 500, the oldest `LockedAt` dropped first. `Caps` (`{Quality,…,Custom}`, 0–10, null per group keeps the user's), `TagScale`, `TagGap` and `EdgeSpacing` are optional (null keeps the user's; unknown values are stored as null); `Scope` is `"item"` (a Series lock stays on the series card) or null (its seasons and episodes inherit it). Written by the item editor (`tags/tag-item-editor.js`) | `null` |
| `ShowRatingInPlayer` | Boolean | `true` |
| `RemoveContinueWatchingEnabled` | Boolean | `false` |
| `LastOpenedTab` | String | `""` |
| `ReviewsExpandedByDefault` | Boolean | `false` |
| `DisplayLanguage` | String | `""` |
| `CalendarDisplayMode` | String | `"list"` |
| `CalendarDefaultViewMode` | String | `"agenda"` |

`Shapes` on rules and locks uses the same `{Landscape,List}` map as `TagShapeOverrides`; it layers over that rule's or lock's look, independently of the user's shape overrides. Resolution is the user's lock → the administrator's item look (`TagLookItemOverrides`) → first matching rule → shape override → default; a lock or item look on the item itself comes before one on its series (`core/tag-layout.js` `lookSource`, and natively `PosterTagSettings.ForItem`, which applies locks, item looks and rules but not shapes). POST also accepts a shape slot map such as `{"quality":"bottom","status":"top"}`; stored responses use arrays, matching `TagLayouts` and preserving group ids across key-case conversion. `Layout`/`Density` null inherits, and null caps inherit per group. A shape that changes layout uses the profile of the new layout. Portrait and square cards always use the default shape; Native Poster Tags ignore these objects.

`TagScale` and `TagGap` are presentation-only settings, normalized case-insensitively on save. An unknown global value becomes `default`; null inherits the administrator's validated choice, then `default`. Version-0 documents always render at default size/gap. Promotion writes explicit `default` values so changing another layout setting does not adopt new administrator sizing. New-user seeding and reset-all copy the administrator's values. A shape's optional `TagScale`/`TagGap` uses the same choices, with unknown values normalized to null (inherit). Shape fields also round-trip inside rule/lock `Shapes`. Native posters use global size/gap in their rendering metrics and settings digest, with shape overrides still web-only. These fields do not change `TagCacheEntry` or its schema.

The web client keeps these nullable fields null while they inherit: the settings panel shows the administrator's current value for `ShowEditionTag`, `ShowLowQualitySourceTag`, the three technical category switches (`ShowRuntimeTag`, `ShowAspectRatioTag`, `ShowFrameRateTag`), `ShowVersionsTag`, the three display modes, minimum resolution, Hide SDR, the eleven `*TagOrder` fields and `SeriesQualityAggregation`, and saves `null` for each one the user has not changed, so a save, an import or its **Undo** never pins today's administrator default. Inheriting is a state, not a value comparison: any change through a panel control (even back to the administrator's value), an imported value (even one equal to the default) and a reorder of the quality categories (all ten orders) are saved as the user's own. Only **Follow server** in the series policy, **Follow server settings** in the Quality group, or an import or **Undo** of a null value makes a field inherit again.

### Seerr filter profiles

A user's saved Seerr filter profiles: named sets of the discovery Filters menu's filters, each user's own, kept in
`discovery-filter-profiles.json` in the user's directory (`Features/Seerr/Services/DiscoveryFilterProfiles.cs`) and read-modify-written
under the user's file lock. A profile's `filters` are the address form the discovery pages read and write
(`js/jellyseerr/discovery/discovery-address.js`), for example `jeType=movies&jeScore=7..&jeKeywords=10468:bear,12554:dragon&jeAny=keywords`.
The server checks their shape only: `name=value` pairs joined by `&`, each name once and one of `jeType`, `jeSort`,
`jeReleased`, `jeScore`, `jeVotes`, `jeRuntime`, `jeRole`, `jeGenres`, `jeWithoutGenres`, `jeLanguage`, `jeWithoutLanguage`,
`jeRating`, `jeServices`, `jeKeywords`, `jeWithout`, `jeAny`, `jeAll`, each value of plain address characters (`A-Z a-z 0-9 % . _ ~ : , / - ! * ' ( )`), at most
4000 characters in all. The page reads each value as it reads its own address and leaves out anything not of its
filter's shape, or not offered on that page.

| Method | Path | Access | Request → response |
|---|---|---|---|
| GET | `user-settings/{userId}/discovery-filter-profiles` | Own/admin | No body → `{max:30, profiles:[{id, name, filters}]}`, oldest first. `500 {error:"unreadable"}` when the stored list cannot be read; a damaged one is moved aside, so the next read answers an empty list. |
| POST | `user-settings/{userId}/discovery-filter-profiles` | Own/admin | `{name, filters}` (16 KB limit) → `{profile}`. A profile of the same name (ignoring case) takes the new filters and keeps its id and place; otherwise it is added with a new id. `400 {error}`: `name` (empty, over 60 characters, or with control characters), `empty`, `filters`, or `full` with `max` (30 per user). |
| DELETE | `user-settings/{userId}/discovery-filter-profiles/{profileId}` | Own/admin | No body → `{success:true}`; `404 {error:"missing"}` for an unknown id. |

### Media Tags import, export and presets

A user's Media Tags settings travel as a versioned document with the same PascalCase field names as `settings.json`:

```json
{ "v": 1, "kind": "je-media-tags-user", "settings": { "TagLayout": "bands", "TagLayoutSettingsVersion": 1, "TagScale": "larger", "QualityTagsEnabled": true } }
```

`settings` holds 89 personal Media Tags fields (`MediaTagsPortable.UserFields`, including the three display modes, minimum resolution, Hide SDR, technical categories and the Versions chip): the group switches (`QualityTagsEnabled` … `CustomTagsEnabled`, `PeopleTagsEnabled`, `TagsHideOnHover`, `UseNativePosterTags`), quality includes and orders, `QualityTagsPreferredAudioLanguage`, `SeriesQualityAggregation`, the rating scopes, sources, minimum and colour switch, `TagGroupScopes` (each group's personal **Where to show** switches), the language display and priority fields, the seven status families (including Scenes), the nine `*TagsPosition` fields, `TagLayout`, `TagLayoutSettingsVersion`, `TagLayouts`, `TagGroupOrder`, `TagGroupCaps`, `TagLabelDensity`, `TagScale`, `TagGap`, `TagEdgeSpacing`, `TagShapeOverrides` and `TagStylePreset`. Rules and locks (`TagLookRules`, `TagLayoutLocks`) are not part of it: they name the server's libraries and items. A **preset** is the same document with `kind: "je-media-tags-preset"`, an `id` (lower-case letters, digits and hyphens, up to 40), a `name` (1–60 characters) and a `description` (up to 240); its `settings` may name only some fields.

| Method | Path | Access | Request → response |
|---|---|---|---|
| GET | `user-settings/{userId}/media-tags/export` | Own/admin | No body → the user document above, every field in `UserFields` order. `500 {error:"unreadable"}` when the stored file cannot be read. |
| POST | `user-settings/{userId}/media-tags/preview` | Own/admin | A user document or a preset (64 KB limit) → `{kind, v, name, description, imported:{Field:value}, changes:[{field, from, to}], skipped:[{field, reason, detail}]}`. Nothing is saved; the client saves the changed settings and loaded revision through `POST settings-document`. `400 {error}` refuses the document as a whole: `not-object`, `kind`, `version` (missing or not a positive integer), `newer` (`v` above the server's), `settings` (not an object). `500 {error:"unreadable"}` when the stored file cannot be read. |
| GET | `user-settings/{userId}/media-tags/presets` | Own/admin | No body → `{max:10, builtIn:[preset], offered:[preset], mine:[preset]}`: the shipped presets (`Assets/TagPresets/*.json`), the administrator's `TagOfferedPresets` and the user's own. `500 {error:"unreadable"}` when the stored file cannot be read; a damaged one is moved aside, so the next read has none of the user's own. |
| POST | `user-settings/{userId}/media-tags/presets` | Own/admin | A preset, or a user document with a `name` (64 KB limit) → `{preset, skipped}`; the stored preset gets a new id and keeps only the accepted settings. `400 {error}`: a document error above, `name`, `description`, `empty` (no usable setting) or `full` with `max` (10 per user). |
| DELETE | `user-settings/{userId}/media-tags/presets/{presetId}` | Own/admin | No body → `{success:true}`; `404 {error:"missing"}` for an unknown id. |
| GET | `admin/media-tags/export` | Administrator | No body → `{v:1, kind:"je-media-tags-admin", settings:{…}}`: every field of the Media Tags tab's allowlist (`MediaTagsPageFields.Allowed`) in the configuration API's shape, sorted, except `ClearLocalStorageTimestamp`. Secrets (`CustomTagRuleKey`, API keys, tokens, passwords) are never included. |
| POST | `admin/media-tags/preview` | Administrator | An administrator document, or a personal export (`kind: "je-media-tags-user"`) to make the administrator's own settings the server defaults; fields the page does not own come back in `skipped` (8 MiB limit, the configuration patch limit) → `{kind, v, imported, changes, skipped}`. Each field is read and checked exactly as `POST admin/configuration` reads it (`PluginConfigurationPatch.TryRead`); the page then applies the changes through that patch, with the values it read as `Expected`. |

Each user field is checked on its own: it must be one of `UserFields`, have the property's JSON type, pass the administrator field contract where the configuration has a field of that name and type (positions, orders 1–99, known values, minimum score 0–10, text limits), and come out of the settings save path's normalisation (`MediaTagsPortable.TryNormalizeUser`, the same call both settings save routes make) exactly as given. Anything else is reported in `skipped` and never applied: `reason` is `unknown`, `invalid` (with the validator's `detail`), `secret`, or for administrator documents `signal`. `secret` covers every credential field of the plugin configuration as spelled (`MediaTagsPortable.Secrets`: `TMDB_API_KEY`, the other `*ApiKey` fields, `SonarrInstances`/`RadarrInstances`, `CustomTagRuleKey`, `AnalyticsInstallSecret`) and any other name ending in an API key or token or containing password or secret, ignoring case, `_` and `-`. `null` keeps its meaning (follow the administrator). Saved presets live in `media-tag-presets.json` in the user's directory, read-modify-written under the user's file lock.

The administrator's offered presets are the page field `TagOfferedPresets`: a JSON array text of at most 20 presets with distinct ids, each valid as a whole (no unknown or invalid setting); `""` offers none. The cap is 80 KiB (81,920 UTF-8 bytes, `MediaTagsPortable.MaxOfferedPresetsBytes`) for the text as sent and for its canonical stored form: the presets normalised and serialised the way the server stores them, with non-ASCII and HTML-sensitive characters escaped (`<` becomes `\u003C`), which can be several times longer than the text sent. A value over the cap once normalised is refused (`larger than 81920 bytes once normalised (N bytes)`), so every stored value exports and imports again unchanged. `POST admin/configuration` (and the import preview) reads up to 8 MiB (`PluginConfigurationPatch.MaxRequestBytes`) for the entire JSON body, including both `Changes` and `Expected`, outer string escaping and any Tag Styles data. Individually valid fields can exceed that aggregate limit together. Such a request is refused before any write; reduce the document and retry. Imports use the existing page conflict handling: each request is atomic, but resolving conflicts can retry the non-conflicting fields separately. There is no guarantee that every maximal old/new document fits one request.

**Versioning.** `v` grows only when a field is renamed, removed or changes meaning. New fields are added without a new version: an older server reports them as `unknown` and applies the rest. A server refuses a document whose `v` is higher than its own (`newer`), and reads an older `v` through that version's migration before checking it. `kind` never changes for an existing document type.

### Shortcuts and Elsewhere documents

Use these documents to save shortcut overrides and provider preferences.

`shortcuts.json` defaults to `{"Shortcuts":[]}`. Each shortcut has string fields `Name`, `Key`, `Label`, `Category`, all defaulting to `""`. The JSON file holds overrides; it does not itself describe every built-in shortcut.

```json
{"Shortcuts":[{"Name":"example","Key":"Ctrl+K","Label":"Example","Category":"custom"}]}
```

`elsewhere.json` defaults to:

```json
{"Region":"","Regions":[],"Services":[],"SeasonProviders":true}
```

`Region` is a string, `Regions` and `Services` are string arrays, and `SeasonProviders` is a boolean. These routes do not call provider services or validate region/provider availability.

### Hidden Content document

`hidden-content.json` contains `Items` (dictionary of `HiddenContentItem`) and `Settings`. `Items` defaults to `{}`. Until the user's first save, an ordinary GET answers `Settings` from the current administrator defaults and stores nothing. The dedicated admin GET below does not apply them.

| Entry field | Type/default |
|---|---|
| `ItemId`, `Name`, `Type`, `TmdbId`, `HiddenAt`, `PosterPath`, `SeriesId`, `SeriesName` | Strings, `""` |
| `SeasonNumber`, `EpisodeNumber` | Nullable integers, `null` |
| `HideScope` | String, `"global"`; scopes are `global`, `continuewatching`, `nextup`, `homesections`. |

Model settings defaults:

```json
{
  "Enabled": true,
  "FilterLibrary": true,
  "FilterDiscovery": true,
  "FilterUpcoming": true,
  "FilterCalendar": true,
  "FilterSearch": false,
  "FilterRecommendations": true,
  "FilterRequests": true,
  "FilterNextUp": true,
  "FilterContinueWatching": true,
  "ShowHideButtons": true,
  "ShowHideConfirmation": true,
  "ShowButtonJellyseerr": true,
  "ShowButtonLibrary": false,
  "ShowButtonDetails": true,
  "ShowButtonCast": false,
  "ExperimentalHideCollections": false
}
```

## Admin Hidden Content API

Manage other users' hidden items without replacing the whole document. These dedicated routes require administrator authority and the server toggle below. The ordinary `user-settings/{userId}/hidden-content.json` routes check it too when the caller is not that user. While it or **Enable Hidden Content** is off, all of them answer `403`, whatever is stored in it.

| Setting | Default | What it does |
|---|---|---|
| **Let admins view and manage other users' hidden content** | `true` | `HiddenContentAdmin`; admits these dedicated admin actions, and another user's `hidden-content.json`. |

| Method | Path | Request → response |
|---|---|---|
| GET | `admin/hidden-content-users` | `{"users":[{"userId":"…","userName":"alice","count":2,"unreadable":false}]}`. |
| GET | `admin/hidden-content/{userId}` | `{"userId":"…","userName":"alice","hiddenContent":{"Items":{},"Settings":{}}}`; `Settings` has the document fields above. |
| POST | `admin/hidden-content/{userId}/hide` | Raw array of entries → `{"success":true,"added":1}`. |
| POST | `admin/hidden-content/{userId}/unhide` | Raw array of dictionary keys → `{"success":true,"removed":1}`. |

Target IDs must be nonempty N-format GUIDs (`400` otherwise); unknown accounts return `404`.

The user list includes existing accounts with stored hidden items, omits the caller and zero-count/deleted users, and sorts names case-insensitively. A user whose file cannot be read is listed with `count` 0 and `unreadable` true, and the second GET answers `500` for them; the file stays as it is.

```bash
curl -X POST "$JE_URL/admin/hidden-content/$USER_ID/hide" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '[{"ItemId":"9285e8b54149414941494edb9e464dcd","Name":"Example movie","Type":"Movie","HideScope":"global"}]'

curl -X POST "$JE_URL/admin/hidden-content/$USER_ID/unhide" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '["9285e8b54149414941494edb9e464dcd"]'
```

Hide requires a nonempty array of at most 200 entries. Entries need `ItemId` or `TmdbId`; the key is `ItemId`, otherwise `tmdb-{TmdbId}`, or `tmdb-movie-{TmdbId}` / `tmdb-tv-{TmdbId}` when that key already holds a title of the other kind (TMDB numbers films and shows separately). Empty or over-256-character keys are skipped. A title the user already hid (same item ID in either spelling, or same TMDB title for an entry without `ItemId`) keeps its stored entry; its `HideScope` is widened when the new entry covers more, for example from `continuewatching` to `global`. `added` counts new and widened entries.

Unknown `HideScope` values become `global`; missing `HiddenAt` gets a server UTC timestamp.

The action truncates `Name`, `SeriesName`, `PosterPath` to 512 characters, `SeriesId` to 128, `Type` to 64, `TmdbId` to 32, and supplied `HiddenAt` to 64.

Unhide requires a nonempty key array; empty/over-256-character keys are ignored.

Both mutations are locked and strict-reading. Zero changes still succeeds.

Corruption returns `503 {"success":false,"damaged":true,"message":"…"}` and leaves the file as it is; temporary I/O failure returns `500`, as do other storage failures. These actions do not validate each supplied item's library existence.

See [content management](../enhanced/enhanced-features.md#content-management) for the web workflow.

## Continue Watching / Next Up

These caller actions store scoped Hidden Content entries, rather than changing watched state.

| Method | Path | Access | Response |
|---|---|---|---|
| POST | `continue-watching/hide/{itemId}` | Caller | `{"success":true,"key":"…","entry":<HiddenContentItem>}`. |
| DELETE | `continue-watching/hide/{itemId}` | Caller | `{"success":true}`. |
| POST | `next-up/hide/{itemId}` | Caller | Same hide response. |
| DELETE | `next-up/hide/{itemId}` | Caller | Same unhide response. |

```bash
curl -X POST -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/continue-watching/hide/9285e8b54149414941494edb9e464dcd"
```

POST requires an existing caller and an accessible Jellyfin item. Malformed item IDs return `400`; unavailable/inaccessible items return `404`.

POST seeds administrator defaults and turns filtering on only when it creates `hidden-content.json`. An existing file keeps its settings, including disabled filtering, even when its item list is empty.

Hiding on both surfaces widens the scope to `homesections`; an existing `global` hide stays global.

DELETE removes only the matching exact surface scope. A wider `global`/`homesections` entry can therefore yield `404 {"success":false,"message":"No matching hidden-content entry."}`. Corruption returns `503`; storage failures return `500`. There is no target-user override.

## Seerr Integration API

Use the Seerr routes for discovery, requests, quotas, and issues. The route prefix remains `jellyseerr` even when you use Seerr. Configure the server connection in [Seerr settings](../seerr/seerr-settings.md).

| Setting | Default | What it does |
|---|---|---|
| **Enable Seerr integration** | `false` | `JellyseerrEnabled`; enables integration. |
| **Seerr URL(s) (One per line)** | `""` | `JellyseerrUrls`; server-reachable URLs, generally tried in order. |
| **Seerr API Key** | `""` | `JellyseerrApiKey`; server-side upstream credential. |
| **Auto import Jellyfin users to Seerr** | `false` | `JellyseerrAutoImportUsers`; lookup/status may import unlinked callers. |
| **Blocked Users** | `""` | `JellyseerrImportBlockedUsers`; excludes selected users from lookup/import and automatic requests. |
| **Disable server-side response cache** | `false` | `JellyseerrDisableCache`; bypasses normal response, user, and enrichment caches. |
| **Response Cache TTL (min)** | `10` | `JellyseerrResponseCacheTtlMinutes`; minimum one minute. The response cache holds at most 256 MB, oldest responses evicted first. |
| **User ID Cache TTL (min)** | `30` | `JellyseerrUserIdCacheTtlMinutes`; minimum one minute. |
| **Seerr to Jellyfin: add Seerr watchlist items to Jellyfin** | `false` | `SyncJellyseerrWatchlist`; required for manual watchlist sync. |
| **Requested media goes on the requester's watchlist** | `false` | `AddRequestedMediaToWatchlist`; puts a requested title on the requester's Seerr watchlist at once (`POST jellyseerr/watchlist`) and on their Jellyfin watchlist when it reaches the library. |

### Caller identity, permissions, and errors

Check these requirements before calling a Seerr proxy. Requests use your token's identity and the permissions of your linked Seerr account.

Ordinary proxies need enabled integration, URLs, API key, and a linked authenticated caller. JE derives the caller from the token's `Jellyfin-UserId` claim and uses that caller's Seerr identity upstream.

User lookup/status can auto-import; permission audit never auto-imports. Supplying an extra user-ID header does not change this identity.

| Operation | Permission for non-admin callers |
|---|---|
| Request creation, including seasons | At least one of `REQUEST`, `REQUEST_MOVIE`, `REQUEST_TV`; Seerr validates its own media-specific rules. |
| Advanced request fields | `REQUEST_ADVANCED` or `MANAGE_REQUESTS`; otherwise JE strips `serverId`, `profileId`, `rootFolder`, `languageProfileId`, `tags`. |
| Service and override-rule discovery | A request permission, `REQUEST_ADVANCED`, or `MANAGE_REQUESTS`. |
| Issue reads | `VIEW_ISSUES` or `MANAGE_ISSUES`. |
| Issue creation | `CREATE_ISSUES` or `MANAGE_ISSUES`. |

Jellyfin administrators and Seerr `ADMIN` callers bypass these permission checks, while ordinary proxy calls still require linkage.

Missing setup returns `503`; missing caller claim `403`; unreachable Seerr `502` with `code:"unreachable"`; blocked lookup `403` with `code:"blocked"`; unlinked reachable caller `404` with `code:"unlinked"`. Reachability is checked before the blocked/unlinked distinction.

Permission errors include `no_request_permission`, `no_issue_permission`, and `no_issue_view_permission`. Upstream authentication/authorization errors can return `401`/`403`; other upstream statuses can pass through. Admin error bodies may contain more diagnostics.

Success forwards upstream JSON, rather than a universal `success` envelope. Lists commonly contain `results`, `page`, `totalPages`, `totalResults`, or `pageInfo`; detail/service/rating bodies keep the upstream schema. For a caller with a parental limit a list has no `totalResults` and no `pageInfo.results` when titles may have been left out of it; `totalPages` and `pageInfo.pages` stay.

GET parental filtering can change lists or deny detail/subresource access. Request/issue validation remains Seerr's responsibility where JE does not impose a documented check.

Jellyfin parental policy applies server-side. Denied title/request access returns `403 {"error":true,"code":"parental_block","message":"This title is above your parental rating limit."}`.

A title's rating is read the way Jellyfin's TMDB metadata fills an item's rating: the certification for the server's metadata country, else the US one, and for a series else the first one listed (the country's or US entry decides even when its rating is empty, which leaves the title unrated). It is scored in the server's country first, as Jellyfin scores the rating it stores, and compared with the user's limit as Jellyfin compares it: a lower score is allowed whatever its sub-score, a higher one is not, and the user's sub-score limit decides only at the limit's own score. A title with no rating follows the user's block-unrated setting.

Filtered reads still awaiting rating verification can return `504` with `code:"parental_pending"` and `Retry-After: 2`; retry these instead of treating them as an empty successful page.

GETs can return `499` on disconnect. Proxy POSTs continue independently of client disconnects.

A GET that Seerr answers with a JSON `5xx` is sent to it up to three times. When all of them failed, the error body carries `"repeated":true`: asking again at once is of no use.

### Status and administrative operations

Use these routes to check connectivity and user linkage, test connection settings, or run administrator operations such as import and watchlist sync.

| Method | Path | Access | Inputs → response |
|---|---|---|---|
| GET | `jellyseerr/status` | Authenticated | `{"active":true}`; reachability only, cached 30 seconds, including negative results. |
| GET | `jellyseerr/user-status` | Authenticated/caller | `active`, `userFound`, `reason`; linked results also contain string `jellyseerrUserId`, boolean `canRequestAdvanced`, `canSetRequestUser` (whether Seerr takes the caller's requests for somebody else; `null` when the Seerr user is not known), `canViewIssues` (whether the caller may read issues; `null` when the Seerr user is not known) and `autoApprove` (`{movie,tv,movie4k,tv4k}` booleans: which requests Seerr approves without a manager, by the caller's Seerr permissions; `null` when the Seerr user is not known), `canRequest` (the same four: which requests in the caller's own name are taken, `POST jellyseerr/request`; `null` when the Seerr user is not known) and `seerr` (which Seerr this is, to be sent along with a choice made in it, see `jellyseerr/request`; another value once another address or API key is saved); `no-store`. |
| GET | `jellyseerr/validate` | Administrator | Query `url`, header `X-Arr-ApiKey` → `{"ok":true}`. |
| POST | `jellyseerr/trigger-recently-added-scan` | Administrator | Query `url`, header `X-Arr-ApiKey`, no body needed → `{"ok":true}`. |
| GET | `jellyseerr/permission-audit` | Administrator | Array of `{jellyfinUsername,jellyfinUserId,linked,permissions,issues}`. |
| POST | `jellyseerr/import-users` | Administrator | No body → `{success,usersImported,totalUsers,errors}`. |
| POST | `jellyseerr/sync-watchlist` | Administrator | No body → `{success,itemsProcessed,itemsAdded,errors}`. |
| GET | `jellyseerr/settings/{type}` | Administrator | Exact `type=sonarr` or `radarr` → upstream connection-settings array, including API keys. |
| GET | `jellyseerr/settings/partial-requests` | Authenticated | `{partialRequestsEnabled,enableSpecialEpisodes}` booleans, without caller linkage. |
| GET | `jellyfin-urls` | Administrator | `{externalUrl,internalUrl}` detected/published Jellyfin URLs. |
| GET | `jellyseerr/user` | Administrator + Seerr-linked | Optional `take=1000` → upstream user roster, not the caller's profile. A larger `take` is read from Seerr a thousand at a time and answered as one page. When a later page fails, or all of them take more than 10 seconds, the answer holds those read so far, and `pageInfo.results` still says how many there are. |

User-status ordinarily returns `200` with reasons `disabled`, `no_user`, `blocked`, `unlinked`, `unreachable`, or `linked`; status does not establish linking. It can use cached user results. For example:

```json
{"active":true,"userFound":true,"reason":"linked","jellyseerrUserId":"7","canRequestAdvanced":false,"canSetRequestUser":false,"canViewIssues":false,"autoApprove":{"movie":false,"tv":false,"movie4k":false,"tv4k":false},"canRequest":{"movie":true,"tv":true,"movie4k":false,"tv4k":false},"seerr":"5B0E3C9A71D2F846"}
```

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/jellyseerr/user-status"

SEERR_URL='http://seerr:5055'
SEERR_KEY='YOUR_SEERR_API_KEY'
curl -G -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H "X-Arr-ApiKey: $SEERR_KEY" --data-urlencode "url=$SEERR_URL" \
  "$JE_URL/jellyseerr/validate"
```

Validation and manual scan test one **supplied**, possibly unsaved URL/key. Missing inputs or a rejected URL return `400 {ok:false,message}`. Upstream failures add `code` and optional `cfRay`; connection failure returns `502`.

Recently-added scan updates Seerr's library availability, rather than completing downloads/imports. Use service URLs reachable from the Jellyfin server/container; URL mappings control browser links separately.

The URL guard allows HTTP(S) and loopback, blocks metadata/unspecified addresses and link-local ones (a host name's IPv6 link-local addresses are left out when it has others), and permits allowed container-host alias mappings.

Permission audit requires configured integration (`503` otherwise), bypasses cached lookup, and returns numeric permission bits or null plus issue strings for each account.

Manual import excludes blocked users, does not require auto-import enabled, returns `400` for missing setup, and has a 30-second throttle (`429`). A reached import can succeed with per-user errors; total upstream failure returns `502`, and so does an import Seerr gave no clear answer to, which may still be running.

Watchlist sync requires its toggle, enabled integration, and credentials (`400` if missing); it uses the first URL whose user list loads, returns `502` if none does, and can succeed with per-user errors. `errors` is nullable/omittable when none occurred. Missing users are not imported by sync. See [Seerr features](../seerr/seerr-features.md) for scheduled watchlist behavior.

`settings/{type}` backs **Import from Seerr** in the admin **\*arr** tab. It uses the first configured URL that answers and does not require caller linkage; invalid type returns `400`, setup `503`, upstream rejection `403` or other upstream status. Treat returned instance API keys as credentials.

Partial-request settings try configured URLs and return structured `503` with `code:"disabled"` or `"unreachable"` if unavailable. Seerr's settings are read once for everybody and kept for **Response Cache TTL**.

### Seerr Discovery & Requests

Use these routes to browse titles, submit requests, check quotas, and work with issues.

All routes in this table require **Seerr-linked** access, except TV-by-studio's separately described TMDB implementation. Numeric title IDs are TMDB IDs; genre, keyword, person, collection, network, and studio IDs belong to TMDB. Service IDs belong to Seerr.

In every one of these answers, only a Jellyfin administrator sees people's e-mail addresses. For anyone else an account (`requestedBy`, `modifiedBy`, `createdBy`, a comment's `user`) has only `id`, `displayName`, `username`, `jellyfinUsername` and `avatar`, a name that is an e-mail address is `null` (`displayName` becomes the Jellyfin user name when there is one), and `avatar` is `null` unless it is one of Seerr's own picture paths, which `proxy/avatar` accepts.

Seerr names a title's Jellyfin item to everybody. In the answers to `GET` routes, `jellyfinMediaIdHidden: true` or `jellyfinMediaId4kHidden: true` beside such an id means that the caller cannot open that item in Jellyfin (a library they do not have, a parental limit, or an item that is gone), so do not link to it.

| Method | Path | Parameters and result |
|---|---|---|
| GET | `jellyseerr/search` | Required nonblank `query`, `page=1` (minimum 1), optional `language` → upstream search page. |
| GET | `jellyseerr/sonarr` | Request/discovery permission → upstream service list; administrators and accounts from which Jellyfin keeps nothing read it as Seerr sends it. Everybody else gets `id`, `name`, `is4k`, `isDefault` and the numbers of the default profiles and tags, and `name` is `Sonarr`, or `Sonarr 1`, `Sonarr 2` in Seerr's order when there are several; `key` is another one for another server, another name or another Seerr. |
| GET | `jellyseerr/radarr` | As `jellyseerr/sonarr`, for Radarr. For administrators each server also has `seerrMark`, which is another one for another API key of Seerr: the settings page stores it with the server chosen for automatic requests (`AutoMovieRequestCustomSeerr`). |
| GET | `jellyseerr/sonarr/lookup/{tmdbId}` | Request/discovery permission → upstream Sonarr match candidates, each with Sonarr's own record of a series it has already; `403` `parental_block` for a show above the caller's parental limit. Accounts from which Jellyfin keeps something get only `tvdbId`, `title`, `year`, `overview` and `remotePoster`, so not the folder of the series. |
| GET | `jellyseerr/{type}/{serverId}` | Exact `type=sonarr` or `radarr` (`400` otherwise) → service profiles/folders/details; administrators and accounts from which Jellyfin keeps nothing read it as Seerr sends it. For everybody else `path`, `activeDirectory` and `activeAnimeDirectory` are a folder's number in Radarr or Sonarr (`#7`), and `server` has no `name`. Profiles and tags keep their names. |
| POST | `jellyseerr/request` | JSON request object → upstream request record. A Seerr 4xx comes back with Seerr's own `message` (for example the quota or a missing 4K permission) instead of a generic one; that of a `400`, Seerr's check of the request itself, only goes to administrators. A 202 from Seerr, meaning nothing was left to request, is answered `409` with `code: nothing_to_request`. A write Seerr answered, or whose outcome is unknown, is not tried on another configured Seerr URL; one that provably never left (for example a connect timeout) is. A successful request also drops the cached search, discover and collection answers for every user, not only that title's details. An administrator can request for somebody else with `userId`, their number in Seerr. With `requestedFor` (`{jellyfinUserId, name}`, either can be null) beside it, JE first asks the Seerr of now whether that number is theirs: the same Jellyfin account, or, for somebody without one, the same name. If it is not, JE looks for the account in Seerr's list and sends the number found there. Otherwise nothing is sent: `409` with `code: request_as_unknown`, or `502` with `code: unreachable`. `requestedFor` itself is not sent to Seerr. A `rootFolder` that is a number (`#7`, from `jellyseerr/{type}/{serverId}`) is sent on as that folder's path on the request's server, or on the default one (for 4K the 4K one) when it names none; when the server has no such folder nothing is sent: `409` with `code: folder_unknown`, or `502` with `code: unreachable` when Seerr does not say. `serverId`, `profileId`, `rootFolder`, `languageProfileId` and `tags` belong to one Seerr: with `seerr` beside them, the value `jellyseerr/user-status` gave as they were chosen, nothing is sent once another Seerr is set up: `409` with `code: folder_unknown`. `seerr` itself is not sent to Seerr. |
| GET | `jellyseerr/request` | `take=500`, `skip=0`, `filter=all`, forwarded without JE clamping (`filter` escaped as one value) → upstream request page. |
| GET | `jellyseerr/quota` | Caller's quota; movie/TV sides can gain ISO `nextResetAt`. Kept for a minute per caller, and asked again after any request JE sends. |
| GET | `jellyseerr/movie/{tmdbId}` | Movie detail. Spoiler Guard shapes this and the other title responses for the caller; see [below](#spoiler-guard-on-title-responses). |
| GET | `jellyseerr/tv/{tmdbId}` | TV detail. |
| GET | `jellyseerr/tv/{tmdbId}/season/{seasonNumber}` | Season detail; numeric route values forwarded. |
| GET | `jellyseerr/movie-collections` | Query `ids` → collection map, described below. |
| GET | `jellyseerr/movie/{tmdbId}/similar` | `page=1` → upstream title page. |
| GET | `jellyseerr/movie/{tmdbId}/recommendations` | `page=1` → upstream title page. |
| GET | `jellyseerr/movie/{tmdbId}/ratingscombined` | Upstream combined movie ratings. |
| GET | `jellyseerr/tv/{tmdbId}/similar` | `page=1` → upstream title page. |
| GET | `jellyseerr/tv/{tmdbId}/recommendations` | `page=1` → upstream title page. |
| GET | `jellyseerr/tv/{tmdbId}/ratings` | Upstream TV ratings. |
| GET | `jellyseerr/discover/trending` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/movies` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/tv` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/movies/upcoming` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/tv/upcoming` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/tv/network/{networkId}` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/movies/studio/{studioId}` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/tv/studio/{studioId}` | Caller + enabled Seerr + TMDB key; positive `studioId`, `page=1` within `1..500`, optional `sortBy`, discover filters under TMDB's names. |
| GET | `jellyseerr/discover/tv/genre/{genreId}` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/movies/genre/{genreId}` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/tv/keyword/{keywordId}` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/movies/keyword/{keywordId}` | `page=1`, discover filters → upstream discovery page. |
| GET | `jellyseerr/discover/genreslider/movie` | Upstream genre-slider rows. |
| GET | `jellyseerr/discover/genreslider/tv` | Upstream genre-slider rows. |
| GET | `jellyseerr/filters/languages` | Upstream language list, for the discovery **Original language** filter. |
| GET | `jellyseerr/filters/certifications/{mediaType}` | `mediaType` exactly `movie` or `tv` (`400` `invalid_media_type` otherwise) → upstream content ratings by country. |
| GET | `jellyseerr/filters/watchproviders/{mediaType}` | `mediaType` exactly `movie` or `tv`; optional `watchRegion`, a two-letter upper-case code, defaulting to **Default Region** (or `US`); `400` `invalid_media_type` / `invalid_region` otherwise → upstream streaming services in that region. |
| GET | `jellyseerr/person/{personId}` | Positive person ID (`400` otherwise) → upstream person detail. |
| GET | `jellyseerr/person/{personId}/combined_credits` | Positive person ID → upstream filmography. |
| GET | `jellyseerr/collection/{collectionId}` | Upstream collection detail. |
| GET | `jellyseerr/overrideRule` | Request/discovery permission → upstream override-rule list when the linked Seerr user is a Seerr admin; otherwise `[]` without calling Seerr, which lets only its admins read the rules and applies them itself when a request is created. |
| POST | `jellyseerr/request/tv/{tmdbId}/seasons` | Positive TMDB route ID, request body → upstream request record. `userId`, `requestedFor` and `seerr` as for `jellyseerr/request`. |
| GET | `jellyseerr/watchlist` | `page=1`, minimum 1 → caller's upstream watchlist page; uncached. |
| POST | `jellyseerr/watchlist` | `{tmdbId, mediaType}` with a positive `tmdbId` and `mediaType` of `movie` or `tv` (`400` otherwise, or when Seerr or **Requested media goes on the requester's watchlist** is off); only those two fields are forwarded, as the caller → upstream watchlist record (`409` when already on it). A title above the caller's parental limit is refused with `403` `parental_block`. |
| GET | `jellyseerr/issue` | Optional positive Seerr `mediaId`; `take=20` clamped `1..200`, `skip=0` minimum 0, `filter=all`, `sort=added` → upstream issue page. |
| GET | `jellyseerr/issue/{id}` | Positive Seerr issue ID (`400` otherwise) → upstream issue detail plus `canComment`: whether Seerr would accept a comment or status change from the caller's linked account (the reporter with create permission, or someone who manages issues), and `seerrDatabase`, the mark of the Seerr database the number is from. |
| POST | `jellyseerr/issue` | Upstream issue JSON → `{success: true}`; read the issue itself through the routes above, which apply the viewing permission and the parental limit. |
| POST | `jellyseerr/issue/{id}/comment` | `{message}` (trimmed, not empty) on a positive Seerr issue ID → `{success: true}`; `400` otherwise. The caller must be able to read the issue (viewing permission and parental limit) and have create or manage issue permission; Seerr then accepts only the reporter or someone who manages issues. |
| POST | `jellyseerr/issue/{id}/status` | Jellyfin administrators only (`403` otherwise). `{status}`, `open` or `resolved`, on a positive Seerr issue ID → `{success: true}`; `400` for anything else. The administrator's linked Seerr account must be able to read and change the issue; `403` when Seerr refuses. |

The number of an issue, a request or a title's `mediaInfo` is only good in the Seerr database it was read from. Send the `seerrDatabase` you read with it as the header `X-JE-Seerr` when you report, comment on or change an issue, and with the `arr/requests/{requestId}` routes. When Seerr has another database by then nothing is sent: `409` with `code: seerr_changed`; when Seerr does not say which it has, `502` with `code: unreachable` (`Unreachable` from the `arr/requests/{requestId}` routes). `jellyseerr/movie/{tmdbId}` and `jellyseerr/tv/{tmdbId}` have `seerrDatabase` in `mediaInfo` when the read itself has that header, with any value. Without the header a change is sent as long as JE does not know of another database.

Search trims long queries to at most 256 UTF-16 units without splitting a surrogate pair; blank query returns `400` with `code:"missing_query"`. Feed/similar/recommendation pagination is generally forwarded without bounds checks; only the documented search, watchlist, and TV-studio actions clamp or validate it.

Discover routes that say “discover filters” forward nonempty query values for `sortBy`, `primaryReleaseDateGte`, `primaryReleaseDateLte`, `firstAirDateGte`, `firstAirDateLte`, `voteAverageGte`, `voteAverageLte`, `voteCountGte`, `voteCountLte`, `withRuntimeGte`, `withRuntimeLte`, `certification`, `certificationGte`, `certificationLte`, `certificationCountry`, `watchRegion`, `language`, `genre`, `keywords`, `excludeKeywords`, `watchProviders`. Upstream Seerr interprets these strings. On a genre or keyword route, a `genre` or `keywords` value joins the route's own with a comma (all of them). The discovery filters list their choices from the three `jellyseerr/filters/…` routes, `tmdb/genres/{movie|tv}` and `tmdb/search/keyword`.

```bash
curl -G -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  --data-urlencode 'query=The Matrix' --data-urlencode 'page=1' \
  "$JE_URL/jellyseerr/search"

curl -X POST "$JE_URL/jellyseerr/request" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '{"mediaType":"movie","mediaId":603,"is4k":false}'

curl -X POST "$JE_URL/jellyseerr/request/tv/1399/seasons" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '{"mediaType":"tv","mediaId":1399,"seasons":[1],"is4k":false}'

curl -X POST "$JE_URL/jellyseerr/issue" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '{"mediaId":42,"issueType":1,"message":"Playback problem"}'
```

The issue example's `mediaId` is a **Seerr media-record ID**. Nonpositive issue-list `mediaId` is ignored.

On the seasons route, a supplied string `mediaType` must equal `tv` case-insensitively, and a supplied numeric `mediaId` must match the route ID; failures return `400` with `media_type_mismatch`/`media_id_mismatch`. These conditional guards do not validate every possible JSON property type. The route forwards the body rather than filling missing IDs.

Successful general request POST can auto-enable Spoiler Guard when configured; the separate seasons action does not run that hook.

Quota enrichment preserves upstream unlimited-side representations; missing `nextResetAt` does not itself mean unlimited.

Collections accepts comma-separated positive movie IDs, one to nine digits. It ignores malformed values and duplicates. Input is limited to 1100 characters and 100 distinct IDs; invalid/oversized input returns `400`. Response:

```json
{"results":{"603":{"id":2344,"name":"The Matrix Collection","posterPath":"/poster.jpg","backdropPath":"/backdrop.jpg"},"999":null}}
```

`null` means a successful lookup found no collection; failed/refused lookups are omitted. Seerr movie detail is used first; a configured TMDB key enables fallback when Seerr names no collection.

Setup failure returns `503`, missing caller claim `403`; failed caller linkage after a supplied claim returns `200 {"results":{}}`. It is `no-store`.

TV-by-studio queries TMDB directly and returns a Seerr-shaped discover page. It needs enabled Seerr and a TMDB key, but does not impose the ordinary linked-user prerequisite before querying TMDB.

Only titles accessible in the caller's library receive library/media status enrichment.

It uses `studioId`, `page`, supported `sortBy` values (`popularity`, `first_air_date`, `vote_average`, `vote_count`, `name`, `original_name`, each with `.asc` or `.desc`), and the discover filters a series takes, under TMDB discover/tv's names. Unsupported sorts are ignored, and so is a filter value not of its parameter's shape (dates `YYYY-MM-DD`, numbers, comma- or pipe-separated ids or two-letter languages, two-letter upper-case regions, short ratings).

Setup returns `503`, invalid ID/page `400`, TMDB failure `502`, cancellation `499`; parental filtering still applies.

### Seerr cache behavior

Use these caching rules when deciding whether a response may be stale.

Every cached response belongs to the caller it was given to: Seerr answers in the display language of the linked account, even for genres, keywords and people, and adds that account's request and watchlist state to titles. Parentally restricted GETs are filtered even on cache hits. Watchlist and issues bypass normal response caching.

Negative user lookup is cached for 60 seconds. Successful request creation evicts corresponding cached movie/TV detail and subresources, and an answer Seerr was still sending at that moment is not cached. Saving a changed Seerr, TMDB, Sonarr or Radarr connection, Shoko setting, Seerr cache setting or Seerr user import setting clears the Seerr caches; other saves keep them.

Reachability uses a separate 30-second cache; disabling normal response caching does not imply every status request probes upstream. Expect stale cached metadata until its TTL or invalidation event.

## TMDB Proxy & Metadata

Use local GUID routes for Jellyfin metadata, the generic TMDB route for external metadata, and Seerr-backed helpers when working through Seerr.

| Setting | Default | What it does |
|---|---|---|
| **TMDB API Key** | `""` | `TMDB_API_KEY`; required by the generic proxy and provider batch. |
| **Default Region** | `"US"` | `DEFAULT_REGION`; fallback for regional provider lookup. |

| Method | Path | Access | Inputs → response |
|---|---|---|---|
| GET | `studio/{studioId}` | Authenticated | Jellyfin GUID → `{id,name,tmdbId,type}`. A studio is answered to any caller; another item only when the caller can see it, else `404`. |
| GET | `boxset/{boxsetId}` | Authenticated | Jellyfin BoxSet GUID → `{id,name,tmdbId,type}`; `404` for a box set the caller cannot see. |
| GET | `genre/{genreId}` | Authenticated | Jellyfin GUID → `{id,name,type}`. A genre is answered to any caller; another item only when the caller can see it, else `404`. |
| GET | `person/{personId}` | Authenticated | Jellyfin GUID, optional query `itemId` GUID → person info. A person is answered to any caller; another item only when the caller can see it, else `404`. |
| GET | `people/info` | Authenticated | Query `ids` (GUID list), optional `itemId` → `{"people":{"<personIdN>":<info>}}`. |
| GET | `tmdb/search/person` | Seerr-linked | Required nonblank `query` → Seerr search response, page 1. |
| GET | `tmdb/search/keyword` | Seerr-linked | Required nonblank `query` → Seerr keyword-search response. |
| GET | `tmdb/genres/movie` | Seerr-linked | Upstream Seerr movie genre list. |
| GET | `tmdb/genres/tv` | Seerr-linked | Upstream Seerr TV genre list. |
| GET | `tmdb/validate` | Administrator | The key in the `X-Arr-ApiKey` header (or, as before, the query `apiKey`) → `{"ok":true}`. |
| GET | `tmdb/{**apiPath}` | Authenticated | TMDB `/3/` resource path and query; the path is plain segments of letters, digits, `_` and `-`, anything else is `400`, and a caller's `api_key` is not passed on → upstream TMDB JSON/status. |
| GET | `watch-providers` | Authenticated | Query `items`, optional `region` → regional flat-rate provider map. |
| GET | `jellyseerr/streaming-region` | Authenticated | The caller's Seerr streaming region (own setting, else Seerr's global) → `{ region, source }` (US when Seerr has none set, as Seerr itself does). |
| GET | `logo/{size}/{file}` | Anonymous | `size` `w45` or `w92`, `file` a logo file name the server has seen in a Logos lookup, spelled exactly as TMDB spells it (case-sensitive) → the image from the server's cache; `404` otherwise. |

Local lookups return `404` if absent and `500` on lookup errors. Boxset checks type; single studio/genre/person actions do not explicitly enforce their named type. They are local metadata lookups, rather than Seerr proxies.

Batch people ignores malformed/empty GUIDs, de-duplicates, and rejects no valid IDs or more than 100 distinct valid IDs with `400`. Missing/non-Person batch entities are omitted.

Person info extends `{id,name,tmdbId,type}` with nullable `birthDate`, `deathDate`, `birthPlace`, `currentAge`, `ageAtDeath`, `ageAtItemRelease`, and boolean `isDeceased`.

Optional `itemId` contributes its premiere date only when accessible to the caller. Optional TMDB enrichment falls back to local data after failure or six seconds. Person reads can return `499` on disconnect.

```bash
curl -G -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  --data-urlencode 'ids=9285e8b54149414941494edb9e464dcd' \
  "$JE_URL/people/info"

curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/tmdb/movie/603?language=en-US"
```

The generic proxy uses the saved key, returning `503` if absent. It forwards TMDB paths/query to `/3/` using that key.

Restricted callers can receive `403` with `code:"parental_block"` for unclassified/list/search/discover/trending paths, denied titles, or query parameters outside `language`, `page`, `region`, `include_adult`, `query`. Classified title resources are checked against parental policy; `reviews` and `watch/providers` of a title in a library the caller can open are always answered. The named search/genre helpers above instead use Seerr setup, caller linkage, and proxy errors.

Successful generic responses use `Cache-Control: private, no-cache`, ETag and `304` revalidation.

Server caching is 30 minutes for query paths such as search/discover/trending, six hours for lookups, and ten minutes for JSON `404` responses. A query string on a title lookup does not itself select the shorter TTL.

Compatible cold movie/TV title, release-date, provider, and review requests can join one bundled upstream lookup; path, query, and cache state determine whether bundling is possible. Other upstream statuses are retained; connection exceptions return `500`, disconnect `499`.

TMDB validation tests the **supplied** key, including an unsaved value: blank key `400`, rejected key `401`, other upstream statuses retained, connection exception `500`, with `{ok:false,message}` failures.

### Batch watch providers

Look up regional flat-rate providers for multiple movies or TV titles in one request.

`items` contains comma-separated `movie:<id>`/`tv:<id>` keys. IDs must be positive and one to nine digits. Malformed entries are ignored, equivalent numeric IDs de-duplicated. Maximum input length is 2048 characters and maximum distinct valid keys 100; empty/invalid/oversized input returns `400`.

Explicit nonempty `region` must be two uppercase letters. Omitted/empty region uses normalized **Default Region**, falling back to `US` if invalid. No Elsewhere UI toggle is required.

```bash
curl -G -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  --data-urlencode 'items=movie:603,tv:1399' --data-urlencode 'region=US' \
  "$JE_URL/watch-providers"
```

```json
{"region":"US","results":{"movie:603":[{"provider_id":8,"provider_name":"Netflix","logo_path":"/logo.jpg"}],"tv:1399":null}}
```

Provider names/availability in the example are illustrative. Only usable flat-rate entries are retained. `[]` means no retained provider; `null` means refused, failed, or unusable lookup. Parentally denied titles get null results.

Missing key/setup returns `503`; cancellation `499`. Successful responses use private revalidation, ETag and `304`.

### Logo images

The Logos tag group's images come from `GET /JellyfinEnhanced/logo/{size}/{file}` (for example `logo/w92/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg`). The route is anonymous like the CDN assets, because an `<img>` cannot send a Jellyfin token, but it is not an open TMDB proxy: only the sizes `w45` and `w92` and PNG, JPEG or WebP file names that came back from the server's own provider or company/network lookups are served. TMDB's image paths are case-sensitive, so a file name must match the lookup's spelling exactly: any other casing is an unknown file and returns `404` before the server's image cache, its failure cache or TMDB is consulted. The server fetches a missing image from TMDB's image server once (at most 256 KiB, `image/*` only, SVG refused), keeps it under Jellyfin's cache directory in `jellyfin-enhanced/logos` (at most 64 MB for both sizes together: past that the least recently read images are deleted and fetched again when asked for; a start removes abandoned downloads and files no lookup names), and answers with `Cache-Control: public, max-age=604800`, a strong `ETag` and `304` revalidation. A failed fetch returns `404` and is retried after ten minutes. Native Poster Tags draw the same cached files and never fetch during a poster request: a poster built on demand (server cache off, or no entry yet) uses the stored lookups only, draws the name chip or no logo for that render, and queues the missing lookups and images for one background warm (within the same concurrency and rate limits) that later posters pick up.

!!! note "Privacy"
    Browsers never contact TMDB for logos: the lookups and image downloads run on the server with the server's TMDB key, and clients only see the names and image paths in the tag cache. Without a key or internet access the group shows names.

## Spoiler Guard

Use caller routes to manage protection without replacing the raw state file.

All caller actions require a nonempty user-ID claim. Enable actions additionally resolve an existing caller and accessible item; administrator credentials cannot select another user through these URLs. See [Spoiler Guard settings](../spoiler-guard/spoiler-guard-settings.md) for the administrator policy.

| Setting | Default | What it does |
|---|---|---|
| **Enable Spoiler Guard** | `false` | `SpoilerBlurEnabled`; gates pending POST and apply-existing preview/start. Other state-management routes remain callable. |
| **Auto-enable Spoiler Guard on Seerr request** | `false` | `SpoilerAutoEnableOnSeerrRequest`; hooks successful general Seerr request POSTs, alongside the master setting. |

### Spoiler Guard on title responses

The Seerr proxy, the TMDB passthrough's title routes and `mdblist-ratings/{mediaType}/{tmdbId}` apply the caller's Spoiler Guard policy to protected titles, on top of their shared caches.

| Response | Effect |
|---|---|
| Seerr and TMDB title details | Fields follow the caller's settings. Adds `jeSpoilerGuard: true`, `jeSpoilerGuardInherited: true` for a movie protected only through a collection, `jeSpoilerGuardItems` with the guarded library items, and `jeYear` when dates are hidden, also on seasons and episodes. Seerr keywords move to `jeRuleKeywords`, for request override rules. A started season or played episode stays visible when the library holds its TMDB id. A season's own response also accepts its TVDB id. |
| Seerr lists | `overview` becomes the placeholder and ratings are removed, per setting. Dates stay. A removed score moves to `jeSortRating` and a removed vote count to `jeSortVotes`, so Top Rated and Most votes keep their order. In a person's `combined_credits`, a protected title's cast row also loses `character` when titles or descriptions are hidden, as on its details. |
| Seerr ratings, TMDB `movie/{id}/release_dates` | Empty when ratings or dates are hidden. |
| TMDB title routes | `no-store`, with no ETag, so a stored unprotected copy can't be revalidated. |
| Follow-ups to protected details | Ratings, season and TMDB requests can send `X-JE-Spoiler-Guarded` with the `jeSpoilerGuardItems` of their details, or `1`, because they carry only a TMDB id. It can only hide more. Items that aren't the caller's guards are ignored. |
| `mdblist-ratings` | `{Found:false,Confirmed:false}` when ratings are hidden. |
| `arr/queue`, `arr/history`, `arr/calendar` | Episode titles are removed from subtitles, per caller, on top of the shared caches. |
| `arr/requests` | Dates are removed when hidden. `isComingSoon` keeps its value. |

### State and preferences

Read your protection lists and preferences here. Preference POSTs replace the complete preference object.

| Method | Path | Access | Request → response |
|---|---|---|---|
| GET | `spoiler-blur/series` | Caller | Full `{Series,Movies,Collections,PendingTmdb,Prefs}` state; `no-store`. |
| GET | `spoiler-blur/movies/{movieId}/in-scope` | Caller | `{inScope,watched}` for the caller's own state: on their Movies list or in an opted-in collection, and never for a movie they may not see, and then whether they have watched it in any of its versions (`false` when that cannot be read); `no-store`. Invalid id → `400`; a failed collection lookup → `503`, so a client can keep its protection. |
| GET | `spoiler-blur/user-prefs` | Caller | `SpoilerBlurUserPrefs` object. |
| POST | `spoiler-blur/user-prefs` | Caller | Complete preference object, at most 8 KiB → `{success:true,prefs:<submitted preferences>}`. With the `X-JE-Live` of the GET it was made from: `409` when anything of the caller's own was saved since. |

The four dictionaries default to `{}` and use case-insensitive keys. Library keys are N-format GUIDs. Pending keys are `movie:<tmdbId>` or `tv:<tmdbId>`.

| Dictionary | Entry fields (strings default to `""`) |
|---|---|
| `Series` | `SeriesId`, `SeriesName`, `EnabledAt` |
| `Movies` | `MovieId`, `MovieName`, `EnabledAt` |
| `Collections` | `CollectionId`, `CollectionName`, `EnabledAt` |
| `PendingTmdb` | `MediaType`, `TmdbId`, `DisplayName`, `RequestedAt` |

`EnabledAt`/`RequestedAt` are ISO timestamps. Collection protection applies to member movies; the collection itself remains the entry point.

`Prefs` defaults to this object (null fields can be omitted on the wire):

```json
{
  "HideSeriesDescriptions": null,
  "HideEpisodeDescriptions": null,
  "HideTags": null,
  "HideChapterNames": null,
  "HideTaglines": null,
  "HideRatings": null,
  "HideAirDate": null,
  "ReplaceEpisodeTitles": null,
  "HideCast": null,
  "HideReviews": null,
  "HideTrickplay": null,
  "HideSeasonPosters": null,
  "HideEpisodeThumbnails": null,
  "Enabled": null,
  "AutoEnableOnFirstPlay": null,
  "UseAdvancedCategories": null,
  "SkipDisableConfirm": false
}
```

`Enabled=false` pauses protection for this account and keeps its stored titles. A null or true value allows protection when the server has Spoiler Guard enabled. `AutoEnableOnFirstPlay` defaults to the server's `SpoilerAutoEnableOnFirstPlay`. True opts in and false opts out. Pausing the account or disabling Spoiler Guard on the server prevents first-play additions regardless of this preference.

Nullable category flags inherit policy with null, and opt out of stripping with false. True never enables a category that the administrator disabled. `HideTrickplay=false` opts out of trickplay seek-preview protection (`SpoilerBlurTrickplay`). `HideEpisodeThumbnails=false` reveals episode thumbnails and Seerr stills without revealing chapters or seek previews. `HideSeasonPosters=false` shows unstarted season posters (`SpoilerKeepSeasonPosters` shows them to everyone). `UseAdvancedCategories=false` instead restores uniform stripping by opting out of category reveals.

POST replaces preferences rather than patching them; missing body returns `400`.

Missing files return default state/preferences with `200`. These caller reads strict-read existing files: corrupt data is left as it is and reported as `503 {success:false,damaged:true,message}` with a corruption event. A file that cannot be read answers `500` in the same shape and is left as it is.

Preference write failures return `503` for corruption or `500` for other failures. The raw own/admin `spoilerblur.json` GET answers the same way.

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/spoiler-blur/series"
curl -X POST "$JE_URL/spoiler-blur/user-prefs" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' --data '{"HideReviews":false}'
```

### Enable, disable, and pending protection

Add or remove protection for library items. Use pending protection for TMDB titles that may be added to your library later.

| Method | Path | Body/query → response |
|---|---|---|
| POST | `spoiler-blur/series/{seriesId}` | No body → `{success:true,seriesId,name}`. |
| DELETE | `spoiler-blur/series/{seriesId}` | No body → `{success:true,seriesId,removed}`. |
| POST | `spoiler-blur/movies/{movieId}` | Optional JSON `{MovieName:"…"}`, 8 KiB → `{success:true,movieId,name}`. |
| DELETE | `spoiler-blur/movies/{movieId}` | No body → `{success:true,movieId,removed,movieIds}`; `movieIds` only when something was removed. |
| POST | `spoiler-blur/collections/{collectionId}` | Optional JSON `{CollectionName:"…"}`, 8 KiB → `{success:true,collectionId,name}`. |
| DELETE | `spoiler-blur/collections/{collectionId}` | No body → `{success:true,collectionId,removed}`. |
| POST | `spoiler-blur/pending/{mediaType}/{tmdbId}` | Optional query `displayName` → `{success:true,promoted,jellyfinId,name}`. |
| DELETE | `spoiler-blur/pending/{mediaType}/{tmdbId}` | No body → `{success:true,removed,removedFrom,jellyfinId,movieIds}` when removed. |

Library IDs must parse as GUIDs (`400` otherwise). POST requires the correct accessible Series/Movie/BoxSet type (`404` for missing, inaccessible, or wrong type); unresolved caller returns `403`.

Supplied movie/collection names have markup and angle brackets removed and are capped at 200 characters. Re-enabling preserves the existing timestamp. DELETE is idempotent: absent protection returns `200` with `removed:false`.

Pending type is normalized to `movie`/`tv`; TMDB ID must parse as a positive integer (`400` otherwise). Optional `displayName` is capped at 200 characters with control/format characters removed. Master off returns `503`.

Existing accessible titles may promote immediately, returning `promoted:"series"` or `"movie"` with a Jellyfin ID/name; otherwise `promoted:"pending"` with null/omitted ID/name. Future library additions can promote pending entries automatically.

New pending entries cap at 500 per user (`429`, `code:"pending_cap_exceeded"`); existing entries can still be updated/promoted.

If protection for a title is switched off while the server is handling a POST for the same title, for example in another tab, it stays off and the POST answers `409`, `code:"pending_withdrawn"`.

A movie's protection covers all its versions, so both movie DELETE routes remove the entry of every version. `movieIds` names the removed versions the caller may see. It is left out when the server cannot tell which those are: read `GET spoiler-blur/series` again. When the versions themselves cannot be read, the answer is `503` and nothing is changed. For a movie or series the caller may not see, `removed` is `false`.

Pending DELETE can remove both pending and promoted protection. A no-op returns `{"success":true,"removed":false,"removedFrom":"none"}`; successful removal names `series`, `movie`, or `pending`.

These mutations strict-read and return `503` on corruption, `500` on storage errors.

```bash
curl -X POST -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/spoiler-blur/series/9285e8b54149414941494edb9e464dcd"
curl -X POST -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/spoiler-blur/pending/tv/1399?displayName=Game%20of%20Thrones"
```

### Health and apply-existing task

Use health routes to review and acknowledge recorded corruption events. As an administrator, you can also preview, start, and monitor protection for existing titles in the saved auto-enable scope.

| Method | Path | Access | Contract |
|---|---|---|---|
| GET | `spoiler-blur/health` | Caller/admin | `{healthy,corruptionEvents:[{userId,userDisplay,at,reason}]}`. |
| DELETE | `spoiler-blur/health/{targetUserId}` | Own/admin | Acknowledge event → `{"success":true}`. |
| GET | `spoiler-blur/apply-existing/preview` | Administrator | Optional `skipStarted=false` → dry-run summary. |
| POST | `spoiler-blur/apply-existing` | Administrator | Optional `skipStarted=false`, no body → `202 {success:true,taskId,completedRuns}`. |
| GET | `spoiler-blur/apply-existing/status` | Administrator | `{taskId,state,progress,completedRuns,lastRun}`; `no-store`. |

Health reports retained **process-lifetime corruption history**, rather than testing the blur engine. Viewers see self, administrators all users. DELETE accepts a parseable target GUID (`400` otherwise); cross-user denial is `403`. Acknowledgment clears the event, rather than repairing files.

Preview/start use the saved auto-enable scope and return `409` if the master is off or a run is busy.

Preview failure returns `500`; start returns `503` if the scheduled task is unavailable.

Status works independently of the master toggle, returning `state:"Unavailable"` with null task/progress if no worker exists. Run history/counters are since server start.

??? note "Apply-existing summary fields"

    Summary fields are `DryRun`, `SkipStarted`, `SeriesInScope`, `MoviesInScope`, `Users`, `UsersAffected`, `SeriesArmed`, `MoviesArmed`, `AlreadyArmed`, `SkippedWatched`, `SkippedStarted`, `UsersFailed`, `Cancelled`, nullable `Error`, `StartedAt`, nullable `FinishedAt`, `ElapsedMs`, and `PerUser`.

    Each `PerUser` entry has `UserId`, `UserName`, `IsDisabled`, `VisibleTitles`, `Series`, `Movies`, `AlreadyArmed`, `SkippedWatched`, `SkippedStarted`, `Failed`. Status `lastRun` uses this same summary, or null before a completed run.

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/spoiler-blur/apply-existing/preview?skipStarted=true"
```

## Tags, Cache & Watch Data

Use these own/admin routes to retrieve data visible to the target account. Missing target accounts or inaccessible items return `404`; unauthorized target access `403`; invalid typed GUIDs/query values can return `400`. Metadata may be stripped by Spoiler Guard.

| Setting | Default | What it does |
|---|---|---|
| **Server-Side Tag Cache** | `true` | `TagCacheServerMode`; gates cached delivery and rebuild. |
| **Enable Tag Styles** | `false` | `TagStylesEnabled`; enables effective overrides. |
| **Apply to** (Tag Styles) | `"both"` | `TagStyleTarget`; `both`, `web`, or `native`. |
| **Preset** (Tag Styles) | `"default"` | `TagStylePreset`; `default`, `glass`, `outline`, `dark`, `light`, `mono` or `poster`. |
| **Let users pick their own preset** | `false` | `TagStylesAllowUserPreset`; honours each user's `TagStylePreset` (below). |
| **Enable Native Poster Tags** | `false` | `NativePosterTagsEnabled`; delivery toggle, rather than a preview prerequisite. |

| Method | Path | Access | Request → response |
|---|---|---|---|
| POST | `tag-cache/rebuild` | Administrator | No body → `{success:true,message:"Tag cache rebuild started in the background."}`. |
| GET | `admin/leaving-soon` | Administrator | No body → the Leaving soon source state `{Configured, Maintainerr, Provider, Actions, HomeRow, Collections, CollectionsFound, Items, Dated, LastSuccess, LastAttempt, NextRefresh, LastError}` (times Unix ms or null; `LastError` a short reason such as `HTTP 500`, `timed out` or `not reachable`; `Actions` whether the item-menu actions are on; `HomeRow` one of `off`, `unknown`, `registered`, `hss-missing`, `ft-missing`, `failed`). Never the URL, key or collection names. |
| POST | `admin/leaving-soon/refresh` | Administrator | No body → reads the Leaving soon source now (Maintainerr and/or the leaving collections), publishes changed `Leaving` facts to the tag cache, then answers the state as above. |
| GET | `maintainerr/item/{itemId}` | Administrator | No body → `{ItemId, Marked, CollectionId, CollectionName, DeleteAt, Supported, Copy, Version, Problem}` from the last read (no Maintainerr call): whether Maintainerr lists the item, in which of its collections (id and title, when the collections were read), its delete time (Unix ms or null) and whether the actions handle its kind (movies, series and seasons). `Copy` is the part of the item's folder that tells it from the other copy when Jellyfin has the title more than once, and `Version` the name of the one version that would go when the movie has several; both are `null` otherwise. `Problem` is only set by `mark`. `404` while Maintainerr is not the tool in use, its actions are off (`LeavingSoonMaintainerrActions` off or no Maintainerr URL) or the item is unknown. |
| POST | `maintainerr/mark` | Administrator | `{itemId, mediaSourceId?, undo?}` → the state above after the change. Adds the item to the one active **manual** Maintainerr collection of its type on its library (`POST /api/collections/media/add`, `action 0`); two collections on one library are told apart by asking each one's Radarr/Sonarr server (as Maintainerr lists them, `GET /api/settings/radarr|sonarr`) whether it holds the item (`/api/v3/movie?tmdbId=`, `/api/v3/series?tvdbId=` with a season's series' id, same address guard). `mediaSourceId` is the version picked on a movie's page (the item menu sends it from the detail page's own ⋮): a 4K and a 1080p copy go to their own collections; a version that is gone is refused. Maintainerr deletes what the collection's Radarr or Sonarr holds, so when one of several versions was picked, or the title is in Jellyfin more than once (an HD and a 4K library), that server is asked which files it has (`/api/v3/movie?tmdbId=`; `/api/v3/episodefile?seriesId=` for a series or season), and nothing is marked unless they are surely this copy's: a file is known by its name and size (where a size is missing, by its exact path or a name the other copy's file does not have), never by its folder, since a service may see the same files under another path. A series that lies in several folders of one library, and that Jellyfin merges into one, is there once. Further servers the collection deletes from (`additionalArrSettingsIds`) must hold this copy or nothing of the title. A title Jellyfin has once is marked without that question. `undo: true` puts a title just taken out by `unmark` back into the collection it was in. Then the facts are read again and published, so badges and the home row follow at once; when the list was read and the title is not in it, `Marked` is `false` and `Problem` says that Maintainerr did not add it. `400` `{error}` when no collection fits (the reason names Maintainerr's collections), the item is already marked or is not a movie, series or season, the picked version is gone, or the collection's Radarr or Sonarr holds another copy, cannot be asked or does not tell them apart; `502` `{error}` with Maintainerr's reason (or a short one: `not reachable`, `timed out`, `redirected (redirects are not followed)`) when the request failed. Never the address or key. |
| POST | `maintainerr/unmark` | Administrator | `{itemId}` → the state after the change. Removes the item from the Maintainerr collection holding it (`action 1`), then reads again. The collection is remembered for an hour, for `mark` with `undo`. `400` when it is not marked. |
| POST | `maintainerr/postpone` | Administrator | `{itemId, days?}` → the state after the change. `days` 1–3650 moves the removal that much later (`POST /api/collections/media/postpone`); without `days` the timer restarts from today. Maintainerr only moves a removal later. `400` when the item is not marked or `days` is out of range. |
| GET | `leaving-soon/items` | Own/admin | Optional `limit`, and optional `userId` for whose list (default: the signed-in user; another user needs an administrator or API key, and an API key must send it; otherwise 403) → a standard item list `{Items, TotalRecordCount}` of the movies and series that are leaving, soonest first, as the user may see them. For home screen plugins such as KefinTweaks. Wholphin gets the list without `MediaSources` and `MediaStreams` (it cannot decode the newest `VideoRangeType` names); every other client gets the full items. 404 when no removal tool has an address. |
| GET | `leaving-soon/list` | Signed-in user | Optional `last` → `{provider, admin, canRequest, actions, items[], requests[], mine[], requestsUnavailable, requestsError, graceDays, source, older}`: what the removal tool that is on will remove (each item has `versionOnly: true` when one version leaves and the caller keeps another; with Reclaimerr, a film's file that is not on the removal list and that the caller can open; `false` when that is not known), soonest first (undated last), limited to the items the caller can open (their library included) and to 500. An item is `{id, name, detail, type, year, deleteAt, versionOnly, size, within, movesFrom}`; a film whose files all leave has the last one's day as `deleteAt`, and for administrators `movesFrom` is then the first one's, which `reclaimerr/postpone` counts from (otherwise `null`); with Reclaimerr, `size` is what Reclaimerr says leaving frees (only that copy for one version), else the sizes of the files the caller can open. `within: true` marks a season or episode listed beside its series or season, so a total of sizes leaves it out. An episode's `detail` is its title, or `Season X, Episode Y` while the caller's Spoiler Guard hides it. `requests` is every pending Reclaimerr deletion request (administrators only), plus approved ones whose deletion failed, is blocked or is held back by playback; `mine` is the caller's own requests of any state (those whose Reclaimerr requester is linked to the caller's Jellyfin user), while **Let users request removals** is on. In `mine`, a caller who is no administrator gets the note written for them (`adminNotes`) without the administrator's name, and of a failed removal `scheduleState: "failed"` with `executionError: null`. The request lists are read at most every 30 seconds, shared by all callers, and read again after a review or request from Jellyfin. Each request names the Jellyfin item and person by the ids Reclaimerr gives. Its `scope` is Reclaimerr's: `movie_version` is a request for one file of a film (`versionResolution` and `versionSize` say which), also for its only one, so it does not say that another file stays. `requestsUnavailable` is true when they could not be read (a slow Reclaimerr, or a token without the delete requests scope); `requestsError` (administrators only) is why, in Reclaimerr's words. `graceDays` (administrators) is the delay Reclaimerr gives an approval that names no day. `source` (administrators only) names the Reclaimerr the requests came from; a review sends it back. `last=true` is for a page that opens: Reclaimerr is not asked, so `items` are there at once, with the requests as they were last read (of up to 36 hours ago, or none yet) and without `graceDays`; `older` is then true unless that is the current answer, and the page asks again at once without `last`. `404` while the Leaving Soon page is off or no removal tool is set up |
| POST | `reclaimerr/requests/{requestId}/approve` | Administrator | `{note?, when?, date?, graceDays?, source?}` → `{id, approved: true}`. Approves a pending Reclaimerr deletion request through the token (`POST /api/v1/delete-requests/{id}/approve`); Reclaimerr records the token as the reviewer, so the note ends with "(Approved by NAME in Jellyfin)". `when` is `default` (Reclaimerr's grace period, none unless set; the same as omitting it), `now`, or `date` (deletes on `date`, an ISO 8601 moment in the future within 3650 days). With `default`, `graceDays` is the period the administrator was shown: Reclaimerr's current setting is read first and nothing is approved (`400`) when it differs or cannot be read. `source` is the list's `source`: `409` when the Reclaimerr address changed since. `404` without Reclaimerr, `400`/`502` with Reclaimerr's reason |
| POST | `reclaimerr/requests/{requestId}/deny` | Administrator | `{note?, source?}` → `{id, approved: false}`. Denies it, otherwise as above |
| POST | `reclaimerr/import-users` | Administrator | `{permissions?, pages?}` → `{created, alreadyLinked, needsReview, skipped}` (Jellyfin user names). Reclaimerr only: runs Reclaimerr's own import (`/api/v1/users/import-from-media-server`, the token's users scope) on the Reclaimerr media server whose users are this server's users, so every Jellyfin user without a Reclaimerr account gets one (User role, the permissions `request`, `auto_approve`, `manage_requests`, `manage_protection`, `manage_reclaim` and pages given, at least one page; `400` otherwise) linked to them. Users already linked are counted in `alreadyLinked`; users Reclaimerr matches to an existing account are left for an administrator to confirm in Reclaimerr (`needsReview`); the rest that were not imported are in `skipped` with Reclaimerr's reason. `400` when Reclaimerr is not on with a URL and token (the item-menu actions need not be on), or has no Jellyfin server with this server's users |
| GET | `reclaimerr/overview` | Administrator | `?fresh=true` → `{held[], removed[], problems[]}`. Reclaimerr only, read-only (Reclaimerr on with a URL and token, the item-menu actions switch and the Leaving soon page on). `held` is what Reclaimerr holds back: `{kind: "candidate"\|"schedule", id, title, year, mediaType, scope, seasonNumber, episodeNumber, state: "blocked"\|"failed", reasons[{code, seasonNumber, episodeNumber}], error, size, at, itemId}` (a candidate from `GET /api/v1/candidates?auto_delete_state=blocked`, with Reclaimerr's blocker codes; a schedule from `GET /api/v1/scheduled-deletions` while blocked or failed, with its `last_error`; `itemId` only for a schedule whose title this server has). `removed` is the last 30 days of `candidate.deleted` and `candidate.moved` events, newest first, at most 50, a title removed from several files listed once (a film that keeps another file: each removed file, with `version: true`): `{id, action: "deleted"\|"moved", at, title, mediaType, seasonNumber, episodeNumber, version}` (Reclaimerr's file events carry no size, and always name the system as the actor). `scope: "version"` in `held` and `version: true` in `removed` say that another file of the film stays; when that is not known they are `"movie"` and `false`. Answers are reused for 20 seconds; `fresh=true` asks Reclaimerr again. A list the token may not read is left out with its reason in `problems`. `403` for a non-administrator, `404` when Reclaimerr, the item-menu actions or the page is off, `502` with Reclaimerr's reason. |
| GET | `reclaimerr/user-audit` | Administrator | No body → `{version, requestsEnabled, issues[], users[]}`. Reclaimerr only, read-only. `issues` lists setup problems: each token scope the integration uses that the token lacks, with what goes without it (from `GET /api/v1`), the missing `delete_requests:create` scope on Reclaimerr 0.6.25 or newer (with it, the trusted-proxy sign-in is not checked for whole titles), and a trusted-proxy sign-in Reclaimerr refuses whoever is named (given once with Reclaimerr's reason and no user's name, then no other user is tried) or a Reclaimerr that stops answering (said once, then no other user is tried). A `401` that does not say whether the account or this server was refused, such as "Not authenticated", met before Reclaimerr has shown in that audit that it trusts this server (by signing an account in or turning one down by name), is settled by one more `GET /api/account/me`, at most once per audit, with a name no account can have (`jellyfin-enhanced-sign-in-check-not-an-account`, longer than Reclaimerr allows): Reclaimerr turns it down as a name only when it trusts this server, and then the refusal is that user's issue. Any other answer to it, a failure or no answer stops the check with one setup issue, which says everyone is refused only when both answers were Reclaimerr's own "Not authenticated". Once Reclaimerr has shown it trusts this server, such a `401` is that user's issue without the extra request. Each user is `{jellyfinUsername, jellyfinUserId, admin, linked, reclaimerrUsername, issues[], checked}`: no linked Reclaimerr account, several active ones, a disabled one, and, with **Let users request removals** on, a sign-in Reclaimerr refuses for that account alone (a `401` "Trusted proxy user is not configured" or "Trusted proxy supplied an invalid username", or any other `401` while Reclaimerr trusts this server; the other users are still checked), an answer that is another account or not an account, or a missing Request permission (all from `GET /api/account/me` sent as that account through the trusted-proxy sign-in, which writes nothing). Administrators mark rather than request, so nothing about them is an issue. `checked` is false for a user the sign-in check did not reach. `400` `{error}` while Reclaimerr is not on with a URL and token (the item-menu actions need not be on), `502` with Reclaimerr's reason when it could not be read |
| GET | `reclaimerr/item/{itemId}` | Signed in | No body → `{ItemId, Marked, CollectionId, CollectionName, DeleteAt, Supported, Copy, Version, provider, admin, canRequest}` from the last read (no Reclaimerr call). Administrators get every action; anyone else who can see the item learns only whether they may request a removal, and what their own Leaving soon page says: `Marked` is `false` and `DeleteAt` `null` when that lists nothing of it, also while a file they may not open leaves, and `CollectionId`, `CollectionName`, `Copy` and `Version` are always `null` (the same in the answer to `reclaimerr/request`). For an administrator `DeleteAt` is the first day that any file of the title leaves, `CollectionId` is positive for a cleanup candidate and negative for a scheduled deletion, and `Copy` and `Version` say which copy it is, as in `maintainerr/item`. `404` while Reclaimerr is not the tool in use or the caller may neither act nor request. |
| GET | `reclaimerr/item/{itemId}/copies` | Administrator | No body → `{copies: [{id, name, path}], guess, source}`: the Sonarr copies Reclaimerr holds for a series or season (`id` is Reclaimerr's instance id, and `source` stands for the Reclaimerr these ids are from), read from Reclaimerr now. `guess` is the `id` of the copy this item is when it has several and it can be told which, else `null`: by the episode files (name and size) of this server's own Sonarr instances, or by a folder that is exactly the same. Empty `copies` for any other item type. `403` for anyone else, `404` for an unknown item or while Reclaimerr is not the tool in use, `400`/`502` with `{error}` and Reclaimerr's reason. |
| POST | `reclaimerr/mark` | Administrator | `{itemId, date?, mediaSourceId?, copyIds?, allCopies?, source?}` → the state above after the change. Schedules a manual deletion for `date` (ISO 8601, in the future and within 3650 days; 30 days ahead without it). A movie is scheduled by the version picked (else the item's own) when Reclaimerr holds it, matched by media source id or, when Reclaimerr's versions come from another main server, by the file (name and size, or exact path); the whole movie only when Jellyfin and Reclaimerr each hold exactly one copy. A copy Reclaimerr does not hold, or several Reclaimerr titles with the item's TMDB id and none provably this item, schedules nothing and answers `400`. For a series or season Reclaimerr keeps in several Sonarr copies, `copyIds` (ids from the `copies` route) or `allCopies: true` says which to remove; with neither, only the copy this item is (`guess` above) is scheduled, and `400` when that cannot be told. A series Jellyfin has more than once (in two libraries; the folders of one library that Jellyfin merges are one series, and which of several Sonarr copies is meant is then always asked) is only scheduled when it can be told which of its copies Reclaimerr holds; one that Jellyfin has once and Reclaimerr holds once is scheduled without a question. A version or a copy that was chosen and is gone answers `400`; `source` is the one `copyIds` were read with: `409` when the Reclaimerr address changed since. |
| POST | `reclaimerr/unmark` | Administrator | `{itemId}` → the state after the change. Protects the item's cleanup candidate, or cancels its scheduled deletion. When Reclaimerr's list names another entry of the title, the deletion that `mark` made for this item in the last hour is the one that is cancelled. It cannot be undone by marking again. `400` when it is not marked. |
| POST | `reclaimerr/postpone` | Administrator | `{itemId, days?, date?}` → the state after the change. `date` is an exact day; a cleanup candidate only moves later than its current deadline, a scheduled deletion either way. `days` 1-3650 moves it later by that much; with neither, a candidate's timer restarts. |
| POST | `reclaimerr/request` | Signed-in user | `{itemId, reason?}` → the state. Files a Reclaimerr deletion request for an administrator to approve, as the caller's own Reclaimerr account: through the token (`POST /api/v1/delete-requests`, naming the Jellyfin user, which Reclaimerr resolves to the linked account) on Reclaimerr 0.6.25 or newer when the token has `delete_requests:create` and the item is not a season, otherwise as the active account linked to their Jellyfin user (read at that moment) through Reclaimerr's trusted-proxy sign-in. A movie Jellyfin has more than once is requested by its own file (`movie_version_id`), and refused when Reclaimerr does not show which that is. `AlreadyRequested` (`mine` or `other`) when a request for the whole title is already waiting. `404` when requests are off; `400` for an item the caller cannot open or that their own Leaving soon page lists already, when the caller has no linked Reclaimerr account, when Reclaimerr refuses the sign-in (`401`), the linked account is disabled or lacks the Request permission (`403`), several accounts are linked to the user (`409`, token path) or Reclaimerr refuses the title (`400`: protected, or already requested); `502` with Reclaimerr's reason for any other failure. Reclaimerr's own words, account names and its setup go to administrators (and to everyone while **Dev Mode** is on) and to the server log; anyone else gets a fixed sentence and `code`: `removal_request_refused` or `removal_request_failed`. |
| POST | `admin/configuration` | Administrator | `{Changes:{Field:value}, Expected?:{Field:value}}` (PluginConfiguration field names, values as `GET /Plugins/{id}/Configuration` returns them) → `{values:{Field:stored}}`. Writes only these fields on top of the configuration the server holds now, through the normal configuration save and inside its critical section: a full configuration save that lands while the request waits is kept, never put back, and so is the server's own write of a field in place (maintenance toggle clear, translation refresh signal, analytics state), which takes the same lock. A field in `Expected` is the value read before editing it: when the server's value differs from it and from the new value, nothing is written and the answer is `409` `{conflicts:{Field:serverValue}}`. Only the Media Tags tab's own fields are accepted (those its section modules declare, `Shared/MediaTags/MediaTagsPageFields.cs`); any other field, API keys included, is `400` naming it, and nothing is written. Each value is checked with the normalisers the server uses for that field (`TagLayoutRules`, `TagShapeRules`, `LanguageTagDisplay`, `TagLookValidation`, `RatingSourceSettings`, `TagStyleSet`, the anchor positions): an unknown, empty or blank layout, density, position, target, preset or source (none of the server's own values has an empty "inherit"), a number outside its range (day windows and cache lifetime 1–365, order 1–99, minimum score 0–10, caps 0–10), a text over its limit (1024 characters unless the field has its own), more than 500 server-wide item looks (`TagLookItemOverrides`, also refused when an entry would be dropped or merged) or a document the normaliser would drop is `400` `{error:"Invalid value for 'Field': reason."}`; accepted values are stored in their canonical spelling and returned. The entire body, including `Changes`, `Expected` and JSON escaping, is limited to 8 MiB: a larger one is refused while it is read, before anything is checked or written (Jellyfin's exception middleware answers `500` "Error processing request."). Used by the Media Tags admin tab and by the item editor's **For everyone** (`TagLookItemOverrides` only, using the per-entry mutation below). |
| POST | `admin/settings` | Administrator | Body as `admin/configuration`, for any setting the configuration page owns: every public setting except what the server writes for itself (the analytics install credentials and report state, and the custom tag rule key; `Shared/Settings/ConfigurationPageFields.cs`). The page saves each change through it as it is made. Same lock, conflict check, side effects and limits. Media Tags fields keep their own contract; others are read by type, `null` is refused where the setting has no unset state, numbers with a range are held to it, and an invalid Seerr tag pattern is refused naming its line. The answers never carry a credential: a changed API key, token or instance list comes back as `null` in `conflicts` and as `""` in `values`. `400` for a refused setting or value (the message names the setting, never the value), `409` with `conflicts`, and nothing is written in either case. |
| GET | `tag-cache/summary` | Administrator | No body → `{enabled, idle, entries, lastModified, rebuilding, rebuildFailed}`: whether the server tag cache is on, whether it is idle (on, but not loaded because nothing reads it: no poster tag type is on for the administrator or any user, and native poster tags and the audio language sync are off), how many items it holds, its last change (Unix ms, `0` = never) whether a full build is running or a manual one is queued, and whether the last one ended without a new cache (it failed or was stopped). Counts are `0` while the cache is off or idle. Used by the Media Tags admin tab's Overview. |
| GET | `tag-cache/{userId}` | Own/admin | `ids` (comma-separated, at most 100) → the entries of those items (below), as the web client asks for the posters it shows. Without it, the whole cache: optional `since` signed 64-bit cursor and, with it, `known` (the `filterRevision` of the caller's copy), `knownStrip` (the `stripState` its guarded entries came under) and `facets=1` (facet patches, see below); optional `lean=true` (the lean stream form below) → cache envelope below; ETag/`304`. An idle cache (see `tag-cache/summary`) is loaded and caught up before the answer, which waits for that (at most 45 seconds from when the cache started coming back, shared by every request until then; past that it answers with what is there, like a cache still being built). TMDB and MDBList lookups for the titles follow the catch-up, as after a settings change, and reach the caller as a delta. |
| POST | `tag-data/{userId}` | Own/admin | Raw nonempty string array, at most 200 IDs; optional `mediaSourceId`, optional `latestEpisode=true`, optional `qualitySummary=false` (no `QualitySummary` and only the first episode's languages on Series and Season items, no languages on collections: without a server tag cache entry for a series or season they need every episode's media; the details page's audio languages send it) → `{Items:[<item>],StripRevision,Confirm}`. Named-source scores missing for a title are fetched from MDBList for at most two seconds before the response, of which at most half a second is for titles MDBList leaves out of its batch and the server looks up one by one; the fetch then finishes in the background, and the response carries the scores cached by then. An item whose scores were still being fetched carries `RatingsPending: true` (omitted otherwise): treat its rating facts as provisional and ask again soon; the web client re-asks after a minute. `RatingsRefreshAt` (Unix ms, omitted when no named source is in use or the title has no TMDB id) is when the item's named-source scores stop being current: a minute ahead while they are due, the retry time after a failed lookup (last good scores are kept meanwhile), else seven days after a found answer or three after a confirmed miss. Keep the answer no longer than that. |
| GET | `status-tags/series?ids=…` | Authenticated, user-filtered | Up to 50 series item IDs → `{id:{status,lastAired,nextAired,seasonEpisodes}}`; see below. |
| GET | `status-tags/trending` | Authenticated | `{source,movies,series}` trending ranks for Status Tags; see below. |
| GET | `item-page/{itemId}` | Authenticated, user-filtered, no API key | Optional `stats`, `audio` → `{answers,missing,languages,seriesTmdb}`: what the server already knows about an item the caller may see (404 otherwise), so that its page asks once. `answers` maps the address of a route in this reference (`/item-stats/…`, `/reviews/…`, `/awards/…`, `/mdblist-ratings/…`, `/ddd/…`, `/tmdb/…`) to the body it gives this caller; `languages` maps a media source ID, or `""` for the item, to its audio languages. No outside service is asked: `missing` lists the addresses of what the page shows and is not known here, to be asked from their own routes. `seriesTmdb` is the TMDB ID of a season's or an episode's series, else null. Never cached. |
| GET | `item-stats/{userId}/{itemId}` | Own/admin | Optional `mediaSourceId` → `{success,size,progress,totalPlaybackTicks,totalRuntimeTicks}`. |
| GET | `file-size/{userId}/{itemId}` | Own/admin | Optional `mediaSourceId` → `{success,size}`. |
| GET | `watch-progress/{userId}/{itemId}` | Own/admin | `{success,progress,totalPlaybackTicks,totalRuntimeTicks}`. |
| GET | `tag-styles` | Authenticated | Effective web override set. |
| GET | `tag-styles/catalog` | Authenticated | Shipped labels and palettes only; no administrator configuration. |
| GET | `native-poster-tags/preview/{itemId}` | Administrator | JPEG diagnostic preview; query below. |
| GET | `quality-tag-images` | Administrator | `{Labels:[{Label,Name,Slug,Category,Rank,Version,Width,Height}],MaxFileBytes,MaxWidth,MaxHeight,MinSide}`: every quality tag label with its slug, its category (`resolution`, `dynamicRange`, `videoCodec`, `audioInfo`, `source`, `specialFormat`, `edition` or `other`) and its rank in that category's stacking order (null for editions); `Version`, `Width` and `Height` are null when it has no image. `no-store`. |
| POST | `quality-tag-images/{slug}` | Administrator | Multipart form field `file`, at most 1 MB → `{Label,Slug,Version,Width,Height}`. The slug must be one the list returns (else `404`). Only PNG or WebP that decodes, at least 8 px a side, at most 1024 x 512 and 5:1, is accepted (else `400 {Error}`); it is stored re-encoded as PNG, replacing any earlier image for that tag; a re-encoded file over 1 MB is refused as well. |
| DELETE | `quality-tag-images/{slug}` | Administrator | `204`; `404` for an unknown slug. |
| GET | `quality-tag-image/{slug}` | Anonymous | Optional `v` (the version) → stored PNG with `nosniff` and a sandboxing `Content-Security-Policy`; cached for a year when `v` matches the stored version, otherwise `no-cache`; `404` when none. Anonymous because cards load it with a plain `<img>`. |
| GET | `awards-tag-images` | Administrator | As `quality-tag-images`, for the awards: `Label` is the award id (`imdbTop250`, `certifiedFresh`, `oscar`, `emmy`, `letterboxdTop250`), `Name` its name and `Category` is `awards`. |
| POST, DELETE | `awards-tag-images/{slug}` | Administrator | As `quality-tag-images/{slug}`, for an award. |
| GET | `awards-tag-image/{slug}` | Anonymous | As `quality-tag-image/{slug}`, for an award. |

`Changes.TagLookItemOverrides` also accepts `{Set:[itemLook,...], Remove:[itemId,...], Expected:{itemId:previousEntryOrNull,...}}`. Every affected id must occur once across Set/Remove and in Expected; null means no entry was present. The server checks all affected entries and merges the update into the latest list inside one configuration write lock. A target changed meanwhile causes `409` with the latest list; unrelated changes are kept. The item editor retries once after a fresh read. Editor, Rules-list remove and entry Undo send only affected entries, with at most 500 distinct affected IDs across Set and Remove. The Rules store captures this per-entry intent and its Expected stamps when the user acts, then rebases pending operations onto each save response; newly returned remote entries never become implicit removals. A canceled delta resolves locally without a PATCH only before a write starts or after a definitive rejection (a conflict, or a 4xx body naming the field); other fields in the same atomic patch still save. Network errors, 5xx responses and lost responses leave the write outcome unknown, so pending intent, including Undo, requires a successful acknowledging PATCH before the page reports saved. A validated empty mutation from an older client succeeds without writing configuration. An addition that would exceed the final-list cap of 500 without a corresponding removal is refused.

Portable import and import Undo are explicit whole-list replacements: `Changes.TagLookItemOverrides` is an array/null and `Expected.TagLookItemOverrides` is the whole list the page read. They are never converted to per-entry mutations. Replacement is bounded by the final-list cap of 500 and the 8 MiB body envelope, so replacing 500 entries with 500 disjoint entries is supported even though a mutation would affect 1,000 IDs. Edits made before the replacement is acknowledged fold into its pending value; failure preserves the whole replacement for Retry, and Keep mine / Take theirs resolves that entire list. Only after successful acknowledgement do ordinary per-entry edits use the mutation transport again.

The admin import preview and configuration patch both allow 8 MiB including JSON escaping and Expected. A 500-entry list populated with the largest valid looks (nine slots and caps, two fully populated shape looks, 64-character colour preset, maximum timestamp) measures **926,353 bytes** in an admin export and **1,846,076 bytes** in a replacement with both Changes and Expected, leaving over four times headroom. Single-entry edit/remove/Undo requests measure 1,957–3,798 bytes. User import/preset endpoints retain their 64 KiB limit.


The Tier 2 page allowlist also includes `TagScale`, `TagGap`, `TagEdgeSpacing`; `AwardsTagsEnabled`, `AwardsTagsPosition`, `AwardsTagsImdb`, `AwardsTagsCertifiedFresh`, `AwardsTagsOscar`, `AwardsTagsEmmy`, `AwardsTagsLetterboxd`, `AwardsTagsImdbList`, `AwardsTagsLetterboxdList`, `AwardsTagsRefreshHours`, `AwardsTagsOrder`, `AwardsTagImageSizes`, `AwardsTagImageArrangement`; `LogoTagsEnabled`, `LogoTagsPosition`, `LogoTagsMovieMode`, `LogoTagsSeriesMode`, `LogoTagsRegion`, `LogoTagsMaxLogos`; and `CustomTagsEnabled`, `CustomTagsPosition`, `CustomTagRules`. The list fields require a numeric id or owner/slug, cadence is 1–168 hours, logo maximum is 1–2, and an empty logo region follows the server. Custom documents must contain at most 20 complete distinct rules accepted by `CustomTagRuleSet` (valid match, bounded value and label, non-reserved label and known optional icon). Invalid patches are refused as a whole. `CustomTagRuleKey` and `CustomTagRuleSources` are never page fields and return 400. The legacy Tag Styles preset alias `custom` is accepted as `default`; blank presets are refused.

The Tier 3 Leaving soon section adds `StatusTagsLeaving`, `StatusTagsDirectPlay` and `LeavingSoonCollections` (at most 20 names of at most 200 characters, one per line or comma separated; 4096 characters). The Maintainerr source belongs to the configuration page's form (the *arr tab's Maintainerr card), not to this patch: `LeavingSoonMaintainerrUrl` (empty, or an `http(s)` address without credentials, query or fragment; 512 characters), `LeavingSoonMaintainerrApiKey` (printable ASCII without spaces; 256 characters), `LeavingSoonRefreshHours` (1–168), `LeavingSoonMaintainerrActions` and `LeavingSoonHomeRow` (switches, both on by default; each only acts with a Maintainerr URL) are saved with the configuration page (`LeavingSoonSources.NormalizeSource` checks them, and the collections list, on every full save: a value its contract refuses keeps the stored one and is logged by name), and this patch answers `400` naming any of them.


```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/tag-cache/$USER_ID"
curl -X POST "$JE_URL/tag-data/$USER_ID" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '["9285e8b54149414941494edb9e464dcd"]'
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/item-stats/$USER_ID/9285e8b54149414941494edb9e464dcd"
```

### Tag cache and batch shape

Use `tag-cache?ids=` for the items you show, and the rest of the route for full snapshots or updates since a cursor. Use `tag-data` to fetch a batch of items directly, including when cached delivery is disabled. Web cards look up their valid `data-id`/`data-itemid` before the artwork URL, so an episode borrowing its season's poster requests the episode's data. Without a valid card id, the artwork id remains a fallback.

`GET tag-cache/{userId}?ids=<id>,<id>` answers from memory:

```json
{"items":{},"ready":true,"stripRevision":"none","confirm":[],"reviewRevision":"EXAMPLE","reviewRatings":{}}
```

`items` maps the ids to their entries, in the lean form below. An id that is missing is not in the cache or not the user's to see; the answer does not say which, and `tag-data` decides. `ready` is `false` while the cache is not loaded (the first seconds after a server start) or is catching up after it was idle: the answer then says nothing about the items, so keep what you show and ask `tag-data`. `stripRevision` names the user's Spoiler Guard strip, as in `tag-data`; drop everything you hold when it changes. `confirm` lists the ids whose strip can change without it (what the user has watched, or a film entering a guarded collection), and the ids whose last change is not in their entry yet: do not show those from an earlier answer without asking again. An item that was just saved is normally answered with its new entry: the request then has the change applied first and waits up to half a second for it, except during a library scan or a rebuild. `reviewRatings` is the map described below; send `reviewRevision` back as `knownReviews` and it is left out while it is unchanged. More than 100 ids return `400`. The answer is `private, no-store`.

The whole cache, which web clients read until this release, stays available. Cache disabled returns `404` for GET and `400` for rebuild. A busy rebuild returns `409`. Response:

```json
{"version":1,"timestamp":1767441600000,"servedAt":1767441601000,"filterRevision":"EXAMPLE","filterBase":"EXAMPLEBASE","count":0,"items":{},"reviewRatings":{}}
```

A delta (`?since=1767441600000`) that removes two items:

```json
{"version":1,"timestamp":1767441700000,"servedAt":1767441701000,"filterRevision":"EXAMPLE","filterBase":"EXAMPLEBASE","removed":["0a1b2c3d4e5f60718293a4b5c6d7e8f9","9f8e7d6c5b4a39281706f5e4d3c2b1a0"],"count":0,"items":{}}
```

`items` maps Jellyfin item IDs to `TagCacheEntry` objects. `timestamp`, `servedAt`, and entry `LastUpdated` use Unix **milliseconds**; `version` identifies a cache generation. The version changes only with a full rebuild swap, a server-mode transition, or when more than 20,000 removals have accumulated since the last swap. Every other change (library updates, MDBList ratings, logos, scenes, awards, Leaving soon, Custom tag re-matches, series inheritance, air-date boundaries) raises the changed entries' `LastUpdated` and reaches clients through `?since=` as a delta, so a browser downloads only those entries. A removed item (deleted, moved into an excluded library, or swept by a reconcile) reaches a delta as its id in `removed`, an array present only when the delta removes something: delete those ids from your copy. An id that came back after its removal arrives in `items` instead, never in both. Removal stamps follow the same clock as `LastUpdated` and are kept with the on-disk snapshot, so a removal made before a server restart still reaches a client whose cursor predates it. `removed` lists ids only and is not filtered by access: a removed item has no facts left to protect. `LastUpdated` stamps strictly increase: each is the server's millisecond clock, or one past the newest stamp already issued, so two updates in the same millisecond never share a stamp and `?since=<cursor>` (which returns entries with `LastUpdated` greater than the cursor) cannot skip the later one.

A full snapshot can be read in pages: `?limit=2000` (100 to 5,000) returns the first entries in ordinal id order with `next`, the last id of the page, while more follow; ask again with `&after=<next>` until a page has no `next`. Every page carries the generation's `version`, `filterRevision` and `filterBase`; if a page's `version` or `filterRevision` differs from the first page's, start over. Then fetch one delta since the **first** page's `timestamp`: it carries every entry changed and every id removed while you paged. Under Spoiler Guard, pages are stripped like a full response and carry the same `filterRevision`; each page strips only its own entries, and the guarded part of the revision is read from which entries the user's guard covers (one pass over the user's entries and a sort of the guarded ids; nothing is stripped), so no page strips the rest of the library. Without `limit`, the whole snapshot comes in one response, as before. The server selects each page from one ordinally sorted key index shared by every page and every caller, rebuilt only when an entry is added or removed (or the snapshot is replaced), so selecting a page costs a binary search plus the entries it returns, not a sort of the remaining keys; `next` is always a key the caller can see.

Use the returned `timestamp` as the next `since` cursor, rather than an ISO timestamp or `servedAt`. `servedAt` orders stored snapshots across restarts.

Under a Spoiler Guard tag strip, a delta includes changed entries plus every guarded entry, whatever its `LastUpdated`, so watched/protection changes update their metadata. It also states `stripState`, a digest of those guarded entries exactly as sent (`s1:` and 32 hex digits). A client that applied such a delta holds every guarded entry under that digest (the ones left out, as below, it already held): it may send it back as `knownStrip` with its next delta (`?since=…&known=EXAMPLE&knownStrip=s1:…`). When `known` is the current `filterRevision` and `knownStrip` is the current digest, the guarded entries not updated since the cursor are left out, because the client already holds each of them byte for byte; changed entries still come, and `filterRevision` still covers every guarded entry. When the digest moved (an episode marked watched or unwatched), every guarded entry comes again under the new one. Send it only while you hold every guarded entry of the delta that stated it: a copy restored from storage, or one that another writer may have changed, sends none. Reconciles (`known` differs), full loads and pages always carry every guarded entry, and full loads and pages state no digest.

If `filterRevision` changes, your copy may hold entries the user can no longer see, or entries stripped under another Spoiler Guard policy, which a delta cannot correct. `filterBase` is the same fingerprint without the access part. Send the revision your copy was made under as `known` with a delta (`?since=…&known=EXAMPLE`): when it differs from the current one, the response also carries `visible`, every item ID the user can see now (sorted; it never names an item they cannot see). Its `items` then also include, freshly projected for the user's current access and whatever their `LastUpdated`, every visible entry your copy may hold differently: entries with a collection-made Custom Tag or Leaving fact; movies with a Leaving date, which can differ between users with Reclaimerr; series and seasons whose quality, languages, latest episode or status facts come from an episode the user cannot see or that has no entry, episodes whose status facts come from such a season sibling, and collections whose newest member the user cannot see or that has no entry; and every entry whose facts come from an entry the delta carries. An entry whose facts come only from items the user can see is not re-sent: if your copy was made while one of those was hidden, your copy lacks that item, which `visible` names (access to an existing item was granted). Then ask for the same delta again with `&projected=true`: its `items` include every visible entry whose facts depend on access, whatever your copy holds (every series, season, numbered episode and collection with a newest member, as well as the entries above), so a grant of existing episodes, seasons, series or collections can still be reconciled. `projected` changes only a delta that carries `visible`. When an item that had no entry gets its first one, the entries already counting it get a new `LastUpdated` with it, so whichever delta carries the item carries them too. If `filterBase` is unchanged and your copy holds every `visible` ID (after applying the delta's `items`), only access changed: delete the entries not in `visible`, apply the delta, and keep the copy under the new `filterRevision`. Otherwise (Spoiler Guard or rating-source change, a newly visible item your copy still lacks, such as a movie, or no `known`) fetch a full response and replace your copy. A restricted user's revision changes when an item they cannot see is added or removed, so this keeps such changes to one delta with an ID list, carrying little more than what changed since your cursor, rather than a full download. Successful responses support ETag revalidation with `Cache-Control: no-cache`.

A copy can also ask for facet patches: add `facets=1` to a delta that sends `known`. When `known` is the current revision, an entry whose only change since the cursor is its facets (`Ratings`, `Awards`, `Logos`, `Scenes` and `Leaving`, which MDBList, Awards, Logos, Status scene and Leaving soon refreshes republish) comes in a `facets` map instead of `items`, as `{"LastUpdated":…,"ContentStamp":…,"Ratings":…,"Awards":…,"Logos":…,"Scenes":…,"Leaving":…,"LatestEpisodeAdded":…,"EpisodeIndex":…,"LatestEpisodeAired":…,"LatestEpisodeIndex":…,"SeasonPremiere":…,"SeasonAddedSpan":…}`, and the response carries `facetFloor`. Besides the facets, a patch carries the latest-episode and Status facts as the user may see them now (they are left out when one of the episodes they come from is hidden from the user), whatever your copy's entry shows. Apply a patch only to an entry your copy holds whose `LastUpdated` equals the patch's `ContentStamp`, or is at least both `ContentStamp` and `facetFloor` and at most the patch's `LastUpdated`: replace every field the patch format names (one the patch leaves out is removed, as a whole entry would leave it out) and `LastUpdated`, and keep every other field. If any patch has no such entry in your copy, ask for the same delta again without `facets=1`. `count` counts the entries in `items` only, not the patches. Spoiler Guard entries, series and seasons whose quality comes from their episodes, and entries with a collection-made Custom Tag always come whole, as do all entries of a delta whose `known` is not current. A response without patches is the same as one without the flag.

The plugin does not compress these JSON responses itself (only `bundle.js`, the injected web shell, `index.html`, and, for a client that accepts Brotli, `script`, `js/*` and `locales/{lang}.json` are compressed by the plugin): Jellyfin's response compression encodes JSON with Brotli or gzip whenever the request's `Accept-Encoding` allows it (`Content-Encoding: br`, `Vary: Accept-Encoding`). Browsers always send it; send `Accept-Encoding: br, gzip` from scripts. A reverse proxy must pass the header through and must not strip the encoding. Measured on a 3,882-entry library (85 series, 231 seasons, 3,447 episodes, 119 movies): a full response is 14.7 MB of JSON and 1.39 MB with Brotli (1.33 MB with gzip), about 360 bytes per entry on the wire.

`reviewRatings` maps `mediaType:tmdbKey` to `{average,count}` under the **caller's** review visibility rules. It names only films and series the caller has in their own libraries, and of a season or episode of them that Jellyfin hides from the caller only the caller's own rating; administrators get every reviewed title. It is present only when both **Enable User Written Reviews** and **Show average user rating on poster cards** are enabled; otherwise it is null/omitted. It is also left out of the first answer after a start, a library change or a review of another title, season or episode, while the server finds out which items the reviewed titles are; ask `reviews/ratings` about single titles until the next answer has it.

It contains the full aggregate map even on deltas; absent keys mean no visible rated reviews.

| Cache entry field | Type |
|---|---|
| `Type`, `TmdbId`, `SeriesTmdbId`, `OfficialRating`, `SeriesId`, `LibraryId` | Nullable strings |
| `SeasonNumber`, `EpisodeNumber` | Nullable integers |
| `Genres`, `AudioLanguages`, `PartialAudioLanguages`, `SubtitleLanguages` | Nullable string arrays |
| `CommunityRating`, `CriticRating` | Nullable numbers |
| `Awards` | Optional immutable title facts: nullable `ImdbRank`, `LetterboxdRank` (1–250), booleans `CertifiedFresh`, `OscarWinner`, `EmmyWinner`, nullable `OscarYear`, `EmmyYear`; movie/series only, stripped with scores |
| `Ratings` | Optional object of nullable native-unit scores: `imdb`, `tmdb`, `rtCritic`, `rtAudience`, `metacritic`, `letterboxd`, `trakt`, `myAnimeList`, `metacriticUser`, `rogerEbert`, `mdblist`; no key or upstream data means absent |
| `LastUpdated` | Integer milliseconds |
| `DateCreated`, `PremiereDate`, `LatestEpisodeAdded` | Nullable integer milliseconds |
| `Status` | Nullable Jellyfin series status string |
| `LatestEpisodeAired` | Nullable integer milliseconds, series/season |
| `LatestEpisodeIndex`, `EpisodeIndex` | Nullable `{Season,Episode,EpisodeEnd,IsLast}`; `EpisodeEnd` is the last episode a combined file covers (S01E09-E10 gives 10) and is omitted for one episode; `IsLast` is nullable when unresolved and true when the file holds the season's last episode |
| `SeasonPremiere` | Nullable `{Season,Aired}`; newest regular season's episode 1 for a series, the season's own episode 1 for a season |
| `SeasonAddedSpan` | Nullable `{First,Last,Count,CoveredThrough}` for season episode added dates; `CoveredThrough` is the highest N with every episode 1..N in the library (null when not read) |
| `StreamData` | Nullable `{Streams,Sources,ItemName,ItemPath}` |
| `Source`, `Edition` | Nullable canonical naming labels, computed server-side before basename trimming |
| `CustomTags` | Nullable string array: the Custom tag rules the item matches (see below) |
| `Logos` | Optional array (at most two) of `{kind,name,logo}`: `kind` is `provider`, `network` or `studio`, `logo` an optional TMDB image path for the logo route below; seasons and episodes carry their series'. Present only while the administrator or at least one user has the Logos group on; removed with the genres by Spoiler Guard's tag strip |

The Logos group's per-user settings are `LogoTagsEnabled` (default false) and `LogoTagsPosition` (default `"bottom-left"`), with `logos` as a group id in `TagLayouts`, `TagGroupOrder` and `TagGroupCaps` (cap 0 shows every logo an entry carries). The administrator's `LogoTagsMovieMode` (`provider`, `studio`, `off`; default `provider`), `LogoTagsSeriesMode` (`network`, `provider`, `off`; default `network`), `LogoTagsRegion` (two letters, empty uses `DEFAULT_REGION`) and `LogoTagsMaxLogos` (1 or 2, default 1) decide what entries carry; unknown values fall back to the defaults on save. Provider mode falls back to the studio or network when no subscription service is known for the region. Providers come from TMDB watch providers, and network or studio logos from TMDB details matched by name to Jellyfin's studios; both lookups are kept by the server for a day (failures retried after an hour) in `tag-logos.json` beside the tag cache (a lookup both not refreshed for 31 days and not read by an entry build, batch lookup or native poster for 30 days, such as a title no longer in the library or another region's, is dropped with the logo images only it named; one still read keeps its last data while refreshes fail, for example without a TMDB key), warmed before full builds and the daily reconcile, for batch items within a three-second budget, and in the background for native posters built on demand. Without a TMDB key or internet access entries carry names only.

Source rating preferences are `RatingTagsSources` (ordered string array; null preserves legacy include switches, empty hides source scores), `RatingTagsMinScore` (finite 0–10, default 0), and `RatingTagsColorByScore` (boolean, default false). They are per-user preferences with public admin defaults, seeded for new users and copied by reset-all-users. Unknown source ids and duplicates are removed on save. `Ratings` is immutable shared metadata, removed with Community/Critic scores by Spoiler Guard.

`SubtitleLanguages` is the lowercase union of the languages of ordinary (not forced) subtitle tracks, one entry however many SDH tracks share it; a language with only forced tracks is not listed. Series and seasons union their episodes; collections union their members. It follows the same access filtering and Spoiler Guard tag stripping as `AudioLanguages`; clients must replace their stored cache when `filterRevision` changes. Ordinary subtitle streams are kept in `StreamData.Streams` with their hearing-impaired flag and title (for SDH); forced subtitle streams are left out. With `lean=true` (what the web client asks for), `StreamData.Streams` has no subtitle streams (read `SubtitleLanguages` and `SdhSubtitleLanguages`; a list that held only subtitles is `[]`), and its streams leave out `IsHearingImpaired`, carry `IsInterlaced` only when it is true, `Language` only on audio streams and `CodecTag` only on video streams. Everything else, `LastUpdated` included, is as in the default form, which is unchanged; the two forms have different ETags, also where their bytes agree (an empty delta).

`CustomTags` lists the ids of the administrator's Custom tag rules the item matches, in the rule order of when it was matched. Treat it as a set: the web and native renderers draw matches in the current order of the public `CustomTagRules`, so reordering rules needs no re-match. A rule id is its match type and 16 hex digits of an HMAC of the match type and lower-cased value under a server-side key (`tag:1a2b3c4d5e6f7081`, `collection:9f2c1e0b7a6d5c4e`), so it never names, or lets a client confirm a guess of, the tag or collection. Tags are the item's own plus, for seasons and episodes, their series'; collections are those holding the item or its series, read from one pass over the collections a rule names. A collection match is served only to users whose access set includes a collection that produced it (library access and parental controls, as for the entries themselves); the rule collections a user cannot access are part of the response's `filterRevision`, so a stored copy is replaced when that access changes. Tag matches are not filtered: the tags are on the item. Clients look rules up by id in the public `CustomTagRules` and skip unknown ids, so label, icon and colour edits need no cache change. A configuration save that changes the set of matching rules re-matches every entry in the background (metadata only, no media reads; the snapshot stores the rules it was matched under). Collection changes seen by the library monitor patch the affected items, their seasons and episodes. Spoiler Guard's tag strip (`SpoilerStripTags`, the user's Hide Tags choice) removes it from guarded entries with `Genres`, in `tag-cache`, the `tag-data` stubs and native posters.

`LibraryId` is the library (collection folder) holding the item in N format; seasons and episodes carry their series'. Entries use the current cache schema (see below); older snapshots are discarded and rebuilt. `DateCreated` is when the item was added to the library. `PremiereDate` is set for movies, series and episodes. `LatestEpisodeAdded` is set for series and seasons (the newest `DateCreated` among their non-virtual episodes) and for collections (the newest `DateCreated` among their members of a tagged type, which drives a collection's Just Added badge instead of its own date). It is omitted for a caller who cannot see the episode or member it came from. Null fields are omitted.

`StreamData.Streams` contains `Type`, `SourceId`, `Language`, `Codec`, `CodecTag`, `Profile`, `Height`, `Width`, `Channels`, `ChannelLayout`, `VideoRangeType`, `VideoRange` (only when the range type is unknown), `DisplayTitle`; strings/numeric fields can be null. When Spoiler Guard replaces titles or strips overviews for the item, stream titles, `ItemName`, paths, source names and the naming facts (`Source`, `Edition`) are removed, `Revision` stays, and an audio stream whose title named a commentary or audio-description track carries `Role: "secondary"`, so the main audio is chosen exactly as from the full titles. `Sources` contains `{Id,Path,Name,Source,Edition,RunTimeTicks,Is3D,Revision}` (`Revision`: 12 hex characters hashing Jellyfin's metadata for the version and its streams, covering every input a device profile condition, codec or container check can read, such as anamorphic, reference frames, rotation and Dolby Vision facts; it changes when a replaced or re-encoded file is probed again, not for display-only fields such as stream titles) (`Is3D` true when Jellyfin reports a 3D format for the version, else omitted); distinct track facts retain `SourceId` too. The browser remembers the selected merged version and filters streams, All-mode facts and source metadata together; otherwise web and native posters use the first version that has stream facts, else the first listed. These are trimmed tag data, rather than complete Jellyfin item DTOs. Directory paths are never returned; `Path` and `ItemPath` are basenames, including for Windows paths on a Unix server. The current persisted entry schema includes `Source` and `Edition`; older snapshots are discarded and rebuilt.

Batch `tag-data` ignores malformed/inaccessible IDs. Items contain `Id`, `Type`, `Genres`, `CommunityRating`, `CriticRating`, `Ratings`, `Awards`, `Logos`, `CustomTags` (collection matches filtered per caller; cache-off matches tags only), `OfficialRating`, `LibraryId`, `SeriesId`, `ProviderIds`, `Name`, basename-only `Path`, nullable `Source` and `Edition`, `SubtitleLanguages` and `SdhSubtitleLanguages` (the selected media sources), for series and seasons, and for collections that have a server tag cache entry, `AudioLanguages`, `PartialAudioLanguages`, `SubtitleLanguages` and `SdhSubtitleLanguages` of everything in them the target user can see, as a cache entry has them, trimmed `MediaStreams`, `MediaSources`, nullable `FirstEpisode`, and the nullable Unix-millisecond dates `DateCreated`, `PremiereDate` (movies, series and episodes) and `LatestEpisodeAdded` (series, seasons and collections, only with `latestEpisode=true`; it counts only episodes, or a collection's members, the target user can see and costs one query per container).

With `latestEpisode=true`, batch items also carry the applicable `Status`, `LatestEpisodeAired`, `LatestEpisodeIndex`, `SeasonPremiere`, `SeasonAddedSpan` and `EpisodeIndex` facts. Episode sibling lookups use the target user too. The shared cache conservatively omits episode-derived aggregates if any contributor is inaccessible; its server-only `StatusEpisodeIds`/`LatestEpisodeId` are excluded from serialization. A changed `filterRevision` requires replacing stored data. Schema 56 invalidates older disk and browser copies, including those that do not say which further files of a title their facts came from (somebody who may not open one of these files is told nothing of it), of a season that shows its first episode's genres where its series has some, of a collection kept as a folder without the languages of its films, of a season whose last file names an end below its own number with the finale on the wrong episode, and those without each version's total bitrate and sibling snapshots without the combined distinct quality sets, full All-mode series/season summaries, technical stream and SDH subtitle facts, Scenes, `Leaving` (including server-only collection provenance), cropped-video widths, version-scoped stream/quality/source facts, audio codec facts from the earlier AC-3/DTS-HD detector, summaries without parallel version-0 audio facts, per-track quality facts from the earlier text-based dynamic range, codec and sound detector, and language and naming facts that counted commentary/description audio, forced-only subtitles and edition or low-quality source words inside titles, per-track sound facts that bucketed channel layouts into 7.1/5.1/2.0, stored subtitle streams that included forced tracks, Atmos facts without their carrier, sound facts that read a bare DTS-HD as Master Audio, missed E-AC-3 JOC Atmos or dropped height channels (5.1.2), language and sound facts that missed commentary named in other scripts, editions without the Redux/Ultimate/Collector's/Anniversary/Uncensored/Open Matte vocabulary, naming facts that read the words of an original-language title under localised metadata as release words, video streams without Jellyfin's coarse `VideoRange` (stored only when the range type is unknown), facts from the earlier resolution buckets, aspect labels, XviD/DivX codec-tag reading and DTS-HD Master Audio spellings, season and episode scores that took the series' scores over a score of their own, series summaries whose latest-episode extras carried a version count, series/season premiere facts that waited for the UTC instant, and season added spans without episode coverage (`SeasonAddedSpan.CoveredThrough`, the highest N with every episode 1..N in the library), sound facts that let a track title contradict its stream codec or claim more channels than the track reports, Atmos carriers read from a title before the stream codec, season facts built without multi-episode ranges (a combined file's last episode, and its coverage in full builds), versions without Jellyfin's disc-structure source or 3D format (`Sources[].Is3D`), version-0 sound facts whose codec and channels came from different tracks or read XLL as DTS:X, and naming facts from the earlier source and edition vocabulary (bare WEB, BR-DISK, HD-DVD, PDTV/Raw-HD, Rogue Cut, Black and Chrome, Masters of Cinema), DOVIInvalid ranges, episode naming facts that read words of the episode's own title as release words, edition facts missed after a title-only file name (`Film.Extended.mkv`), IMAX facts read from audio or subtitle titles, structured channel layouts that contradicted the track's channel count, DTS streams reported under ffmpeg's `dca` codec name, episode indexes without a combined file's last episode (`EpisodeIndex.EpisodeEnd`), sources that let a bare `WEB` word outrank another source word, Dolby Vision titles whose named base layer was dropped, language facts that counted `mul`, `mis` or `qaa`–`qtz` as languages, series/season summaries that dropped an alternate version's video facts when the first version was unprobed, resolution facts that measured portrait frames by height, and naming facts that read daily, `1x05` or absolute episode titles as editions, let a trailing release group (`-TS`) name the source, or lacked BD, DVD5/DVD9, SDTV/TVRip, VHSRip, Hybrid, Producer's/Alternate/Assembly/International Cut and Restored, and naming facts that let a trailing release group stand as the only source (`H264-CAM`), read a known episode title after a `1x05`, daily or absolute marker as release words, treated ` - 1982 - ` as an absolute episode number, or ignored `.strm` names, and resolution facts that read 2560×1600 as 4K, plus summaries whose Latest value came from an unprobed newest episode, naming facts that dropped an edition after a known episode title, read a URL's query string as part of the name, or lacked a remote version's wrapper name, and HDRip/R5/WORKPRINT/PPV, series/season summaries without a summarised source (`Categories.source`), and version paths that kept a remote address's query string, source summaries ranked by presentation order or by each episode's first version only, interlaced 1080 recorded as 1080p, title-only Dolby Vision SDR without its base, 3D read from `3d`/`mvc` substrings or a release group, explicit edition labels shortened to a known edition, and HDTC, plus versions without a media `Revision`, interlaced SD (576i/480i) recorded as progressive, and genre-less seasons with a score of their own that did not take their series' genres, and version revisions that left out anamorphic, reference-frame, packet-length, AVC, rotation, Dolby Vision, colour, protocol, timestamp and default-audio facts, sound facts that let a track title's DTS-HD MA/HRA claim contradict the profile the stream reports, video codec facts that missed `H.264`, `VC-1` or `MPEG-2` spelled with a dot or hyphen in a title, and naming facts without the Roadshow, Despecialized and Fan Edit editions.

`StripRevision` is the server-issued revision of all effective data-affecting Spoiler Guard flags: tag stripping, rating stripping and title/overview stream sanitization, including user opt-outs and sorted guarded series/movie/collection sets. `none` means no relevant strip applies; `g2:` introduces the broader revision semantics. `Confirm` lists the ids whose strip can change without it (what the user has watched, or a film entering a guarded collection), as `confirm` does in `GET /tag-cache/{userId}?ids=`: keep no copy of them. Bootstrap `Prefetched.TagStripRevision` comes from the same policy builder. `tag-pipeline.js` owns this authority, resets it to unknown immediately on user/guard/policy changes and passes each accepted answer's own value as `extras.stripRevision`. Session and generation checks reject obsolete answers. An invalidation also releases the retired queue drain immediately, so a pending first-episode lookup cannot block fresh guard data; that retired lookup cannot render or stamp its eventual answer.

`js/core/tag-renderer-base.js` validates every group's hot and persistent fallback entry through one versioned envelope with that revision, payload and timestamp. Unknown authority is a miss without initially deleting stored data; legacy, malformed, expired or mismatched entries are discarded from both tiers. Only authoritative batch answers can write stamped entries; shared-cache and `/Items` projections cannot supply authority. Under `none`, entries may persist across loads; under a guard they are page-only because played state and collection membership may change without changing the policy digest. Empty stripped answers replace old facts and remain hits. Custom's rule fingerprint stays inside its payload. Full/delta refreshes invalidate all or affected fallback entries. Shared-cache access/filterRevision and native collection filtering remain independent requirements.

Streams use the trimmed stream fields listed above, and sources contain basename-only `Path` and `Name`.

Container `FirstEpisode` has `{Id,Type,Genres,NeedsStreamFetch:true}`; fetch that episode through `tag-data` for its streams and naming labels. For a series or season under the caller's Spoiler Guard whose tags are shown it has `NeedsStreamFetch:false` and that episode's facts itself (`Name`, `Path`, `RunTimeTicks`, `Source`, `Edition`, `MediaStreams`, `MediaSources`, `DistinctQualities`), stripped as in the cache entry of the series or season (and `null` when its tags are hidden or stripped): the episode asked for by its id has the rule of the episode, and no tags while it is unwatched. A playable item chooses its naming labels from the highest-resolution version, then source quality for ties. `mediaSourceId` limits this choice to the requested version. Explicit edition markers precede known words; file and immediate parent-folder names are examined, and `.disc` stubs take precedence for source. Source/edition labels are removed with the corresponding Spoiler Guard title/tag stripping.

`CustomTagRules` (plugin configuration, administrators) is an array of at most 20 `{Match,Value,Label,Icon}` rules: `Match` is `tag` or `collection`, `Value` the tag or collection name (matched exactly, ignoring case and repeated spaces), `Label` the chip text and its Tag Styles label (at most 24 characters), `Icon` null or a genre icon name (`theaters`, `auto_awesome`, `menu_book`, …, the outlined Material Symbols subset JE ships). Saving drops rules with an unknown match type, an empty value or label, or a label of punctuation only (such as `*`, the Tag Styles whole-group key; every Unicode scalar value is in general category P or is white space, so a supplementary-plane mark such as U+10100 counts, while symbols such as `+` or `$` do not; the configuration page applies the same test), trims and collapses whitespace, cuts labels to 24 characters, drops unknown icons and keeps the first of rules with the same match type and value. `CustomTagRuleKey` is the secret the rule ids are derived from: generated when rules are first saved, kept across saves (a posted key never replaces a stored one) and never served outside the plugin configuration. The public configuration's `CustomTagRules` carries only `{Id,Label,Icon}` per rule, in table order; administrators also get `CustomTagRuleSources` (`{Id,Match,Value}`) in the private configuration, which the web client uses for the chip tooltip's source line. `CustomTagsEnabled` (false) and `CustomTagsPosition` (`top-left`) are per-user settings with public admin defaults, like the other groups; the layout settings accept the group id `custom` (order, caps with default 3, slots).

```json
{"CustomTagRules":[{"Match":"tag","Value":"4K Remaster","Label":"Remaster","Icon":"auto_awesome"},{"Match":"collection","Value":"Criterion","Label":"Criterion","Icon":null}]}
```

```json
{"CustomTagRules":[{"Id":"tag:1a2b3c4d5e6f7081","Label":"Remaster","Icon":"auto_awesome"},{"Id":"collection:9f2c1e0b7a6d5c4e","Label":"Criterion","Icon":null}]}
```

The per-user settings document and public admin defaults also carry `LanguageTagsShowAudio` (true), `LanguageTagsShowSubtitles` (false), `LanguageTagsStyle` (`flags` or `codes`, default `flags`) and `LanguageTagsCountBadge` (`off`, `only`, `both`, default `off`). Save normalizes unknown styles and modes to their defaults. These change presentation, not the cache facts.

Personal `settings.json` additionally accepts `LanguageTagsPriority` (nullable string array) and `LanguageTagsPriorityStrict` (nullable boolean). The existing own/admin `POST user-settings/{userId}/settings.json` validates the whole priority list before any write: at most 12 posted entries, each an assigned base ISO 639-1/639-2 code. Names, regional/BCP-47 tags, unknown codes, null entries and `und`/`mul` return `400`; the previous document stays intact. Codes are trimmed, lowercased and deduplicated in first-occurrence order through the existing audio-language equivalences (`eng`/`en`, `fre`/`fra`/`fr`, Tagalog/Filipino, Norwegian variants).

`null`/missing list means the live administrator `LanguageTagsPriority` string; `[]` explicitly disables prioritization. A nonempty personal list replaces that string. Strict `null`/missing inherits the live administrator boolean independently; `true` filters and `false` retains nonprioritized languages. Empty lists never filter. New-user seeding and reset-all leave both fields null. Admin public configuration retains its string/boolean types; personal settings use the array/nullable boolean types above.

The web client serializes saves of each user settings document. It applies a priority edit at its queue turn and restores it on failure before building the next queued document, preserving unrelated edits. Priority controls ignore further edits while saving; after failure, retry from the restored policy.

For example, merge these properties into the complete user document before posting:

```json
{"LanguageTagsPriority":["ja","en","fr"],"LanguageTagsPriorityStrict":null}
```

Personal matching uses canonical base languages across all codes represented by a grouped flag, with the server's regional merging unchanged. The same policy runs before audio/subtitle chip caps and Dual/Multi counting in web, hub preview and native resolution. Effective terms, strict mode and personal canonical-matching mode participate in the native settings digest and signed image variants; settings saves invalidate the user's native snapshot. No tag-cache entry/schema or access `filterRevision` change is needed: cached languages remain policy-independent facts. Refresh other open clients to load a saved preference.

Spoiler Guard can strip metadata before return and add `Tags` on stripped stubs. Series and movie stubs have no `ProviderIds` but keep the item's `TmdbId`, so Status Tags can still show a trending rank. `mediaSourceId` selects a media version; this route does not require cached delivery enabled.

Statistics aggregate playable descendants where applicable. `size` is bytes, `progress` an integer percentage, durations Jellyfin ticks (**10,000,000 ticks per second**). `mediaSourceId` filters size, rather than watch progress.

### Status Tags trending list

`status-tags/trending` returns the server-wide trending ranks behind the Status Tags badges:

```json
{"source":"tmdb-day","movies":{"1084244":54},"series":{"2190":23}}
```

`movies` and `series` map TMDB IDs to 1-based ranks across one combined list of at most 60 movies and series. `source` is `tmdb-day` (TMDB `trending/all/day`, pages 1–3, used when a TMDB API key is configured), `seerr-week` (Seerr `discover/trending`, TMDB's weekly list, used without a key or when TMDB does not answer or returns no movies or series), or null with empty maps when neither source answers. Seerr is called with the server API key only, without per-user parental filtering; the list holds only public TMDB IDs and ranks.

Any signed-in user may call it, non-administrators included. The server shares one copy for 30 minutes (5 minutes after an empty answer); saving a changed TMDB key or Seerr connection drops it. The web client fetches it when Status Tags first render and again after 30 minutes, or after 5 minutes following an empty or failed answer. With **Enable Status Tags** or **Show Trending rank** off in the plugin configuration, it returns `source:null` with empty maps without calling upstream.

### Status Tags series schedules

`GET /JellyfinEnhanced/status-tags/series?ids=<id>,<id>` requires authentication and 1–50 comma-separated Jellyfin item-ID strings. An empty request or more than 50 IDs returns `400`. Malformed/empty GUIDs, inaccessible items, non-series and series without a positive numeric TMDB ID are omitted. Lookup uses the caller's Jellyfin access (including parental limits and blocked tags); no target-user parameter is accepted.

```json
{"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa":{"status":"Returning Series","lastAired":{"date":"2026-10-28","season":2,"episode":10,"type":"finale"},"nextAired":{"date":"2027-03-01","season":3,"episode":1},"seasonEpisodes":{"1":8,"2":10,"3":8}}}
```

Item-ID keys use lowercase N-format GUIDs. Missing status/episode facts may be null; air dates are `yyyy-MM-dd` calendar dates, interpreted in the user's local calendar by the client. `type` is TMDB's `episode_type`, read from the latest aired season when absent from `tv/{id}`. `seasonEpisodes` is TMDB's episode count per regular season (season number → count; null when TMDB lists none); Complete Season needs it on web and native posters.

The endpoint returns `{}` without upstream calls while admin `StatusTagsEnabled` is off or no TMDB key is configured. Authoritative missing upstream series are omitted. Transient upstream failures (including 429, 5xx and transport exceptions) return `{ "<itemId>": { "retry": true } }` for the affected ID. The client retains its prior facts and retries after five minutes while a current card remains visible. Responses containing retry markers use `Cache-Control: private, no-store`; other responses use `Cache-Control: private, max-age=600`. TMDB responses are shared in `TmdbResponseCache` for six hours; credential changes use a separate cache key. At most four upstream lookups run concurrently, with 35 starts per ten-second window. The web client requests visible series and parent series of visible season/episode cards in batches of 50, caches answers for one hour, retries failures after five minutes, and drops stale card/user answers.

### Leaving soon and direct-play status badges

`LeavingSoonService` reads the administrator's source on the server only: `GET {LeavingSoonMaintainerrUrl}/api/collections`, then, for each active collection with a numeric `id`, `GET {LeavingSoonMaintainerrUrl}/api/collections/media/{id}/content/{page}?size=500` from page 1 until `page × 500` reaches the answer's `totalSize` or a page has no `items`, at most 40 pages (every request: header `X-Api-Key` when `LeavingSoonMaintainerrApiKey` is set, 30-second timeout, answers up to 16 MiB, the same address guard as the *arr URLs, through the named client `JellyfinEnhanced.Maintainerr`, which never follows a redirect: a 3xx answer is a failed refresh that keeps the previous answer, logged once per destination host, so the key never reaches another origin or an unchecked address) and/or the existing collections named in `LeavingSoonCollections`. The list embeds only a few members per collection, so a collection's members are the embedded ones and the paged ones together (Maintainerr leaves a row out of a page when it cannot read that row's metadata, so a short page is not the last). A first page answered with 404, or with JSON that is not an object with an `items` array, means a source without the paged route, and that collection keeps its embedded members; any other failed page, and a later page that is not an object with an `items` array, is a failed refresh that keeps the previous answer. A Maintainerr member's delete time is `addDate + deleteAfterDays` days (Unix ms UTC), and an answer with one more than ten years from now is refused as a failure (`a delete date is out of range`) that keeps the previous answer; renderers read a stored time no date type can hold as undated; inactive collections are skipped, and a member without a date (or the collection fallback) leaves undated. An empty list, or only inactive or empty collections, is a real empty answer; entries that are not collections and members without a usable id are skipped, but an answer with entries and no collection, or with members and none usable, is a failure that keeps the previous answer. Members match by `mediaServerId` (a Jellyfin item id) or, for a Plex-backed Maintainerr's movies and shows, by TMDB id. The answer is kept in `leaving-soon.json` next to the plugin configuration with a digest of the source, never the URL or key. **Refresh Leaving Soon Tags** (`JellyfinEnhancedRefreshLeavingSoonTags`) runs hourly and only acts once `LeavingSoonRefreshHours` (default 6) has passed, and not at all while nothing uses the facts (neither `StatusTagsLeaving` nor any user's `StatusTagsLeaving` is on, and, with a Maintainerr URL, neither `LeavingSoonHomeRow` nor `LeavingSoonMaintainerrActions`); a failed request keeps the previous answer and retries after 15 minutes, doubling up to the interval; a source change refreshes at once in the background, and `POST admin/leaving-soon/refresh` forces one. Changed facts are published as `Leaving` (`{DeleteAt}`, Unix ms or null) on the cache entries of the items, their seasons and episodes (the earliest of the item's, its season's and its series'), through the normal generation/cursor boundary (the snapshot records which answer the cache last received, so an answer saved but not published, because the publish was cancelled or the server stopped, is published by the next run even when nothing is due or the answer is unchanged; the tag cache saves a publish on its normal debounce, so every cache load from disk re-applies the snapshot and an older cache file left by a crash or a failed save never shows facts the snapshot has replaced); `/tag-data` items carry the same `Leaving`, and served entries drop it while no source is set. A fact that only the leaving collections produced keeps those collections' ids on the server entry and is served (in `tag-cache`, `tag-data` and native posters) only to users whose access set includes one of them, like collection-matched `CustomTags`; the leaving collections a user cannot access are part of the response's `filterRevision`, and the ids themselves never reach clients. Maintainerr's facts name no Jellyfin collection, so they are served to anyone who can see the item. Reclaimerr goes by files, so a movie on its list has the fact that `leaving-soon/list` has for the user: the versions they can open decide the day, and when none of those leaves there is no fact, not even one from a leaving collection. Where that differs from what the entry holds, it is part of `filterRevision`. Card reads never contact Maintainerr. Public configuration has `StatusTagsLeaving`, `StatusTagsDirectPlay` (the starting family switches) and `LeavingSoonAvailable` (whether a source is set), never the source itself.

The direct-play warning is computed in the browser (`js/tags/tag-direct-play.js`) with Jellyfin's `POST /Items/{id}/PlaybackInfo` (`UserId`, the `DeviceProfile` jellyfin-web 12.1 would send: its `browserDeviceProfile` ported, because the bundle exposes no handle and the session capabilities the web client registers (`/Sessions`) carry no profile, with the app host's options for a video and its width/codec settings, or `window.NativeShell.AppHost.getDeviceProfile(builder)` in an app shell; `MaxStreamingBitrate` from the user's saved quality for the network, `maxbitrate-Video-{IsInNetwork}`, or the profile ceiling while automatic detection has measured nothing; `tests/fixtures/direct-play-web-12.1-chromium.json` holds the real client's profile captured in Chromium, `EnableDirectPlay`/`EnableDirectStream`/`EnableTranscoding`, `AutoOpenLiveStream:false`, `IsPlayback:false`; the profile is built again, with a new hash, when the signed-in user or any local setting its build read changes, compared at most once per task; a native shell's late answer applies only while its build's generation is current, which a user change or a changed setting ends at once, and the user and setting values that build read still hold, otherwise it is ignored and the profile built again); items Jellyfin's `PlaybackInfo` would refresh with a remote probe are not looked up (it does so when the item's path ends in `.strm`, probed before or not, and when a video's first media source lists no video stream): a `.strm` file name in the cache entry's `StreamData.ItemPath` or a `StreamData.Sources[].Path` (the `/tag-data` item's `Path` or `MediaSources[].Path`), or a stream list whose first source (matched by `SourceId` when streams carry one) has no `Video` stream; items with no stream list are looked up. An item with several versions is asked about the one the user picked on its details page (`MediaSourceId` in the query and body, when it is one of the item's versions), and answers are kept per item and version; the media source with that id, else the first media source, has its `SupportsDirectPlay`, `SupportsDirectStream` and `TranscodeReasons` (or the `TranscodeReasons` query of its `TranscodingUrl`) decide the badge. Requests are sent with `fetch` and the headers `ApiClient` sends (`ApiClient.ajax` takes no abort signal and sets no timeout on a POST): its own `Authorization` from `setRequestHeaders`, `MediaBrowser Client="…", Device="…", DeviceId="…", Version="…", Token="…"` (composed from its accessors where it has no such method), so the server attributes each lookup to this browser's session and device, each with a 15-second deadline covering the answer's body: past it the request is aborted, its slot frees at once, an answer arriving later is ignored, and the item counts as a failed lookup (asked again after ten minutes). At most two requests are on the network at once; a reset (renderer teardown, user switch) drops their answers but not their slots, which free when they settle or reach their deadline. Answers are stored in the browser's tag cache store (IndexedDB database version 3, store `directPlay`, keyed `scope|profileHash|itemId`, the hash covering the profile and the bitrate, at most 2,000 per scope) for a day. No plugin endpoint is involved and native posters never draw it.

### Style and native-preview contracts

Read effective web styles or the shipped style catalog. As an administrator, use native preview to inspect how tags render on an item's artwork.

`tag-styles` (any signed-in user) returns every chip's effective colours, already resolved field by field (label override, then group override, then the preset palette). Optional `preset` query: the caller's own preset, honoured only while **Let users pick their own preset** is on; otherwise the admin's preset applies.

```json
{"v":2,"preset":"glass",
 "quality":{"*":{"background":"rgba(255, 255, 255, 0.161)","border":"rgba(255, 255, 255, 0.349)","color":"rgba(255, 255, 255, 1)"},"4K":{…}},
 "age":[{"ratings":["PG-13","TV-14"],"background":"…","border":"…","color":"…"}],
 "ageDefault":{…},
 "rating":{"community":{…},"critic":{…},"userReview":{…}},
 "genre":{"*":{…},"horror":{…},"science fiction":{…}},
 "status":{"added":{…},"newMovie":{…},"newSeries":{…},"newEpisode":{…},"trending":{…}},
 "language":{"background":null,"border":"…","color":null},
 "logos":{"provider":{…},"company":{…},"text":{…}},
 "custom":{"*":{…},"Remaster":{…}}}
```

Colour objects have `background`, `border`, `color` (null keeps the built-in colour). `quality` and the status/rating maps list only chips with a non-default colour; `*` covers quality labels outside the catalog and `ageDefault` age ratings outside the colour sheet. `age` lists each age board with every rating it covers. `custom` has `*` (every Custom chip) and each Custom label with a colour of its own; `genre` likewise has `*` (every genre chip: the preset and group colours) and each genre label with a colour of its own, which the web matches on the chip's `data-je-genre` (only these entries colour the genre's `.genre-text` name too; `*` leaves the names as they were). Before genres had their own labels `genre` was a single colour object; the web still reads one as `*`. With Tag Styles off, a native-only target, or the default preset and no overrides, every map is empty and the single objects are null. Missing configuration returns `503`.

`TagStyleOverrides` stores a version 2 document, `""` when nothing is overridden:

```json
{"v":2,"preset":"glass",
 "groups":{"quality":{"background":"rgba(30, 136, 229, 1)","text":"rgba(255, 255, 255, 1)"}},
 "labels":{"quality:HEVC":{"background":"rgba(239, 108, 0, 1)"},"ageRating:9":{"border":"rgba(0, 0, 0, 0)"},"status:trending":{"text":"…"}}}
```

Groups are `quality`, `ageRating`, `rating`, `genre`, `status`, `language`, `awards`, `logos`, `custom`. Custom labels use `custom:<label>` (up to 24 characters; punctuation-only labels are reserved). Logos labels are `logos:provider|company|text`. Awards labels are `awards:imdbTop250|certifiedFresh|oscar|emmy|letterboxdTop250`. Labels are `group:label`: quality catalog labels, age board ids from the catalog, `rating:community|critic|userReview`, `genre:<genre>`, `status:added|newMovie|newSeries|newEpisode|trending|new_season|season_premiere|season_finale|series_finale|binge_ready|complete_season|airing_today|airs_date|returns_date|coming_soon|returning|ended|cancelled` and `language:flag|code|subtitles|countBadge|dual|multi` plus lowercase ISO language-code labels (including regional codes). Genre labels are the canonical English genres of `js/tags/genre-icons.json`, one per icon (`genre:action`, `genre:horror`, `genre:science fiction`, `genre:tv movie`, `genre:game-show`, `genre:reality-tv`, …, 25 in all), plus `genre:other` for genres outside the table; every spelling and translation of a genre in the table (`Sci-Fi`, `Comédie`, `Ужасы`) takes its canonical genre's label, on the web (`data-je-genre`) and on native posters alike. `scripts/generate_genre_labels.py` writes the web table from that file (`--check` verifies it); native code reads the file itself. The single `genre:genre` label of documents saved before is read as the genre group's colours (over any stored group colours, which is what every genre chip drew) and is not written again. Fields are `background`, `border`, `text`; language chips take all three fields; only flag images use just the border ring. Chip-code/dual/multi labels override the chip-kind label, then the language group and preset. `TagStylePreset` is the authoritative preset; the document's own `preset` mirrors it. Saving validates the document, whichever version it is (leaving out `v` does not skip the checks): unknown keys, groups, labels or fields, the reserved keys `__proto__`, `constructor` and `prototype`, anything that is not a colour, more than 400 labels or more than 40 KB keep the current styles (logged as a warning); valid documents are stored normalised to `rgba()`, keys in ordinal order and fields as `background`, `border`, `text` (the Media Tags tab's editor writes that order, so a save comes back unchanged). The fixed-label regression checks that every catalog label, including the language-code labels and all 26 genres, with every colour field at its longest normalised value still fits the 40 KB cap. A version 1 document (`{quality:{label:{background,border,color}},age:{boardId:…},rating:{community|critic:…},genre:…}`, from before the editor redesign) is still read: each stored label becomes the colours it drew (the stored field, else the built-in colour; rating chips get no border) under the `default` preset, whatever `TagStylePreset` says (its `genre` colour becomes the genre group's), and it is converted to version 2 on the next save.

Catalog (administrator) has `quality:[{label,background,color}]`, `age:[{id,background,border,color,ratings,sample}]`, `presets` (ids in editor order), `groups` (`{group:[{key,name}]}`), `genreIcons` (`{genreLabel: glyph}`, the icon each genre label's tile shows; `other` has the default `theaters`) and `palettes` (`{preset:{"group:label":{background,border,color}}}`, every colour concrete: the preset's colour where it sets one, else the built-in colour; for `poster`, the colours an example red poster gives every tag but flags) and `poster` (`{worstContrast, example:{background,border,color}}`: the lowest text contrast the Poster preset's normalisation can produce over any artwork, and the example colours). It provides shipped defaults and palettes, rather than a user's effective styles. Under `poster`, `GET tag-styles` returns `preset: "poster"` with only the group and tag colours the administrator set; the web takes everything else from each card's artwork.

Native preview accepts a Jellyfin item GUID, optional target `userId` (missing/empty uses caller), `width=360`, optional `height`, nullable boolean `topRightOffset`, and `imageType` (`Primary`, the default, or `Thumb`: the item's own Thumb, tagged as native apps get it). Dimensions clamp to `32..2048` pixels.

A credential without an existing caller must supply a real target user. Target access/parental policy applies; a missing user/item/artwork returns `404`.

Unsupported type, another `imageType` or nonlocal artwork returns `400`. Supported types are Movie, Series, Season, Episode, BoxSet, Video.

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/native-poster-tags/preview/9285e8b54149414941494edb9e464dcd?userId=$USER_ID&width=360" \
  --output poster-preview.jpg
```

Success is JPEG, `no-store`; rendering failure returns `500`.

Preview bypasses both delivery switches: the master and per-user nullable `UseNativePosterTags` (default null). Null/true means personal delivery on when allowed by the administrator; false opts out.

Preview may fall back to original bytes when no tags render. Artwork stays original/unblurred while tag data may be spoiler-stripped.

Native delivery and preview resolve Status with the web's shared vocabulary/threshold table and per-user family switches. Native trending uses the web's source policy and lifetimes (`StatusTagsTrendingService.GetNativeAsync`): TMDB daily ranks through `TmdbResponseCache`, else Seerr weekly ranks, kept 30 minutes (5 after an empty answer); with neither source popularity is omitted. Image composition reads fresh snapshots only; cold/stale snapshots omit remote-dependent badges and signal one background refresh. A hosted worker also refreshes trending and known series once a minute through the shared TMDB response cache. Series snapshots reuse `StatusTagsSeriesService`, its six-hour response cache and five-minute empty/failure retry suppression; at most 512 series are retained. Parent aggregates use the target user's access and Spoiler Guard strip.

Personal-only `NativePosterDateLocale` (registered BCP 47 culture, ≤35 characters) and `NativePosterTimeZone` (resolvable IANA zone, ≤64 characters) are nullable strings recording the date context from an explicit personal web save with Status enabled. Assignment, POST and document load trim and canonicalize base locale and timezone values; bounded BCP 47 Unicode extensions (`-u-`, unique attributes/keys, 2–8 character subtags) are preserved as sent by the browser. Native formatting uses the registered base language/script/region, ignoring Unicode calendar/numbering/collation overrides; oversized, malformed or unknown values become null before persistence/logging. Recognized Windows zone IDs within the same bound are converted to IANA IDs. No background save occurs and new-user/reset defaults leave them null. Native background trending pagination uses the hosted worker lifetime token for page waits and before requesting another page; shutdown never publishes its cancelled refresh. An existing shared TMDB HTTP request may finish for other callers. Native rendering validates culture/timezone ids, falling back to the JE display language/English and server timezone; short month/day dates use deduplicated, generated `Intl` data for all shipped languages and named regional variants, including Persian calendar/digits. Missing variants walk their culture parents, preserving a regional/script ancestor before the language or English fallback. Web cards continue to use their current browser context.

Native delivery resolves `PosterTagSettings.ForItem` before composing each poster: the personal lock on the item, then the personal lock on its series, then the server-wide look for the item, then the server-wide look for its series, then the first enabled tag look rule whose conditions hold, then the user’s default. Rules read `PosterTagLookFacts`: the owner's type, `LibraryId`, `Genres` and `OfficialRating` from its tag cache entry (the facts web cards match on), or from the library item with series fallbacks when the cache has no entry; the stamper and the image filter read the same facts, so a minted token verifies. A rule's look is its layout, density and slots; caps, size and gap stay the user's. A series look with `Scope = "item"` applies only to that series poster. Native Bands follows the resolved item’s Bands profile, priority order, caps and Full/Compact density; its gradient strips fit at most two rows each and count omitted chips as `+N`. Caption/Summary/Minimal fall back to the saved Corners positions while preserving the item’s hidden groups and limits, size, gap and edge spacing. Shape overrides remain web-only (an image request has no card shape). The administrator preview route reports where the look came from in `X-JE-Poster-Tags-Look` (`lock`, `item-look`, `rule:N` with the rule's place in the list, or `default`). Settings digests include active slots/layout/density, status switches/windows and date context. While Status is shown, a five-minute UTC bucket also enters the signed token digest (including weak/cache-off tokens), with `public,max-age=<remaining bucket seconds>` instead of immutable responses on 200/HEAD and 304. Freshness is floored to whole seconds; sub-second/expired buckets use `no-store`. Token verification and rendering share a captured instant, and completion across a bucket boundary retains original artwork uncached. Expired tokens fall back to original artwork with `no-store`; clients must refresh metadata. Composite keys additionally include live rank/schedule and filtered parent data; tile keys include the rendered status text and effective family colours. Existing spoiler/no-store policies take precedence. No persisted tag-cache field or schema changes.

Diagnostic headers use the prefix `X-JE-Poster-Tags-`: `Status`, `Artwork` (`original`), `Master-Enabled`, `User-Enabled`, `Any-Group`, `Settings-Digest`, `Spoiler-Stripped`.

### Audio tags, awards, MDBList, and content warnings

Use these routes to look up language tag names, awards, external ratings, AniList reviews, and DoesTheDogDie content warnings. The account-status route lets administrators check MDBList limits.

| Setting | Default | What it does |
|---|---|---|
| **Enable Audio Language Tags Sync** | `false` | `AudioLanguageTagSyncEnabled`; gates audio tag-name lookup. |
| **Tag Prefix** | `"JE Language: "` | `AudioLanguageTagPrefix`; prefixes language tag names. |
| **Show Awards Banner** | `false` | `ShowAwards`; enables Wikidata lookup, without a TMDB key requirement. |
| **Enable MDBList Ratings** | `false` | `MdblistRatingsEnabled`; gates MDBList title responses. |
| **MDBList API Key** | `""` | `MdblistApiKey`; enables upstream lookups. |
| **Show Content Warnings** | `false` | `DoesTheDogDieEnabled`; also needs a nonblank `DoesTheDogDieApiKey`. |
| **Show AniList Reviews** | `false` | `ShowAnilistReviews`; gates the AniList reviews route. |
| **Enable Review Translation** | `false` | `ReviewTranslationEnabled`; the translate routes also need a nonblank `ReviewTranslationUrl`. `ReviewTranslationApiKey` is optional and never returned to clients. |

| Method | Path | Access | Contract |
|---|---|---|---|
| GET | `audio-language-tags` | Authenticated | Query `codes` → `{code:{baseTag,variantTag}}`; disabled returns `{}`. |
| GET | `awards/{mediaType}/{tmdbId}` | Authenticated, parental policy | `movie`, `tv`, or `person` → awards object. A caller with a parental limit gets `403` for a person TMDB marks as from adult films, and for one neither TMDB nor Seerr answers about, as for that person's Seerr page. |
| GET | `mdblist-ratings/{mediaType}/{tmdbId}` | Authenticated, parental policy | `movie` or `tv` → MDBList object. |
| GET | `mdblist-ratings/account-status` | Administrator | Optional key to check instead of the saved one, in the `X-Arr-ApiKey` header (preferred, stays out of logs) or the query `apiKey` → live account status. |
| GET | `ddd/{mediaType}/{tmdbId}` | Authenticated, parental policy | `movie` or `tv` → DoesTheDogDie object. |
| GET | `ddd/topics` | Authenticated | Topic catalogue for the trigger picker. |
| GET | `ddd/usage` | Administrator | Optional query `refresh=true` (spends one DoesTheDogDie request to refresh the numbers) → `{RemainingMonth,LimitMonth,PausedUntilUnixMs}` from the last response headers; `RemainingMonth` is null until a request has been made since the server started, the API key changed or the month (UTC) began. The refresh is also sent when lookups have stopped near the end of the allowance. `503` without an API key, `502` when DoesTheDogDie cannot be reached. |
| GET | `anilist/reviews` | Authenticated, parental policy | Query `anilistId` (positive AniList anime id) → `{SiteUrl, Reviews:[{Author,Summary,Content,Score,Rating,RatingAmount,CreatedAt,Url}]}` (PascalCase), the ten highest-rated AniList reviews, cached 12 hours (2 hours when none); empty and `no-store` while Spoiler Guard hides the title's reviews (a movie's until it was watched). `503` when disabled, `400` for a bad id, `502` when AniList fails. |
| GET | `translate/languages` | Authenticated | `{languages:[...]}`, the target languages the configured LibreTranslate offers for English. |
| POST | `translate` | Authenticated | Body `{text,target}` (English text of 1 to 20000 characters, language code) → `{text}`, translated live and cached in memory for an hour. A LibreTranslate rate limit returns 429 `{code:"translation_rate_limited"}`, plus `retryAfterSeconds` and a `Retry-After` header when LibreTranslate gave a wait; a LibreTranslate 403 returns 502 `{code:"translation_refused"}`. |

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/audio-language-tags?codes=en-US,zxx"
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/awards/movie/603"
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/mdblist-ratings/movie/603"
```

Audio tags examines the first 50 nonempty comma-separated codes; skips duplicates and codes over 16 characters. `variantTag` is nullable. A blank configured prefix falls back to `JE Language: `.

Awards/MDBList reject unsupported media types or non-digit IDs with `400`. Despite the error text saying “positive integer,” the controller checks digit-only strings and does not explicitly reject zero. Disabled features return `503`, lookup exceptions `500`.

**Parental policy:** a caller with a parental limit gets `403` with `code:"parental_block"` for a title above it, unless the title is in a library they can open. AniList gives no age rating, so its reviews are answered only for titles in such a library.

Awards object: `{Found,Wins,Nominations,Awards,Confirmed,FetchedAtUnixMs}`. Each award has `{Name,Result,Year,Recipients,Works}`; `Result` is `Won`/`Nominated`, `Year` nullable. Title lookups populate recipients; person lookups populate works.

MDBList object: `{Found,Ratings,Confirmed,FetchedAtUnixMs,Ids}`. Each rating has `{Source,Value,Score,Votes,Url,Fresh}`; values other than source can be null.

`Value` is source-native, `Score` MDBList's scaled score, `Fresh` its optional critic flag (`1` Fresh, `0` Rotten). `Ids` maps provider names to string IDs.

`Found:false,Confirmed:true` is a confirmed miss. `Confirmed:false` is an unavailable/unconfirmed placeholder and should be retried, rather than treated as a definitive miss.

A missing MDBList key can return such a successful placeholder; a fresh cached result can still be returned. Confirmed awards/ratings get 30-minute private browser caching; unconfirmed placeholders do not.

DoesTheDogDie object: `{Found,ItemId,Name,Topics,Confirmed,FetchedAtUnixMs}`. Each topic has `{Id,Name,Yes,No}`, where `Yes` and `No` are vote counts; only topics with at least one vote are included. `ItemId` builds the title link `https://www.doesthedogdie.com/media/{ItemId}`. Cached found results last 30 days; an older one that has warnings to show (to a caller with picked triggers: at least three votes on one of them) is returned at once and refreshed in the background. Confirmed misses last 14 days. A result the **Fetch Content Warnings from DoesTheDogDie** task looked up has `LookedUpAhead:true` (left out otherwise) and lasts one day: opened later, it is handled like one older than 30 days. Failed lookups return `Confirmed:false` and are retried after an hour. A failed refresh of a found title keeps returning the result on record. Each account can start 50 lookups in seven days (the topic list counts as one); past that, a title not on record returns `{Found:false,Confirmed:false}`. Movie and show matches are separated by media type, because one TMDB ID can exist as both.

`ddd/topics` returns `{Topics:[{Id,Name,Category,Group}],FetchedAtUnixMs}`, refreshed about monthly. If the catalogue cannot be fetched and none is cached it returns `502`. Both `ddd` routes return `503` when the feature or key is missing and `400` for an unsupported media type or non-digit ID. The upstream key never reaches the client.

Account status force-refreshes and returns `{Plan,IsSupporter,RateLimit,RateLimitRemaining,RateLimitResetUnixSeconds,FetchedAtUnixMs}`. Without a supplied/saved key it returns `503`; unavailable account status `502`. Reset time is Unix **seconds**, fetch time Unix **milliseconds**.

## Client Bootstrap & Config

The injected web client uses these endpoints to load resources and its initial state. Custom clients can use the same data endpoints. See [project structure](project-structure.md) for the loading sequence.

| Method | Path | Access | Response |
|---|---|---|---|
| GET | `script` | Anonymous | Initial loader `js/plugin.js`, JavaScript. |
| GET | `js/{**path}` | Anonymous | Embedded JS tree resource; MIME follows JS/CSS/JSON/HTML extension. |
| GET | `Configuration/jeAdmin.css` | Anonymous | Admin stylesheet (page styles plus every `Configuration/admin/*.css`), `text/css`. |
| GET | `Configuration/jeAdmin.js` | Anonymous | Settings engine followed by every `Configuration/admin/*.js` section file, JavaScript. |
| GET | `version` | Anonymous | Unquoted version text. |
| GET | `cache-key` | Anonymous | Unquoted `?v=` value of the running build (version and DLL timestamp), `no-store`. The configuration page uses it for its immutable assets. |
| GET | `public-config` | Anonymous | Curated public configuration. Without a sign-in: the maintenance notice, the login image setting, and the switches that say which of JE's code the pages start with, nothing else. The Seerr addresses go only to administrators and to signed-in users who are not shut out of Seerr. |
| GET | `private-config` | Authenticated | Selected private configuration for admins; `{}` for other users. |
| GET | `bootstrap` | Caller, no API key | Initial state described below, `no-store`. |
| GET | `live` | Caller, parseable claim | One line of text, `build,configuration,user`: it differs from an earlier answer when the plugin was updated, the configuration was saved or this user's own data changed. It never says what. Every signed-in answer of the plugin has it in the header `X-JE-Live`, too. |
| GET | `bundle.js` | Anonymous | Concatenated component JavaScript. Optional `g=<group>,<group>` serves only those component groups; without `g`, every component module. |
| GET | `bundle.js.map` | Anonymous | Component source map, JSON. Takes the same optional `g`. |
| GET | `host-compat` | Administrator | Build/host diagnostic object. |
| GET | `locales` | Authenticated | Sorted locale-code string array, excluding base `en`; one-day response-cache duration. |
| GET | `locales/{lang}.json` | Anonymous | Embedded translation JSON; regional code falls back to base language. |
| GET | `cdn/{source}/{**path}` | Anonymous | Allowlisted mirrored asset bytes; ETag/`304`. |
| GET | `fonts/{name}` | Anonymous | Allowlisted bundled WOFF2; `font/woff2`. |

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/bootstrap"
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/host-compat"
curl "$JE_URL/locales/de-DE.json"
```

### Bootstrap payload

Use `bootstrap` to load your initial configuration, user documents, and available prefetched data in one response.

| Field | Shape |
|---|---|
| `Version`, `UserId` | Version string and caller's N-format ID. |
| `PublicConfig` | Same field set as `public-config`, authenticated context. |
| `PrivateConfig` | Curated admin object below; null/omitted for viewers. |
| `ActiveStreamsAllowed` | Whether the caller may read `active-streams/sessions`. |
| `HasCustomTabs`, `HasPluginPages` | Whether a plugin with that exact name is loaded. |
| `UserSettings` | `{Settings,Shortcuts,Bookmark,Elsewhere,HiddenContent}` typed documents. |
| `ComponentScripts` | Ordered component-script path array, nullable on manifest failure. |
| `ComponentGroups` | The `groups` array of `js/component-groups.json` (`{id,after,modules}` per group: the notes are left out, and `after` only where the file has one), null when the file is missing or invalid; the client then loads every component module together. See [Component groups](project-structure.md#component-groups). |
| `Prefetched` | `{SpoilerBlurSeries,SeerrUserStatus,SeerrStatus,ActiveStreamSessions,TagStripRevision}`; standalone response shapes or null. `TagStripRevision` is the `StripRevision` a `tag-data` answer would carry, null when the Spoiler Guard state cannot be read. |

A missing, unparseable or empty user claim returns `403`; a server API key has an empty one. There is no target-user parameter or account-existence check. Missing configuration returns `503`.

Individual document loading failures can yield null rather than failing bootstrap; the client treats a null Hidden Content or shortcuts document as not loaded. The first settings load can seed saved defaults as on its standalone GET; Hidden Content without a stored list answers the administrator defaults without storing them.

Prefetch values depend on feature/access/cache gates. Spoiler state is included only when enabled and readable without recovery; Seerr values are included only when existing caches avoid an upstream lookup; stream sessions require allowed access. Null means use the standalone endpoint when needed.

With the server tag cache on, `bootstrap` also starts computing, in the background, the caller's tag-cache access set (the items their library access and parental controls allow) and its fingerprint, when the caller has read their own whole `tag-cache` (without `ids`) since the server started (and again since `bootstrap` last did this for them) and their set has expired or lacks that fingerprint. The page's first `tag-cache` request then finds them ready, or waits for that computation instead of starting its own. The response neither waits for it nor carries anything from it. Requests of one user that need the set at the same moment, holding the same access settings of that user, share one computation. Sets last a minute and are dropped when the library changes, or when a user changes and Jellyfin reports it. A set is only used with a saved version of the user whose settings match the one it was computed from: every user column except the activity and sign-in ones Jellyfin writes on its own (last activity, last login, failed sign-in count) and the password. After a save that changes any of them, including a policy change Jellyfin did not report, the user's next request computes a new set.

### Public and private configuration

Use these endpoints to read selected configuration values. The public payload is curated; private configuration provides selected administrator link settings and diagnostics.

Neither configuration endpoint exposes provider API keys. `TmdbEnabled` and `MdblistEnabled` report whether keys are configured. A read without a sign-in has none of these values, nor any other of the list below. Signed-in people get `JellyseerrBaseUrl` and `JellyseerrUrlMappings`, and get both empty when they are shut out of Seerr; administrators always get them.

`MaintenanceModeEnabled`, `MaintenanceModeMessage`, `MaintenanceModeEndsAt` reflect banner/runtime state, including scheduled windows; the end can be null for open-ended maintenance. Public `MaintenanceModeAffectedUsers` is only `all`/`selected`, rather than the underlying user IDs. Missing configuration returns `503`.

??? note "Public payload field types"

    Values reflect the current server configuration rather than fixed API defaults. The complete returned field set is grouped by JSON value type below. Nullable values may be absent on the wire.

    | Fields | JSON type |
    |---|---|
    | `TmdbEnabled`, `EnableCustomSplashScreen`, `ElsewhereEnabled`, `ElsewhereSeasonProviders`, `ElsewhereUseSeerrRegion`, `AutoPauseEnabled`, `AutoResumeEnabled`, `AutoPipEnabled`, `AutoSkipIntro` | Boolean |
    | `AutoSkipOutro`, `AutoSkipRecap`, `AutoSkipPreview`, `AutoSkipCommercial`, `LongPress2xEnabled`, `SubtitleSyncButtonEnabled`, `PipButtonEnabled`, `JumpBackButtonEnabled`, `RandomButtonEnabled`, `RandomIncludeMovies`, `RandomIncludeShows`, `RandomUnwatchedOnly`, `RandomScopeCurrentContainer`, `ShowWatchProgress` | Boolean |
    | `ShowFileSizes`, `ShowItemBitrate`, `RemoveContinueWatchingEnabled`, `ShowAudioLanguages`, `ShowReviews`, `ShowUserReviews`, `ShowAnilistReviews`, `ReviewsExpandedByDefault`, `ReviewTranslationEnabled`, `ReviewTranslationServer`, `HideReviewsFromHiddenUsers`, `HideReviewsFromDisabledUsers` | Boolean |
    | `ShowAwards`, `DoesTheDogDieEnabled`, `MdblistEnabled`, `MdblistRatingsEnabled`, `MdblistRatingsShowOnItemDetails`, `MdblistRatingsShowPercentSymbol`, `MdblistRatingsScaleOnPosters`, `ShowReleaseDates`, `ShowUserRatingOnPosters`, `ShowUserRatingDash` | Boolean |
    | `PauseScreenEnabled`, `ShowPlaybackRatingBadge`, `NativePosterTagsEnabled`, `TagStyleWebActive`, `QualityTagsEnabled`, `ShowResolutionTag`, `ShowSourceTag`, `ShowEditionTag`, `ShowRuntimeTag`, `ShowVersionsTag`, `ShowBitrateTag`, `ShowAspectRatioTag`, `ShowFrameRateTag`, `ShowLowQualitySourceTag`, `ShowDynamicRangeTag` | Boolean |
    | `ShowSpecialFormatTag`, `ShowVideoCodecTag`, `ShowAudioInfoTag`, `GenreTagsEnabled`, `LanguageTagsEnabled`, `RatingTagsEnabled`, `AgeRatingTagsEnabled`, `LogoTagsEnabled`, `AwardsTagsEnabled`, `PeopleTagsEnabled` | Boolean |
    | `StatusTagsEnabled`, `StatusTagsJustAdded`, `StatusTagsNewRelease`, `StatusTagsTrending`, `StatusTagsSchedule`, `StatusTagsMilestones`, `StatusTagsSeriesStatus`, `StatusTagsScenes`, `StatusTagsLeaving`, `StatusTagsDirectPlay`, `StatusTagsOnCollections`, `LeavingSoonAvailable`, `MaintainerrActionsAvailable`, `RemovalRequestsAvailable`, `TagStylesAllowUserPreset`, `CustomTagsEnabled` | Boolean |
    | `DisableAllShortcuts`, `DisableCustomSubtitleStyles`, `LanguageTagsPriorityStrict`, `LanguageTagsMergeRegions`, `QualityTagsAudioLanguageFromUser`, `RatingTagsOnMovies`, `RatingTagsOnSeries`, `RatingTagsOnSeasons`, `RatingTagsOnEpisodes` | Boolean |
    | `RatingTagsOnContinueWatching`, `RatingTagsOnNextUp`, `RatingTagsShowCommunity`, `RatingTagsShowCritic`, `ShowRatingInPlayer`, `DisableTagsOnSearchPage`, `TagsHideOnHover`, `TagCacheServerMode`, `EnableTagsLocalStorageFallback`, `JellyseerrEnabled` | Boolean |
    | `JellyseerrShowSearchResults`, `JellyseerrSearchExcludeLibraryItems`, `JellyseerrShowReportButton`, `JellyseerrShowIssueIndicator`, `JellyseerrEnable4KRequests`, `JellyseerrEnable4KTvRequests`, `ShowCollectionsInSearch`, `JellyseerrShowAdvanced`, `JellyseerrSingleSeasonRequestOnly` | Boolean |
    | `JellyseerrShowQuotaInfo`, `ShowElsewhereOnJellyseerr`, `JellyseerrUseMoreInfoModal`, `JellyseerrAvailablePosterLinksToJellyfin`, `AddRequestedMediaToWatchlist`, `SyncJellyseerrWatchlist`, `JellyseerrAutoImportUsers`, `JellyseerrShowSimilar` | Boolean |
    | `JellyseerrShowRecommended`, `JellyseerrShowRequestMoreOnSeries`, `JellyseerrShowNetworkDiscovery`, `JellyseerrFilterYear`, `JellyseerrFilterScore`, `JellyseerrFilterVotes`, `JellyseerrFilterRuntime`, `JellyseerrFilterGenres`, `JellyseerrFilterLanguage`, `JellyseerrFilterContentRating`, `JellyseerrFilterStreaming`, `JellyseerrFilterKeywords`, `JellyseerrFilterRole`, `JellyseerrShowGenreDiscovery`, `JellyseerrShowTagDiscovery`, `JellyseerrShowPersonDiscovery`, `JellyseerrShowCollectionDiscovery`, `JellyseerrShowDetailPageLink` | Boolean |
    | `JellyseerrShowDetailPageLinkAsText`, `JellyseerrExcludeLibraryItems`, `JellyseerrExcludeBlocklistedItems`, `JellyseerrDisableCache`, `BookmarksEnabled`, `BookmarksUsePluginPages`, `BookmarksUseCustomTabs`, `BookmarksUseNativeTab` | Boolean |
    | `ArrLinksEnabled`, `ShowArrLinksAsText`, `ArrLinksShowStatusSingle`, `ArrSearchEnabled`, `ArrSearchManageEnabled`, `ArrProgressActive`, `ArrArrivalActive`, `ArrTagsSyncEnabled`, `ArrTagsShowAsLinks`, `AudioLanguageTagSyncEnabled`, `AudioLanguageTagShowAsLinks`, `LetterboxdEnabled` | Boolean |
    | `ShowLetterboxdLinkAsText`, `MetadataIconsEnabled`, `ShokoConfigured`, `UseIcons`, `ColoredRatingsEnabled`, `ThemeSelectorEnabled`, `ColoredActivityIconsEnabled`, `PluginIconsEnabled`, `EnableLoginImage` | Boolean |
    | `ActiveStreamsEnabled`, `ActiveStreamsAllUsers`, `AnalyticsEnabled`, `AnalyticsShareUsageCounts`, `DownloadsPageEnabled`, `DownloadsPageShowIssues`, `ShowDownloadsInRequests`, `DownloadsUsePluginPages` | Boolean |
    | `DownloadsUseCustomTabs`, `DownloadsUseNativeTab`, `DownloadsPagePollingEnabled`, `DownloadsFilterByUserRequests`, `DownloadsShowHistory`, `DownloadsHistoryAdminOnly`, `DownloadsTabBadgeEnabled`, `DownloadsTabBadgeAccent`, `DownloadsStatusBadgeEnabled`, `DownloadsStatusBadgeAccent`, `CalendarPageEnabled`, `CalendarUseCustomTabs` | Boolean |
    | `CalendarUsePluginPages`, `CalendarUseNativeTab`, `CalendarHighlightFavorites`, `CalendarHighlightWatchedSeries`, `CalendarFilterByLibraryAccess`, `CalendarShowOnlyRequested`, `CalendarForceOnlyRequested`, `RecommendationsPageEnabled` | Boolean |
    | `RecommendationsUseCustomTabs`, `RecommendationsUseNativeTab`, `ActivityFeedEnabled`, `ActivityFeedUseCustomTabs`, `ActivityFeedUseNativeTab`, `ActivityFeedShowWatched`, `ActivityFeedShowFavorited`, `ActivityFeedShowReviewed` | Boolean |
    | `ActivityFeedShowActiveStreams`, `HiddenContentEnabled`, `HiddenContentUsePluginPages`, `HiddenContentUseCustomTabs`, `HiddenContentUseNativeTab`, `HiddenContentAdmin`, `CatchUpEnabled`, `CatchUpUsePluginPages` | Boolean |
    | `CatchUpUseCustomTabs`, `CatchUpUseNativeTab`, `MaintenanceModeEnabled`, `SpoilerBlurEnabled`, `SpoilerStripSeriesOverview`, `SpoilerStripOverview`, `SpoilerStripTags` | Boolean |
    | `SpoilerStripChapters`, `SpoilerStripTaglines`, `SpoilerStripRatings`, `SpoilerStripPremiereDate`, `SpoilerKeepSeasonPosters`, `SpoilerKeepEpisodeThumbnails`, `SpoilerAutoEnableOnFirstPlay`, `SpoilerAutoEnableSeries`, `SpoilerReplaceTitle`, `SpoilerStripCast`, `SpoilerStripReviews`, `SpoilerBlurTrickplay`, `SpoilerAdvancedMode` | Boolean |
    | `AwardsTagsImdb`, `AwardsTagsCertifiedFresh`, `AwardsTagsOscar`, `AwardsTagsEmmy`, `AwardsTagsLetterboxd`, `QualityHideSdr`, `RatingTagsColorByScore`, `LanguageTagsShowAudio`, `LanguageTagsShowSubtitles` | Boolean |
    | `LeavingSoonPageEnabled`, `LeavingSoonPageUsePluginPages`, `LeavingSoonPageUseCustomTabs`, `LeavingSoonPageUseNativeTab` | Boolean |
    | `ToastDuration`, `HelpPanelAutocloseDelay`, `PauseScreenDelaySeconds`, `ResolutionTagOrder`, `SourceTagOrder`, `EditionTagOrder`, `RuntimeTagOrder`, `VersionsTagOrder`, `BitrateTagOrder`, `AspectRatioTagOrder`, `FrameRateTagOrder`, `DynamicRangeTagOrder`, `SpecialFormatTagOrder`, `VideoCodecTagOrder` | Integer |
    | `AudioInfoTagOrder`, `DefaultSubtitleStyle`, `DefaultSubtitleSize`, `DefaultSubtitleFont`, `DefaultSubtitleTextEffect`, `TagsCacheTtlDays`, `DownloadsPollIntervalSeconds`, `SpoilerBlurIntensity` | Integer |
    | `StatusTagsJustAddedDays`, `StatusTagsNewReleaseDays`, `LogoTagsMaxLogos` | Integer |
    | `SplashScreenImageUrl`, `DEFAULT_REGION`, `DEFAULT_PROVIDERS`, `IGNORE_PROVIDERS`, `ElsewhereCustomBrandingText`, `ElsewhereCustomBrandingImageUrl`, `WatchProgressDefaultMode`, `WatchProgressTimeFormat` | String |
    | `MdblistRatingsSources`, `MdblistRatingsScale`, `MdblistRatingsSourceScales`, `DefaultLanguage`, `QualityTagsPosition`, `GenreTagsPosition`, `LanguageTagsPosition`, `LanguageTagsPriority`, `QualityTagsPreferredAudioLanguage`, `RatingTagsPosition`, `AwardsTagsPosition`, `AwardsTagImageArrangement` | String |
    | `AgeRatingTagsPosition`, `JellyseerrBaseUrl`, `JellyseerrUrlMappings`, `ArrTagsPrefix`, `ArrTagsLinksFilter`, `ArrTagsLinksHideFilter`, `AudioLanguageTagPrefix`, `IconStyle` | String |
    | `StatusTagsPosition`, `CustomTagsPosition`, `TagLayout`, `TagLabelDensity`, `TagScale`, `TagGap`, `TagEdgeSpacing`, `TagStylePreset`, `LogoTagsPosition`, `LogoTagsMovieMode`, `LogoTagsSeriesMode`, `LeavingSoonProvider` | String |
    | `SeriesQualityAggregation`, `QualityMinimumResolution`, `QualityHdrDisplayMode`, `QualityVideoCodecDisplayMode`, `QualityAudioDisplayMode`, `LanguageTagsStyle`, `LanguageTagsCountBadge` | String |
    | `RatingTagsMinScore` | Number |
    | `RatingTagsSources`, `TagHiddenAgeRatings`, `AwardsTagsOrder` | Array of strings |
    | `TagHiddenValues` | Nullable object (shape as in `settings.json`) |
    | `TagTextOverrides`, `AwardsTagImageSizes` | Nullable string containing normalized JSON |
    | `QualityTagImages` | Object keyed by quality tag label → `{Slug,Version,Width,Height}`, or null when no image is uploaded |
    | `AwardsTagImages` | Object keyed by award id → `{Slug,Version,Width,Height}`, or null when no image is uploaded |
    | `CustomTagRules` | Array of `{Id,Label,Icon}` in rule order (no tag or collection names, see above) |
    | `TagLayouts`, `TagGroupCaps`, `TagGroupScopes`, `TagShapeOverrides` | Nullable object (shapes as in `settings.json`) |
    | `TagGroupOrder` | Nullable array of group ids |
    | `TagKindLooks` | Nullable array of `{Kind,Opacity,Scale}`, normalized |
    | `TagLookRules` | Nullable array of rules (shape as in `settings.json`), normalized |
    | `TagLookItemOverrides` | Nullable array of server-wide item looks `{ItemId,Layout,Density,ColourPreset,Slots,Shapes,Caps,TagScale,TagGap,EdgeSpacing,Scope,LockedAt}` (the `TagLayoutLocks` document with its item id), normalized, newest first, at most 500; only targets visible to the caller through Jellyfin library and parental access checks (including scoped series targets), `null` when none are visible. Public config and bootstrap are not cached across users |
    | `CalendarFirstDayOfWeek`, `CalendarTimeFormat`, `MaintenanceModeMessage`, `MaintenanceModeAction`, `MaintenanceModeAffectedUsers` | String |
    | `ClearLocalStorageTimestamp`, `ClearTranslationCacheTimestamp` | Integer |
    | `ElsewhereCustomBrandingIconVersion` | String: last-write ticks and size of the uploaded Elsewhere icon, empty when none is uploaded; clients use it to choose and cache-bust `ElsewhereBrandingIcon` |
    | `Shortcuts` | Array of `{Name,Key,Label,Category}` |
    | `MaintenanceModeEndsAt` | Nullable ISO timestamp |

Private configuration is `no-store`. Admin fields are strings `SonarrUrl`, `RadarrUrl`, `BazarrUrl`, `SonarrUrlMappings`, `RadarrUrlMappings`, `BazarrUrlMappings`, `ShokoUrl`, `ShokoUrlMappings`; arrays `SonarrInstances`, `RadarrInstances` of `{Name,Url,UrlMappings,Enabled}` and `CustomTagRuleSources` of `{Id,Match,Value}` (what each Custom tag rule matches); and booleans `SonarrInstancesCorrupt`, `RadarrInstancesCorrupt`. This is selected link configuration and diagnostics, rather than the complete saved model. The separate admin `jellyseerr/settings/{type}` endpoint can return upstream API keys.

Host compatibility returns `{builtFor,hostVersion,pluginVersion,unsupported,stale,message}`. `unsupported` is true on Jellyfin 13 and newer, `stale` is true when the plugin file on disk was replaced after Jellyfin loaded it, and `message` is null when neither applies. No feature toggle is required.

### Static-resource limits and caching

Use these rules when loading or retaining JE scripts, translations, fonts, and mirrored assets.

| Setting | Default | What it does |
|---|---|---|
| **Dev Mode** | `false` | `DevMode`; switches script/bundle delivery to `no-store`; bundles rebuild per request. While it is on, everyone gets the technical reason when Sonarr, Radarr, Shoko or Reclaimerr fails, not only administrators. A configured instance name stays with those who may read it. |

Production scripts, CSS, component bundles/maps, and fonts use one-year immutable caching. Use a version/build cache key (`v=<cache key>`, see `cache-key`) in resource URLs when retaining them. With the cache key of another build, `script`, `js/*.js` and `bundle.js` answer with a short script for a page that stayed open across an update: it makes the page load itself again when nobody notices. That answer, and any other resource asked for with such a key, is `no-store`. Embedded missing resources return `404`; unavailable bundle instance `503`, bundle-build failure `500`.

`bundle.js` and `bundle.js.map` take an optional `g` query, a comma-separated list of component group ids such as `g=core,tags`. The response holds those groups in the groups file's order, `core` first, whatever order the list uses. An empty list, an unknown or repeated id, or more than 64 ids returns `404`. Without `g`, both routes serve every component module, as they did before groups existed. A combination that is not in memory is put together; after 300 of them in a minute for one address the answer is `429` with `Retry-After`, and the page loads the scripts one by one. The client adds `v=<cache key>` to each request.

Locale JSON tries the requested code, then a base-language fallback such as `de-DE` → `de`, then returns `404`.

Font names are `materialsymbolsrounded-subset.woff2`, `materialsymbolsoutlined-subset.woff2`, `materialsymbolsrounded.woff2`, `materialsymbolsoutlined.woff2`. Unsupported/missing names return `404`.

CDN `source` is one of `selfhst`, `jellyfish`, `dashboard-icons`, `zesty`, `jelly-helper`, `moonbase`, `flagcdn`, `flag-icons`, `ibb`, `locales`, `je-docs-img`, `je-css`, `icon-metadata`, `elsewhere-res`, `award-logos`, `mdblist-logos`, `mdblist-static`, `ddd-static`. It is a fixed-source mirror, rather than a generic URL proxy.

Paths/content types are validated. `flagcdn` and `flag-icons` serve only flags, by size or shape and country (`w20/us.png`, `flags/4x3/us.svg`); `je-docs-img`, `je-css`, `zesty`, `jelly-helper`, `icon-metadata` and `elsewhere-res` serve only the files JE itself uses. Unknown/refused/unavailable assets return `404`; success uses the asset MIME, one-day public caching, ETag and `304`. No client feature toggle gates fonts/CDN.

## *arr (Sonarr/Radarr/Bazarr)

JE queries configured Sonarr/Radarr instances for links, downloads, and calendar data; the calendar can also use configured Shoko. These routes do not provide a general Bazarr API proxy. See [*arr settings](../arr/arr-settings.md) for multi-instance configuration and browser URL mappings.

### Validation and instance lookup

All routes in this table require **Administrator** access. Lookup routes query enabled instances and do not check a client link toggle.

| Method | Path | Inputs → response |
|---|---|---|
| GET | `arr/validate/sonarr` | Query `url`, header `X-Arr-ApiKey` → `{ok:true}`. |
| GET | `arr/validate/radarr` | Query `url`, header `X-Arr-ApiKey` → `{ok:true}`. |
| GET | `arr/identify-url` | Query `url` → `{reachable,service}`. A redirect is followed within the same host only, and at most the first 64 KB of an answer are read. A server that answers but redirects to another host, or whose page does not arrive within five seconds, is reachable and `unknown`. |
| GET | `arr/series-slug` | Positive query `tvdbId`; first enabled Sonarr → `{titleSlug}`. |
| GET | `arr/series-slugs` | Positive query `tvdbId`; all enabled Sonarr → `{matches,errors}`. |
| GET | `arr/movie-instances` | Positive query `tmdbId`; all enabled Radarr → `{matches,errors}`. |
| GET | `arr/links` | Query `tmdbIds`/`tvdbIds` lists → `{movies:{id:{matches,errors}},series:{id:{matches,errors}}}`. |

```bash
ARR_URL='http://sonarr:8989'
ARR_KEY='YOUR_SONARR_API_KEY'
curl -G -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H "X-Arr-ApiKey: $ARR_KEY" --data-urlencode "url=$ARR_URL" \
  "$JE_URL/arr/validate/sonarr"

curl -G -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  --data-urlencode 'tmdbIds=603,604' --data-urlencode 'tvdbIds=121361' \
  "$JE_URL/arr/links"
```

Validation tests supplied URL/key values, including unsaved values. Missing/rejected inputs return `400`; invalid upstream auth returns `401`; timeout `504`; connection failure `502`; other upstream statuses can pass through. Failures use `{ok:false,message}`. URLs use the same HTTP(S)/address guard described under Seerr.

URL identification probes the supplied URL without looking up an item. Service values include `Sonarr`, `Radarr`, `Bazarr`, `Jellyfin`, `Seerr`, `arr`, `unknown`. Invalid input returns `400 {reachable:false,service:"unknown"}`; an unrecognized responding site can return `reachable:true,service:"unknown"`.

Single series lookup returns `400` for nonpositive IDs, `404` for no configured/found series/slug, `500` for missing/corrupt configuration, `502` for instance-fetch failure.

Multi-instance lookups require a positive ID (`400`), return `500` for absent plugin configuration, and retain partial matches and separate per-instance errors. No configured instances yields empty maps/arrays; all-disabled/corrupt settings add errors.

A series match contains `instanceName`, `instanceUrl`, `urlMappings`, `titleSlug`, `episodeFileCount`, `episodeCount`, `percentOfEpisodes`, `sizeOnDisk`, `rootFolderPath`.

A movie match contains `instanceName`, `instanceUrl`, `urlMappings`, `hasFile`, `sizeOnDisk`, `rootFolderPath`; size is bytes. Errors contain `instanceName`, `instanceUrl`, `reason`; an error about the settings has no `instanceUrl`.

Batch inputs are comma-separated positive integer movie TMDB IDs and series TVDB IDs. Invalid values/duplicates are ignored. No valid IDs or more than 100 combined IDs returns `400`; disconnect can return `499`. Plural series lookup accepts **one** series ID across instances, rather than multiple IDs.

### Queue, history, and Requests data

These reads require authentication. Queue/history are administrator-visible without Seerr linkage; non-admin filtering depends on server settings and a linked caller's requests.

| Setting | Default | What it does |
|---|---|---|
| **Filter Downloads by User Requests** | `true` | `DownloadsFilterByUserRequests`; filters non-admin queue/history by caller's linked Seerr requests. |
| **Show Download History Section** | `true` | `DownloadsShowHistory`; controls history availability. While **Show Downloads in Requests Page** is off there is no history, whatever is stored here. |
| **Restrict Download History to Admins** | `false` | `DownloadsHistoryAdminOnly`; hides history from viewers other than **Trusted users** (`TrustedUsers`), whose rows are filtered as for any non-admin. |
| **Show Pending Count on the Requests Tab** | `false` | `DownloadsTabBadgeEnabled`; the number of requests waiting for approval, for approvers. |
| **Colour the Requests Tab While Requests Are Waiting** | `false` | `DownloadsTabBadgeAccent`; colours the tab while that number is above zero. |
| **Show Request Updates on the Requests Tab** | `false` | `DownloadsStatusBadgeEnabled`; the number of the user's own requests that changed status since they last opened the page. |
| **Colour the Requests Tab While There Are Updates** | `false` | `DownloadsStatusBadgeAccent`; colours the tab while that number is above zero. |
| **Poll Interval (seconds)** | `30` | `DownloadsPollIntervalSeconds`; also cache TTL, clamped `5..300` seconds. |

| Method | Path | Parameters → response |
|---|---|---|
| GET | `arr/queue` | Optional `last` → `{items,errors,older}`. `404` for non-administrators while the Requests page is off. Returns `499` when the client disconnects during the upstream reads. |
| GET | `arr/history` | `take=20` clamped `1..50`, `skip=0` minimum 0, optional `last` → `{items,totalPages,visible,errors,older}`; each failed instance adds `{instanceName,source,reason}` to `errors`. No items and `visible:false` while history or **Show Downloads in Requests Page** is off. `404` for non-administrators while the Requests page is off. Returns `499` when the client disconnects during the upstream reads. |
| GET | `arr/requests` | `take=20` clamped `1..200`, `skip=0` minimum 0, optional `filter`, `userOnly=false`, optional `fields`, optional `last` → `{requests,totalPages,totalResults,canApproveRequests,older,seerrDatabase}`. `seerrDatabase` is the mark of the Seerr database the request numbers are from: send it as the header `X-JE-Seerr` with the routes below, which answer `409` with `code: seerr_changed` when Seerr has another one by then. `totalResults` is `null` for a caller with a parental limit when requests may have been left out. Each full request row carries `canRemove` (`fields=keys` rows carry only `type` and `tmdbId`). |
| GET | `arr/requests/pending-count` | No parameters → `{canApprove,count}`. Approvers (administrators; Seerr `ADMIN` or `MANAGE_REQUESTS` when the Requests page lists every request for them and they have no rating limit) get `canApprove:true` with Seerr's own count of pending requests, cached 20 s and dropped by every approve, decline and remove; `count` is `null` when Seerr cannot be reached. Everyone else gets `{canApprove:false,count:0}`, as does everybody while Seerr, the Requests page or **Show Pending Count on the Requests Tab** is off; nothing is asked of Seerr then. `canApprove:null` means no Seerr user is known for the caller: `count` is `0` when none is linked and `null` when the lookup failed. |
| GET | `arr/requests/status-changes` | No parameters → `{tracked,count}`. Needs Seerr, the Requests page and **Show Request Updates on the Requests Tab** on; `{tracked:false,count:0}` when off. `{tracked:true,count}` is how many of the caller's own requests were approved, declined or became available since they last opened the page (leaving out titles hidden by a rating limit or Hidden Content). The first call records the current statuses and answers `0`. When Seerr has another database than before, its request numbers are other requests: there, one counts when it changed after the newest change the caller had seen, and a caller who had seen no requests starts at `0` again. What was seen in the database before that one is kept, and holds again when it is back. `count` is `null` when Seerr cannot be reached; `tracked:null` means no Seerr user was found (`count:0` when unlinked, `count:null` when the lookup failed). Returns `499` if the caller disconnects. |
| POST | `arr/requests/status-changes/seen` | No body. Records the caller's own requests as seen (`requests-seen.json`) → the same shape with `count:0`, or `count:null` when Seerr could not be reached and nothing was recorded. |
| GET | `arr/requests/{requestId}/options` | Seerr request ID; managers (Jellyfin administrator or Seerr `MANAGE_REQUESTS`/`ADMIN`) only → `{id,type,is4k,status,serverId,profileId,rootFolder,languageProfileId,tags,userId,seasons}`: what the pending request asks for, for Approve with options. A field nobody chose is left out; `tags` is an empty list when they were taken off. For a manager from whom Jellyfin keeps something `rootFolder` is the folder's number (`#7`) on the request's server, or on the default one when it names none; `#` when the server no longer has it or Seerr does not say. |
| POST | `arr/requests/{requestId}/approve` | Seerr request ID; optional JSON body `{serverId,profileId,rootFolder,languageProfileId,tags,userId,seerr}` (each optional; whole numbers, a string folder, a list of tag ids) edits the request in Seerr first, the rest kept as it is, except that a series sent to another server without a `languageProfileId` gets that server's default one; changing `userId` (who the request is for) is for Jellyfin administrators only (`403` otherwise); a body of the wrong shape is `400` → `{success:true}`. `rootFolder` can be a folder's number, and `seerr` says where all of it was chosen, as for `jellyseerr/request`. |
| POST | `arr/requests/{requestId}/decline` | Seerr request ID, no body → `{success:true}`. |
| DELETE | `arr/requests/{requestId}` | Seerr request ID, no body → `{success:true}`; also when the request is already gone. Requester or manager only (`403` otherwise). Deletes the request, not the media. |

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/arr/history?take=20&skip=0"
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/arr/requests?filter=processing&userOnly=true"
curl -X POST -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/arr/requests/42/approve"
```

Queue items contain `id`, `source`, `instanceName`, `instanceId`, `title`, `subtitle`, nullable `seasonNumber`, `episodeNumber`, `status`, `progress`, `totalSize`, `sizeRemaining`, `timeRemaining`, `posterUrl`, `tmdbId`, nullable `imdbId`. Those of Sonarr also contain `tvdbId`, `episodeTvdbId` and `episodeImdbId`. Progress is percentage (rounded to one decimal); sizes are bytes. Errors contain `instanceName`, `source`, `reason`. Per-instance failures preserve other instances' items.

`instanceId` is the instance's place among the enabled ones of its kind, counted from 0: by it the rows of two instances are told apart. With several Sonarr or several Radarr instances, `instanceName` is left out of queue and history items for a caller without all libraries or with a parental limit, as in `arr/calendar`.

History items contain `source`, `instanceName`, `instanceId`, `title`, `subtitle`, `eventType`, `date`, `posterUrl`, `tmdbId`, and unless grouped the other numbers of a queue item; grouped Sonarr packs additionally contain `episodeCount`, `importedCount`, `failedCount`, with one item for each season of a download. Event types include `imported`, `failed`, and grouped `partial`. The merged history is bounded to 200 entries before caller filtering/paging; `totalPages` covers this visible window, rather than all upstream history.

`last=true` is for a page that opens: where the current answer would be a wait, it is answered at once with what Sonarr, Radarr or Seerr said last (a queue of up to 10 minutes ago, a history or a request list of up to 36 hours, never one an instance is missing from) and `older:true`. With no request list to show, it is answered as soon as Seerr has given the list; the rows whose title, poster and dates are still being asked for carry `untitled:true`. The page shows that and asks at once without `last`. What the caller may see and do is worked out anew for such an answer too.

For a caller with a parental limit, titles that could not be checked against it (no TMDB id, Seerr did not answer, not in time) are left out of `arr/queue` and `arr/history`, and `errors` gets one `Seerr` entry with `code:"titles_unchecked"`. It names no title.

A service that says nothing at all is not waited for each time: after three seconds without any answer the root of its API (`/api/`) is asked, and when that is silent too, reads fail at once until it answers again. A write asks there first and waits up to four seconds for that; once sent it is waited for as before. The routes that test a connection (`arr/validate`, `arr/identify-url`, `jellyseerr/validate`, `jellyseerr/status`) always ask the service itself.

Which instance failed and why is told to administrators only. For anyone else all those entries of `arr/queue`, `arr/history` and `arr/calendar` are one entry without `instanceName` and `source`: `{reason,code:"sources_unavailable"}`, where `reason` is a fixed sentence. While **Dev Mode** is on, everybody gets the technical entries; for a caller without all libraries or with a parental limit, `instanceName` is then `Sonarr` or `Radarr` and not the configured name. The server log has everything in any case.

A history read that fails for one instance keeps the other instances' rows, so `items` can be partial or empty while `errors` names the failure. `errors` is left out when the read never reached the instances: history disabled, restricted to administrators and trusted users, or nothing the caller may see. A configuration save invalidates the shared queue and history caches. A read already in progress can finish, but its result cannot refill a cache invalidated by the save.

History disabled or admin-restricted returns successful empty results with `visible:false`. A non-admin without a linked Seerr account or without requests gets a successful empty queue/history, with history `visible:true`. When that caller's Seerr requests cannot be read, both routes return `502` with `{error:true,code:"seerr_requests_failed",message}`.

Thus an empty successful result can mean privacy filtering, rather than an empty server queue. Missing plugin configuration returns `500`.

Requests uses Seerr credentials and caller linkage (`400` for missing caller claim, `404` for unlinked). Missing saved URL/key can return an empty successful response without `canApproveRequests`; other unavailable upstream results return error statuses rather than a successful empty list.

This enriched endpoint differs from the raw `jellyseerr/request` proxy. It does not merge queue items into its `requests` array; queue is fetched separately.

Request records contain `id`, `type`, `title`, `year`, `posterUrl`, `tmdbId`, `tvdbId`, `mediaStatus`, `requestStatus`, `requestedBy`, `requestedByAvatar`, `createdAt`, `jellyfinMediaId`, `digitalReleaseDate`, `theatricalReleaseDate`, `initialAirDate`, `nextAirDate`, `isComingSoon`, `isOrphaned`. Optional fields can be missing/null. `nextAirDate` is Sonarr's next air time as a UTC timestamp (the earliest across enabled instances) when Sonarr has one for the series, otherwise TMDB's `yyyy-MM-dd` date.

`fields=keys` answers each record as only `{type,tmdbId}`, without the title, date and orphan lookups behind the other fields; the calendar's Requests filter uses it. Totals, `canApproveRequests`, visibility and parental filtering are the same, and `processing` and `comingsoon` ignore it.

Raw request statuses are `1` Pending, `2` Approved, `3` Declined, `4` Failed, `5` Completed, separate from media availability.

`filter` recognizes `pending`, `approved`, `available`, `processing`, `comingsoon`; other values use the upstream unfiltered list. Callers without `REQUEST_VIEW`, `MANAGE_REQUESTS`, or admin authority see only their own requests; `userOnly=true` also enforces this.

Processing/Coming Soon split a 500-record upstream processing window: shows with a future air date go to Coming Soon, as do movies that are out neither digitally nor on disc nor on TV in any country, for 180 days after their cinema date, or two years while such a release is announced (`theatricalReleaseDate`: the first one in the user's release country, else in the US, else the film's first release anywhere; `digitalReleaseDate` is the date of that country and does not decide), others Processing, excluding orphaned rows from both.

Full records' title details go to Seerr at most 16 at a time per Seerr URL, across loads, each with its own 15-second timeout. A queued lookup is dropped only when that Seerr stops answering (a lookup timed out with no answer since it was sent, or no answer for 15 seconds); its record then uses the media object's own fields, as when the lookup fails.

Orphan detection considers old Approved/Processing requests and missing content in configured *arr instances. Each title's check is shared while it runs, gives up after 15 seconds (an unsettled check counts as not orphaned), and is kept for 5 minutes for the same enabled instances (URLs and API keys), so a changed instance is asked afresh. Counts/pagination on the split are bounded to that source window. Parental filtering applies.

Approve/decline requires a linked caller with Jellyfin administrator authority, Seerr `ADMIN`, or `MANAGE_REQUESTS`. Missing setup returns `503`; missing caller identity `400`; unlinked `404`; insufficient permission `403`. It goes on to the next configured URL only while the write was not sent, and passes upstream failure statuses through. An administrator API key lacking a linked caller cannot bypass linkage.

### Search and Manage

These routes require Jellyfin administrator privileges and send `Cache-Control: no-store`. Listing and grabbing releases also require a signed-in administrator user ID. An administrator API key without a user ID receives `403` when listing releases and `410` when grabbing. Enable `ArrSearchEnabled` for all eight routes. Enable `ArrSearchManageEnabled` as well for monitoring and adding. Both switches default off. Disabled routes return `404`; missing configuration returns `503`. A missing or unknown item returns `400` with `{error}`. Malformed GUIDs can return an ASP.NET validation problem response with `title` and `errors`.

| Method | Path | Input and response |
|---|---|---|
| GET | `arr/search/context` | Query `itemId` → item kind, service, name, season and episode numbers, identity and feature flags, `resolutionComplete`, tracking targets, addable instance names and per-instance errors. Episode names respect the caller's Spoiler Guard. |
| POST | `arr/search/auto` | JSON `{itemId,instanceName?}` → `{dispatched,errors}`. Omit the name or pass whitespace to search every eligible tracking instance. |
| GET | `arr/search/releases` | Query `itemId,instanceName` → `{instanceName,service,releases,truncated,error}`. Accepts movies, seasons and episodes. Each release includes an opaque `key`. |
| POST | `arr/search/grab` | JSON `{itemId,key}` → `{ok:true}`. Returns `410` with `{"error":"This release list has expired. Search again."}` for a stale key, a key issued to a different caller, or a `404` whose upstream message says the release has left the arr cache. Returns `400` for an item mismatch, `504` for an unknown write outcome and `502` for other upstream failures, including other upstream `404` responses. |
| POST | `arr/search/monitor` | JSON `{itemId,instanceName,monitored,revision?}` → `{dispatched,errors}`. The name and boolean are required. |
| GET | `arr/search/add-options` | Query `itemId,instanceName` → `{service,instanceName,revision,qualityProfiles,rootFolders,minimumAvailabilityOptions,error}`. Accepts movies and series. |
| POST | `arr/search/add` | JSON `{itemId,instanceName,revision?,qualityProfileId,rootFolderPath,monitored?,searchOnAdd?,minimumAvailability?,seriesType?}` → `{ok:true,arrId}`; `arrId` is `null` when the arr accepted the add but its answer could not be read. Validation failures return `400`. A configuration change that blocks the add returns `400` with `code: "configurationChanged"`. An unknown write outcome returns `504`. Other upstream failures return `502`. |
| GET | `arr/search/status` | Query `itemId` → `{items,errors,isComplete,targets?}`. Queue reads use the item IDs in each tracking instance and cache results for five seconds. Results cap at 500 rows. Each row has `instanceName`, `service`, `revision`, `groupKey` (an opaque download id, or `null`), `status`, `progress`, `timeRemaining`, `totalSize`, `sizeRemaining`, `seasonNumber`, `episodeNumber`, `quality` (the release's quality name) and `releaseTitle`. An instance whose queue read is cut short keeps its rows and adds an error, so `isComplete` is `false`. |

`resolutionComplete` is false when an instance fails during target resolution or the relevant instance pool reports a configuration error. A title or season missing from a valid response still counts as a completed check. Context and status allow up to 15 seconds for target resolution, including waits for a lookup slot. Completed targets are returned. An unfinished lookup reports `timeout`, and an instance still waiting for a slot reports `not checked in time`. These errors make `resolutionComplete` or `isComplete` false. Status then reads matched queues in parallel with the existing ten-second per-instance queue budget.

Each context target includes nullable `episodeFileCount` and `episodeCount` integers. Sonarr supplies them from the series' `statistics` for series targets and from the matching season's `seasons[].statistics` for season targets. Each count is `null` when its statistic is unavailable. Both counts are `null` for movie and episode targets.

Status `targets` contains `{instanceName,revision}` for every instance resolved as tracking the item, including instances with empty or unreadable queues. A completed check with no tracking instances returns an empty array. The field is omitted when the item has no provider identity or when an incomplete resolution found no tracking instances.

Each context target, status target, status queue row and context or status error about a single configured instance carries that instance's `revision`. Service-wide errors and errors for an ambiguous instance name omit it. Send the target's revision on Monitor to bind the switch to that destination. If it differs or the instance is gone, JE contacts no upstream instance and returns HTTP `200` with an empty `dispatched` list and an error containing `instanceName`, `reason: "instance configuration changed; try again"`, `outcomeUnknown: false` and `code: "configurationChanged"`. Other dispatch errors omit `code`. Requests that omit the revision resolve the current instance by name.

Each dispatch names its `instanceName` and `commandName`. Auto and monitor errors contain `instanceName`, `reason`, and a boolean `outcomeUnknown`. The boolean is `true` when the upstream deadline expires, the connection is lost, or a proxy in front of the instance answers `408`, `502`, `504`, `520` or `524`, after JE sends that instance’s write. It is also `true` when read-back of a sent Sonarr season or episode change after HTTP `500` leaves the outcome uncertain. It is `false` for definite failures, including for instances that were never reached. A partial auto search can contain both successful dispatches and errors in the same response. Releases and add options report a single instance failure in `error`. Transport reasons include `URL rejected by SSRF guard`, `host name not found (DNS lookup failed)`, `redirected (redirects are not followed)`, `authentication failed (NNN)`, `HTTP NNN`, `response too large`, `timeout`, `network error`, `invalid response` and `internal error`. Add recognizes a few upstream validation failures and returns fixed messages for them. Other validation text from Sonarr and Radarr stays on the upstream server. Configure the final Sonarr or Radarr URL when a reverse proxy redirects HTTP to HTTPS.

If grab or add reaches its deadline after sending the request, loses the connection after sending it, or gets `408`, `502`, `504`, `520` or `524` back from a proxy in front of the arr, the server returns HTTP `504` with `{"error":"Couldn't confirm the result. The action may still have gone through — check Downloads before retrying.","outcomeUnknown":true}`. A timeout before sending the write is an ordinary error, and so is any of those statuses on a write that was never sent or on a read. A route whose client disconnects before JE sends a write, or during a read, ends with `499` and no audit line. JE finishes handling writes it already sent. Automatic search logs writes that Sonarr or Radarr took or may have taken. The web client also treats a proxy's `408`, `504`, `520` or `524`, a connection that fails with no answer, and a success answer it cannot read as an unknown outcome on these writes. Every definite `502` from JE’s grab or add route includes a string `error` and `outcomeUnknown: false`. The web client treats all other `502` responses as unknown outcomes, including proxy responses with a JSON error message.

After a sent Add returns upstream HTTP `500`, JE checks Radarr by TMDB ID or Sonarr by TVDB ID. One matching row confirms the add and supplies `arrId`. A valid response with no match keeps the definite `502` error. A failed or inconclusive read uses the `504` unknown-outcome response. A sent Sonarr season or episode monitoring write that returns `500` also triggers a read-back. Matching monitored flags confirm the change. If the season flag still has its old value, JE also reads that season’s episodes. A failed or invalid episode read, a mix of flags, or a non-empty season whose episodes all have the requested flag sets `outcomeUnknown: true`. An empty season or episodes all still showing the old flag keep the definite error. For an episode or episode range, a readable set of flags that differs from the request keeps the definite error. An unreadable or incomplete read-back leaves the outcome unknown. Editor, grab and search-command writes still report upstream `500` as a definite failure.

The instance checks report missing names, duplicate names, disabled or corrupt pools, and instances that do not track an item. Add validation reports an absent provider ID, a missing or removed profile or root folder, unrecognized option values, and lookup results without exactly one provider match.

Named calls use the exact configured name. Blank and duplicate instance names cannot receive actions. Instance resolution checks at most 32 enabled destinations, and selects a supplied name before applying that cap. Movies match by TMDB ID. TV matches by TVDB ID when available, then by series TMDB or IMDb ID for libraries without TVDB metadata. The fallback caches only provider-to-Sonarr IDs per instance for one minute. JE reads the matched series live for monitoring and episode counts. If the series detail returns `404`, JE refreshes the identity lookup once. Sonarr Add requires a TVDB ID, available through Jellyfin's TVDB metadata plugin. Add verifies the upstream profile and root folder and requires one exact lookup match. For a configured instance, add-options returns a `revision` string. It is the first 16 lowercase hexadecimal characters of SHA-256 over the service, configured name and normalized destination URL, separated by newlines. The destination uses lowercase scheme and host, removes any trailing DNS dot from the host, and includes the effective port and base path with its original case and no trailing slash. The key is excluded from the hash. Send the revision back on Add to bind the options to that destination. If the revision differs or the instance is gone, Add checks no upstream options and returns HTTP `400` with `{"error":"instance configuration changed; try again","code":"configurationChanged"}`. Requests that omit the revision still go through the upstream checks. `monitored` and `searchOnAdd` default to `true`. A filtered lookup row with a positive local ID and a missing or invalid provider ID produces an instance error. A season missing from a valid Sonarr `seasons` array is omitted from tracking targets and cannot be searched or monitored. It reports `season not found`. A malformed season list reports `invalid response`. Radarr accepts `announced`, `inCinemas` and `released` (default). Sonarr enables season folders and accepts `standard`, `daily` and `anime`, or keeps the lookup's series type when the field is omitted.

Listings hold up to 2,000 releases, signal larger responses with `truncated`, and keep at most 16 lists across the server. Keys expire after 30 minutes, when a list is evicted, or after a save that changes the Arr Search switches or an instance. A key is bound to the caller, Jellyfin item, and resolved Radarr or Sonarr IDs from the listing. JE sends the resolved movie ID to Radarr, or the series ID and any resolved episode IDs to Sonarr. Responses carry no connection URLs, API keys or upstream release identifiers. Indexer-supplied release names and data are visible to administrators making an interactive search.

Queue rows include a nullable `groupKey`. It is the first 16 hexadecimal characters of a SHA-256 hash of the instance name and the upstream queue’s download ID. Rows without a download ID carry `groupKey: null`. Only rows sharing a non-null key can belong to the same download. Queue rows also expose instance and service, lifecycle `status`, nullable percentage `progress`, `timeRemaining`, `totalSize` and `sizeRemaining` in bytes, and season and episode numbers for Sonarr. Statuses are `downloading`, `queued`, `paused`, `delay`, `importpending`, `importing`, `importblocked`, `failed`, `downloadclientunavailable`, `fallback` and `unknown`. Completed transfers awaiting import report `importpending`. Configuration, item resolution and queue read failures appear in `errors` as `{instanceName,reason,revision?}` and make `isComplete` false. The status route reads further pages when `totalRecords` indicates more rows, keeping the same movie or series filter and sorting by queue addition time in ascending order. Each instance has a shared ten-second queue read budget and a cap of 1,000 upstream records before filtering. A limit or a failed later page preserves the rows already read and marks the response incomplete. The combined response still caps at 500 rows after item filtering. A successful or uncertain search, grab or add invalidates the Manage and Downloads queue caches.

Automatic search allows up to 45 seconds overall including resolution. Under that deadline, a remaining instance can report `not attempted (time budget)`. Interactive release lookup allows 110 seconds overall and Add allows 60 seconds overall. A monitoring change allows 45 seconds overall, including resolution and the wait for the series lock. Multi-episode Jellyfin files search and monitor the full resolved range, and interactive search lists releases for its first resolved episode. Season numbers and episode ranges follow Jellyfin's ordering. If the first episode’s TVDB ID matches a Sonarr episode with different numbers, JE refuses the multi-episode target on that instance. Single episodes still prefer the TVDB match. JE captures the enabled flags, instances, and configuration generation together when the request passes the gate. A configuration save invalidates that snapshot for writes that have yet to be sent.

JE serializes its series, season and episode monitoring writes for the same Sonarr destination and series ID. Host case, trailing DNS dots and explicit default ports share a lock and the same series-list invalidation. A season write reads the full series inside that lock and then replaces it. A request that waits more than 5 seconds for the lock, or arrives for a new series while 64 series have active locks or unresolved writes, fails with a retry reason and sends no write. Edits by an external writer, such as the Sonarr web interface, can still race the read and write. After a sent series, season or episode monitoring write ends with an unknown outcome, JE refuses further monitoring writes for that destination and series ID for two minutes or until settings are saved. This lets the earlier write settle before JE tries another change. Sonarr monitoring and Add invalidate the instance’s TMDB/IMDb identity cache after a successful or uncertain write. JE also invalidates it after reading back an upstream `500` on Add or a season or episode monitoring change. A list read already in flight cannot repopulate the invalidated entry.

### Arr progress and arrival

These routes use the `JellyfinEnhanced` prefix, require administrator elevation and return camel-case JSON with `Cache-Control: no-store`. Item IDs accept the dashed or 32-hex form and are returned as 32 hex digits. Payloads contain no titles, release names, instance names, URLs or file paths.

| Method | Path | Request and response |
|---|---|---|
| POST | `arr/progress` | Send `{ids}` with 1–200 item IDs. Returns `{rev,next,items}`. Each active entry has `{id,mode,pct,upgrade}`. Unknown, inaccessible and idle items are omitted. Invalid IDs or counts return `400` with `{error}`. |
| GET | `arr/progress/rev` | Returns `{rev,next}` from the in-memory snapshot. Re-read visible cards and any open detail item when `rev` changes. |
| GET | `arr/progress/item/{id}` | Returns `{id,kind,key,parentId,ready,versions,fp,readyEpisodes,progress,next,rev}`. `kind` is `movie`, `series`, `season` or `episode`. `progress` is `{mode,pct,upgrade}` or null. An item of another kind, such as a person, collection, folder, album, artist, playlist or plain video, returns `kind`, `key`, `parentId`, `readyEpisodes`, `progress` and `next` as null, `ready` false and `versions` 0. That read does not keep the server's fast queue cadence. |
| GET | `arr/progress/arrival` | Send `itemId`, `parentId` and `key` from the previous detail read. Returns `{openItemId}`, where null means no unique visible successor. |

`arr/progress` requires `ArrProgressActive` and `arr/progress/arrival` requires `ArrArrivalActive`. Revision and detail reads require either. The public config derives these booleans from `ArrSearchEnabled`, an enabled Sonarr or Radarr instance and the corresponding feature switch. Feature gates return HTTP `404` with `{error,code:"disabled"}`. An unknown or inaccessible detail item returns HTTP `404` with `{error,code:"gone"}`. Jellyfin 12 also returns `gone` for an owned alternate movie when its primary is visible and playable, so the client can resolve the primary through the arrival route. A missing (virtual) episode also returns `gone` once a single visible, playable episode with the same number exists in the same physical series, so the arrival route opens it. This waits while pickup is still reading that episode. Non-admins receive HTTP `403`.

`mode` is `pct` for a download with a known percentage, `busy` for queued and other running transfers, `almost` for imports or readiness holds, `delayed` for releases held by a delay profile or as fallback, `paused`, `unavailable` when the download client can't be reached, and `warning` for a warning or error, including a blocked import. `pct` is a number from 0 to 100 rounded to one decimal in `pct` mode and null otherwise. `upgrade` indicates an existing playable file for a movie or episode. A movie or episode that Jellyfin first indexes during its readiness hold, at a file that added it, is not an upgrade. For a season or series, it is true when every matching queue row and readiness hold covers only episodes that already had playable files. Pickup decides this for a hold when it starts, so an upgrade imported under a new file name still counts. Import-blocked rows are omitted for playable movies and episodes, including when all episodes covered by a row are playable in an aggregate. An import-blocked row for missing media displays `warning`. A readiness hold makes the movie or episode it covers `almost`. A season or series rolls up its queue rows. A single row keeps its mode and percentage, and Sonarr rows sharing one download ID and a known percentage roll up to `pct`. It is `almost` when every row is `almost` or when it has holds and no rows. A movie or episode with a hold is also `almost` when none of its rows is downloading. Other combinations roll up to `busy` if a row is downloading, otherwise to the first of `warning`, `unavailable`, `paused` and `delayed` among the rows, else `busy`. A hold on one episode doesn't change how another episode's download rolls up. A row matches the Jellyfin copy under its mapped arr title path. If no copy matches that path, all copies with the same provider identity can show the row.

`rev` changes with queue progress, holds and settings generation. `next` is in seconds. The normal interval is `DownloadsPollIntervalSeconds` clamped to 5–300. A queue row is live while downloading with a known percentage, pending import or importing, or for one queue read after its displayed mode or percentage changes. A download or pending import counts as stuck after ten minutes without a change. Blocked imports for missing media use the normal polling interval.

- A batch uses 2 seconds if any returned item is `almost` with a readiness hold or a live import due, up to 5 seconds if a returned item has a matching live row, and the normal interval otherwise.
- Revision reads use 3 seconds while any destination has live rows, any readiness hold is active, or a JE write occurred in the last 60 seconds. Otherwise they use the normal interval.
- Details use 2 seconds while held or while showing `almost` for a live import due, up to 5 seconds in flight with a matching live row, and the normal interval for other in-flight rows. They use 3 seconds during the two minutes after a matching queue row leaves and null while idle.

Background reads require Search &amp; Manage, an enabled destination, and at least one of artwork progress and import pickup. The watcher reads each queue every 3 seconds for 60 seconds after a JE write. Otherwise it reads every 5 seconds when that destination has live rows and a progress route was called within the last two minutes, at the normal interval when either live rows or recent route interest exist, and every 300 seconds otherwise. Queued title identities are cached. A ten-minute-old identity is refreshed when a progress route has recent interest or pickup needs it. Settings saves keep serving previous rows for destinations that remain enabled until the new read publishes.

History reads require import pickup. The first read uses bounded pages. With an ARR-clock watermark, the watcher calls `history/since` with a one-second overlap and requests no embedded title or episode objects. If a catch-up response exceeds the transport limit or the proxy returns 502, the watcher retries in bounded pages. The cadence is every 5 seconds while a live import is due, during the two minutes after a row disappears, or while a scan or admission is unfinished. While pickup's intake is full, refused imports are read again on that cadence. Their episode identities and series titles are kept until admission. An episode that couldn't be resolved is requested again after one minute and after five more minutes. After that it is requested again only when a newer history record arrives. Otherwise history is read every 15 seconds with live rows and every 300 seconds without them. A JE write or queue removal can bring the next history read forward. Once the watcher admits an import it immediately hides the matching download in Radarr or the matching episodes of that download in Sonarr, then reads that queue on its next tick. Suppression ends when a complete queue read confirms the download has left. Radarr suppression also expires after two minutes. Hides retain at most 1,000 imports per destination, evicting the oldest first. Unsuccessful reads back off independently for each destination. A change to a destination's URL, credentials, or mappings makes its reads due again.

Detail keys are `movie:tmdb:<id>`, `tv:tvdb:<id>`, or a TV key followed by `:s<season>` for seasons and `:s<season>:e<episode>` for episodes. Items without sufficient provider or numbering information have a null key. `parentId` identifies the physical series for season and episode detail, or the parent folder for a movie. `fp` fingerprints each version's ID, path, size and modification date. Movies and episodes are ready when physical, pathed and free of holds. Series and seasons are ready and report the count of ready episodes. Other items have null `readyEpisodes`. Successors stay within the original physical series for episodes. For movies, the route follows the primary of an owned alternate on Jellyfin 12 or looks for a unique replacement in the original parent folder after the old item is deleted.

`ArrStatusArtworkProgressEnabled` and `ArrArrivalEnabled` default to true under Search &amp; Manage, which defaults to off. `ArrBridgeStableSeconds` defaults to 3 (0–60) and `ArrBridgeMetadataWaitMinutes` defaults to 10 (1–120). Per-instance `PathMappings` accepts newline-separated `jellyfin_path|arr_path` pairs, with the longest matching arr prefix applied first. Unmapped paths must already be inside a Jellyfin library. Pickup covers known movies and series, including new seasons in known series. It holds readiness only for an import whose folder it can refresh. An import that would need a TV library root or another non-movie library root is left to Jellyfin's scan, with a log line and no hold. A known movie in a mixed library is one example. At startup, when pickup or Search &amp; Manage is re-enabled, when an instance is re-enabled, and after a destination or its path mappings change, the watcher replays up to 30 minutes of history measured from that destination's newest history record. Saves that leave the destination, its mappings and its enabled pickup state unchanged preserve the watcher's history position and suppressions. Pickup retries an unreadable imported file for up to two minutes. A file that disappears during pickup stops holding readiness after the same grace period. Jellyfin's normal scan handles new titles and imports older than the replay window.

### Calendar

Read upcoming events from configured sources, with the caller's favorite and watched flags when asked for (`states=true`). user-data retrieves the flags for event references you already have.

| Setting | Default | What it does |
|---|---|---|
| **Filter by Library Access** | `true` | `CalendarFilterByLibraryAccess`; excludes events with a known inaccessible title, episode or root folder. A root folder counts only for the instance it belongs to. |

| Method | Path | Access | Request → response |
|---|---|---|---|
| GET | `arr/calendar` | Authenticated | Optional query `start`, `end`, `anew`, `last`, `states` → `{events,errors,older,settling}`, and with `states=true` also `userData:[{id,isFavorite,isWatched}]`, the flags of these events. An event's `id` is unique within the answer and has no other meaning. Only an administrator reads in `errors` which source failed and why (see [Queue, history, and Requests data](#queue-history-and-requests-data)). What Sonarr, Radarr and Shoko say about a range is shared by all callers for a minute and filtered for each; `anew=true` asks them again. `settling:true` for two minutes after Arr Search added a title or changed what is monitored: its episodes may be missing yet, so releases are then shared for five seconds only. `last=true` is for a page that opens, as for `arr/queue`: releases read up to 36 hours ago come at once with `older:true`, and the page asks again without it. |
| POST | `arr/calendar/user-data` | Existing caller | `{Events:[<event reference>]}` → `{results:[{id,isFavorite,isWatched}]}`. |

While the Calendar page is off, GET answers `404` to everyone but administrators. It defaults to today's UTC date through 90 days ahead. Parseable dates override each endpoint; invalid dates retain defaults, reversed ranges swap, ranges over 365 days cap at 365. Missing configuration returns `500`. Enabled Sonarr/Radarr and configured Shoko contribute events; per-source errors contain `instanceName`, `source`, `reason`.

Calendar events contain `id`, `source`, `type`, `title`, `subtitle`, `releaseDate`, `releaseType`, `hasFile`, `monitored`, `posterUrl`, `backdropUrl`, `imdbId`, Jellyfin `itemId`, `itemEpisodeId`, `overview`, `tvdbId`, `seasonNumber`, `episodeNumber`, `episodeTvdbId`, `episodeImdbId`, upstream `seriesId`, `tmdbId`, `shokoSeriesId`, `shokoEpisodeId`, `instanceName`, `alsoInInstances` (other instances with the same release). With several Sonarr or several Radarr instances, both name fields are left out for a caller without all libraries or with a parental limit, unless **Filter by Library Access** is off. Nullable fields can be absent. `releaseDate` is a UTC time (Radarr's are days, sent as midnight UTC), or only a day (`yyyy-MM-dd`) for a Shoko event without an air time.

Duplicate entries across instances are combined, preferring accessible/file-backed entries and recording other instance names.

Internal root-folder access information is not serialized in calendar events. When neither an event's library item nor its root folder's access can be determined, it passes the access filter only for a caller who can see every library. For a caller with a parental limit, titles the access filter has not checked against the library are checked like Seerr titles and dropped when that check fails; `errors` then has a `Seerr` entry with `code:"titles_unchecked"`. With **Force Only Requested Items** on, only the caller's own Seerr requests are returned; if they cannot be read, no events are returned and `errors` has a `Seerr` entry. None of these narrow an administrator's answer. **Show Requested Only (Default)** remains a client-side default filter.

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/arr/calendar?start=2026-10-01&end=2026-10-31"
curl -X POST "$JE_URL/arr/calendar/user-data" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '{"events":[{"id":"fixture","type":"Movie","itemId":"9285e8b54149414941494edb9e464dcd"}]}'
```

User-data references accept optional `Id`, `Type`, `Title`, nullable GUID `ItemId`, `ItemEpisodeId`, nullable integer `TvdbId`, `TmdbId`, `SeasonNumber`, `EpisodeNumber`, and nullable string `ImdbId`.

Only IDs/type are needed for flag reads. Use exact `Type:"Movie"`/`"Series"` for watched-state handling. `isFavorite` actually reads `Likes == true`; `isWatched` includes `Played` or positive resume ticks on a movie, or on the supplied episode for Series.

This POST does not save preferences. Missing caller/account returns `401`; empty events return an empty array; lookup failures can leave partial results.

## Activity Feed & What's New

Activity merges recent watched/favorited entries with user reviews into library cards. What's New is the administrator's server-wide settings acknowledgment.

| Setting | Default | What it does |
|---|---|---|
| **Enable Activity Feed** | `false` | `ActivityFeedEnabled`; disabled API returns `404`. |
| **Show recently watched** | `true` | `ActivityFeedShowWatched`; includes watched entries. |
| **Show recently favorited** | `true` | `ActivityFeedShowFavorited`; includes favorite entries. |
| **Show recently reviewed** | `true` | `ActivityFeedShowReviewed`; includes reviews. |

| Method | Path | Access | Contract |
|---|---|---|---|
| GET | `activity` | Existing caller | `limit=50`, clamped `1..200` → `{items:[<activity>]}`, `no-store`. `500` when `activity.json`, or `reviews.json` while reviews are shown, cannot be read. |
| GET | `whats-new` | Administrator | `{pluginVersion,newSettings,releaseDates,mediaTags}`. `releaseDates` maps each release named in `newSettings` to its date (`yyyy-MM-dd`). `mediaTags` maps each new setting that lives on the configuration page's Media Tags tab to `{page,tab,group}` (`page` the older page's name, now forwarded to the tab; `tab` its section of that tab, and its group on Groups, else `null`). |
| POST | `whats-new/dismiss` | Administrator | No body → empty `200`; acknowledges server-wide state. |

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/activity?limit=50"
```

Activity requires a nonempty existing caller (`403` otherwise).

Rows have `ActivityType` (`Watched`, `Favorited`, `Reviewed`), `UserId`, `UserName` (empty for a deleted account), `UserHasPrimaryImage`, Unix-millisecond `Timestamp`, `Item`, nullable `Rating`/`Content`, boolean `Completed`, numeric `Progress` (fraction `0..1`).

Item summaries contain `Id`, `Name`, `Type`, `ProductionYear`, `SeriesName`, `SeriesId`, `SeasonNumber`, `EpisodeNumber`, `HasPrimaryImage`, `HasThumbImage`, `SeriesHasPrimaryImage`, `SeriesHasThumbImage`.

Results are newest first and respect viewer library access and configured author visibility, including admin/self exceptions. Missing items and filtered authors are skipped; review keys resolve to the parent title for cards.

An entry stored against an alternate version that Jellyfin hides behind its primary title returns that title in `Item`, when the viewer may open both. A user's rows that resolve to the same item then merge into one `Watched` and one `Favorited` row: the newest `Timestamp`, the highest `Progress`, and `Completed` if any was. Favorited by-name `Person`, `Genre`, `Studio`, `MusicGenre` and `MusicArtist` items (artists that are not folders in a library) are returned under Jellyfin's own access rule for them: users with content restrictions only see those behind an item they can reach, and users limited to allowed tags only get `Person` items, as Jellyfin's item pages allow. `activity.json` keeps the id that was played or favorited.

Watched records can represent partial playback; `Completed` distinguishes completion and `Progress` retains the highest observed fraction.

What's New `newSettings` maps setting-control IDs to the release that added each one, or an empty string when no release has it yet (a development build); absent state returns null `pluginVersion` and `{}`.

## Catch Up API

Log Catch Up swipes and retrieve an administrator feed/summary. Ingestion records events; it does not mark an item watched, dismiss it, or mutate watchlists.

| Setting | Default | What it does |
|---|---|---|
| **Enable Catch Up** | `false` | `CatchUpEnabled`; required for recording. |
| **Record Catch Up activity** | `true` | `CatchUpLogEnabled`; required for recording. |

| Method | Path | Access | Contract |
|---|---|---|---|
| POST | `catchup/event` | Authenticated; existing caller when recording | Event body → empty `204`. |
| GET | `catchup/events` | Administrator | Filters below → `{events,users,total}`. |
| GET | `catchup/summary` | Administrator | `{users,topWatched,topDismissed,topWatchlisted}`. |

```bash
curl -X POST "$JE_URL/catchup/event" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '{"type":"swipe","action":"watched","itemId":"9285e8b54149414941494edb9e464dcd","ok":true,"seasons":["1"]}'
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/catchup/events?action=watched,undo&limit=200"
```

Body fields: required valid `type` and `action`, optional `undoOf`, nullable GUID `itemId`, nullable boolean `ok`, optional string array `seasons`.

Type/action are lowercased; type must be `swipe`, actions `watched`, `dismiss`, `watchlist`, `open`, `undo`. Supplied `undoOf` must be a known action. Invalid action/type returns `400`; missing existing caller returns `401` when recording.

Identity, time, title, and item kind are server-derived. Seasons retain at most 100 entries, each clipped to eight characters; `"all"` represents all seasons.

With either recording toggle off, requests reaching the action return `204` without its identity/event validation. Authentication and MVC binding still apply. `204` is acceptance rather than a JSON receipt or guaranteed durable write: logging I/O failures are caught internally.

| Feed query | Default/rules |
|---|---|
| `user` | Unset; the newest name of a person in the log, case-insensitive. Their entries from before a renaming are included. |
| `action` | Unset; comma-separated known values, compared case-sensitively to stored lowercase actions. |
| `q` | Unset; title substring, case-insensitive. |
| `since` | Unset; inclusive lexical comparison with stored UTC `yyyy-MM-ddTHH:mm:ssZ` strings. |
| `limit` | `200`; clamped `1..1000`. |

Events return in reverse retained-log order. Each has `ts`, `userId`, `user`, `type`, `action`, `undoOf`, `itemId`, `itemName`, `kind`, `ok`, `seasons`; optional values can be null. `users` and `total` cover the entire retained log, rather than only the filtered page.

Summary `users` entries have `user`, `lastSeen`, `watched`, `dismiss`, `watchlist`. Top lists have at most 15 `{itemId,name,kind,count,users}` records each. A user is their id, shown under their newest name; a line without an id counts by its name. Counts are distinct surviving user/item/action marks, ignore `ok:false`, and account for undo.

Storage is `catchup-log.jsonl` plus `catchup-log.1.jsonl` at the shared plugin configuration root. The live file rotates before the next append once it exceeds 5 MiB, replacing older rotated history. Retention is bounded. Admin reads work with recording disabled.

## Usage Analytics API

Track the plugin's supported usage counters or preview a report. See [community analytics](community-analytics.md) for reporting behavior.

| Setting | Default | What it does |
|---|---|---|
| **Share Anonymous Usage Statistics** | `false` | `AnalyticsEnabled`; master opt-in. |
| **Feature toggle states (on/off only)** | `true` | `AnalyticsShareFeatureFlags`; report flag category. |
| **Feature usage counts** | `true` | `AnalyticsShareUsageCounts`; enables tracking alongside master. |
| **Data file sizes (bytes only, never contents)** | `true` | `AnalyticsShareDataSizes`; report size category. |

| Method | Path | Access | Contract |
|---|---|---|---|
| POST | `usage/track` | Authenticated | `{"key":"seerr.request_submitted"}` → empty `200`. |
| GET | `usage/fields` | Administrator | Array of setting names the usage report carries (the config page marks them with an icon). |
| POST | `usage/preview` | Administrator | JSON object with optional booleans `shareFeatureFlags`, `shareUsageCounts`, `shareDataSizes` → preview. |

```bash
curl -X POST "$JE_URL/usage/preview" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '{"shareFeatureFlags":true,"shareUsageCounts":true,"shareDataSizes":false}'
```

Allowed counter keys are `seerr.request_submitted`, `continue_watching.auto_removed`. Tracking returns empty `200` without recording unless master and usage counts are both enabled.

When active, an expected object with missing/non-string, invalid-format, or unknown `key` returns `400`. Use an object; action-level `400` behavior is not guaranteed for arbitrary non-object JSON.

Preview falls back to saved category values for omitted/non-boolean properties. It returns `Payload`, `LastReportedAt` (Unix milliseconds), and `LastPayloadJson` (string).

`Payload` contains strings `InstallId`, `PluginVersion`, `JellyfinVersion`, `JellyfinTarget`, `Period`, nullable boolean map `Config`, nullable string map `Settings`, nullable byte-size map `DataFileSizes`, and nullable `Events` array of `{key,count}`.

It neither registers an installation nor transmits a report. An unregistered installation shows a placeholder ID. Missing configuration returns `503`.

The admin **Preview** button sends unsaved category values; its controls appear when the master checkbox is checked.

## Active Streams & Proxy

Use these routes to read playback sessions, broadcast messages, retrieve avatars, or find Jellyfin item IDs from provider IDs.

### Sessions and broadcasts

Read now-playing sessions or send an administrator message to sessions with usable usernames.

| Setting | Default | What it does |
|---|---|---|
| **Active Streams Header Widget** | `false` | `ActiveStreamsEnabled`; disabled sessions/broadcast return `503`. |
| **Show widget to non-admins** | `false` | `ActiveStreamsAllUsers`; allows viewer session reads, otherwise `403`. |
| **Trusted users** | `""` | `TrustedUsers`, comma-separated user ids (dashes optional). A listed non-admin may read `active-streams/sessions`, sees everyone's Activity Feed entries when `ActivityFeedOwnOnlyForNonAdmins` is on, and gets Download History when `DownloadsHistoryAdminOnly` is on; other non-admins still get `403` or the restricted view. The list is never sent to non-administrators: the bootstrap carries only `ActiveStreamsAllowed` for the signed-in user. |

| Method | Path | Access | Contract |
|---|---|---|---|
| GET | `active-streams/sessions` | Administrator, a user on the Trusted users list, or any authenticated user when the viewer setting is enabled | Bare now-playing session array. |
| POST | `active-streams/broadcast` | Administrator | `{Header,Text,TimeoutMs}` → `{sent,skipped,errors}`. |
| GET | `proxy/avatar` | Authenticated | Query `path` → cached raster image bytes. `400` unless the path is under `/avatar/`, `/avatarproxy/` or `/api/v1/avatar/`, also after percent-decoding. `404` when Seerr has no such picture (or none that may be shown), `502` when Seerr could not be reached or failed, `504` when it took longer than ten seconds. |
| GET | `items/by-providers` | Authenticated | Query provider dictionary and optional `types` → one matching GUID the caller can see. |

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/active-streams/sessions"
curl -X POST "$JE_URL/active-streams/broadcast" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '{"Header":"Notice","Text":"Please finish playback soon.","TimeoutMs":30000}'
```

Non-admin `RemoteEndPoint` is null/omitted. Session lookup failure returns `500`.

??? note "Session response fields"

    Session fields are `UserId`, `UserName`, `UserHasPrimaryImage`, `Client`, `DeviceName`, `RemoteEndPoint`, `LastActivityDate`, `NowPlayingItem`, `PlayState`, `TranscodingInfo`.

    - `NowPlayingItem` has `Id`, `Type`, `Name`, `SeriesName`, `RunTimeTicks`, `ProductionYear`, `ParentIndexNumber`, `IndexNumber`, `ImageTags`, `SeriesId`, `SeriesPrimaryImageTag`, `MediaStreams` (`Type`, `Codec`, `BitRate`).
    - `PlayState` has `IsPaused`, `PositionTicks`, `PlayMethod`.
    - `TranscodingInfo` has `IsVideoDirect`, `VideoCodec`, `AudioCodec`, `Bitrate`, `TranscodeReasons`, `CompletionPercentage`, `Width`, `Height`, `Framerate`.

Broadcast requires nonblank `Text` (`400` otherwise), optional nullable `Header`/`TimeoutMs`.

It attempts all sessions with a usable username other than `Unknown`, including idle sessions. Send failures increment `skipped` and add error strings; a successful HTTP response can contain failures.

### Avatar and item-ID lookup

Retrieve an avatar from the first configured Seerr URL, or look up a Jellyfin item by provider IDs.

Avatar uses the first configured Seerr URL and strips query/fragment from `path`. It accepts `/avatar/`, `/avatarproxy/`, `/api/v1/avatar/`; traversal/scheme/unsafe paths return `400`.

Missing setup/image, upstream failure, or unsupported MIME returns `404`. Supported raster MIME types are PNG, JPEG/JPG, GIF, WebP, AVIF, BMP.

It caches for one hour with ETag and `304`; no caller linkage is required.

```bash
curl -G -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  --data-urlencode 'path=/avatar/example.png' "$JE_URL/proxy/avatar"
curl -G -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  --data-urlencode 'providers[Tmdb]=603' --data-urlencode 'types=Movie' \
  "$JE_URL/items/by-providers"
```

Provider lookup accepts multiple dictionary entries such as `providers[Tmdb]`, `providers[Imdb]`. `types` is a comma-separated item-kind list parsed case-insensitively; invalid kinds are ignored. No IDs/match returns `400` with `No provider ids supplied or no items found`; success is a GUID value.

For non-administrators the match is limited to items the caller can see (library access and parental rules, as Jellyfin's own item routes apply them): a title held only where the caller has no access returns the same `400` as one the server does not hold. Administrators get the first match in any library.

## Branding

Upload, retrieve, and remove custom branding assets. No enable toggle is required for storage operations.

Valid slots are `icon-transparent.png`, `banner-light.png`, `banner-dark.png`, `favicon.ico`, `apple-touch-icon.png`, `elsewhere-icon.png`; names normalize to lowercase. `elsewhere-icon.png` is the Elsewhere custom branding icon: it isn't swapped into a jellyfin-web asset, accepts only `image/png`, `image/jpeg`, `image/gif`, `image/webp` and `image/svg+xml` uploads whose bytes are a recognisable PNG, JPEG, GIF, WebP or UTF-8 SVG with `<svg` in the first 64 KB (anything else, including an empty file, returns `400`), and is served by its content rather than its name. The other slots take only a picture as well, told by its bytes, and are sent as a PNG or an icon, so an SVG or a web page returns `400` there; 10 MB is the most (`413`). Every one of them is sent with a sandboxing `Content-Security-Policy` and `nosniff`.

| Method | Path | Access | Request → response |
|---|---|---|---|
| POST | `UploadBrandingImage` | Administrator | Multipart first file plus form `fileName` → success string `File uploaded successfully`. |
| GET | `BrandingStatus` | Authenticated | Filename-to-existence boolean map for all six slots. |
| GET | `BrandingImage` | Authenticated | Query `fileName` → stored bytes with extension-derived MIME (content-derived for `elsewhere-icon.png`). |
| GET | `ElsewhereBrandingIcon` | Anonymous | Uploaded Elsewhere icon with content-derived MIME, `Cache-Control: public, max-age=86400`, and a sandboxing `Content-Security-Policy`; `404` when none is uploaded. Anonymous because viewers load it with a plain `<img>`; an optional `v` query only busts caches. |
| POST | `DeleteBrandingImage` | Administrator | Form `fileName` → success string `File deleted successfully`. |

```bash
curl -X POST "$JE_URL/UploadBrandingImage" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -F 'file=@logo.png;type=image/png' -F 'fileName=icon-transparent.png'
curl -X POST "$JE_URL/DeleteBrandingImage" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  --data-urlencode 'fileName=icon-transparent.png'
```

Upload checks an `image/` MIME prefix and a **10 MiB** maximum; it does not decode-validate image contents.

Missing files/fields in a valid form, a missing retrieval `fileName`, unsupported slot/MIME, or oversized upload returns `400`.

Upload/delete requests without a supported form content type return `500` when the actions try to read form data. Missing retrieval/deletion file returns `404`; filesystem permission failures on upload/delete return `403`; internal/filesystem errors `500`.

Delete reads a form, rather than JSON, and uses POST. Upload overwrites the selected slot.

## Maintenance Mode

Use these routes to check, enable, or end a maintenance window and send maintenance messages.

These routes require **Administrator** access. See [Other settings](../other/other-settings.md) for maintenance configuration.

| Method | Path | Request → response |
|---|---|---|
| GET | `MaintenanceMode/Status` | Current state object. |
| POST | `MaintenanceMode/Enable` | JSON request below → `{"success":true}`; `false` when Jellyfin could not store the change for somebody. The window is open then too, and JE goes on trying. |
| POST | `MaintenanceMode/Disable` | Optional query `includeScheduled=true` → `{"success":true}`. |
| GET | `MaintenanceMode/Users` | Bare array of all eligible non-admin `{Id,Username,HasImage}` accounts. |
| POST | `MaintenanceMode/Broadcast` | `{Header,Text,TimeoutMs}` → `{sent,skipped,errors}`. |

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/MaintenanceMode/Status"
curl -X POST "$JE_URL/MaintenanceMode/Enable" \
  -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  -H 'Content-Type: application/json' \
  --data '{"Message":"Maintenance notice","DurationMinutes":15,"Action":"none"}'
curl -X POST -H "Authorization: MediaBrowser Token=\"$TOKEN\"" \
  "$JE_URL/MaintenanceMode/Disable?includeScheduled=true"
```

| Enable property | Default | Meaning |
|---|---|---|
| `Message` | Empty effective message | Banner text. |
| `NotificationMessage` | Null | Optional popup text; falls back to message. |
| `DurationMinutes` | `0` | Positive minutes set a deadline; nonpositive means open-ended. |
| `Action` | `"disable_accounts"` | Recognized, case-sensitive strings: `none`, `disable_accounts`, `disable_remote`, `both`. |
| `AffectedUserIds` | Null | Null/empty targets all non-admin users. Otherwise string-array target IDs. |

!!! warning "Maintenance access changes"

    `disable_accounts` and `both` can disable selected accounts; `disable_remote` and `both` can disable remote access. Use `Action:"none"` for a notice-only window. Unknown action strings are not rejected, but disable neither account nor remote access.

For an active manual window, resending the same duration, action, and affected-user set preserves the existing deadline. Target-set comparison ignores order/duplicates but compares supplied strings, so differently formatted IDs can compare differently. Changing these values can establish a new deadline.

Status fields are `IsActive`, `Message`, `NotificationMessage`, `Action`, `Source` (`manual`/`schedule` when active), `StartedAt`, `EndsAt`, `AccountDisabledCount`, `RemoteDisabledCount`, `ServerLocalTime` (`HH:mm`), `ServerUtcOffset` (such as `+08:00`). End time can be null for open-ended maintenance.

The Users list is the full non-admin selector list, rather than just currently affected users.

Disable defaults to ending any active manual/scheduled window. `includeScheduled=false` leaves a scheduled window running. Ending a scheduled window suppresses it until the next day's window.

Broadcast can run without active maintenance. It requires nonblank `Text` (`400` otherwise) and accepts optional `Header` and `TimeoutMs=30000`. It resolves `{countdown}`/`{ends_at}` against the maintenance state. Nonpositive timeouts fall back to 30000 ms.

It attempts all sessions with a usable username, including idle sessions. Send failures are returned in `errors` and included in `skipped`.

## Misc

Use these routes to reset user preferences from server defaults or retrieve a registered JE page's HTML.

| Method | Path | Access | Contract |
|---|---|---|---|
| POST | `reset-all-users-settings` | Administrator | No body → `{success,userCount,totalUsers,skippedSettingsUserIds,skippedHcUserIds,skippedSpoilerGuardUserIds}`. |
| POST | `apply-user-settings` | Administrator | Body `{properties:[PluginConfiguration property names]}` → `{success,userCount,applied,unsupported,skippedUserIds}`. Copies only those settings into each user's existing `settings.json` (or Hidden Content defaults for `HiddenContentDefault*`); `DefaultSubtitleStyle` also resets the user's own subtitle colours, so that the style is what they see; users without saved settings already follow the defaults. Names with no personal copy, and Media Tags settings (applied from the Media Tags tab through `reset-all-users-settings`), are returned in `unsupported`. `400` for an empty list. |
| GET | `{viewName}` | Authenticated | Exact registered plugin view name → HTML. |

```bash
curl -H "Authorization: MediaBrowser Token=\"$TOKEN\"" "$JE_URL/bookmarksPage"
```

Reset enumerates existing canonical user configuration directories and replaces Enhanced settings with the ones a new user starts with: copied server defaults, with model defaults for what has none.

Reset also resets Hidden Content settings while retaining items, and preferences in existing Spoiler Guard files while retaining protection lists. It does not reset bookmarks, reviews, shortcuts, or Elsewhere.

`success:true` can accompany users whose settings, Hidden Content settings or Spoiler Guard preferences could not be written; the three lists name them (a user can be in several), and the server log says why. Missing configuration, or a user folder that cannot be listed, returns `500`.

The authenticated HTML catch-all recognizes exact names `calendarPage`, `downloadsPage`, `bookmarksPage`, `hiddenContentPage`, `recommendationsPage`, `activityPage`, `catchUpPage`.

These are resource URLs, separate from Jellyfin web hash navigation or placement in Plugin Pages/Custom Tabs. Unknown names/missing resources return `404`; absent plugin instance `400`. See [JE Pages & Tabs](../getting-started/pages-and-tabs.md) for placement options.

## Full Endpoint Index

The endpoint tables above enumerate all 260 controller method/path entries, including the three catch-all templates. Each group documents effective access, inputs, response shape, and limits; shared proxy rows intentionally retain the configured upstream service's JSON contract.

For implementation details, [JePlatformController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Platform/JePlatformController.cs) implements the Platform routes `version`, `cache-key`, `usage/*`, `proxy/avatar` and `{viewName}`, with `private-config`, `public-config` and `bootstrap` in [JePlatformController.Bootstrap.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Platform/JePlatformController.Bootstrap.cs) and `script`, `js/*`, `Configuration/jeAdmin.*`, `bundle.js*`, `locales*`, `cdn/*` and `fonts/*` in [JePlatformController.Assets.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Platform/JePlatformController.Assets.cs); the other indexed routes are in feature controllers: `catchup/*` in [JeCatchupController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Catchup/JeCatchupController.cs) `activity` in [JeActivityController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Activity/JeActivityController.cs), `user-settings/{userId}/bookmark*` in [JeBookmarksController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Bookmarks/JeBookmarksController.cs), `arr/calendar`, `arr/calendar/user-data` and `items/by-providers` in [JeCalendarController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Calendar/JeCalendarController.cs), the four branding-image routes and `active-streams/*` in [JeChromeController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Chrome/JeChromeController.cs), `host-compat`, `jellyfin-urls`, `admin/configuration`, `admin/settings`, `whats-new*`, `arr/validate/*` and `MaintenanceMode/*` in [JeAdminController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Admin/JeAdminController.cs), `user-settings/{userId}/settings.json`, `settings-document` and `shortcuts.json`, `reset-all-users-settings` and `apply-user-settings` in [JeSettingsController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Settings/JeSettingsController.cs), `user-settings/{userId}/hidden-content.json`, `admin/hidden-content*`, `continue-watching/hide/{itemId}` and `next-up/hide/{itemId}` in [JeHiddenContentController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/HiddenContent/JeHiddenContentController.cs), `arr/search/*` in [JeArrSearchController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/ArrSearch/JeArrSearchController.cs) and `arr/progress*` in [JeArrSearchController.Progress.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/ArrSearch/JeArrSearchController.Progress.cs), `arr/queue` and `arr/history` in [JeDownloadsController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Downloads/JeDownloadsController.cs), with `arr/requests` and `arr/requests/{requestId}/approve`/`decline` in [JeDownloadsController.Requests.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Downloads/JeDownloadsController.Requests.cs), `tag-styles`, `status-tags/*`, `audio-language-tags`, `logo/{size}/{file}`, `user-settings/{userId}/media-tags/*` and `native-poster-tags/preview/{itemId}` in [JeMediaTagsController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/MediaTags/JeMediaTagsController.cs), with `tag-cache/{userId}` and `tag-data/{userId}` in [JeMediaTagsController.TagCache.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/MediaTags/JeMediaTagsController.TagCache.cs) the admin routes `tag-styles/catalog`, `tag-cache/rebuild`, `tag-cache/summary`, `admin/leaving-soon*` and `admin/media-tags/*` in [JeMediaTagsController.Admin.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/MediaTags/JeMediaTagsController.Admin.cs), and `maintainerr/*`, `reclaimerr/*`, `leaving-soon/list`, `quality-tag-images*` and `quality-tag-image/{slug}` in its partials `JeMediaTagsController.{Maintainerr,Reclaimerr,LeavingSoon,QualityImages}.cs`, `anilist/reviews`, `translate*`, `awards/*`, `mdblist-ratings/*`, `ddd/*`, `user-settings/{userId}/ddd-triggers.json` and `elsewhere.json`, `item-stats/*`, `file-size/*` and `watch-progress/*` in [JeDetailsProvidersController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/DetailsProviders/JeDetailsProvidersController.cs), with `reviews/*` in [JeDetailsProvidersController.Reviews.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/DetailsProviders/JeDetailsProvidersController.Reviews.cs) `item-page/{itemId}` in [JeDetailsProvidersController.ItemPage.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/DetailsProviders/JeDetailsProvidersController.ItemPage.cs) and `arr/identify-url`, `arr/series-slug(s)`, `arr/links` and `arr/movie-instances` in [JeDetailsProvidersController.Arr.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/DetailsProviders/JeDetailsProvidersController.Arr.cs), `user-settings/{userId}/spoilerblur.json` and `spoiler-blur/*` in [JeSpoilerGuardController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/SpoilerGuard/JeSpoilerGuardController.cs), and `jellyseerr/*`, `tmdb/*`, `watch-providers`, `studio/{studioId}`, `boxset/{boxsetId}`, `person/{personId}`, `people/info` and `genre/{genreId}` in [JeSeerrController.cs](https://github.com/n00bcodr/Jellyfin-Enhanced/blob/main/Jellyfin.Plugin.JellyfinEnhanced/Features/Seerr/JeSeerrController.cs) and its partials `JeSeerrController.{Status,Requests,Discover,Users,Tmdb,Issues}.cs`. These upstream source links may advance beyond this versioned reference.

### Awards tag settings and refresh

Admin `AwardsTagsEnabled` (false) gates enrichment and seeds the per-user `AwardsTagsEnabled` default. Both settings and `AwardsTagsPosition` (`top-left`) follow new-user and reset-all defaults. `TagGroupCaps.Awards` defaults to 2, supports 0–10 (0 means all), and `awards` is a valid group in layout profiles, priority order, shape profiles and locked looks.

Admin-only `AwardsTagsImdb`, `AwardsTagsCertifiedFresh`, `AwardsTagsOscar`, `AwardsTagsEmmy`, `AwardsTagsLetterboxd` default true; `AwardsTagsImdbList` and `AwardsTagsLetterboxdList` accept a numeric list id or bounded `owner/slug`. Defaults are `aramil89/imdb-top-250` and `abdulwahabaa/letterboxd-top-250`. `AwardsTagsRefreshHours` defaults to 24 and is clamped to 1–168 at use. `AwardsTagsOrder` (nullable array of award ids) puts the awards in order for everyone; null, and any award it leaves out, follow `oscar`, `emmy`, `imdbTop250`, `letterboxdTop250`, `certifiedFresh`. `AwardsTagImageSizes` is a nullable JSON string such as `{"oscar":40,"imdbTop250":20}`: the size of each award's uploaded image in percent of the card's shorter side (10 to 50; 0 or absent keeps it as tall as the tags). `AwardsTagImageArrangement` is `stack` (default), `row` or `single`. Public configuration includes the gate, position, ribbon switches, order, sizes and arrangement; the existing MDBList key remains private.

`Refresh Awards Tags` (`JellyfinEnhancedRefreshAwardTags`) is a normal Jellyfin scheduled task (04:00 daily), runnable on demand by an administrator through the existing scheduled-task API. There is no new public refresh route. Fresh titles/lists are skipped; cancellations propagate. The persisted `award-tags.json` stores immutable title facts, list ranks, refresh deadlines and hashed configuration identities. Failures keep old facts and back off one hour; no-key skips all MDBList calls. Certification confirms a refresh only when its cached answer is confirmed and younger than the Awards interval; stale answers retained after an unknown-quota or reserve skip keep the one-hour retry. Certification reads only the provider's `tomatoes.certified` flag, never `fresh` or score. MDBList cache records predating that flag are invalidated separately. Wikidata retains its existing TTLs and shares a global paced query gate with Retry-After handling. `AwardTagsService` publishes changed entry facts through the tag cache's normal generation/cursor boundary. Changing provider configuration drops incompatible cached facts without a network request. Card batch and native fallback reads remain cache-only.


### Quality stream display contracts

The administrator configuration/public config and personal settings share these fields (camelCase in the browser):

| Field | Admin default | Personal default | Accepted values |
|---|---|---|---|
| `QualityAudioDisplayMode` | `highest` | `null` (inherit) | `highest`, `all` |
| `QualityVideoCodecDisplayMode` | `highest` | `null` (inherit) | `highest`, `all` |
| `QualityHdrDisplayMode` | `highest` | `null` (inherit) | `highest`, `all` |
| `QualityMinimumResolution` | `off` | `null` (inherit) | `off`, `720p`, `1080p`, `4k` |
| `QualityHideSdr` | `false` | `null` (inherit) | Boolean |

User saves trim/lowercase modes and thresholds, normalize unknown non-null values to `highest`/`off`, and preserve null inheritance. New-user seeding and reset-all-users copy the normalized admin defaults. The Media Tags admin patch endpoint rejects invalid choices; its section declarations, field fixture and binding map include these five properties. No controls are added to the main configuration form. Quality display saves leave `TagLayoutSettingsVersion` unchanged. Active effective values enter the native settings digest, so new modes and filters select their own variants. The display-mode defaults preserve the existing selection rules; the current audio resolver and cache identities are documented below.

`StreamData.DistinctQualities` is a policy-independent array of `{Category, Label, Language?}` triples. Categories are `audioInfo`, `videoCodec` and `dynamicRange`; audio labels carry each track's own channels and retain language for exact-region/base/fallback selection. Values are deduplicated without retaining paths or names. An unknown/unprobed video track contributes no SDR; a probed non-HDR track contributes SDR. Old fixture or batch facts without the array derive the same sets from streams. Highest-only detection is unchanged.

Each `QualitySummary.Categories` / `AudioByLanguage` / `AudioRegionFallback` category additionally carries `All` (ranked union), `Shared` (intersection), `LatestAll` (latest aired episode's set) and `AllSetsAgree`. These full sets are separate from the existing bounded `Values` samples. Representative uses its own stream sets; latest/shared/best use those respective arrays. Mixed compares full sets for All categories and legacy agreement for Highest categories. Empty/unprobed episodes contribute empty sets. Existing contributor access filtering rebuilds all sets from visible episodes, and Spoiler Guard removes them with their containing quality facts; the existing access `filterRevision` continues to apply. The current cache schema (`CurrentCacheSchemaVersion` in `Features/MediaTags/Services/TagCache/TagCacheService.cs`) is shared with both IndexedDB readers.

Threshold and SDR filtering precede group caps, compact presentation and overflow fitting. The threshold compares detected resolution buckets inclusively, rather than raw pixel dimensions. Native and web resolve the same labels, order and caps.

### Technical chips and movie Scenes

Quality settings add `ShowRuntimeTag`, `ShowAspectRatioTag`, `ShowFrameRateTag`, `ShowVersionsTag` (all false) and `RuntimeTagOrder`, `AspectRatioTagOrder`, `FrameRateTagOrder`, `VersionsTagOrder` (8, 9, 10, 11). `ShowBitrateTag` (false) and `BitrateTagOrder` (12) add the label `bitrate:12.3 Mbps` from the shown version's `Sources[].Bitrate`; series and seasons drop it. The Versions chip is the quality label `versions:N` (N ≥ 2: the item's listed sources with an id, else its streams' distinct source ids); series and seasons drop it; it is drawn as `quality_versions_count` ("{count} versions") or `×N` in Compact, on web and native. They are public defaults, copied to new users and by Apply defaults to all users. Personal settings use the same names in the saved document (camelCase in the web client), with nullable overrides for these categories. The Media Tags admin tab declares these switches/orders and `StatusTagsScenes` in its section modules; its patch endpoint validates booleans and orders 1–99. No new controls live on the main configuration page.

`StreamData.RunTimeTicks` belongs to the playable item (a container uses its representative episode). Video summaries carry `Width`, `AspectRatio`, `RealFrameRate`, `AverageFrameRate`, `IsInterlaced`; subtitle summaries retain `IsHearingImpaired` and `Title` alongside `DisplayTitle`. `SdhSubtitleLanguages` is a distinct language union, cloned, content-compared and stripped with subtitle facts; restricted container reads recompute it from visible contributors. Batch `/tag-data` carries the same runtime/video/accessibility facts. Hearing-impaired flags or whole-word SDH/CC title tokens set the marker without increasing subtitle chip counts.

Movie entries optionally carry `Scenes: { PostCredits: boolean, MidCredits: boolean }`. `StatusTagsScenes` defaults false on both server and user settings. The server reads exact `aftercreditsstinger` / `duringcreditsstinger` keyword names from `movie/{id}/keywords` through `TmdbResponseCache`, with a UTC-day freshness floor. Cache builds/reconciliation and enabling the admin family warm snapshots and publish them through the existing tag-cache change path. Confirmed negative results last until the next UTC day; transient failures retain a previous snapshot and retry after an hour; a provider failure pauses the remaining pass for that hour. Card batch and native reads return the last confirmed facts or nothing, without keyword requests. Missing or stale facts gather for two seconds into one background queue; the worker paces lookups at four per second, observes the same daily TTL and provider failure pause, and stops its waits and remaining movie pass when the tag-cache service is disposed. Cancelling a reader never cancels shared TMDB transport. Completed refreshes publish the movie IDs whose Scenes facts changed and invalidate only those native on-demand snapshots (and any dependent seasons/episodes). Failed or unchanged refreshes preserve existing snapshots, including when the bulk cache is disabled; enabling/disabling Scenes and provider changes compare the projected facts too. Change detection uses the live bulk entries and bounded native memo snapshots as its baselines, without retaining a separate history of movie reads. Eviction, deletion and rebuild retire the corresponding baseline; an unknown/null fact is compared with newly confirmed facts, and in-flight native builds recheck Scenes before memo publication. No key or disabled server Status/Scenes means no enrichment. Existing Status priorities win before Scenes; when both keywords exist Post-credits wins.

`LeavingSoonMaintainerrApiKey` is explicitly excluded from both user and administrator portable exports/imports, public/private configuration and runtime snapshots. It is no field of the Media Tags page: the Services tab saves it. The administrator-only core Jellyfin plugin configuration API keeps its normal credential-editing contract. Source URLs, collection names and cadence are administrator settings; private collection provenance never reaches tag clients.

Tag group cap normalization only clamps persisted values to 0–10, preserving valid values through saves and portable import/export. Effective presentation fixes Status and Age rating limits to one. Native resolution and web presentation also fix Logos to one when `LogoTagsMaxLogos` is one, including stored higher or unlimited caps and web look overrides. A two-logo policy keeps the configurable group cap.

The native renderer pixel version advances to 7 for Flush seams and centre-tab geometry. `PosterTagLayout.ProgressBarHeight` optionally supplies known progress-bar clearance in logical CSS pixels (zero for ordinary native image requests); it adds no stored setting or cache-entry field. Tight, Default and Bands retain their existing pixels.

Audio detection recognizes the Radarr/Sonarr [TRaSH-Guides Audio Formats](https://trash-guides.info/Radarr/Radarr-collection-of-custom-formats/#audio-formats) aliases in `DisplayTitle`, `Codec` and `Profile`, with specific-first matching: Atmos before carriers, Plus before DD, DTS-HD MA/HRA before DTS. E-AC-3/EAC3/DDP/DD+/Dolby Digital Plus resolve to Dolby Digital+. TrueHD Atmos and DD+ Atmos are `TRUEHD ATMOS` and `DD+ ATMOS` (`ATMOS` when the track does not name its carrier), DTS-ES retains DTS, FLAC and (L)PCM have their own labels, and AAC/Opus/MP3 retain the existing channel fallback. Highest only ranks each eligible track and takes codec and channels from the winning track. Dynamic range comes from `VideoRangeType` first (HLG and the DOVI family with its base layer in `DistinctQualities`); a missing or unknown type falls back to word-bounded title hints, and an unknown range is not SDR. Resolver version 16 retired native variants built with the earlier codec, dynamic-range, channel, Atmos-carrier and track-role facts, and the web computed-quality cache moved to naming version 10. Both have advanced with every later detection change (the current values are `PosterTagSettings.ResolverVersion` and the `namingVersion` qualitytags.js stores); the version numbers in this appendix record when each change landed. The cache version also retires derived quality facts and series summaries from the earlier detector; series/season summaries now also carry `LegacyAudio`, `LegacyAudioByLanguage` and `LegacyAudioRegionFallback`. Both consumers select these under the legacy gate for every policy, language tier and display mode.

Version-0 documents retain the previous audio detector to preserve existing chips, including ignored stored Full/Compact density values. The shared layout-version predicate controls this gate in each consumer. Normalized documents enable AC-3/DTS-HD detection. This presentation choice enters native settings digests and the web computed-quality cache identity.

The native renderer/pixel versions are now 8/8.2 to invalidate composites with the former half-width side-anchor fitting. Vertical anchors budget from logical card width, edge inset and the opposite middle group, with a gap and a half-width cap when both sides are occupied. Centre anchors retain their first chip with shaped ellipsis text when necessary, reusing its original font size, small-caps and letter spacing (including text-logo metrics); pixel 8.2 retires already-fitted text logos shaped with chip metrics; no tag-cache entry or schema changes. Existing fixtures without middle-side anchors retain their rendered pixels.

Native band rows use pixel version **8.6**: `PosterTagPlan.BandChipsThatFit` keeps a priority prefix (the first chip with no room ends the rows; only a chip that can never fit is skipped), and `RowBudget` sizes the rows for the band's tallest chips, matching the web `chipsThatFit`/`rowBudget`. The shared expectations are in `tests/fixtures/native-band-fit.json`. Language-chip shared-base pixels use version **8.5**. Versions 8.3 and 8.4 image tokens are retired; resolver and tag-cache schema versions stay unchanged. `data-je-language-label` on web chips corresponds to `LanguageTag.StyleLabel` in the native plan; this resolved presentation label is not a persisted cache-entry field.

Language code chips retain quality-chip fonts and height with tighter horizontal padding (2–4 logical pixels). Web corner language columns yield whole chips into `+N` to reserve a neighbouring centered rating or overflow indicator. A rating value that cannot fit whole is counted in overflow; it is never ellipsized. Plain legacy flag columns retain their geometry.
