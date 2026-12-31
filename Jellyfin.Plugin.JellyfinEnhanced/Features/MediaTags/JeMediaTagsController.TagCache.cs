using Microsoft.AspNetCore.Mvc;
using System.Text.Json;
using System.Security.Cryptography;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags
{
    public partial class JeMediaTagsController
    {
        [HttpGet("tag-cache/{userId}")]
        [Authorize]
        [Produces("application/json")]
        public async Task<IActionResult> GetTagCache(Guid userId, [FromQuery] long? since = null, [FromQuery] string? known = null, [FromQuery] string? after = null, [FromQuery] int? limit = null, [FromQuery] bool lean = false, [FromQuery] int? facets = null, [FromQuery] bool projected = false, [FromQuery] string? knownStrip = null, [FromQuery] string? ids = null, [FromQuery] string? knownReviews = null)
        {
            if (JellyfinEnhanced.Instance?.Configuration?.TagCacheServerMode != true)
            {
                return NotFound();
            }

            var authorizationResult = AuthorizeUserAccess(userId, out var user);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            // Whose reviews count in the averages of either answer; asked only when it carries them.
            ReviewVisibilityContext Viewer() => CreateReviewVisibilityContext(nameof(GetTagCache), "review ratings");

            // What the web client asks: the entries of the posters it shows. Everything below hands out the whole list in
            // pages and deltas; only web clients of the release before still ask for it.
            if (ids != null) return await TagEntries(user, ids, knownReviews, Viewer).ConfigureAwait(false);

            // The caller's own page loads read the tag cache: their /bootstrap may prepare their access set.
            if (UserHelper.GetCurrentUserId(User) == user.Id)
            {
                _tagCacheService.NoteTagCacheReader(user.Id);
            }

            // An idle cache (nothing showed poster tags) comes back for this
            // reader: wait for its load and catch-up so this answer is complete.
            // Returns at once when the cache is live.
            var aborted = HttpContext?.RequestAborted ?? CancellationToken.None;
            await _tagCacheService.EnsureLiveForReadAsync(aborted).ConfigureAwait(false);

            // Two at a time: each walks the whole list, and on a large library builds hundreds of MB.
            await _wholeAnswers.WaitAsync(aborted).ConfigureAwait(false);
            try
            {
                return WholeTagCache(user, Viewer, since, known, after, limit, lean, facets, projected, knownStrip);
            }
            finally
            {
                _wholeAnswers.Release();
            }
        }

        private static readonly SemaphoreSlim _wholeAnswers = new(2, 2);

        // The whole list, a page of it or what changed since a cursor, as `user` may see it.
        private IActionResult WholeTagCache(JUser user, Func<ReviewVisibilityContext> viewer, long? since, string? known, string? after, int? limit, bool lean, int? facets, bool projected, string? knownStrip)
        {
            // Version/timestamp come from the same generation capture as the
            // cache contents (see GetCacheForUser): a cursor newer than the
            // returned items would let clients skip updates permanently, and a
            // mixed pre-publish stamp (timestamp 0) would disable their delta
            // refresh entirely.
            // Spoiler Guard tag-strip: when SpoilerBlur is on with any tag-relevant
            // strip toggle, walk the cache and zero out matching fields for unwatched
            // episodes whose parent series is in the spoiler list. Needed because the
            // JE tag-pipeline reads serverCache BEFORE GetTagData, so card overlays
            // would still leak despite the toggle. Mirrors the per-batch strip in GetTagData;
            // the logic lives in SpoilerTagDataStripper (shared with native poster tags).
            var spCfg = JellyfinEnhanced.Instance?.Configuration;
            // The user's effective Spoiler Guard strip policy, or null when nothing needs
            // stripping for them. Strict-read so corruption is observable (rate-limited
            // warn) rather than silently passing through. Resolved BEFORE the cache
            // read so a delta request can include the guarded entries (below).
            // Loaded for the resolved user, not the route value: an empty route id
            // resolves to the caller, whose own guard must still apply.
            var spPolicy = Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStripper.IsConfigured(spCfg)
                ? Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStripper.CreatePolicy(spCfg, LoadSpoilerStateForTagStrip(user.Id))
                : null;
            // Every walk below (riders and strips) checks every movie's collection
            // scope: one batch per request resolves the opted collections once.
            var movieScope = spPolicy != null ? new Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.MovieScopeBatch(spPolicy.State) : null;

            // A delta (?since=) only carries entries the library changed, but a
            // guarded entry is also rewritten by this user's PLAYED state: an
            // episode watched since their last load is no longer stripped, one
            // just added to their guard list now is. Clients keep the cache
            // across page loads (tag-cache-store.js), so every guarded entry
            // rides along with each delta: a guard list's worth of entries,
            // stripped below exactly like a full load, instead of the whole cache
            // (and left out of the body when the client already holds them
            // unchanged, see `stripState` below).
            Func<string, Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry, bool>? guardedRider =
                since.HasValue && spPolicy != null
                    ? (key, e) => _spoilerTagDataStripper.GetGuardedKind(spPolicy.State, key, e, movieScope) != null
                    : null;
            // Fingerprint of how this user's entries are filtered and stripped:
            // which cache entries their access excludes (from the same access
            // set that filtered `items`, see GetCacheForUser) and, under Spoiler
            // Guard, the effective strip flags and the set of guarded entries. A
            // full load and a delta compute the same value (every guarded entry
            // rides on a delta), and it changes exactly when a delta could not
            // correct a stored copy: an entry no longer visible to the user, an
            // item leaving the guard set, or the strip policy changing, so the
            // client replaces its copy instead (tags/tag-pipeline.js).
            var stripFingerprint = "none";
            // Every id the user can see, from the access set an access reconcile chose its entries under (below);
            // sent only with a reconcile.
            string[]? reconcileVisible = null;

            // Server clock at capture (taken before reading the cache, so it never
            // post-dates the data): clients order stored snapshots by it. Unlike
            // the cache version, it keeps moving forward across a restart that
            // restores an older on-disk cache.
            var servedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            // The body is serialized here, once, into the bytes that are sent AND
            // hashed for the ETag (see Respond below) — with the options MVC's
            // formatter would have applied to Ok(payload), so it is the same body.
            // `lean=true` (the web client) writes the entries without the stream
            // facts no web reader uses (Services/TagCache/TagCacheLeanWire.cs); the body is
            // otherwise the same, and its ETag differs from the default form's.
            var jsonOptions = lean ? TagCacheLeanJsonOptions() : TagCacheJsonOptions();

            // A full load for a user without a Spoiler Guard strip is exactly the
            // generation's entries their access set admits, so its serialized
            // `items` is shared across requests and users with the same access
            // (every unrestricted user, typically): after a rebuild every client
            // downloads the whole cache, and re-serializing tens of MB per client
            // used to take seconds of CPU and hundreds of MB each. Those clients
            // arrive together, so the serialization runs one at a time and the
            // waiters find the first one's copy. While the cache is being
            // mutated nothing is shared (TryGetSerializedItems reports it not
            // shareable) and the request is serialized on its own below, like
            // the delta and strip paths.
            // A paged full load (`limit`, then `after` = the previous page's `next`): one bounded page of the
            // same generation. Its strip fingerprint covers every guarded entry, as a delta's does, so every
            // page and the catch-up delta carry the same filterRevision. The fingerprint depends only on which
            // entries are guarded (keys, Type and SeriesId, which no projection changes), so it is computed from
            // the guarded keys; only the page's own entries are stripped, and a movie those keys count as guarded
            // stays guarded there (its collection lookup is not repeated, so it cannot fail in between).
            if (!since.HasValue && limit is > 0)
            {
                var pageItems = _tagCacheService.GetCachePageForUser(user, string.IsNullOrEmpty(after) ? null : after, Math.Clamp(limit.Value, 100, 5000), out var pageVersion, out var pageTimestamp, out var pageAccess, out var next);
                if (spPolicy != null)
                {
                    var pageGuardedKeys = _tagCacheService.GetAccessibleKeysWhere(user, (key, e) => _spoilerTagDataStripper.GetGuardedKind(spPolicy.State, key, e, movieScope) != null);
                    stripFingerprint = Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStripper.TagCacheFingerprint(spPolicy, pageGuardedKeys);
                    _spoilerTagDataStripper.StripTagCache(spPolicy, user, pageItems, pageGuardedKeys, movieScope: movieScope);
                }

                return Respond(pageVersion, pageTimestamp, pageAccess, Services.TagCachePieces.Of(pageItems, jsonOptions), pageItems.Count, null, next);
            }

            if (!since.HasValue && spPolicy == null)
            {
                // The shared copy is kept per form (default or lean).
                if (_tagCacheService.TryGetSerializedItems(user, lean, out var sharedVersion, out var sharedTimestamp, out var sharedAccessRevision, out var sharedItemsJson, out var sharedCount, out var shareable))
                {
                    return Respond(sharedVersion, sharedTimestamp, sharedAccessRevision, sharedItemsJson, sharedCount);
                }

                if (shareable)
                {
                    _tagCacheSerializationGate.Wait();
                    try
                    {
                        if (!_tagCacheService.TryGetSerializedItems(user, lean, out sharedVersion, out sharedTimestamp, out sharedAccessRevision, out sharedItemsJson, out sharedCount, out _))
                        {
                            var sharedItems = _tagCacheService.GetShareableCacheForUser(user, lean, out sharedVersion, out sharedTimestamp, out sharedAccessRevision, out var shareKey);
                            sharedItemsJson = Services.TagCachePieces.Of(sharedItems, jsonOptions);
                            sharedCount = sharedItems.Count;
                            if (shareKey != null)
                            {
                                _tagCacheService.StoreSerializedItems(shareKey, sharedItemsJson, sharedCount);
                            }
                        }
                    }
                    finally
                    {
                        _tagCacheSerializationGate.Release();
                    }

                    return Respond(sharedVersion, sharedTimestamp, sharedAccessRevision, sharedItemsJson, sharedCount);
                }
            }

            // A delta caller that can apply facet patches (`facets=1`, with the filter its copy was made
            // under): the walk also names the entries whose only change since the cursor is their facets.
            var facetCandidates = since.HasValue && known != null && facets == 1 ? new Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheFacetCandidates() : null;
            var items = _tagCacheService.GetCacheForUser(user, out var cacheVersion, out var cacheTimestamp, out var accessRevision, out var removed, since, guardedRider, facetCandidates);

            // A delta under a strip: the guarded keys of `items` (every guarded entry rides along), for the
            // digest of what was sent for them (`stripState`, below).
            var guardedKeys = guardedRider != null ? new List<string>() : null;
            if (spPolicy != null)
            {
                stripFingerprint = _spoilerTagDataStripper.StripTagCache(spPolicy, user, items, guardedKeys, movieScope: movieScope);
            }

            Services.TagCachePieces? facetsJson = null;
            long facetFloor = 0;
            // A caller whose filter differs only in access reconciles its copy from this delta (`visible` drops
            // what it can no longer see). The entries it still sees whose projection may differ from its copy (a
            // series' facts from an episode it lost, a collection's Custom Tag or Leaving fact, anything drawn
            // from an entry this delta carries) kept their LastUpdated, so they ride along freshly projected
            // (see GetReconcileForUser). With `projected` (a client whose copy still lacked a visible id after the
            // first reconcile) every visible entry whose facts depend on access rides along. The walk runs again
            // only on that mismatch.
            var reconcile = since.HasValue && known != null && !string.Equals(known, FilterRevisionOf(accessRevision), StringComparison.Ordinal);
            if (reconcile)
            {
                items = _tagCacheService.GetReconcileForUser(user, since.GetValueOrDefault(), guardedRider, projected, out cacheVersion, out cacheTimestamp, out accessRevision, out removed, out reconcileVisible);
                if (spPolicy != null)
                {
                    guardedKeys?.Clear();
                    stripFingerprint = _spoilerTagDataStripper.StripTagCache(spPolicy, user, items, guardedKeys, movieScope: movieScope);
                }
            }
            else if (facetCandidates is { ContentStamps.Count: > 0 })
            {
                // The caller's copy is current under this filter: an entry whose only change since its cursor is
                // its facets goes as a patch of the five facets and its latest-episode and Status facts (as this
                // user receives them, never guarded), applied to the copy's entry. Everything else goes whole, as
                // before.
                var patches = new Dictionary<string, Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheFacetPatch>(facetCandidates.ContentStamps.Count, StringComparer.Ordinal);
                foreach (var (key, contentStamp) in facetCandidates.ContentStamps)
                {
                    if (items.Remove(key, out var entry)) patches[key] = Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheFacetPatch.From(entry, contentStamp);
                }

                if (patches.Count > 0)
                {
                    facetsJson = Services.TagCachePieces.Of(patches, jsonOptions);
                    facetFloor = facetCandidates.Floor;
                }
            }

            // `items` is final (post Spoiler Guard strip above); serialized once.
            if (guardedKeys != null)
            {
                // The riders' stripped bytes change with the user's played state, not with LastUpdated, so the
                // delta states their digest (`stripState`). A client that applied a delta with that digest holds
                // exactly those bytes; when it names the current one (`knownStrip`) on the plain path (its `known`
                // is the current filter: no reconcile, whose riders always go), the guarded entries not changed
                // since its cursor are left out. filterRevision still covers every guarded entry.
                // A guarded key the delta also names as removed (stored again under a stamp older than its removal)
                // is never left out: the client drops a removed id the items do not carry.
                var plain = known != null && !reconcile
                    && !Array.Exists(removed, key => guardedKeys.BinarySearch(key, StringComparer.Ordinal) >= 0);
                var deltaJson = Services.TagCacheResponseBody.SerializeDeltaItems(jsonOptions, items, guardedKeys, knownStrip, plain ? since : null, out var stripState, out var deltaCount);
                // Facet patches (never guarded) travel beside the items as on the unguarded path.
                return Respond(cacheVersion, cacheTimestamp, accessRevision, deltaJson, deltaCount, removed, facetsJson: facetsJson, facetFloor: facetFloor, stripState: stripState);
            }

            var itemsJson = Services.TagCachePieces.Of(items, jsonOptions);
            return Respond(cacheVersion, cacheTimestamp, accessRevision, itemsJson, items.Count, removed, facetsJson: facetsJson, facetFloor: facetFloor);

            string FilterRevisionOf(string access) => Convert.ToHexString(
                SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(access + "#" + stripFingerprint + "#ratings:" + Services.TagCacheService.SourceRatingsConfigured)), 0, 12);

            // The rest of the response — review ratings, filterRevision, body,
            // ETag/304 — for either source of `items`.
            IActionResult Respond(long version, long timestamp, string access, Services.TagCachePieces itemsBytes, int itemCount, string[]? removedIds = null, string? next = null, Services.TagCachePieces? facetsJson = null, long facetFloor = 0, string? stripState = null)
            {
                // The poster review chips resolve from this map instead of asking
                // /reviews/ratings for every page of cards: it holds the average for
                // every item of their libraries that has a rated review visible to THIS viewer (same
                // reviews, same visibility rule and same rating filter as that
                // endpoint), keyed "mediaType:tmdbKey". A key that is absent has no
                // visible rated review. Sent with full loads and deltas alike, since
                // reviews change independently of the tag cache; null (omitted) when
                // the chips are switched off, which tells the client to skip them, or when the
                // reviews cannot be read: the client then asks reviews/ratings, which says so.
                var reviewRatings = VisibleReviewRatings(user, viewer);

                var filterRevision = FilterRevisionOf(access);
                // The same fingerprint without the access part: when only access changed (an item the user cannot
                // see was added, or one they could see was hidden), a delta can still correct a stored copy by
                // dropping what is no longer `visible`; any other change still needs a full download.
                var filterBase = Convert.ToHexString(
                    SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(stripFingerprint + "#ratings:" + Services.TagCacheService.SourceRatingsConfigured)), 0, 12);
                // From the reconcile's own access set: one resolved again here, after an access change during the
                // request, could name an id the entries were chosen without, and the client would keep a copy no
                // later reconcile repairs.
                var visible = since.HasValue && known != null && !string.Equals(known, filterRevision, StringComparison.Ordinal)
                    ? reconcileVisible
                    : null;

                // Body { version, timestamp, servedAt, filterRevision, [removed,] count, items,
                // reviewRatings }, assembled around the serialized items without
                // another serialization. The ETag is a hash of the FINAL response
                // body minus servedAt (see TagCacheResponseBody.ETag), not of
                // cacheVersion: two users at the same version can legitimately
                // receive different stripped bodies, and an ETag keyed on version
                // alone would let one user's stripped body satisfy another user's
                // conditional request.
                var body = Services.TagCacheResponseBody.Compose(
                    jsonOptions,
                    version,
                    timestamp,
                    servedAt,
                    filterRevision,
                    itemCount,
                    itemsBytes,
                    reviewRatings == null ? null : JsonSerializer.SerializeToUtf8Bytes(reviewRatings, jsonOptions),
                    removedIds,
                    filterBase,
                    visible,
                    next,
                    // Each form has its own validator, also where their bytes agree (an empty delta).
                    lean ? "lean" : null,
                    facetsJson,
                    facetFloor,
                    stripState);

                // no-cache (not no-store): the client may keep a copy to revalidate against,
                // but must always revalidate. Freshness is unchanged, this only avoids
                // re-sending an unchanged multi-MB body.
                Response.Headers["Cache-Control"] = "private, no-cache";
                Response.Headers["ETag"] = body.ETag;

                if (Shared.Tmdb.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], body.ETag))
                {
                    return StatusCode(304);
                }

                return body.ToActionResult();
            }
        }

        // The JsonSerializerOptions of the formatter MVC runs for an
        // application/json ObjectResult on this host. GetTagCache serializes its
        // own body (once, into the bytes it sends and hashes), so it has to use
        // exactly what Ok(payload) would have: resolved the way MVC's selector
        // does — the first registered JSON formatter that writes
        // application/json (Jellyfin registers its own PascalCase profile
        // formatter ahead of the default one) — and cached, since the formatter
        // list is fixed for the process. The one difference: a copy that leaves
        // out TagCacheEntry.LatestEpisodeId and StatusEpisodeIds, which only the
        // server's per-user filter reads (the disk snapshot keeps them).
        private static JsonSerializerOptions? _tagCacheJsonOptions;

        // One shareable full-load serialization at a time (see GetTagCache):
        // waiters re-check the shared copy once they get in, so a burst of
        // clients after a rebuild costs one serialization, not one each.
        private static readonly SemaphoreSlim _tagCacheSerializationGate = new(1, 1);

        private JsonSerializerOptions TagCacheJsonOptions()
        {
            var options = _tagCacheJsonOptions;
            if (options != null) return options;

            var formatters = HttpContext.RequestServices.GetRequiredService<IOptions<MvcOptions>>().Value.OutputFormatters;
            foreach (var formatter in formatters)
            {
                if (formatter is Microsoft.AspNetCore.Mvc.Formatters.SystemTextJsonOutputFormatter json
                    && json.SupportedMediaTypes.Any(type =>
                        Microsoft.Net.Http.Headers.MediaTypeHeaderValue.TryParse(type, out var parsed)
                        && parsed.MediaType.Equals("application/json", StringComparison.OrdinalIgnoreCase)))
                {
                    options = json.SerializerOptions;
                    break;
                }
            }

            options ??= HttpContext.RequestServices.GetRequiredService<IOptions<Microsoft.AspNetCore.Mvc.JsonOptions>>().Value.JsonSerializerOptions;
            options = new JsonSerializerOptions(options)
            {
                TypeInfoResolver = System.Text.Json.Serialization.Metadata.JsonTypeInfoResolver.WithAddedModifier(
                    options.TypeInfoResolver ?? new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver(),
                    static typeInfo =>
                    {
                        if (typeInfo.Type != typeof(Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry)) return;
                        foreach (var property in typeInfo.Properties)
                        {
                            // By CLR name: the JSON name follows the host's naming policy.
                            if (property.AttributeProvider is System.Reflection.PropertyInfo clrProperty
                                && (clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry.LatestEpisodeId)
                                    || clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry.StatusEpisodeIds)
                                    || clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry.QualityEpisodeIds)
                                    || clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry.OtherFileIds)
                                    || clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry.VersionOf)
                                    || clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry.GenresFromEpisode)
                                    || clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry.NextEpisodePremiere)))
                            {
                                property.ShouldSerialize = static (_, _) => false;
                            }
                        }
                    }),
            };
            _tagCacheJsonOptions = options;
            return options;
        }

        // TagCacheJsonOptions plus the lean projection (Services/TagCache/TagCacheLeanWire.cs), built once.
        private static JsonSerializerOptions? _tagCacheLeanJsonOptions;

        private JsonSerializerOptions TagCacheLeanJsonOptions() =>
            _tagCacheLeanJsonOptions ??= Services.TagCacheLeanWire.Options(TagCacheJsonOptions());

        [HttpPost("tag-data/{userId}")]
        [Authorize]
        [Produces("application/json")]
        public async Task<IActionResult> GetTagData(
            Guid userId,
            [FromBody] string[] ids,
            [FromQuery] string? mediaSourceId = null,
            [FromQuery] bool latestEpisode = false,
            [FromQuery] bool qualitySummary = true)
        {
            var authorizationResult = AuthorizeUserAccess(userId, out var user);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            if (ids == null || ids.Length == 0)
            {
                return BadRequest(new { error = "ids array required" });
            }

            if (ids.Length > 200)
            {
                return BadRequest(new { error = "Maximum 200 items per request" });
            }

            // A selected version must go through the same projection as the normal
            // tag-data path. Filtering here prevents details-page callers from
            // bypassing MediaStreamLanguageResolver and losing Matroska BCP-47
            // regions (for example en-US -> eng).
            //
            // Keeping this selection inside tag-data also means future callers do
            // not need a second language-resolution implementation.
            List<MediaSourceInfo> SelectTagDataMediaSources(
                IEnumerable<MediaSourceInfo> sources)
            {
                if (string.IsNullOrWhiteSpace(mediaSourceId))
                {
                    return sources.ToList();
                }

                return sources
                    .Where(source => string.Equals(
                        source.Id,
                        mediaSourceId,
                        StringComparison.OrdinalIgnoreCase))
                    .ToList();
            }

            // Subtitle languages for the Language Tags overlay, the way the server
            // tag cache stores them (TagCacheService.ExtractMediaData): lower-cased,
            // languageless codes ("und", "mul", "qaa"…) dropped, one per language however many SDH tracks carry
            // it, forced-only languages left out. Subtitle languages are Jellyfin's
            // own (the Matroska BCP-47 reader only aligns audio tracks).
            // With onlySdh, those with a track for the hard of hearing (TagCacheEntry.SdhSubtitleLanguages).
            static string[] TagDataSubtitleLanguages(List<MediaSourceInfo> sources, bool onlySdh = false) => sources
                .SelectMany(source => (IEnumerable<MediaStream>?)source.MediaStreams ?? Array.Empty<MediaStream>())
                .Where(stream => stream.Type == MediaStreamType.Subtitle && !stream.IsForced
                    && (!onlySdh || SubtitleAccessibility.IsSdh(stream.IsHearingImpaired, stream.Title, stream.DisplayTitle)))
                .Select(stream => Services.TagCacheService.NormalizeStreamLanguage(stream.Language))
                .OfType<string>()
                .Distinct(StringComparer.Ordinal)
                .ToArray();

            // The video, audio and subtitle tracks, with only the fields the tag renderers need. A guarded title's
            // (hideNames) go without Title and DisplayTitle, whose getter prepends the raw Title: on renamed or
            // user-muxed files both commonly carry the episode name, which would undo SpoilerReplaceTitle. The
            // client reads SDH from those names, so what they say about it is in IsHearingImpaired instead.
            // A guarded title's forced subtitles are listed; any other title's are not.
            List<object> TagDataStreams(List<MediaSourceInfo> sources, string? path, bool hideNames) => sources
                .SelectMany(source => MediaStreamLanguageResolver.Resolve(source, path, _matroskaLanguageCache).Select(r => (SourceId: source.Id, Resolved: r)))
                .Where(track => track.Resolved.Stream.Type is MediaStreamType.Video or MediaStreamType.Audio
                    || (track.Resolved.Stream.Type == MediaStreamType.Subtitle && (hideNames || !track.Resolved.Stream.IsForced)))
                .Select(track =>
                {
                    var s = track.Resolved.Stream;
                    return (object)new
                    {
                        Type = s.Type.ToString(),
                        SourceId = track.SourceId,
                        Language = track.Resolved.Language,
                        Codec = s.Codec,
                        CodecTag = s.CodecTag,
                        Profile = s.Profile,
                        Height = s.Height,
                        Width = s.Width,
                        AspectRatio = s.AspectRatio,
                        RealFrameRate = s.RealFrameRate,
                        AverageFrameRate = s.AverageFrameRate,
                        IsInterlaced = s.IsInterlaced,
                        IsHearingImpaired = hideNames ? SubtitleAccessibility.IsSdh(s.IsHearingImpaired, s.Title, s.DisplayTitle) : s.IsHearingImpaired,
                        Title = hideNames ? null : s.Title,
                        Channels = s.Channels,
                        ChannelLayout = s.ChannelLayout,
                        VideoRangeType = s.VideoRangeType,
                        VideoRange = s.Type == MediaStreamType.Video ? Shared.MediaTags.PosterTags.Resolution.QualityTagRules.CoarseRange(s.VideoRangeType.ToString(), s.VideoRange.ToString()) : null,
                        DisplayTitle = hideNames ? null : s.DisplayTitle,
                    };
                })
                .ToList();

            // Age rating for the Age Rating Tags overlay. Seasons/Episodes rarely
            // carry their own, so fall back to the Series — resolved here (not on
            // the client) so batch mode matches the server tag cache, which does
            // the same in TagCacheService.BuildEntryForItem. The series-level age
            // rating is never spoiler-stripped (it reveals nothing about the plot
            // and Jellyfin shows it in the series header), but an Episode/Season's
            // OWN rating can differ from the series (a TV-MA episode of a TV-14
            // show) and Jellyfin never displays it — so the Spoiler Guard stubs
            // below pass seriesOnly when ratings are stripped.
            // A batch is typically one series' worth of episodes, so the parent
            // lookup is memoized per request rather than repeated per item.
            var seriesRatingMemo = new Dictionary<Guid, string?>();
            // Library id for the tag look rules, as the server tag cache stores
            // it (Seasons/Episodes take their Series'), memoized per series.
            var seriesLibraryMemo = new Dictionary<Guid, string?>();
            string? TagDataLibraryId(BaseItem tagItem) => Jellyfin.Plugin.JellyfinEnhanced.Shared.Library.ItemLibraryResolver.Resolve(_libraryManager, tagItem, null, seriesLibraryMemo);
            // Custom tag rule ids, as the server tag cache stores them, with collection
            // matches only for collections this user can access. The Spoiler Guard stubs
            // drop them with the genres (SpoilerStripTags): a tag or collection label can
            // be a plot fact.
            var customSeriesMemo = new Dictionary<Guid, BaseItem?>();
            string[]? TagDataCustomTags(BaseItem tagItem) => _tagCacheService.GetCustomTags(tagItem, user, customSeriesMemo);
            // A season without genres of its own has its series', as in its cache entry. The browser cannot tell a series
            // without genres from one whose genres are hidden, so it is said here.
            string[]? TagDataGenres(BaseItem tagItem)
            {
                if (tagItem.Genres is { Length: > 0 } || tagItem is not MediaBrowser.Controller.Entities.TV.Season { SeriesId: var parentId } || parentId == Guid.Empty) return tagItem.Genres;
                if (!customSeriesMemo.TryGetValue(parentId, out var parent)) customSeriesMemo[parentId] = parent = _libraryManager.GetItemById<BaseItem>(parentId);
                return parent?.Genres ?? tagItem.Genres;
            }

            string? ResolveTagDataOfficialRating(BaseItem tagItem, bool seriesOnly = false)
            {
                if (!seriesOnly && !string.IsNullOrWhiteSpace(tagItem.OfficialRating))
                {
                    return tagItem.OfficialRating;
                }

                var parentSeriesId = tagItem switch
                {
                    MediaBrowser.Controller.Entities.TV.Episode e => e.SeriesId,
                    MediaBrowser.Controller.Entities.TV.Season s => s.SeriesId,
                    _ => Guid.Empty,
                };
                if (parentSeriesId == Guid.Empty)
                {
                    return null;
                }

                if (!seriesRatingMemo.TryGetValue(parentSeriesId, out var parentRating))
                {
                    parentRating = _libraryManager.GetItemById<BaseItem>(parentSeriesId)?.OfficialRating;
                    parentRating = string.IsNullOrWhiteSpace(parentRating) ? null : parentRating;
                    seriesRatingMemo[parentSeriesId] = parentRating;
                }

                return parentRating;
            }

            // Spoiler Guard short-circuit: when the master switch + any tag-relevant
            // strip toggle are on and the user has entries in their spoiler list, skip
            // tag data for unwatched episodes. Loaded once per request (not per item).
            // Title replacement / overview strip MUST also enter the stub path, else
            // the non-stub projection leaks raw item.Path / DisplayTitle / MediaSource
            // path+name despite SpoilerReplaceTitle — closing this per-batch endpoint too.
            // Per-category overrides apply on top of admin policy (same "opt-out wins"
            // contract as ShouldStrip); see SpoilerTagDataStripper.CreatePolicy.
            var spoilerCfg = JellyfinEnhanced.Instance?.Configuration;
            Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagStripPolicy? spoilerPolicy = null;
            if (Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStripper.IsConfigured(spoilerCfg))
            {
                // The resolved user's state (see GetTagCache): an empty route id is the caller.
                spoilerPolicy = Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStripper.CreatePolicy(spoilerCfg, LoadSpoilerStateForTagStrip(user.Id));
            }
            var stripTagsEnabled = spoilerPolicy != null;
            // One collection-scope batch for every movie in this request.
            var spoilerMovieScope = spoilerPolicy != null ? new Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.MovieScopeBatch(spoilerPolicy.State) : null;
            var spStripGenres = spoilerPolicy?.StripGenres == true;
            var spStripRatings = spoilerPolicy?.StripRatings == true;
            var spReplaceTitle = spoilerPolicy?.ReplaceTitle == true;

            // Status Tags dates (Unix ms, like the server tag cache's entries; null
            // is omitted). The episode-derived facts (LatestEpisodeAdded and the
            // schedule/milestone facts) cost one episode query per Series/Season,
            // so they are only resolved when the client's Status Tags ask for them
            // (?latestEpisode=true), and through the user so only episodes they can
            // see count (the server cache gets the same rules from
            // StatusTagsEpisodeFacts and filters them per user instead).
            long? TagDataPremiereDate(BaseItem tagItem) =>
                tagItem is MediaBrowser.Controller.Entities.Movies.Movie
                    || tagItem is MediaBrowser.Controller.Entities.TV.Series
                    || tagItem is MediaBrowser.Controller.Entities.TV.Episode
                    ? Services.TagCacheService.ToUnixMilliseconds(tagItem.PremiereDate)
                    : null;
            string? TagDataSeriesStatus(BaseItem tagItem) =>
                tagItem is MediaBrowser.Controller.Entities.TV.Series statusSeries ? statusSeries.Status?.ToString() : null;
            // A few sorted, limited queries per container (never every episode),
            // once per container per request.
            var episodeFactsMemo = new Dictionary<Guid, (long? LatestAdded, Services.StatusTagsEpisodeFacts? Facts)>();
            var factsNow = DateTime.UtcNow;
            (long? LatestAdded, Services.StatusTagsEpisodeFacts? Facts) TagDataEpisodeFacts(BaseItem tagItem)
            {
                // A collection: its newest member this user can see ("Just Added" reads it instead of
                // the collection's own DateCreated, which a library scan can reset).
                if (latestEpisode && tagItem is MediaBrowser.Controller.Entities.Movies.BoxSet tagCollection)
                {
                    if (episodeFactsMemo.TryGetValue(tagItem.Id, out var collectionMemo)) return collectionMemo;
                    long? newestMember = null;
                    try
                    {
                        foreach (var member in _libraryManager.MembersFor(tagCollection, user))
                        {
                            if (!Services.TagCacheService.IsDatedCollectionMember(member)) continue;
                            if (Services.TagCacheService.ToUnixMilliseconds(member.DateCreated) is { } added && (newestMember == null || added > newestMember)) newestMember = added;
                        }
                    }
                    catch (Exception ex)
                    {
                        // One unreadable collection must not fail the batch: it just shows no badge.
                        _logger.Warning($"[TagData] Failed to read the members of collection {tagItem.Id}: {ex.Message}");
                        newestMember = null;
                    }

                    return episodeFactsMemo[tagItem.Id] = (newestMember, null);
                }

                if (!latestEpisode || tagItem is not (MediaBrowser.Controller.Entities.TV.Series or MediaBrowser.Controller.Entities.TV.Season))
                {
                    return (null, null);
                }

                if (episodeFactsMemo.TryGetValue(tagItem.Id, out var memo)) return memo;
                return episodeFactsMemo[tagItem.Id] = Services.StatusTagsEpisodeLookup.Load(_libraryManager, tagItem, () => new InternalItemsQuery(user)
                {
                    ParentId = tagItem.Id,
                    IncludeItemTypes = new[] { BaseItemKind.Episode },
                    Recursive = true,
                    IsVirtualItem = false,
                    DtoOptions = new DtoOptions(false) { EnableImages = false, EnableUserData = false },
                }, factsNow);
            }

            // The Series/Movie stubs carry no provider ids, but a trending rank is
            // not a spoiler, so the Status Tags get the TMDB id on its own (the
            // server tag cache's strip keeps TmdbId the same way).
            string? TagDataTmdbId(BaseItem tagItem) =>
                tagItem.ProviderIds?.TryGetValue("Tmdb", out var tmdbId) == true && !string.IsNullOrEmpty(tmdbId) ? tmdbId : null;

            // Hydrate through the viewer before enrichment; denied ids never trigger upstream requests.
            var accessibleItems = ids.Where(id => Guid.TryParse(id?.Trim(), out _))
                .Select(id => _libraryManager.FindItem(Guid.Parse(id.Trim()), user))
                .Where(item => item != null).Select(item => item!).ToArray();
            await _tagCacheService.WarmSourceRatingsForRequestAsync(accessibleItems, HttpContext?.RequestAborted ?? CancellationToken.None).ConfigureAwait(false);
            await _tagCacheService.WarmLogosForItemsAsync(accessibleItems, HttpContext?.RequestAborted ?? CancellationToken.None).ConfigureAwait(false);
            _tagCacheService.QueueScenesRefresh(accessibleItems);
            var results = new List<object>(accessibleItems.Length);

            if (stripTagsEnabled && spoilerMovieScope != null) SpoilerTagDataStripper.NameSeries(spoilerPolicy!, accessibleItems, spoilerMovieScope);

            // The files of all of them, and of the episodes that stand for a series or season, in two questions.
            var firstEpisodes = accessibleItems.Where(item => item is MediaBrowser.Controller.Entities.TV.Series or MediaBrowser.Controller.Entities.TV.Season)
                .DistinctBy(item => item.Id).ToDictionary(item => item.Id, item => TagEpisodeSelector.LikelyFirst(_libraryManager, item, user));
            var media = _tagCacheService.ReadMedia([.. accessibleItems.Where(item => !item.IsFolder), .. firstEpisodes.Values.OfType<BaseItem>()]);
            IReadOnlyList<MediaSourceInfo> MediaOf(BaseItem item) => media.TryGetValue(item.Id, out var source) ? [source] : _libraryManager.FilesFor(item, user);

            // Process items sequentially (Jellyfin library manager is not fully thread-safe for GetMediaSources).
            foreach (var item in accessibleItems)
            {
                var kind = item.GetBaseItemKind();
                var isContainer = kind == BaseItemKind.Series || kind == BaseItemKind.Season;
                var spoilerStub = stripTagsEnabled
                    ? _spoilerTagDataStripper.GetTagDataStub(spoilerPolicy!, user, item, spoilerMovieScope)
                    : Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStub.None;
                // A further file or an extra of a guarded title has no tags of its own to keep.
                if (spoilerStub != SpoilerTagDataStub.None && item is Video and not (MediaBrowser.Controller.Entities.Movies.Movie or MediaBrowser.Controller.Entities.TV.Episode))
                {
                    results.Add(new { Id = item.Id, Type = kind.ToString() });
                    continue;
                }

                // What the tags say of all its episodes or members, as the server cache has it. Without an entry for the
                // container (cache off, idle or excluded) this reads the media of every episode, and says nothing of a
                // collection; callers that never show it (the details page's audio languages) opt out.
                var hidesTags = spStripGenres && spoilerStub != SpoilerTagDataStub.None;
                var containerTags = qualitySummary && (isContainer || kind == BaseItemKind.BoxSet) && !hidesTags
                    ? _tagCacheService.GetContainerTagsForUser(item, user) : null;
                var stubSummary = containerTags?.QualitySummary is { } namedSummary && spoilerPolicy?.SanitizeTitleStreams == true ? SpoilerTagDataStripper.WithoutNames(namedSummary) : containerTags?.QualitySummary;

                var ofSeries = (item as MediaBrowser.Controller.Entities.TV.Season)?.SeriesId is { } parent && parent != Guid.Empty ? parent.ToString("N") : null;
                // A season that shows (no stub) keeps its tags, but its scores are its guarded show's: as in the cache entry.
                var hidesScores = spStripRatings && kind == BaseItemKind.Season && _spoilerTagDataStripper.IsGuarded(spoilerPolicy!.State, item.Id, kind.ToString(), ofSeries);

                // First episode lookup for Series/Season
                object? firstEpisodeData = null;
                if (isContainer && !hidesTags)
                {
                    // Use the same stream-bearing episode as the server cache,
                    // retaining user access filters for this request-time lookup.
                    var epRef = TagEpisodeSelector.GetFirstEpisode(_libraryManager, item, user, firstEpisodes.GetValueOrDefault(item.Id), episode => TagEpisodeSelector.HasAudioOrVideoStreams(MediaOf(episode)));
                    if (epRef != null && spoilerPolicy != null && _spoilerTagDataStripper.IsGuarded(spoilerPolicy.State, item.Id, kind.ToString(), ofSeries))
                    {
                        // Asked for by its id it comes without tags as long as it is unwatched. What stands on the poster of a
                        // show or season has the rule of that one: its facts come here, stripped as in the cache entry.
                        var facts = _spoilerTagDataStripper.StripEntry(spoilerPolicy, user, item, _tagCacheService.BuildFirstEpisodeFacts(kind, ofSeries, epRef, user, media.GetValueOrDefault(epRef.Id)), out _);
                        if (facts.StreamData is { } streamData)
                        {
                            firstEpisodeData = new
                            {
                                Id = epRef.Id,
                                Type = epRef.GetBaseItemKind().ToString(),
                                Genres = facts.Genres,
                                NeedsStreamFetch = false,
                                Name = streamData.ItemName,
                                Path = streamData.ItemPath,
                                RunTimeTicks = streamData.RunTimeTicks,
                                Source = facts.Source,
                                Edition = facts.Edition,
                                MediaStreams = streamData.Streams,
                                MediaSources = streamData.Sources,
                                DistinctQualities = streamData.DistinctQualities,
                            };
                        }
                    }
                    else if (epRef != null)
                    {
                        // The frontend fetches this episode's region-aware stream
                        // projection from tag-data and shares it across renderers.
                        firstEpisodeData = new
                        {
                            Id = epRef.Id,
                            Type = epRef.GetBaseItemKind().ToString(),
                            Genres = epRef.Genres,
                            NeedsStreamFetch = true
                        };
                    }
                }

                // Spoiler Guard tag-strip: for an unwatched Episode of a guarded
                // series, return an Id+Type-only stub so the frontend tag renderers
                // draw nothing. The pipeline still treats the item as processed
                // (no retry loop) — it just produces zero overlays.
                if (spoilerStub == Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStub.Episode
                    && item is MediaBrowser.Controller.Entities.TV.Episode spEp)
                {
                    // The field-strip filter's name, also for an episode without numbers.
                    var stubName = spReplaceTitle ? SpoilerFieldStripFilter.HiddenEpisodeName(spEp.ParentIndexNumber, spEp.IndexNumber, spoilerCfg!) : item.Name;

                    // Compute MediaStreams when SpoilerStripTags is off so quality /
                    // language overlays still render under rating-only strip.
                    // MediaSources is intentionally LEFT NULL even then: it exposes
                    // filename + display name that commonly leak the raw episode title
                    // (e.g. "S05E14 - The Death of Optimus Prime.mkv"), defeating
                    // SpoilerReplaceTitle. Losing the IMAX/3D media-stub overlays on
                    // stripped episodes only is the correct trade-off.
                    List<object>? stubStreams = null;
                    List<object>? stubSources = null;
                    string[]? stubSubtitles = null, stubSdhSubtitles = null;
                    if (!spStripGenres)
                    {
                        var stubMediaSources =
                            SelectTagDataMediaSources(MediaOf(spEp));
                        stubSubtitles = TagDataSubtitleLanguages(stubMediaSources);
                        stubSdhSubtitles = TagDataSubtitleLanguages(stubMediaSources, onlySdh: true);
                        stubStreams = TagDataStreams(stubMediaSources, spEp.Path, hideNames: true);
                        // stubSources stays null — see comment above.
                    }

                    // Per-field strip: a field is preserved when its toggle is OFF,
                    // nulled when ON. SeriesId is nulled only when ratings are
                    // stripped (it controls the rating-fallback to the parent series).
                    results.Add(new
                    {
                        Id = item.Id,
                        Type = kind.ToString(),
                        Genres = spStripGenres ? Array.Empty<string>() : (spEp.Genres ?? Array.Empty<string>()),
                        CommunityRating = spStripRatings ? (float?)null : spEp.CommunityRating,
                        CriticRating = spStripRatings ? (float?)null : spEp.CriticRating,
                        Ratings = spStripRatings ? null : _tagCacheService.GetSourceRatings(spEp),
                        RatingsPending = !spStripRatings && _tagCacheService.SourceRatingsPending(spEp) ? true : (bool?)null,
                        RatingsRefreshAt = spStripRatings ? null : _tagCacheService.SourceRatingsRefreshAt(spEp),
                        // Hide tags strips the Logos group like genres (shared/native strip too).
                        Logos = spStripGenres ? null : _tagCacheService.GetLogos(spEp),
                        OfficialRating = ResolveTagDataOfficialRating(spEp, seriesOnly: spStripRatings),
                        LibraryId = TagDataLibraryId(spEp),
                        CustomTags = spStripGenres ? null : TagDataCustomTags(spEp),
                        Leaving = spStripGenres ? null : _tagCacheService.GetLeavingForUser(spEp, user),
                        // Suppress the parent-series rating fallback only when the
                        // rating strip is requested; leaving SeriesId set under tag-only
                        // strip lets the rating overlay keep rendering.
                        SeriesId = spStripRatings ? (Guid?)null : spEp.SeriesId,
                        ProviderIds = default(IDictionary<string, string>),
                        Name = stubName,
                        RunTimeTicks = item.RunTimeTicks,
                        Path = default(string),
                        MediaStreams = stubStreams,
                        MediaSources = stubSources,
                        SubtitleLanguages = stubSubtitles,
                        SdhSubtitleLanguages = stubSdhSubtitles,
                        FirstEpisode = (object?)null,
                        // Align with the field-strip filter (which empties Tags).
                        Tags = spStripGenres ? Array.Empty<string>() : (spEp.Tags ?? Array.Empty<string>()),
                        // When it was added is not a spoiler (Jellyfin lists it as Date Added).
                        DateCreated = Services.TagCacheService.ToUnixMilliseconds(spEp.DateCreated),
                    });
                    continue;
                }

                // Series-stub: for a Series the user has Spoiler Guard on, return the
                // strip stub. Covers home-rail cards bound to seriesId — e.g. NextUp /
                // Continue Watching with "Use episode images" OFF, where cards show the
                // series poster and the JE tag pipeline fetches series-level tag data.
                if (spoilerStub == Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStub.Series
                    && item is MediaBrowser.Controller.Entities.TV.Series spSeries)
                {
                    string? stubName = item.Name;
                    if (spReplaceTitle)
                    {
                        // Series titles are rarely spoilery; replace only under the
                        // explicit title-strip toggle, matching the field-strip filter.
                        stubName = string.IsNullOrWhiteSpace(spoilerCfg!.SpoilerOverviewPlaceholder)
                            ? "Spoiler Guard activated"
                            : spoilerCfg.SpoilerOverviewPlaceholder;
                    }
                    var seriesFacts = TagDataEpisodeFacts(spSeries);
                    results.Add(new
                    {
                        Id = item.Id,
                        Type = kind.ToString(),
                        Genres = spStripGenres ? Array.Empty<string>() : (spSeries.Genres ?? Array.Empty<string>()),
                        CommunityRating = spStripRatings ? (float?)null : spSeries.CommunityRating,
                        CriticRating = spStripRatings ? (float?)null : spSeries.CriticRating,
                        Ratings = spStripRatings ? null : _tagCacheService.GetSourceRatings(spSeries),
                        RatingsPending = !spStripRatings && _tagCacheService.SourceRatingsPending(spSeries) ? true : (bool?)null,
                        RatingsRefreshAt = spStripRatings ? null : _tagCacheService.SourceRatingsRefreshAt(spSeries),
                        Awards = spStripRatings ? null : _tagCacheService.GetAwards(spSeries),
                        Logos = spStripGenres ? null : _tagCacheService.GetLogos(spSeries),
                        OfficialRating = ResolveTagDataOfficialRating(spSeries),
                        LibraryId = TagDataLibraryId(spSeries),
                        CustomTags = spStripGenres ? null : TagDataCustomTags(spSeries),
                        Leaving = spStripGenres ? null : _tagCacheService.GetLeavingForUser(spSeries, user),
                        SeriesId = default(Guid?),
                        ProviderIds = default(IDictionary<string, string>),
                        Name = stubName,
                        RunTimeTicks = item.RunTimeTicks,
                        Path = (string?)null,
                        MediaStreams = (List<object>?)null,
                        MediaSources = (List<object>?)null,
                        AudioLanguages = containerTags?.AudioLanguages,
                        PartialAudioLanguages = containerTags?.PartialAudioLanguages,
                        SubtitleLanguages = containerTags?.SubtitleLanguages,
                        SdhSubtitleLanguages = containerTags?.SdhSubtitleLanguages,
                        QualitySummary = stubSummary,
                        FirstEpisode = firstEpisodeData,
                        Tags = spStripGenres ? Array.Empty<string>() : (spSeries.Tags ?? Array.Empty<string>()),
                        DateCreated = Services.TagCacheService.ToUnixMilliseconds(spSeries.DateCreated),
                        PremiereDate = TagDataPremiereDate(spSeries),
                        LatestEpisodeAdded = seriesFacts.LatestAdded,
                        // A new season or the show's status says nothing about the plot.
                        Status = TagDataSeriesStatus(spSeries),
                        LatestEpisodeAired = seriesFacts.Facts?.LatestAired,
                        LatestEpisodeIndex = seriesFacts.Facts?.LatestIndex,
                        SeasonPremiere = seriesFacts.Facts?.SeasonPremiere,
                        TmdbId = TagDataTmdbId(spSeries),
                    });
                    continue;
                }

                // Movie-stub: for an unwatched Movie in the user's spoiler scope,
                // return the same Id+Type stub so JE tag overlays don't render on the
                // blurred poster. Mirrors the Episode stub.
                if (spoilerStub == Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStub.Movie
                    && item is MediaBrowser.Controller.Entities.Movies.Movie spMovie)
                {
                    // Movie title is NOT rewritten under SpoilerReplaceTitle — it stays
                    // visible in overlays/tooltips (matching the field-strip movie carve-out).
                    string? stubName = item.Name;

                    List<object>? stubStreams = null;
                    string[]? stubSubtitles = null, stubSdhSubtitles = null;
                    if (!spStripGenres)
                    {
                        var stubMs =
                            SelectTagDataMediaSources(MediaOf(spMovie));
                        stubSubtitles = TagDataSubtitleLanguages(stubMs);
                        stubSdhSubtitles = TagDataSubtitleLanguages(stubMs, onlySdh: true);
                        stubStreams = TagDataStreams(stubMs, spMovie.Path, hideNames: true);
                    }

                    results.Add(new
                    {
                        Id = item.Id,
                        Type = kind.ToString(),
                        Genres = spStripGenres ? Array.Empty<string>() : (spMovie.Genres ?? Array.Empty<string>()),
                        CommunityRating = spStripRatings ? (float?)null : spMovie.CommunityRating,
                        CriticRating = spStripRatings ? (float?)null : spMovie.CriticRating,
                        Ratings = spStripRatings ? null : _tagCacheService.GetSourceRatings(spMovie),
                        RatingsPending = !spStripRatings && _tagCacheService.SourceRatingsPending(spMovie) ? true : (bool?)null,
                        RatingsRefreshAt = spStripRatings ? null : _tagCacheService.SourceRatingsRefreshAt(spMovie),
                        Awards = spStripRatings ? null : _tagCacheService.GetAwards(spMovie),
                        Logos = spStripGenres ? null : _tagCacheService.GetLogos(spMovie),
                        Scenes = spStripGenres ? null : _tagCacheService.GetScenes(spMovie),
                        OfficialRating = ResolveTagDataOfficialRating(spMovie),
                        LibraryId = TagDataLibraryId(spMovie),
                        CustomTags = spStripGenres ? null : TagDataCustomTags(spMovie),
                        Leaving = spStripGenres ? null : _tagCacheService.GetLeavingForUser(spMovie, user),
                        SeriesId = default(Guid?),
                        ProviderIds = default(IDictionary<string, string>),
                        Name = stubName,
                        RunTimeTicks = item.RunTimeTicks,
                        Path = default(string),
                        MediaStreams = stubStreams,
                        MediaSources = default(List<object>),
                        SubtitleLanguages = stubSubtitles,
                        SdhSubtitleLanguages = stubSdhSubtitles,
                        FirstEpisode = (object?)null,
                        Tags = spStripGenres ? Array.Empty<string>() : (spMovie.Tags ?? Array.Empty<string>()),
                        DateCreated = Services.TagCacheService.ToUnixMilliseconds(spMovie.DateCreated),
                        PremiereDate = TagDataPremiereDate(spMovie),
                        TmdbId = TagDataTmdbId(spMovie),
                    });
                    continue;
                }

                // BoxSet (Collection) DTOs pass through unstripped: the collection's own
                // art is the entry point the user just clicked (like Series), so blurring
                // it would spoil their own navigation. Movies inside opted-in collections
                // are already handled by the Movie-stub via IsMovieInSpoilerScope.

                // Season stub: for a Season of a guarded series with no watched episode
                // and not S0/S1, return an Id+Type stub so JE tag overlays don't render
                // on the blurred season poster. Mirrors the field-strip filter's Season
                // strip + the image filter's HasWatchedAnyEpisodeInSeason gate.
                if (spoilerStub == Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStub.Season
                    && item is MediaBrowser.Controller.Entities.TV.Season spSeason)
                {
                    var stubName = spReplaceTitle ? SpoilerFieldStripFilter.HiddenSeasonName(spSeason.IndexNumber, spoilerCfg!) : item.Name;
                    var seasonFacts = TagDataEpisodeFacts(spSeason);
                    results.Add(new
                    {
                        Id = item.Id,
                        Type = kind.ToString(),
                        Genres = spStripGenres ? Array.Empty<string>() : (TagDataGenres(spSeason) ?? Array.Empty<string>()),
                        CommunityRating = spStripRatings ? (float?)null : spSeason.CommunityRating,
                        CriticRating = spStripRatings ? (float?)null : spSeason.CriticRating,
                        Ratings = spStripRatings ? null : _tagCacheService.GetSourceRatings(spSeason),
                        RatingsPending = !spStripRatings && _tagCacheService.SourceRatingsPending(spSeason) ? true : (bool?)null,
                        RatingsRefreshAt = spStripRatings ? null : _tagCacheService.SourceRatingsRefreshAt(spSeason),
                        Logos = spStripGenres ? null : _tagCacheService.GetLogos(spSeason),
                        OfficialRating = ResolveTagDataOfficialRating(spSeason, seriesOnly: spStripRatings),
                        LibraryId = TagDataLibraryId(spSeason),
                        CustomTags = spStripGenres ? null : TagDataCustomTags(spSeason),
                        Leaving = spStripGenres ? null : _tagCacheService.GetLeavingForUser(spSeason, user),
                        SeriesId = spStripRatings ? (Guid?)null : spSeason.SeriesId,
                        ProviderIds = default(IDictionary<string, string>),
                        Name = stubName,
                        RunTimeTicks = item.RunTimeTicks,
                        Path = (string?)null,
                        MediaStreams = (List<object>?)null,
                        MediaSources = (List<object>?)null,
                        AudioLanguages = containerTags?.AudioLanguages,
                        PartialAudioLanguages = containerTags?.PartialAudioLanguages,
                        SubtitleLanguages = containerTags?.SubtitleLanguages,
                        SdhSubtitleLanguages = containerTags?.SdhSubtitleLanguages,
                        QualitySummary = stubSummary,
                        FirstEpisode = firstEpisodeData,
                        Tags = spStripGenres ? Array.Empty<string>() : (spSeason.Tags ?? Array.Empty<string>()),
                        DateCreated = Services.TagCacheService.ToUnixMilliseconds(spSeason.DateCreated),
                        LatestEpisodeAdded = seasonFacts.LatestAdded,
                        // Only the added span: air dates and numbers are what the
                        // premiere/finale badges read (the cache strip drops them too).
                        SeasonAddedSpan = seasonFacts.Facts?.AddedSpan,
                    });
                    continue;
                }

                // OPT-3: Only get media sources/streams for playable items (Movies, Episodes)
                // Series and Season are containers with no media files — skip the expensive call
                List<object>? trimmedStreams = null;
                List<object>? trimmedSources = null;
                var namingTags = new Shared.MediaTags.MediaNamingTags();
                string[]? subtitleLanguages = null;
                string[]? sdhSubtitleLanguages = null;
                if (!isContainer)
                {
                    var mediaSources =
                        SelectTagDataMediaSources(MediaOf(item));
                    namingTags = Shared.MediaTags.MediaNamingTags.Detect(item.Path, mediaSources, item.Name, item.OriginalTitle);
                    subtitleLanguages = TagDataSubtitleLanguages(mediaSources);
                    sdhSubtitleLanguages = TagDataSubtitleLanguages(mediaSources, onlySdh: true);
                    // OPT-5: Only include fields tag renderers need from MediaStreams
                    trimmedStreams = TagDataStreams(mediaSources, item.Path, hideNames: false);
                    // Include filenames only (not full paths) for IMAX/3D/media-stub detection.
                    // Full server paths are not exposed to avoid disclosing filesystem layout.
                    trimmedSources = mediaSources
                        .Select(s =>
                        {
                            var versionNaming = Shared.MediaTags.MediaNamingTags.Detect(item.Path, new[] { s }, item.Name, item.OriginalTitle);
                            return (object)new
                            {
                                Id = s.Id,
                                Source = versionNaming.Source,
                                Edition = versionNaming.Edition,
                                RunTimeTicks = s.RunTimeTicks,
                                Path = Shared.MediaTags.MediaNamingTags.FileName(s.Path),
                                Name = Shared.MediaTags.MediaNamingTags.FileName(s.Name),
                                Is3D = s.Video3DFormat != null ? true : (bool?)null,
                                Bitrate = s.Bitrate,
                                Revision = Services.TagCacheService.MediaRevision(s),
                            };
                        })
                        .ToList();
                }

                var seriesId = (item is MediaBrowser.Controller.Entities.TV.Episode epItem) ? epItem.SeriesId
                             : (item is MediaBrowser.Controller.Entities.TV.Season sItem) ? sItem.SeriesId
                             : (Guid?)null;
                var episodeFacts = TagDataEpisodeFacts(item);

                results.Add(new
                {
                    Id = item.Id,
                    Type = kind.ToString(),
                    Genres = TagDataGenres(item),
                    CommunityRating = hidesScores ? null : item.CommunityRating,
                    CriticRating = hidesScores ? null : item.CriticRating,
                    Ratings = hidesScores ? null : _tagCacheService.GetSourceRatings(item),
                    // Scores still on their way from MDBList: the browser re-asks soon instead of keeping this answer.
                    RatingsPending = !hidesScores && _tagCacheService.SourceRatingsPending(item) ? true : (bool?)null,
                    // When these scores stop being current (Unix ms): a browser keeps this answer until then, not its own cache lifetime.
                    RatingsRefreshAt = hidesScores ? null : _tagCacheService.SourceRatingsRefreshAt(item),
                    Awards = hidesScores ? null : _tagCacheService.GetAwards(item),
                    Logos = _tagCacheService.GetLogos(item),
                    OfficialRating = ResolveTagDataOfficialRating(item),
                    LibraryId = TagDataLibraryId(item),
                    CustomTags = TagDataCustomTags(item),
                    Leaving = _tagCacheService.GetLeavingForUser(item, user),
                    SeriesId = seriesId,
                    ProviderIds = item.ProviderIds,
                    Name = item.Name,
                    RunTimeTicks = item.RunTimeTicks,
                    Path = Shared.MediaTags.MediaNamingTags.FileName(item.Path),
                    Source = namingTags.Source,
                    Edition = namingTags.Edition,
                    MediaStreams = trimmedStreams,
                    MediaSources = trimmedSources,
                    AudioLanguages = containerTags?.AudioLanguages,
                    PartialAudioLanguages = containerTags?.PartialAudioLanguages,
                    SubtitleLanguages = containerTags?.SubtitleLanguages ?? subtitleLanguages,
                    SdhSubtitleLanguages = containerTags?.SdhSubtitleLanguages ?? sdhSubtitleLanguages,
                    Scenes = _tagCacheService.GetScenes(item),
                    FirstEpisode = firstEpisodeData,
                    QualitySummary = containerTags?.QualitySummary,
                    DateCreated = Services.TagCacheService.ToUnixMilliseconds(item.DateCreated),
                    PremiereDate = TagDataPremiereDate(item),
                    LatestEpisodeAdded = episodeFacts.LatestAdded,
                    Status = TagDataSeriesStatus(item),
                    LatestEpisodeAired = episodeFacts.Facts?.LatestAired,
                    LatestEpisodeIndex = episodeFacts.Facts?.LatestIndex,
                    SeasonPremiere = episodeFacts.Facts?.SeasonPremiere,
                    SeasonAddedSpan = episodeFacts.Facts?.AddedSpan,
                    EpisodeIndex = latestEpisode && item is MediaBrowser.Controller.Entities.TV.Episode statusEpisode
                        ? _tagCacheService.BuildStatusEpisodeIndex(statusEpisode, user, out _) : null,
                    // Seasons and episodes: their numbers, for the premiere/finale badges and the user-review chip.
                    IndexNumber = item is MediaBrowser.Controller.Entities.TV.Episode or MediaBrowser.Controller.Entities.TV.Season ? item.IndexNumber : null,
                    ParentIndexNumber = item is MediaBrowser.Controller.Entities.TV.Episode numberedIn ? numberedIn.ParentIndexNumber : null,
                });
            }

            // What Hide tags stripped from these answers ("none": nothing). The web batch
            // fallback stamps what it keeps with it (SpoilerTagDataStripper.TagStripRevision),
            // and keeps nothing of the items in Confirm, as GET tag-cache?ids= names them.
            var confirm = spoilerPolicy == null ? [] : accessibleItems.Where(item => _spoilerTagDataStripper.CanChange(spoilerPolicy, item, spoilerMovieScope)).Select(item => item.Id).ToArray();
            return Ok(new { Items = results, StripRevision = Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerTagDataStripper.TagStripRevision(spoilerPolicy), Confirm = confirm });
        }

        // The state every Spoiler Guard filter reads (the bootstrap's tag data too): an unreadable file keeps the
        // last state read and is never moved aside by this read.
        private UserSpoilerBlur LoadSpoilerStateForTagStrip(Guid userId) => _spoilerResolver.LoadUserState(HttpContext, userId);
    }
}
