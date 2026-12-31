using System;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Dto;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // Library.GetDownload (GET /Items/{id}/Download) answers with the file itself and names it in the
    // response, and a browser saves it under that name rather than one taken from the item's Path.
    public sealed partial class SpoilerFieldStripFilter
    {
        private static bool IsDownloadRoute(ActionExecutingContext context)
            => context.ActionDescriptor.RouteValues is { } route
                && route.TryGetValue("controller", out var controller) && controller == "Library"
                && route.TryGetValue("action", out var action) && action == "GetDownload";

        // The file goes out unchanged; only the name it is saved under is the one the item's page shows.
        private void StripDownloadName(FileResult file, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users, MovieScopeBatch movieScope, ActionExecutingContext context)
        {
            if (string.IsNullOrEmpty(file.FileDownloadName) || !ReplacesTitles(userState, cfg)) return;
            var shown = new BaseItemDto { Type = Jellyfin.Data.Enums.BaseItemKind.Episode, Path = file.FileDownloadName, Container = System.IO.Path.GetExtension(file.FileDownloadName).TrimStart('.') };
            var part = string.Empty;
            try
            {
                if (!context.HttpContext.Request.RouteValues.TryGetValue("itemId", out var routeId)
                    || !Guid.TryParse(routeId?.ToString(), out var itemId)
                    || _libraryManager.GetItemById(itemId) is not { } item) return;
                var title = StackedParts.TitleOf(_libraryManager, item);
                if (StackedParts.IsExtra(item))
                {
                    if (!_resolver.IsGuarded(userState, title, movieScope)
                        || (StackedParts.HasWatchedMark(title) && ResolvePlayedServerSide(users, userId, title.Id))) return;
                    file.FileDownloadName = StackedParts.NameOf(title, item) + System.IO.Path.GetExtension(file.FileDownloadName);
                    return;
                }

                if (title is not Episode episode) return;
                (shown.Id, shown.SeriesId, shown.SeriesName) = (episode.Id, episode.SeriesId, episode.SeriesName);
                (shown.ParentIndexNumber, shown.IndexNumber) = (episode.ParentIndexNumber, episode.IndexNumber);
                StripItem(shown, userState, cfg, userId, users, movieScope);
                if (shown.Path == file.FileDownloadName) return;
                if (!ReferenceEquals(episode, item)) part = " " + StackedParts.NameOf(episode, item);
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited(
                    "fieldstrip-download:" + ex.GetType().FullName,
                    $"Spoiler Guard field strip: could not look up a downloaded item, so its file name is hidden: {ex.Message}");
                shown.Path = NeutralPath(shown);
            }

            var name = shown.Path!.TrimStart('/');
            var extension = System.IO.Path.GetExtension(name);
            file.FileDownloadName = name[..^extension.Length] + part + extension;
        }
    }
}
