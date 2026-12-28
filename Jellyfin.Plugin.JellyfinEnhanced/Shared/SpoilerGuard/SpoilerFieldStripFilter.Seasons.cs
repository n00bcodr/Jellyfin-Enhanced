using System;
using System.Collections.Generic;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Search;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // The name of a season the user has not started ("Season 3: The Fall of X"), where something other
    // than the season's own DTO carries it. Same rule as there: season 1 and specials always show.
    public sealed partial class SpoilerFieldStripFilter
    {
        private static bool ReplacesTitles(UserSpoilerBlur userState, PluginConfiguration cfg)
            => ShouldStrip(cfg.SpoilerReplaceTitle, userState.Prefs?.ReplaceEpisodeTitles);

        // What a hidden title is called. Without its numbers nothing harmless names it, so it gets the placeholder.
        internal static string HiddenEpisodeName(int? season, int? number, PluginConfiguration cfg)
            => season is { } s && number is { } n ? $"Season {s}, Episode {n}" : SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder);

        internal static string HiddenSeasonName(int? number, PluginConfiguration cfg)
            => number is { } n ? $"Season {n}" : SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder);

        // An episode names its season. Advanced mode may show the episode's own title, never its season's name.
        private void StripSeasonName(BaseItemDto episode, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, MovieScopeBatch request)
        {
            if (string.IsNullOrEmpty(episode.SeasonName) || !ReplacesTitles(userState, cfg)) return;
            if (SpoilerUserResolver.SeasonAlwaysShows(episode.ParentIndexNumber)) return;
            if (episode.SeasonId is { } seasonId && IsSeasonStarted(seasonId, episode.SeriesId ?? Guid.Empty, userId, request)) return;
            episode.SeasonName = HiddenSeasonName(episode.ParentIndexNumber, cfg);
        }

        private bool IsSeasonStarted(Guid seasonId, Guid seriesId, Guid userId, MovieScopeBatch request)
            => _resolver.KnownWatched("field strip", seasonId, () => request.Series.IsStarted(seriesId, seasonId, series => _nextUnwatched.StartedSeasonsOf(userId, series)));

        // The series a list may ask about: the first question is then asked for all of them.
        private static void NameSeries(IEnumerable<BaseItemDto> items, UserSpoilerBlur userState, MovieScopeBatch request)
        {
            foreach (var item in items)
            {
                if (item is { Type: BaseItemKind.Episode or BaseItemKind.Season, SeriesId: { } series } && item.UserData?.Played != true && SpoilerUserResolver.GuardsSeries(userState, series)) request.Series.Add(series);
            }
        }

        private void StripSeasonHint(SearchHint hint, Season season, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, MovieScopeBatch request)
        {
            if (!_resolver.IsGuarded(userState, season) || SpoilerUserResolver.SeasonAlwaysShows(season.IndexNumber)) return;
            var started = IsSeasonStarted(season.Id, season.SeriesId, userId, request);
            MarkHintPictures(hint, season, cfg, started);
            if (started || !ReplacesTitles(userState, cfg)) return;
            hint.Name = HiddenSeasonName(season.IndexNumber, cfg);
            hint.MatchedTerm = null;
        }
    }
}
