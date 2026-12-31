using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Builds one item's entry, and the episode index its season's Status facts are read from.
    /// </summary>
    public partial class TagCacheService
    {
        /// <summary>One season scan, sorted contributor list and boundary reused by every sibling.</summary>
        private sealed record StatusSiblingFacts(MediaBrowser.Controller.Entities.TV.Episode[] Episodes, string[] Sources, int Last);

        /// <summary>
        /// Build a TagCacheEntry for a single library item.
        /// For Series/Season, resolves first-episode data server-side and
        /// aggregates audio languages across all episodes.
        /// <paramref name="episodeScans"/> is an optional per-episode memo shared
        /// across one build/reconcile/batch: an episode's own entry records into
        /// it and a parent's scan reads from it (or records what it had to read),
        /// so every episode's streams are read once instead of once for the
        /// episode, once for its season and once for its series.
        /// </summary>
        private TagCacheEntry? BuildEntryForItem(BaseItem item, EpisodeScanMemo? episodeScans = null, bool recordCollection = true)
        {
            try
            {
                var kind = item.GetBaseItemKind();
                var isContainer = IsContainerKind(kind);

                // Capture parent series ID for Episodes/Seasons so the Spoiler
                // Guard filter can strip unwatched-episode entries without a
                // library lookup per entry on every GetTagCache request.
                string? seriesIdN = null;
                if (item is MediaBrowser.Controller.Entities.TV.Episode tcEp)
                {
                    if (tcEp.SeriesId != Guid.Empty) seriesIdN = tcEp.SeriesId.ToString("N");
                }
                else if (item is MediaBrowser.Controller.Entities.TV.Season tcSeason)
                {
                    if (tcSeason.SeriesId != Guid.Empty) seriesIdN = tcSeason.SeriesId.ToString("N");
                }

                var entry = new TagCacheEntry
                {
                    Type = kind.ToString(),
                    TmdbId = item.ProviderIds?.TryGetValue("Tmdb", out var tmdbId) == true ? tmdbId : null,
                    Genres = item.Genres,
                    CommunityRating = item.CommunityRating,
                    CriticRating = item.CriticRating,
                    OfficialRating = string.IsNullOrWhiteSpace(item.OfficialRating) ? null : item.OfficialRating,
                    DateCreated = ToUnixMilliseconds(item.DateCreated),
                    // Only the Status Tags badges read it (an Episode's for its own
                    // New Episode / premiere / finale badges).
                    PremiereDate = kind == BaseItemKind.Movie || kind == BaseItemKind.Series || kind == BaseItemKind.Episode ? ToUnixMilliseconds(item.PremiereDate) : null,
                    Status = item is MediaBrowser.Controller.Entities.TV.Series statusSeries ? statusSeries.Status?.ToString() : null,
                    LastUpdated = NextStamp(),
                    SeriesId = seriesIdN,
                };

                // Parent Series of a Season/Episode, looked up once per item
                // (both fallbacks below read it). A failed lookup fails the build: without
                // it the entry would lose everything it inherits.
                var series = kind == BaseItemKind.Season || kind == BaseItemKind.Episode ? ReadParentSeries(item) : null;
                entry.Ratings = GetSourceRatings(series ?? item);
                entry.Awards = GetAwards(item);
                entry.Scenes = GetScenes(item);
                entry.Logos = GetLogos(item, series);
                entry.LibraryId = ItemLibraryResolver.Resolve(_libraryManager, item, series, episodeScans?.LibraryBySeries);
                entry.CustomTags = CustomTagsFor(item, series);
                entry.Leaving = GetLeaving(item);

                if (isContainer)
                {
                    var (firstEp, languages, partialLanguages, latestEpisodeAdded, latestEpisodeId, statusFacts, qualitySummary, qualityIds, subtitleLanguages, sdhLanguages, otherFiles) = ScanContainerEpisodes(item, episodeScans);
                    entry.QualitySummary = qualitySummary;
                    entry.QualityEpisodeIds = qualityIds;
                    entry.OtherFileIds = otherFiles;
                    entry.LatestEpisodeAdded = latestEpisodeAdded;
                    entry.LatestEpisodeId = latestEpisodeAdded == null ? null : latestEpisodeId;
                    statusFacts.ApplyTo(entry);
                    if (qualitySummary?.NextPremiere is { } next && (entry.NextEpisodePremiere == null || next < entry.NextEpisodePremiere)) entry.NextEpisodePremiere = next;
                    // A season without genres of its own shows its series' (its score has nothing to do with it), and only
                    // where the series has none either its first episode's: the same order as in the browser (genretags.ts).
                    if (entry.Genres == null || entry.Genres.Length == 0) entry.Genres = series?.Genres;
                    if (firstEp != null)
                    {
                        if (entry.Genres == null || entry.Genres.Length == 0)
                        {
                            entry.Genres = firstEp.Genres;
                            entry.GenresFromEpisode = true;
                        }

                        // Keep representative streams for the default quality policy;
                        // language tags cover every episode (see ScanContainerEpisodes).
                        // The episode's own entry built the identical stream data
                        // when it ran earlier in this pass; share it (never mutated).
                        if (firstEp.StreamData != null)
                        {
                            entry.StreamData = firstEp.StreamData;
                            entry.Source = firstEp.NamingTags?.Source;
                            entry.Edition = firstEp.NamingTags?.Edition;
                        }
                        else if (firstEp.Item != null)
                        {
                            var (streams, sources, _, namingTags, _) = ExtractMediaData(firstEp.Item, episodeScans);
                            entry.Source = namingTags.Source;
                            entry.Edition = namingTags.Edition;
                            entry.StreamData = BuildStreamData(firstEp.Item, streams, sources);
                        }

                        entry.AudioLanguages = languages;
                        entry.PartialAudioLanguages = partialLanguages;
                        entry.SubtitleLanguages = subtitleLanguages;
                        entry.SdhSubtitleLanguages = sdhLanguages;
                    }

                    // Scores and age rating the season does not have come from the series.
                    InheritFromSeries(entry, kind, series);

                    // For Season: store parent series TMDB ID + season number for user review key
                    if (kind == BaseItemKind.Season && item is MediaBrowser.Controller.Entities.TV.Season season)
                    {
                        if (series?.ProviderIds?.TryGetValue("Tmdb", out var seriesTmdb) == true)
                            entry.SeriesTmdbId = seriesTmdb;
                        entry.SeasonNumber = season.IndexNumber;
                    }
                }
                else if (kind == BaseItemKind.BoxSet)
                {
                    SetCollectionFacts(entry, item, recordCollection, episodeScans); // its languages and its "Just Added" date, both from its members
                }
                else
                {
                    // A pending episode may be scanned by its parent before its own
                    // rebuild runs. Reuse that fresh scan just as parent scans do.
                    var (streams, sources, languages, namingTags, subtitles) = kind == BaseItemKind.Episode
                        && episodeScans != null && episodeScans.TryGetValue(item.Id, out var scannedEpisode)
                        && scannedEpisode.StreamData is { } scannedStreams
                        ? (scannedStreams.Streams ?? new List<TagMediaStream>(), scannedStreams.Sources ?? new List<TagMediaSource>(), scannedEpisode.Languages ?? Array.Empty<string>(), scannedEpisode.NamingTags ?? new MediaNamingTags(null, null), scannedEpisode.Subtitles ?? Array.Empty<string>())
                        : ExtractMediaData(item, episodeScans);
                    entry.Source = namingTags.Source;
                    entry.Edition = namingTags.Edition;
                    entry.StreamData = BuildStreamData(item, streams, sources);
                    entry.OtherFileIds = OtherFiles(item.Id, sources);
                    entry.VersionOf = item is Video { PrimaryVersionId: { } title } && title != Guid.Empty ? title.ToString("N") : null;
                    entry.AudioLanguages = languages;
                    entry.SubtitleLanguages = subtitles;
                    entry.SdhSubtitleLanguages = SubtitleAccessibility.Languages(streams);

                    if (kind == BaseItemKind.Episode && episodeScans != null && item is MediaBrowser.Controller.Entities.TV.Episode scanned)
                    {
                        // Null, not empty, without any video or audio stream (an unprobed
                        // file, a disc stub): the languages are unknown.
                        episodeScans[item.Id] = new EpisodeScan(streams.Any(s => s.Type is "Video" or "Audio") ? languages : null, entry.StreamData, EpisodePlacement.Of(scanned), namingTags, subtitles);
                    }

                    // Scores and age rating the episode does not have come from the series.
                    if (kind == BaseItemKind.Episode) InheritFromSeries(entry, kind, series);

                    // For Episode: store parent series TMDB ID + season/episode numbers for user review key
                    if (kind == BaseItemKind.Episode && item is MediaBrowser.Controller.Entities.TV.Episode ep)
                    {
                        if (series?.ProviderIds?.TryGetValue("Tmdb", out var seriesTmdb) == true)
                            entry.SeriesTmdbId = seriesTmdb;
                        entry.SeasonNumber = ep.ParentIndexNumber;
                        entry.EpisodeNumber = ep.IndexNumber;
                        if (episodeScans != null && episodeScans.Pending == null)
                        {
                            // The full build already records every placement. Resolve
                            // season boundaries after that pass, without N queries.
                            entry.EpisodeIndex = ep.ParentIndexNumber is { } sn && ep.IndexNumber is { } en
                                ? new TagEpisodeIndex { Season = sn, Episode = en, EpisodeEnd = TagEpisodeIndex.EndOf(en, ep.IndexNumberEnd) } : null;
                        }
                        else
                        {
                            entry.EpisodeIndex = BuildStatusEpisodeIndex(ep, null, out var statusSources, episodeScans);
                            entry.StatusEpisodeIds = statusSources;
                        }
                    }
                }

                return entry;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to build entry for {item.Id}: {ex.Message}");
                return null;
            }
        }

        /// <summary>
        /// Resolve an episode's season boundary without loading streams. Source ids
        /// include every sibling: hiding even a middle episode suppresses this
        /// aggregate through the same access-revision path as container facts.
        /// </summary>
        internal TagEpisodeIndex? BuildStatusEpisodeIndex(MediaBrowser.Controller.Entities.TV.Episode episode, JUser? user, out string[]? sources)
            => BuildStatusEpisodeIndex(episode, user, out sources, null);

        private TagEpisodeIndex? BuildStatusEpisodeIndex(MediaBrowser.Controller.Entities.TV.Episode episode, JUser? user, out string[]? sources, EpisodeScanMemo? memo)
        {
            sources = null;
            if (episode.ParentIndexNumber is not { } season || episode.IndexNumber is not { } number) return null;
            var end = TagEpisodeIndex.EndOf(number, episode.IndexNumberEnd);
            if (episode.SeasonId == Guid.Empty) return new TagEpisodeIndex { Season = season, Episode = number, EpisodeEnd = end };
            var siblings = StatusSiblings(episode.SeasonId, user, memo, episode.SeriesPresentationUniqueKey);
            sources = siblings.Sources;
            return new TagEpisodeIndex { Season = season, Episode = number, EpisodeEnd = end,
                IsLast = siblings.Episodes.Length > 0 ? (end ?? number) == siblings.Last : null };
        }

        /// <summary>One shared sibling query per affected season and update pass.</summary>
        private StatusSiblingFacts StatusSiblings(Guid seasonId, JUser? user, EpisodeScanMemo? memo, string? seriesKey = null)
        {
            if (memo != null && memo.StatusSiblings.TryGetValue(seasonId, out var known)) return known;
            var siblings = TagEpisodeSelector.ListInSeries(_libraryManager, new InternalItemsQuery(user)
            {
                ParentId = seasonId, Recursive = true, IsVirtualItem = false,
                IncludeItemTypes = new[] { BaseItemKind.Episode },
                DtoOptions = new DtoOptions(false) { EnableImages = false, EnableUserData = false },
            }, seriesKey).OfType<MediaBrowser.Controller.Entities.TV.Episode>().ToArray();
            var sourceSet = siblings.Select(e => e.Id.ToString("N")).ToHashSet(StringComparer.Ordinal);
            string[]? sources = null;
            // Preserve the published canonical array for an unchanged set. This
            // keeps independently rebuilt episodes sharing their siblings' list.
            foreach (var episode in siblings)
            {
                if (!_cache.TryGetValue(episode.Id.ToString("N"), out var old) || old.StatusEpisodeIds == null) continue;
                if (old.StatusEpisodeIds.Length == sourceSet.Count && sourceSet.SetEquals(old.StatusEpisodeIds)) sources = old.StatusEpisodeIds;
                break;
            }
            // Unchanged sets need no sorting; changed sets are sorted once per pass.
            sources ??= sourceSet.Order(StringComparer.Ordinal).ToArray();
            var facts = new StatusSiblingFacts(siblings, sources, siblings.Select(e => TagEpisodeIndex.LastOf(e.IndexNumber, e.IndexNumberEnd)).DefaultIfEmpty(-1).Max());
            if (memo != null) memo.StatusSiblings[seasonId] = facts;
            return facts;
        }

        /// <summary>Refresh sibling indexes and access contributors without probing their streams.</summary>
        private bool RefreshStatusSiblings(Guid seasonId, EpisodeScanMemo memo)
        {
            var siblings = StatusSiblings(seasonId, null, memo);
            var sources = siblings.Sources;
            // Lists are shared at build/load time. Compare each distinct previous
            // list once, rather than walking N contributors for each of N entries.
            var sameContributors = new Dictionary<string[], bool>();
            var changed = false;
            foreach (var episode in siblings.Episodes)
            {
                var key = episode.Id.ToString("N");
                if (!_cache.TryGetValue(key, out var old)) continue;
                var index = episode.ParentIndexNumber is { } season && episode.IndexNumber is { } number
                    ? new TagEpisodeIndex { Season = season, Episode = number, EpisodeEnd = TagEpisodeIndex.EndOf(number, episode.IndexNumberEnd),
                        IsLast = (TagEpisodeIndex.EndOf(number, episode.IndexNumberEnd) ?? number) == siblings.Last } : null;
                // An episode without a number has no place in the season, so no contributors, as its own build says.
                var wanted = index == null ? null : sources;
                var sameSources = wanted == null && old.StatusEpisodeIds == null;
                if (wanted != null && old.StatusEpisodeIds is { } previous)
                {
                    if (!sameContributors.TryGetValue(previous, out sameSources))
                    {
                        sameSources = ReferenceEquals(previous, sources) || previous.SequenceEqual(sources, StringComparer.Ordinal);
                        sameContributors[previous] = sameSources;
                    }
                }
                if (old.EpisodeIndex == index && sameSources) continue;
                var entry = old.Clone();
                entry.EpisodeIndex = index;
                entry.StatusEpisodeIds = wanted;
                entry.LastUpdated = NextStamp();
                RaiseMaxLastUpdated(entry.LastUpdated);
                StoreEntry(key, entry);
                changed = true;
            }
            return changed;
        }

        /// <summary>
        /// A Jellyfin date (stored as UTC) in Unix milliseconds, or null when unset.
        /// </summary>
        internal static long? ToUnixMilliseconds(DateTime? value)
        {
            if (value is not { } date || date == default) return null;
            return new DateTimeOffset(DateTime.SpecifyKind(date, DateTimeKind.Utc)).ToUnixTimeMilliseconds();
        }

        /// <summary>The series of a season or episode, or null when it has none. Throws when it cannot be looked up.</summary>
        private BaseItem? ReadParentSeries(BaseItem item)
        {
            var seriesId = item switch
            {
                MediaBrowser.Controller.Entities.TV.Episode episode => episode.SeriesId,
                MediaBrowser.Controller.Entities.TV.Season season => season.SeriesId,
                _ => Guid.Empty,
            };
            return seriesId == Guid.Empty ? null : _libraryManager.GetItemById<BaseItem>(seriesId);
        }

        /// <summary><see cref="ReadParentSeries"/> for callers that store nothing: a failed lookup counts as no series.</summary>
        private BaseItem? GetParentSeries(BaseItem item)
        {
            try
            {
                return ReadParentSeries(item);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to get parent series for {item.Id}: {ex.Message}");
            }
            return null;
        }
    }
}
