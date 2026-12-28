using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// The effective Spoiler Guard tag-strip policy for one user: the admin strip toggles with the user's
    /// per-category opt-outs applied ("user opt-out wins", null override = inherit admin = strip).
    /// </summary>
    public sealed class SpoilerTagStripPolicy
    {
        internal SpoilerTagStripPolicy(UserSpoilerBlur state, bool stripGenres, bool stripRatings, bool replaceTitle, bool stripOverview)
        {
            State = state;
            StripGenres = stripGenres;
            StripRatings = stripRatings;
            ReplaceTitle = replaceTitle;
            StripOverview = stripOverview;
        }

        /// <summary>The user's spoiler state the policy was built from (non-empty).</summary>
        public UserSpoilerBlur State { get; }

        /// <summary>Strip genres, languages, stream data and Custom tag matches (SpoilerStripTags).</summary>
        public bool StripGenres { get; }

        /// <summary>Strip community/critic ratings and an Episode/Season's own age rating (SpoilerStripRatings).</summary>
        public bool StripRatings { get; }

        /// <summary>Episode titles are replaced (SpoilerReplaceTitle).</summary>
        public bool ReplaceTitle { get; }

        /// <summary>Descriptions are stripped (SpoilerStripOverview).</summary>
        public bool StripOverview { get; }

        /// <summary>Title-bearing stream fields must be sanitized.</summary>
        public bool SanitizeTitleStreams => ReplaceTitle || StripOverview;
    }

    /// <summary>Which Spoiler Guard stub POST /tag-data returns for an item.</summary>
    public enum SpoilerTagDataStub
    {
        /// <summary>No stub: the item gets its regular projection.</summary>
        None,

        /// <summary>Unwatched episode of a guarded series.</summary>
        Episode,

        /// <summary>A guarded series.</summary>
        Series,

        /// <summary>Unwatched movie in spoiler scope (directly or via an opted-in collection).</summary>
        Movie,

        /// <summary>A season after S1 of a guarded series with no watched episode.</summary>
        Season,
    }

    // Spoiler Guard's stripping of JE tag data, shared by GET /tag-cache, POST
    // /tag-data (JeMediaTagsController) and native poster tags (so a
    // poster baked for a guarded item shows exactly what the web overlays
    // would: nothing that the web hides). Extracted verbatim from the
    // controller; the decisions mirror SpoilerBlurImageFilter and
    // SpoilerFieldStripFilter (played episodes/movies pass, S0/S1 seasons and
    // seasons with any watched episode are exempt, collections pass).
    //
    // TagCacheService stores ONE shared TagCacheEntry per item across ALL
    // users: every strip clones, never mutates.
    public sealed class SpoilerTagDataStripper
    {
        private readonly ILibraryManager _libraryManager;
        private readonly IUserDataManager _userDataManager;
        private readonly SpoilerUserResolver _spoilerResolver;
        private readonly SpoilerNextUnwatchedService _progress;

        public SpoilerTagDataStripper(ILibraryManager libraryManager, IUserDataManager userDataManager, SpoilerUserResolver spoilerResolver, SpoilerNextUnwatchedService progress)
        {
            _libraryManager = libraryManager;
            _userDataManager = userDataManager;
            _spoilerResolver = spoilerResolver;
            _progress = progress;
        }

        /// <summary>
        /// True when Spoiler Guard is on with at least one tag-relevant strip toggle, i.e. when the endpoints
        /// load the user's spoiler state at all. Each overlay has its own admin toggle; title replacement or
        /// overview strip alone must also trigger the strip so stream titles can't leak episode titles.
        /// </summary>
        public static bool IsConfigured(PluginConfiguration? cfg)
            => cfg?.SpoilerBlurEnabled == true
                && (cfg.SpoilerStripTags || cfg.SpoilerStripRatings || cfg.SpoilerReplaceTitle || cfg.SpoilerStripOverview);

        /// <summary>
        /// The effective policy for a user, or null when nothing is stripped: Spoiler Guard off, no strip
        /// toggle, no spoiler state or one that guards nothing (<see cref="SpoilerUserResolver.GuardsNothing"/>), or the user
        /// opted out of every category the admin enabled.
        /// </summary>
        public static SpoilerTagStripPolicy? CreatePolicy(PluginConfiguration? cfg, UserSpoilerBlur? state)
        {
            if (!IsConfigured(cfg)) return null;
            if (state == null || SpoilerUserResolver.GuardsNothing(state))
            {
                return null;
            }

            var prefs = state.Prefs;
            var stripGenres = cfg!.SpoilerStripTags && (prefs?.HideTags ?? true);
            var stripRatings = cfg.SpoilerStripRatings && (prefs?.HideRatings ?? true);
            var replaceTitle = cfg.SpoilerReplaceTitle && (prefs?.ReplaceEpisodeTitles ?? true);
            var stripOverview = cfg.SpoilerStripOverview && (prefs?.HideEpisodeDescriptions ?? true);
            // The user opted out of everything the admin enabled: nothing to do.
            if (!(stripGenres || stripRatings || replaceTitle || stripOverview)) return null;
            return new SpoilerTagStripPolicy(state, stripGenres, stripRatings, replaceTitle, stripOverview);
        }

        /// <summary>No tag strip applies to the user (<see cref="TagStripRevision"/>).</summary>
        public const string NoTagStrip = "none";

        /// <summary>
        /// Revision of every effective data strip in POST /tag-data: tags, ratings and title-stream
        /// sanitization, including user opt-outs and the guarded sets. Bootstrap carries the same
        /// snapshot revision as Prefetched.TagStripRevision. All renderer fallback caches validate
        /// this stamp centrally; only NoTagStrip results survive a page load.
        /// </summary>
        /// <param name="policy">The user's policy (<see cref="CreatePolicy"/>), or null.</param>
        /// <returns>The revision.</returns>
        public static string TagStripRevision(SpoilerTagStripPolicy? policy)
        {
            if (policy == null || !(policy.StripGenres || policy.StripRatings || policy.SanitizeTitleStreams)) return NoTagStrip;
            var keys = policy.State.Series.Keys.Select(k => "s:" + k.ToLowerInvariant())
                .Concat(policy.State.Movies.Keys.Select(k => "m:" + k.ToLowerInvariant()))
                .Concat(policy.State.Collections.Keys.Select(k => "c:" + k.ToLowerInvariant()))
                .Order(StringComparer.Ordinal);
            // New titles count as guarded before they are in the lists, and some turn out not to be.
            if (policy.State.Arriving?.Stamp is { } arriving) keys = keys.Append("a:" + arriving).Order(StringComparer.Ordinal);
            else if (policy.State.Series.Count == 0 && policy.State.Movies.Count == 0 && policy.State.Collections.Count == 0) return NoTagStrip;
            var digest = System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(($"g{(policy.StripGenres ? 1 : 0)}r{(policy.StripRatings ? 1 : 0)}t{(policy.SanitizeTitleStreams ? 1 : 0)}|" + string.Join(",", keys))));
            return "g2:" + Convert.ToHexString(digest, 0, 12).ToLowerInvariant();
        }

        /// <summary>
        /// Which guarded kind (Episode/Season/Movie/Series) a tag-cache entry is under this user's Spoiler
        /// Guard, or null when it isn't guarded. <paramref name="key"/> is the item id in N format. Reads only the
        /// key, Type and SeriesId, which no per-user projection changes, so a paged full load asks it of the
        /// stored entries (<see cref="TagCacheFingerprint"/>) and gets the answer a projected entry would.
        /// A caller checking many entries in one request passes one <paramref name="movieScope"/> for all of them.
        /// </summary>
        public string? GetGuardedKind(UserSpoilerBlur state, string key, TagCacheEntry? e, MovieScopeBatch? movieScope = null)
        {
            if (e == null) return null;
            switch (e.Type)
            {
                case "Movie":
                    // In scope if directly in Movies dict OR a child of an opted-in collection.
                    return Guid.TryParse(key, out var mGuid) && _spoilerResolver.IsMovieInSpoilerScope(state, mGuid, movieScope) ? "Movie" : null;
                case "Series":
                    // Series-level entry: strip only when Spoiler Guard is on for
                    // THIS series (key == series ID). Covers home-rail cards bound
                    // to seriesId when "Use episode images in Next Up/Continue Watching"
                    // is OFF, so cards use series posters and ask for series-level tag data.
                    return SpoilerUserResolver.GuardsSeries(state, key) ? "Series" : null;
                case "Episode":
                case "Season":
                    // Read before Jellyfin knew its series: the library says which it is.
                    if (string.IsNullOrEmpty(e.SeriesId)) return Guid.TryParse(key, out var unplaced) && _spoilerResolver.GuardsSeriesOf(state, unplaced) ? e.Type : null;
                    return SpoilerUserResolver.GuardsSeries(state, e.SeriesId) ? e.Type : null;
                default:
                    return null;
            }
        }

        /// <summary>
        /// Whether an image owner known only by id, type and (for Episode/Season) series id is under this
        /// user's Spoiler Guard: the <see cref="GetGuardedKind"/> rule on a probe entry, regardless of played
        /// state, season exemptions or strip toggles (native poster tags: token minting and image caching).
        /// </summary>
        public bool IsGuarded(UserSpoilerBlur state, Guid ownerId, string ownerType, string? ownerSeriesIdN, MovieScopeBatch? movieScope = null)
        {
            if (SpoilerUserResolver.GuardsNothing(state)) return false;
            var probe = new TagCacheEntry { Type = ownerType, SeriesId = ownerSeriesIdN };
            return GetGuardedKind(state, ownerId.ToString("N"), probe, movieScope) != null;
        }

        /// <summary>
        /// The GET /tag-cache strip fingerprint (part of filterRevision and filterBase): the effective strip flags
        /// and the ordinally sorted keys of the user's guarded entries (<see cref="GetGuardedKind"/> not null).
        /// <see cref="StripTagCache"/> returns it for the entries it walked; a paged full load computes it from
        /// the keys alone, so every page, a one-shot full load and a delta carry the same value.
        /// </summary>
        /// <param name="policy">The user's policy.</param>
        /// <param name="guardedKeys">The guarded keys (item ids in N format), in any order, each once.</param>
        /// <returns>The fingerprint.</returns>
        public static string TagCacheFingerprint(SpoilerTagStripPolicy policy, IEnumerable<string> guardedKeys)
        {
            var revisionKeys = new List<string>(guardedKeys);
            revisionKeys.Sort(StringComparer.Ordinal);
            // "c1": the tag strip covers Custom tag matches too, so copies stored before it are replaced.
            return $"naming2|c1|g{(policy.StripGenres ? 1 : 0)}r{(policy.StripRatings ? 1 : 0)}t{(policy.SanitizeTitleStreams ? 1 : 0)}|{string.Join(',', revisionKeys)}";
        }

        /// <summary>
        /// GET /tag-cache strip: replaces every guarded, not-exempt entry of <paramref name="items"/> with a
        /// stripped clone. What was played and which seasons show is read once for all entries.
        /// Returns a fingerprint of the effective strip flags and the set of guarded entries (the client replaces
        /// its stored copy, rather than applying a delta, when it changes). <paramref name="movieScope"/> is the
        /// request's collection-scope batch (a new one when null), so movies resolve their collections once.
        /// </summary>
        /// <param name="policy">The user's policy.</param>
        /// <param name="user">The user whose played state exempts entries.</param>
        /// <param name="items">The entries to strip, replaced in place by stripped clones.</param>
        /// <param name="knownGuarded">Keys this request already counted as guarded in the fingerprint it sends (a
        /// paged full load's guarded keys), or null. A movie among them is guarded without asking its collection
        /// scope again, so a lookup failing now cannot leave a movie the response's revision names unstripped.</param>
        /// <param name="movieScope">The request's collection-scope batch (a new one when null), so movies resolve their collections once.</param>
        /// <returns>The fingerprint of the guarded entries of <paramref name="items"/>.</returns>
        public string StripTagCache(SpoilerTagStripPolicy policy, JUser user, Dictionary<string, TagCacheEntry> items, IReadOnlySet<string>? knownGuarded = null, MovieScopeBatch? movieScope = null)
            => StripTagCache(policy, user, items, (List<string>?)null, knownGuarded, movieScope);

        /// <summary>
        /// As <see cref="StripTagCache(SpoilerTagStripPolicy, JUser, Dictionary{string, TagCacheEntry}, IReadOnlySet{string}, MovieScopeBatch)"/>, also
        /// adding the guarded keys of <paramref name="items"/> (the set the fingerprint names, ordinally sorted) to
        /// <paramref name="guardedKeys"/> when given (the delta's rider digest, see TagCacheResponseBody).
        /// </summary>
        public string StripTagCache(SpoilerTagStripPolicy policy, JUser user, Dictionary<string, TagCacheEntry> items, List<string>? guardedKeys, IReadOnlySet<string>? knownGuarded = null, MovieScopeBatch? movieScope = null)
        {
            var spState = policy.State;
            movieScope ??= new MovieScopeBatch(spState);
            // Series age rating per guarded series, looked up once per request.
            var ageSeriesRatingMemo = new Dictionary<Guid, string?>();

            // Played state and shown seasons are asked for all entries together (with whole libraries guarded a read
            // per entry was thousands of them): collect the guarded films and episodes and the series of the seasons.
            var playedCandidates = new List<Guid>();
            var seasonSeries = new HashSet<Guid>();
            var filmVersions = new Dictionary<Guid, IReadOnlyList<Guid>>();
            // Kind per guarded key, reused by the strip pass so both
            // passes see the same answer.
            var guardedKinds = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var kvp in items)
            {
                // Only a movie's answer comes from a lookup that can fail (its collection scope); every other kind
                // is read from the entry and the guard lists.
                var kind = kvp.Value?.Type == "Movie" && knownGuarded?.Contains(kvp.Key) == true
                    ? "Movie"
                    : GetGuardedKind(spState, kvp.Key, kvp.Value, movieScope);
                if (kind == null) continue;
                guardedKinds[kvp.Key] = kind;
                if (!Guid.TryParse(kvp.Key, out var cGuid)) continue;
                if (kind is "Episode" or "Movie")
                {
                    playedCandidates.Add(cGuid);
                    // A film is watched in any of its versions.
                    if (kind == "Movie" && _spoilerResolver.VersionsSharingWatchedMark(cGuid) is { Count: > 0 } versions)
                    {
                        filmVersions[cGuid] = versions;
                        playedCandidates.AddRange(versions);
                    }
                }
                else if (kind == "Season" && Guid.TryParse(kvp.Value!.SeriesId, out var ofSeries))
                {
                    seasonSeries.Add(ofSeries);
                    playedCandidates.AddRange(ReadFrom(kvp.Value));
                }
            }

            // On a failure nothing counts as played or started, so every guarded entry is stripped.
            var playedIds = Known("played titles", playedCandidates, ids => _progress.Reader.ReadPlayed(user, ids));
            var shownSeasons = Known("shown seasons", seasonSeries, ids => _progress.ShownSeasonsOf(user, ids));

            var fingerprint = TagCacheFingerprint(policy, guardedKinds.Keys);
            if (guardedKeys != null)
            {
                // The set the fingerprint names, ordinally sorted (the delta's rider digest).
                var sortedKeys = guardedKinds.Keys.ToList();
                sortedKeys.Sort(StringComparer.Ordinal);
                guardedKeys.AddRange(sortedKeys);
            }

            foreach (var kvp in items.ToList())
            {
                var entry = kvp.Value;
                if (!guardedKinds.TryGetValue(kvp.Key, out var kind)) continue;
                var isEpisode = kind == "Episode";
                var isSeason = kind == "Season";
                var isMovie = kind == "Movie";

                // Episodes/movies: played skips the strip. Seasons: one that shows
                // keeps its tags (mirrors SpoilerBlurImageFilter and
                // SpoilerFieldStripFilter Season blur logic).
                if (Guid.TryParse(kvp.Key, out var entryGuid))
                {
                    if (isEpisode || isMovie)
                    {
                        if (playedIds.Contains(entryGuid)) continue;
                        if (filmVersions.TryGetValue(entryGuid, out var versions) && versions.Any(playedIds.Contains)) continue;
                    }
                    else if (isSeason && shownSeasons.Contains(entryGuid))
                    {
                        items[kvp.Key] = StripShownSeason(entry, policy, ReadFrom(entry).Any(playedIds.Contains));
                        continue;
                    }
                }
                else
                {
                    // Rate-limited warn so a future TagCacheService key-format
                    // change is observable rather than silently stripping every rail.
                    _spoilerResolver.WarnRateLimited(
                        "tagcache-key-not-guid",
                        $"Spoiler Guard tag-cache strip: TagCacheService key '{kvp.Key}' did not parse as Guid; played-state check skipped. Possible cache-key format change.");
                }

                items[kvp.Key] = StripEntryFields(entry, kind, policy, ageSeriesRatingMemo);
            }

            return fingerprint;
        }

        /// <summary>
        /// The same strip as <see cref="StripTagCache"/> for ONE entry (native poster tags). Returns the
        /// shared entry unchanged when nothing applies, else a stripped clone, with
        /// <paramref name="stripped"/> telling which.
        /// </summary>
        public TagCacheEntry StripEntry(SpoilerTagStripPolicy policy, JUser user, BaseItem item, TagCacheEntry entry, out bool stripped)
        {
            stripped = false;
            var key = item.Id.ToString("N");
            var kind = GetGuardedKind(policy.State, key, entry);
            if (kind == null) return entry;

            if (kind is "Episode" or "Movie")
            {
                // Same rule as the bulk IsPlayed query: played passes.
                if (_spoilerResolver.KnownWatched("tag strip (native poster tags)", item.Id, () => _spoilerResolver.HasPlayed(_userDataManager, user, item))) return entry;
            }
            else if (kind == "Season" && _libraryManager.GetItemById<BaseItem>(item.Id) is Season season)
            {
                if (SpoilerUserResolver.SeasonAlwaysShows(season.IndexNumber) || HasWatchedAnyEpisode(season, user, "tag strip (native poster tags)"))
                {
                    var readFromPlayed = ReadFrom(entry).Any(id => _spoilerResolver.KnownWatched("tag strip (native poster tags)", id, () =>
                        _libraryManager.GetItemById<BaseItem>(id) is { } episode && _spoilerResolver.HasPlayed(_userDataManager, user, episode)));
                    var shown = StripShownSeason(entry, policy, readFromPlayed);
                    stripped = !ReferenceEquals(shown, entry);
                    return shown;
                }
            }

            stripped = true;
            return StripEntryFields(entry, kind, policy, new Dictionary<Guid, string?>());
        }

        /// <summary>
        /// POST /tag-data: which Spoiler Guard stub (if any) replaces this item's regular projection.
        /// A batch passes one <paramref name="movieScope"/> for all of its items.
        /// </summary>
        public SpoilerTagDataStub GetTagDataStub(SpoilerTagStripPolicy policy, JUser user, BaseItem item, MovieScopeBatch? movieScope = null)
        {
            // BoxSet (Collection) DTOs pass through unstripped: the collection's own
            // art is the entry point the user just clicked (like Series), so blurring
            // it would spoil their own navigation. Movies inside opted-in collections
            // are guarded themselves.
            // A further file of a split title, or an extra, is guarded and watched as its title.
            var extra = StackedParts.IsExtra(item);
            item = StackedParts.TitleOf(_libraryManager, item);
            if (!_spoilerResolver.IsGuarded(policy.State, item, movieScope)) return SpoilerTagDataStub.None;
            return item switch
            {
                // Watched state or not: covers home-rail cards bound to seriesId, e.g. NextUp / Continue Watching
                // with "Use episode images" OFF, where cards show the series poster.
                Series => SpoilerTagDataStub.Series,
                Season season => !extra && (SpoilerUserResolver.SeasonAlwaysShows(season.IndexNumber) || HasWatchedAnyEpisode(season, user, "tag-data", movieScope?.Series))
                    ? SpoilerTagDataStub.None
                    : SpoilerTagDataStub.Season,
                _ when _spoilerResolver.HasPlayed(_userDataManager, user, item) => SpoilerTagDataStub.None,
                Movie => SpoilerTagDataStub.Movie,
                _ => SpoilerTagDataStub.Episode,
            };
        }

        /// <summary>
        /// Whether what POST /tag-data hides of this item can change without a new <see cref="TagStripRevision"/>: by a
        /// watched mark, or for a film by joining or leaving a guarded collection. A guarded series is hidden either way.
        /// </summary>
        public bool CanChange(SpoilerTagStripPolicy policy, BaseItem item, MovieScopeBatch? movieScope = null)
        {
            item = StackedParts.TitleOf(_libraryManager, item);
            return (item is Movie && policy.State.Collections.Count > 0) || (item is not Series && _spoilerResolver.IsGuarded(policy.State, item, movieScope));
        }

        // A season that shows keeps its poster and its tags. Its rating is only the series' (hidden on the guarded
        // series everywhere else), and its file and track facts are those of one episode, whose names go unless that
        // episode was watched. The entry itself when there is nothing to strip.
        private static TagCacheEntry StripShownSeason(TagCacheEntry entry, SpoilerTagStripPolicy policy, bool readFromPlayed)
        {
            var ratings = policy.StripRatings && (entry.CommunityRating != null || entry.CriticRating != null || entry.Ratings != null || entry.Awards != null);
            var titles = policy.SanitizeTitleStreams && !readFromPlayed && entry.StreamData != null;
            if (!ratings && !titles) return entry;
            var shown = entry.Clone();
            if (ratings)
            {
                shown.CommunityRating = null;
                shown.CriticRating = null;
                shown.Ratings = null;
                shown.Awards = null;
            }

            if (titles) shown.StreamData = WithoutTitles(entry.StreamData!, keepLabels: true);
            return shown;
        }

        // The versions of the one episode a season's file and track facts were read from.
        private static IEnumerable<Guid> ReadFrom(TagCacheEntry season)
            => (season.StreamData?.Sources ?? []).Select(source => Guid.TryParse(source.Id, out var id) ? id : Guid.Empty).Where(id => id != Guid.Empty);

        // TagCacheService stores ONE shared TagCacheEntry per item across
        // ALL users. Mutating in place would leak this user's strip into
        // every other user's cache response (and their own later watched
        // response, until rebuild). Clone before mutating.
        private TagCacheEntry StripEntryFields(TagCacheEntry entry, string kind, SpoilerTagStripPolicy policy, Dictionary<Guid, string?> ageSeriesRatingMemo)
        {
            var isEpisode = kind == "Episode";
            var isSeason = kind == "Season";
            var stripGenresEnabled = policy.StripGenres;
            var stripRatingsEnabled = policy.StripRatings;
            var sanitizeTitleStreams = policy.SanitizeTitleStreams;

            var stripped = entry.Clone();
            if (stripGenresEnabled || sanitizeTitleStreams)
            {
                stripped.Source = null;
                stripped.Edition = null;
            }
            if (stripGenresEnabled)
            {
                stripped.Genres = System.Array.Empty<string>();
                // Hide tags covers every card tag group, the Logos group included.
                stripped.Logos = null;
                stripped.AudioLanguages = null;
                stripped.PartialAudioLanguages = null;
                stripped.SubtitleLanguages = null;
                stripped.SdhSubtitleLanguages = null;
                stripped.Scenes = null;
                stripped.Leaving = null;
                stripped.StreamData = null;
                stripped.QualitySummary = null;
                stripped.QualityEpisodeIds = null;
                // Custom tag labels can be plot facts (a tag or collection naming a twist).
                stripped.CustomTags = null;
            }
            // Latest policy reads its naming facts from the summary rather than StreamData.
            // Replace the shared summary before filtering; keep technical categories unchanged.
            if (sanitizeTitleStreams && stripped.QualitySummary is { } summary) stripped.QualitySummary = WithoutNames(summary);
            if (stripRatingsEnabled)
            {
                stripped.CommunityRating = null;
                stripped.CriticRating = null;
                stripped.Ratings = null;
                stripped.Awards = null;
                // Age rating: keep the series-level one (not a spoiler) but
                // drop an Episode/Season's own, which can differ from the
                // series and Jellyfin never shows. Mirrors GetTagData's stubs.
                // One Jellyfin has not read in yet names no series to take it from.
                if (isEpisode || isSeason) stripped.OfficialRating = null;
                if ((isEpisode || isSeason) && Guid.TryParse(entry.SeriesId, out var ageSeriesGuid))
                {
                    if (!ageSeriesRatingMemo.TryGetValue(ageSeriesGuid, out var ageSeriesRating))
                    {
                        ageSeriesRating = _libraryManager.GetItemById<BaseItem>(ageSeriesGuid)?.OfficialRating;
                        ageSeriesRating = string.IsNullOrWhiteSpace(ageSeriesRating) ? null : ageSeriesRating;
                        ageSeriesRatingMemo[ageSeriesGuid] = ageSeriesRating;
                    }
                    stripped.OfficialRating = ageSeriesRating;
                }
            }
            // When StreamData wasn't already wiped by tag-strip but title
            // replacement / overview strip is on, sanitize its title-bearing
            // fields. Clone StreamData (same cross-user-mutation hazard).
            // qualitytags.js recomputes overlay text from Codec/Height/
            // VideoRangeType, so dropping DisplayTitle/ItemName/paths is acceptable.
            if (sanitizeTitleStreams && stripped.StreamData != null && !stripGenresEnabled)
            {
                stripped.StreamData = WithoutTitles(stripped.StreamData);
            }
            // Status Tags: an unwatched episode's or season's air dates and
            // numbers are what Season Premiere / Season Finale / Series Finale
            // read, and an air-date gap can itself hint at a finale (the field
            // strip clears PremiereDate for the same reason), so a guarded
            // Episode/Season keeps only its added-date badges.
            if (isEpisode || isSeason)
            {
                stripped.EpisodeIndex = null;
                stripped.PremiereDate = null;
                stripped.LatestEpisodeAired = null;
                stripped.LatestEpisodeIndex = null;
                stripped.SeasonPremiere = null;
            }
            return stripped;
        }

        /// <summary>A quality summary without its naming facts (the summarised source), which go with the titles; technical categories stay.</summary>
        public static TagQualitySummary WithoutNames(TagQualitySummary summary)
            => new()
            {
                NextPremiere = summary.NextPremiere,
                EpisodeCount = summary.EpisodeCount,
                Categories = summary.Categories.ContainsKey(QualityTagRules.Source)
                    ? summary.Categories.Where(pair => pair.Key != QualityTagRules.Source).ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.Ordinal)
                    : summary.Categories,
                AudioByLanguage = summary.AudioByLanguage,
                AudioRegionFallback = summary.AudioRegionFallback,
                // Settings saved before layouts read their sound from these: they are no title facts.
                LegacyAudio = summary.LegacyAudio,
                LegacyAudioByLanguage = summary.LegacyAudioByLanguage,
                LegacyAudioRegionFallback = summary.LegacyAudioRegionFallback,
                LatestExtras = summary.LatestExtras.Where(label => QualityTagRules.CategoryOf(label)
                    is not (QualityTagRules.Source or QualityTagRules.Edition)).ToArray(),
            };

        // The file and track facts the tags are drawn from, without the names that carry a title. The labels read from
        // those names (IMAX, BluRay) stay where the title's other tags do.
        private static TagStreamData WithoutTitles(TagStreamData sd, bool keepLabels = false)
            => new()
            {
                DistinctQualities = keepLabels ? sd.DistinctQualities : null,
                RunTimeTicks = sd.RunTimeTicks,
                ItemName = null,
                ItemPath = null,
                Streams = sd.Streams?.Select(st => new TagMediaStream
                {
                    Type = st.Type,
                    SourceId = st.SourceId,
                    Language = st.Language,
                    Codec = st.Codec,
                    CodecTag = st.CodecTag,
                    Profile = st.Profile,
                    Height = st.Height,
                    Width = st.Width,
                    AspectRatio = st.AspectRatio,
                    RealFrameRate = st.RealFrameRate,
                    AverageFrameRate = st.AverageFrameRate,
                    IsInterlaced = st.IsInterlaced,
                    IsHearingImpaired = st.IsHearingImpaired,
                    Channels = st.Channels,
                    ChannelLayout = st.ChannelLayout,
                    VideoRangeType = st.VideoRangeType,
                    VideoRange = st.VideoRange,
                    DisplayTitle = keepLabels ? DisplayTitleWithoutName(st) : null,
                    // The role the titles named (commentary, description) is no spoiler and decides
                    // the main audio, so it outlives them.
                    Role = st.Role ?? (st.Type == "Audio" && Shared.Media.TrackRoles.IsSecondaryAudio(st.Title, st.DisplayTitle) ? Shared.Media.TrackRoles.SecondaryRole : null),
                }).ToList(),
                Sources = sd.Sources?.Select(source => new TagMediaSource
                {
                    Id = source.Id,
                    RunTimeTicks = source.RunTimeTicks,
                    Path = null,
                    Name = null,
                    Source = keepLabels ? source.Source : null,
                    Edition = keepLabels ? source.Edition : null,
                    Is3D = source.Is3D,
                    Bitrate = source.Bitrate,
                    // Opaque, title-free: keyed direct-play answers stay valid across the strip.
                    Revision = source.Revision,
                }).ToList(),
            };

        // Jellyfin puts a track's own name in front of what it says about the track ("The end - English - Dolby Atmos").
        private static string? DisplayTitleWithoutName(TagMediaStream track)
            => track is { Title: { Length: > 0 } name, DisplayTitle: { } shown }
                ? shown.StartsWith(name, StringComparison.Ordinal) ? shown[name.Length..].TrimStart(' ', '-') : null
                : track.DisplayTitle;

        /// <summary>Names the guarded series whose seasons a batch asks <see cref="GetTagDataStub"/> about, which then reads them together.</summary>
        /// <param name="policy">The user's policy.</param>
        /// <param name="items">The items of the batch.</param>
        /// <param name="movieScope">The batch the items are asked about with.</param>
        public static void NameSeries(SpoilerTagStripPolicy policy, IEnumerable<BaseItem> items, MovieScopeBatch movieScope)
        {
            foreach (var season in items.OfType<Season>())
            {
                if (SpoilerUserResolver.GuardsSeries(policy.State, season.SeriesId)) movieScope.Series.Add(season.SeriesId);
            }
        }

        private bool HasWatchedAnyEpisode(Season season, JUser user, string surface, SeriesPage? batch = null)
            => _spoilerResolver.KnownWatched(surface, season.Id, () => (batch ?? new SeriesPage()).IsStarted(season.SeriesId, season.Id, series => _progress.StartedSeasonsOf(user, series)));

        private IReadOnlySet<Guid> Known(string what, IReadOnlyCollection<Guid> ids, Func<IReadOnlyCollection<Guid>, IReadOnlySet<Guid>> read)
        {
            if (ids.Count == 0) return new HashSet<Guid>();
            try
            {
                return read(ids);
            }
            catch (Exception ex)
            {
                _spoilerResolver.WarnRateLimited(
                    "tagcache-" + what + ":" + ex.GetType().FullName,
                    $"Spoiler Guard tag-cache strip: could not read the {what} among {ids.Count}, so all of them are stripped: {ex.Message}");
                return new HashSet<Guid>();
            }
        }
    }
}
