using System;
using System.Collections.Generic;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Activity;
using MediaBrowser.Model.Dto;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // ActivityLog.GetLogEntries (GET /System/ActivityLog/Entries) tells the dashboard who plays what, and what no subtitles
    // were found for, in one sentence of the server's language with the title in it. Each entry names its item.
    public sealed partial class SpoilerFieldStripFilter
    {
        private void StripActivityLog(IEnumerable<ActivityLogEntry> entries, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users, MovieScopeBatch movieScope)
        {
            if (!ReplacesTitles(userState, cfg)) return;
            List<string>? guardedSeries = null;
            foreach (var entry in entries)
            {
                if (!Guid.TryParse(entry.ItemId, out var itemId)) continue;
                try
                {
                    if (_libraryManager.GetItemById(itemId) is not { } item)
                    {
                        var sentence = WithoutTitleOfGoneEpisode(entry, guardedSeries ??= NamesOfGuardedSeries(userState), cfg);
                        if (sentence == entry.Name) continue;
                        entry.Name = sentence;
                        HideDetails(entry, cfg);
                        continue;
                    }

                    if (string.IsNullOrEmpty(item.Name)) continue;
                    var shown = new BaseItemDto { Id = item.Id, Type = item.GetBaseItemKind(), Name = item.Name };
                    var episode = item as Episode;
                    if (episode != null) (shown.SeriesId, shown.ParentIndexNumber, shown.IndexNumber) = (episode.SeriesId, episode.ParentIndexNumber, episode.IndexNumber);
                    StripItem(shown, userState, cfg, userId, users, movieScope);
                    if (shown.Name == item.Name) continue;
                    // Renamed since: nothing tells the old title from the rest of the sentence.
                    entry.Name = entry.Name.Contains(item.Name, StringComparison.Ordinal)
                        ? entry.Name.Replace(item.Name, shown.Name, StringComparison.Ordinal)
                        : string.IsNullOrEmpty(episode?.SeriesName) ? shown.Name : $"{episode.SeriesName} - {shown.Name}";
                    if (entry.Type == Download) continue;
                    entry.ShortOverview = WithoutTitle(entry.ShortOverview, item.Name, shown.Name, cfg);
                    entry.Overview = WithoutTitle(entry.Overview, item.Name, shown.Name, cfg);
                }
                catch (Exception ex)
                {
                    _resolver.WarnRateLimited(
                        "fieldstrip-activity:" + ex.GetType().FullName,
                        $"Spoiler Guard field strip: could not look up the item of an activity log entry, so its text is hidden: {ex.Message}");
                    entry.Name = SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder);
                    HideDetails(entry, cfg);
                }
            }
        }

        // Its sentence is "<user> is downloading <title>", without the series, and beside it stand only the app and the device.
        private const string Download = "UserDownloadingContent";

        // The column "Overview" of an entry. Why a subtitle could not be saved stands there with the path of the video, and the
        // folders and the file of a path have the title in them, each spelled in its own way.
        private static string? WithoutTitle(string? text, string title, string shown, PluginConfiguration cfg)
            => string.IsNullOrEmpty(text) ? text
                : text.Contains('/', StringComparison.Ordinal) || text.Contains('\\', StringComparison.Ordinal) ? SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder)
                : text.Replace(title, shown, StringComparison.Ordinal);

        // The same where the title is not known.
        private static void HideDetails(ActivityLogEntry entry, PluginConfiguration cfg)
        {
            if (entry.Type == Download) return;
            var placeholder = SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder);
            if (!string.IsNullOrEmpty(entry.ShortOverview)) entry.ShortOverview = placeholder;
            if (!string.IsNullOrEmpty(entry.Overview)) entry.Overview = placeholder;
        }

        // The library no longer has the item: deleted, or its file replaced by one with another name, which is a new item.
        // Only the sentence is left to tell a guarded series by; it names an episode "<series> - <title>". What was watched
        // of it is unknown, so the title goes, with the rest of the sentence: nothing tells where it ends. A download names no
        // series, so it could be an episode of any.
        private static string WithoutTitleOfGoneEpisode(ActivityLogEntry entry, List<string> guardedSeries, PluginConfiguration cfg)
        {
            var text = entry.Name;
            if (entry.Type == Download && guardedSeries.Count > 0) return SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder);
            foreach (var series in guardedSeries)
            {
                var at = text.IndexOf(series + " - ", StringComparison.Ordinal);
                if (at >= 0) return $"{text[..at]}{series} - {SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder)}";
            }

            return text;
        }

        // Each guarded series by the name it has now and the one it was guarded under.
        private List<string> NamesOfGuardedSeries(UserSpoilerBlur userState)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var (key, guard) in userState.Series)
            {
                if (Guid.TryParse(key, out var id) && _libraryManager.GetItemById(id)?.Name is { Length: > 0 } now) names.Add(now);
                if (guard?.SeriesName is { Length: > 0 } then) names.Add(then);
            }

            return [.. names];
        }
    }
}
