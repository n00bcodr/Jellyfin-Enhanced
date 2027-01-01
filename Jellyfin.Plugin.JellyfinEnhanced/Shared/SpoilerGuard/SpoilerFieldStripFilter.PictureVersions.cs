using System;
using System.Collections.Generic;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Search;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // A browser keeps a picture with a version in its address for a year and does not ask about it, so what may be covered needs
    // another version once it is guarded. MutateImageTagsForCacheBust does this for a title's own pictures and its scenes; here
    // are the other answers that name such a picture. A series' own pictures are never covered, nor are logos and people.
    public sealed partial class SpoilerFieldStripFilter
    {
        /// <summary>The version of a picture with the guard's mark in front. Jellyfin only hands a version back, so it may be any text.</summary>
        /// <param name="tag">The version.</param>
        /// <param name="token">The mark's token.</param>
        /// <returns>The marked version; one that has a mark stays as it is.</returns>
        internal static string WithMark(string? tag, string token)
            => tag?.StartsWith(ImageTagDecoration.CacheBustPrefix, StringComparison.Ordinal) == true ? tag : ImageTagDecoration.CacheBustPrefix + token + "-" + tag;

        /// <summary>The token for a guarded picture that another answer than its owner's own names.</summary>
        /// <param name="owner">The item the picture belongs to.</param>
        /// <param name="cfg">The settings.</param>
        /// <param name="watched">Whether what names it is watched, as far as the answer says.</param>
        /// <returns>The token.</returns>
        internal static string PictureToken(Guid owner, PluginConfiguration? cfg, bool watched, bool episodeThumbnailVisible = false)
            => ShortHash($"{TokenInputs(owner, cfg, watched, 0)}|{cfg?.SpoilerKeepSeasonPosters == true}|{episodeThumbnailVisible || cfg?.SpoilerKeepEpisodeThumbnails == true}");

        // What decides whether a title's pictures are covered, and how.
        private static string TokenInputs(Guid owner, PluginConfiguration? cfg, bool watched, long playbackPositionTicks)
            => $"{owner:N}|{cfg?.SpoilerBlurEnabled == true}|{watched}|{cfg?.SpoilerBlurMode ?? "blur"}|{cfg?.SpoilerBlurIntensity ?? 40}|{cfg?.SpoilerBlurArtwork == true}|{cfg?.SpoilerKeepMoviePosters == true}|{playbackPositionTicks}";

        // An episode names its season's poster, and its thumb and backdrop where the episode has none; an extra names its title's.
        private static void MarkInheritedPictures(BaseItemDto item, PluginConfiguration? cfg, bool watched)
        {
            if (item.Type is BaseItemKind.Movie or BaseItemKind.Series or BaseItemKind.Season) return;
            if (item.Type == BaseItemKind.Episode && SpoilerUserResolver.SeasonAlwaysShows(item.ParentIndexNumber)) return;
            string? Marked(Guid? owner, string? tag)
                => string.IsNullOrEmpty(tag) || owner is not { } id || id == item.SeriesId ? tag : WithMark(tag, PictureToken(id, cfg, watched));

            item.ParentPrimaryImageTag = Marked(item.ParentPrimaryImageItemId, item.ParentPrimaryImageTag);
            item.ParentThumbImageTag = Marked(item.ParentThumbItemId, item.ParentThumbImageTag);
            if (cfg?.SpoilerBlurArtwork != true || item.ParentBackdropImageTags is not { } backdrops) return;
            for (var i = 0; i < backdrops.Length; i++) backdrops[i] = Marked(item.ParentBackdropItemId, backdrops[i])!;
        }

        // A hint names the title's own poster, and a thumb and a backdrop of the title, its season or its series.
        private static void MarkHintPictures(SearchHint hint, BaseItem item, PluginConfiguration cfg, bool watched, bool episodeThumbnailVisible = false)
        {
            var season = item is Episode episode && !SpoilerUserResolver.SeasonAlwaysShows(episode.ParentIndexNumber) ? episode.SeasonId : Guid.Empty;
            string? Marked(Guid owner, string? tag)
                => string.IsNullOrEmpty(tag) || owner == Guid.Empty || (owner != item.Id && owner != season) ? tag
                    : WithMark(tag, PictureToken(owner, cfg, watched, episodeThumbnailVisible && item is Episode && owner == item.Id));
            static Guid IdOf(string? owner) => Guid.TryParse(owner, out var id) ? id : Guid.Empty;

            hint.PrimaryImageTag = Marked(item.Id, hint.PrimaryImageTag);
            hint.ThumbImageTag = Marked(IdOf(hint.ThumbImageItemId), hint.ThumbImageTag);
            if (cfg.SpoilerBlurArtwork) hint.BackdropImageTag = Marked(IdOf(hint.BackdropImageItemId), hint.BackdropImageTag);
        }

        // GET /Items/{id}/Images of a guarded title.
        private static void MarkListedPictures(IEnumerable<ImageInfo> pictures, object? itemId, PluginConfiguration cfg, bool episodeThumbnailVisible)
        {
            if (!Guid.TryParse(itemId?.ToString(), out var owner)) return;
            foreach (var picture in pictures)
            {
                if (!string.IsNullOrEmpty(picture?.ImageTag)) picture.ImageTag = WithMark(picture.ImageTag, PictureToken(owner, cfg, watched: false, episodeThumbnailVisible));
            }
        }
    }
}
