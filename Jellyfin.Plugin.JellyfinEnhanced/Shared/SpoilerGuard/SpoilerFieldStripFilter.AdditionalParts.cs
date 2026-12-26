using System;
using System.Collections.Generic;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Dto;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // The further files of a split film or episode and the extras of any title (StackedParts). Their DTOs
    // name no title, so the library says which guarded title each belongs to.
    public sealed partial class SpoilerFieldStripFilter
    {
        private static bool MayBePart(BaseItemDto item)
            => item.Type is Jellyfin.Data.Enums.BaseItemKind.Video or Jellyfin.Data.Enums.BaseItemKind.Trailer
                && (item.SeriesId ?? Guid.Empty) == Guid.Empty && item.Id != Guid.Empty;

        // The guarded title the item is a further file or an extra of; null when it is none. Throws when the library cannot say.
        private (BaseItem Title, BaseItem Part)? GuardedTitleOfPart(Guid itemId, UserSpoilerBlur userState, MovieScopeBatch? movieScope)
        {
            if (_libraryManager.GetItemById(itemId) is not { } part) return null;
            var title = StackedParts.TitleOf(_libraryManager, part);
            return !ReferenceEquals(title, part) && _resolver.IsGuarded(userState, title, movieScope) ? (title, part) : null;
        }

        private bool IsPartOfGuardedTitle(BaseItemDto item, UserSpoilerBlur userState, MovieScopeBatch movieScope)
        {
            if (!MayBePart(item)) return false;
            try
            {
                return GuardedTitleOfPart(item.Id, userState, movieScope) != null;
            }
            catch (Exception)
            {
                // StripItem meets the same failure, reports it and strips the item.
                return true;
            }
        }

        // Stripped like its title, until the title is watched: Jellyfin keeps the watched mark there, not on the part.
        private void StripPart(BaseItemDto item, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users, MovieScopeBatch movieScope, bool fullStrip)
        {
            string? name;
            try
            {
                if (GuardedTitleOfPart(item.Id, userState, movieScope) is not var (title, part)) return;
                var played = !fullStrip && StackedParts.HasWatchedMark(title) && ResolvePlayedServerSide(users, userId, title.Id);
                MutateImageTagsForCacheBust(item, cfg, played, playbackPositionTicks: 0);
                if (played) return;
                name = title is Episode || StackedParts.IsExtra(part) ? StackedParts.NameOf(title, part) : null;
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited(
                    "fieldstrip-part:" + ex.GetType().FullName,
                    $"Spoiler Guard field strip: could not look up which title video {item.Id} belongs to, so it is stripped: {ex.Message}");
                name = SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder);
            }

            ApplyPartStripping(item, name, userState, cfg, userId, users);
        }

        // A null name keeps the part's own: a film's title is never hidden, and its further files are named after it.
        private void ApplyPartStripping(BaseItemDto item, string? name, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users)
        {
            ApplyStripping(item, userState, cfg, userId, users);
            if (name == null || !ShouldStrip(cfg.SpoilerReplaceTitle, userState.Prefs?.ReplaceEpisodeTitles)) return;
            item.Name = name;
            item.SortName = null;
            item.OriginalTitle = null;
        }

        // Videos.GetAdditionalPart lists the parts of the route's item, so
        // that item answers for them even where a part does not name it.
        private void StripAdditionalParts(IReadOnlyList<BaseItemDto> parts, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users, ActionExecutingContext context)
        {
            var rv = context.ActionDescriptor.RouteValues;
            if (parts.Count == 0 || rv == null || !rv.TryGetValue("action", out var action) || action != "GetAdditionalPart") return;
            if (!RouteParentIsSpoilerEpisode(context, userState, userId, users, out var isMovie)) return;
            for (var i = 0; i < parts.Count; i++)
            {
                if (parts[i] is { } part) ApplyPartStripping(part, isMovie ? null : StackedParts.NameAt(i), userState, cfg, userId, users);
            }
        }
    }
}
