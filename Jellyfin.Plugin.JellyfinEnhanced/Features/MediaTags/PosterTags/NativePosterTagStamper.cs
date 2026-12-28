using System;
using System.Collections.Generic;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Search;
using Microsoft.AspNetCore.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags
{
    /// <summary>
    /// Per-response state for stamping native poster tag variant tokens, created by
    /// <see cref="NativePosterTagStamper.Begin"/> only when the response qualifies.
    /// </summary>
    public sealed class NativePosterTagStampSession
    {
        internal NativePosterTagStampSession(JUser user, PosterTagSettings settings, string marker, UserSpoilerBlur? spoilerState, MovieScopeBatch? movieScope)
        {
            User = user;
            Settings = settings;
            Marker = marker;
            SpoilerState = spoilerState;
            MovieScope = movieScope;
            Instant = DateTimeOffset.UtcNow;
        }

        internal DateTimeOffset Instant { get; }

        internal JUser User { get; }

        internal PosterTagSettings Settings { get; }

        internal string Marker { get; }

        internal UserSpoilerBlur? SpoilerState { get; }

        // Collection scope of the movies stamped in this response, resolved once
        // (the request's batch, shared with the field strip).
        internal MovieScopeBatch? MovieScope { get; }

        // Image owners looked up during this response (ParentPrimaryImageItemId).
        internal Dictionary<Guid, (string? Type, string? SeriesIdN)> Owners { get; } = new();

        // Tag look rule facts read during this response, per image owner.
        internal Dictionary<Guid, PosterTagLookFacts?> LookFacts { get; } = new();
    }

    // Metadata-time half of native poster tags, called from
    // SpoilerIdentityTagFilter after an authenticated item response was built.
    // For native clients (NativeClientPolicy) of users with the feature on, it
    // rewrites the Primary image tags a poster can be drawn from:
    //
    //   ImageTags[Primary]      owner = the item itself
    //   SeriesPrimaryImageTag   owner = SeriesId
    //   ParentPrimaryImageTag   owner = ParentPrimaryImageItemId
    //   SearchHint.PrimaryImageTag  owner = the hint's item
    //
    // to "[sb-…-]{tag}-jet{token}-jeu{marker}" (ImageTagDecoration), re-keying
    // the matching ImageBlurHashes entries, because clients look blurhashes up
    // by the tag string they hold. Only DTOs of the web's card types are
    // touched (Movie, Series, Season, Episode, BoxSet, Video), and only owners
    // of those types, so with Spoiler Guard off no other image URL changes.
    public sealed class NativePosterTagStamper
    {
        private static readonly HashSet<BaseItemKind> CardTypes = new(TagCacheService.TaggableTypes);

        private readonly NativeClientPolicy _clientPolicy;
        private readonly PosterTagSettingsProvider _settings;
        private readonly PosterTagVariantToken _tokens;
        private readonly PosterTagDataProvider _data;
        private readonly SpoilerIdentityService _identity;
        private readonly SpoilerUserResolver _spoilerResolver;
        private readonly SpoilerTagDataStripper _stripper;
        private readonly PosterTagUserCache _users;
        private readonly ILibraryManager _libraryManager;

        public NativePosterTagStamper(
            NativeClientPolicy clientPolicy,
            PosterTagSettingsProvider settings,
            PosterTagVariantToken tokens,
            PosterTagDataProvider data,
            SpoilerIdentityService identity,
            SpoilerUserResolver spoilerResolver,
            SpoilerTagDataStripper stripper,
            PosterTagUserCache users,
            ILibraryManager libraryManager)
        {
            _clientPolicy = clientPolicy;
            _settings = settings;
            _tokens = tokens;
            _data = data;
            _identity = identity;
            _spoilerResolver = spoilerResolver;
            _stripper = stripper;
            _users = users;
            _libraryManager = libraryManager;
        }

        /// <summary>
        /// Cheap pre-check before the action runs: the master switch is on and the client is a native one.
        /// No I/O.
        /// </summary>
        public bool IsCandidate(HttpContext httpContext)
            => JellyfinEnhanced.Instance?.Configuration?.NativePosterTagsEnabled == true
                && _clientPolicy.IsNativeClient(httpContext.User);

        /// <summary>
        /// Starts stamping one response, or null when the user's native poster tags are off or no tag group
        /// is enabled (their image tags then stay untouched).
        /// </summary>
        public NativePosterTagStampSession? Begin(HttpContext httpContext, Guid userId)
        {
            var cfg = JellyfinEnhanced.Instance?.Configuration;
            if (cfg?.NativePosterTagsEnabled != true || !_clientPolicy.IsNativeClient(httpContext.User)) return null;
            var settings = _settings.Get(userId);
            // An item look of its own or a rule can show a group the default hides.
            if (!settings.NativeEnabled || !settings.MayShowTags) return null;
            var user = _users.Get(userId);
            if (user == null) return null;
            var spoilerState = cfg.SpoilerBlurEnabled ? _spoilerResolver.LoadUserState(httpContext, userId) : null;
            var movieScope = spoilerState != null ? MovieScopeBatch.ForRequest(httpContext, spoilerState) : null;
            return new NativePosterTagStampSession(user, settings, _identity.MintMarker(userId), spoilerState, movieScope);
        }

        /// <summary>Stamps the eligible Primary image tags of one item DTO.</summary>
        public void StampItem(BaseItemDto dto, NativePosterTagStampSession session)
        {
            if (dto == null || !CardTypes.Contains(dto.Type)) return;

            // The card the client draws shows its OWN indicator (played check,
            // unplayed count) whichever image it uses, so the offset bit comes
            // from this DTO's user data for every field.
            var topRight = dto.UserData != null
                && (dto.UserData.Played || dto.UserData.UnplayedItemCount > 0);
            // The item's own images share its series: PosterTagImageFilter verifies each with the series' look.
            var seriesIdN = dto.Type is BaseItemKind.Episode or BaseItemKind.Season && dto.SeriesId is { } sid && sid != Guid.Empty
                ? sid.ToString("N")
                : null;

            if (dto.ImageTags != null && dto.ImageTags.TryGetValue(ImageType.Primary, out var primary) && !string.IsNullOrEmpty(primary))
            {
                // Only the item's own images know that the viewer has watched all of it.
                var stamped = StampField(dto, primary, dto.Id, dto.Type.ToString(), seriesIdN, topRight, session, dto.UserData?.Played == true);
                if (!ReferenceEquals(stamped, primary)) dto.ImageTags[ImageType.Primary] = stamped;
            }

            // Landscape cards (e.g. a movie in Continue Watching) draw the item's own Thumb; the composer
            // picks the landscape layout from the image's aspect.
            if (dto.ImageTags != null && dto.ImageTags.TryGetValue(ImageType.Thumb, out var thumb) && !string.IsNullOrEmpty(thumb))
            {
                var stampedThumb = StampField(dto, thumb, dto.Id, dto.Type.ToString(), seriesIdN, topRight, session, dto.UserData?.Played == true, ImageType.Thumb);
                if (!ReferenceEquals(stampedThumb, thumb)) dto.ImageTags[ImageType.Thumb] = stampedThumb;
            }

            if (!string.IsNullOrEmpty(dto.SeriesPrimaryImageTag) && dto.SeriesId is { } seriesId && seriesId != Guid.Empty)
            {
                dto.SeriesPrimaryImageTag = StampField(dto, dto.SeriesPrimaryImageTag, seriesId, nameof(BaseItemKind.Series), null, topRight, session);
            }

            if (!string.IsNullOrEmpty(dto.ParentPrimaryImageTag)
                && TryParseOwnerId(dto.ParentPrimaryImageItemId, out var parentId)
                && GetOwner(parentId, session) is { Type: { } parentType } owner)
            {
                dto.ParentPrimaryImageTag = StampField(dto, dto.ParentPrimaryImageTag, parentId, parentType, owner.SeriesIdN, topRight, session);
            }
        }

        /// <summary>Stamps a search hint's Primary image tag.</summary>
        public void StampSearchHint(SearchHint hint, NativePosterTagStampSession session)
        {
            if (hint == null || string.IsNullOrEmpty(hint.PrimaryImageTag) || !CardTypes.Contains(hint.Type)) return;
            var ownerId = hint.Id;
            if (ownerId == Guid.Empty) return;
            var owner = GetOwner(ownerId, session);
            hint.PrimaryImageTag = StampField(null, hint.PrimaryImageTag, ownerId, hint.Type.ToString(), owner.SeriesIdN, false, session);
        }

        private string StampField(BaseItemDto? dto, string tag, Guid ownerId, string ownerType, string? ownerSeriesIdN, bool topRight, NativePosterTagStampSession session, bool watchedAll = false, ImageType imageType = ImageType.Primary)
        {
            // Idempotent: a filter re-entry must not re-mint.
            if (ImageTagDecoration.GetVariant(tag) != null) return tag;

            // The owner's own look (a lock, a server-wide item look, a matching rule) when it has one.
            var settings = session.Settings.ForItem(ownerId, ownerSeriesIdN, () => GetLookFacts(ownerId, session));
            if (!settings.AnyGroupEnabled) return tag;

            var flags = topRight ? PosterTagVariantFlags.TopRightOffset : PosterTagVariantFlags.None;
            if (watchedAll) flags |= PosterTagVariantFlags.WatchedAll;
            // Same "guarded kind" rule the tag strip uses (SpoilerTagDataStripper).
            if (session.SpoilerState != null && _stripper.IsGuarded(session.SpoilerState, ownerId, ownerType, ownerSeriesIdN, session.MovieScope))
            {
                flags |= PosterTagVariantFlags.SpoilerScoped;
            }

            var token = _tokens.Mint(
                session.User.Id,
                ownerId,
                settings.DigestAt(session.Instant),
                PosterTagComposer.PixelVersion,
                flags,
                _data.GetPinnedDataHash(ownerId, session.User, settings.Shows(PosterTagGroup.Status)));
            var stamped = ImageTagDecoration.WithVariant(tag, token, session.Marker);
            if (dto != null && !ReferenceEquals(stamped, tag)) ReKeyBlurhash(dto, imageType, tag, stamped);
            return stamped;
        }

        // Owner type for an image owner we only know by id: the tag cache entry
        // when there is one (entries exist only for card types), else the
        // library item. Memoized per response.
        private (string? Type, string? SeriesIdN) GetOwner(Guid ownerId, NativePosterTagStampSession session)
        {
            if (session.Owners.TryGetValue(ownerId, out var known)) return known;
            (string? Type, string? SeriesIdN) owner = (null, null);
            if (_data.TryGetCachedEntry(ownerId, out var entry))
            {
                owner = (entry.Type, entry.SeriesId);
            }
            else if (_libraryManager.GetItemById(ownerId) is BaseItem item && CardTypes.Contains(item.GetBaseItemKind()))
            {
                var seriesId = item switch
                {
                    Episode episode => episode.SeriesId,
                    Season season => season.SeriesId,
                    _ => Guid.Empty,
                };
                owner = (item.GetBaseItemKind().ToString(), seriesId == Guid.Empty ? null : seriesId.ToString("N"));
            }

            session.Owners[ownerId] = owner;
            return owner;
        }

        // Rule facts for an image owner, from the data PosterTagImageFilter reads them from so the
        // minted token verifies: the tag cache entry, else the library item. Memoized per response.
        private PosterTagLookFacts? GetLookFacts(Guid ownerId, NativePosterTagStampSession session)
        {
            if (session.LookFacts.TryGetValue(ownerId, out var known)) return known;
            PosterTagLookFacts? facts = null;
            if (_data.TryGetCachedEntry(ownerId, out var entry)) facts = PosterTagLookFacts.FromEntry(entry);
            else if (_libraryManager.GetItemById(ownerId) is BaseItem item) facts = PosterTagLookFacts.FromItem(_libraryManager, item);
            session.LookFacts[ownerId] = facts;
            return facts;
        }

        private static bool TryParseOwnerId(object? value, out Guid id)
        {
            switch (value)
            {
                case Guid g when g != Guid.Empty:
                    id = g;
                    return true;
                case string s when Guid.TryParse(s, out var parsed) && parsed != Guid.Empty:
                    id = parsed;
                    return true;
                default:
                    id = Guid.Empty;
                    return false;
            }
        }

        // ImageBlurHashes[Primary] is keyed by the tag string the client holds
        // (own, series and parent Primary tags share it). The old key may still
        // be the undecorated tag (the strip filter's "sb-" prefix never re-keys),
        // so fall back to the cache-bust-stripped and fully stripped forms.
        private static void ReKeyBlurhash(BaseItemDto dto, ImageType imageType, string oldTag, string newTag)
        {
            if (dto.ImageBlurHashes == null) return;
            if (!dto.ImageBlurHashes.TryGetValue(imageType, out var byTag) || byTag == null) return;
            if (byTag.Remove(oldTag, out var hash))
            {
                byTag[newTag] = hash;
                return;
            }

            var parts = ImageTagDecoration.Parse(oldTag);
            var withoutCacheBust = ImageTagDecoration.Compose(parts with { CacheBust = null });
            if (byTag.Remove(withoutCacheBust, out hash) || byTag.Remove(parts.Base, out hash))
            {
                byTag[newTag] = hash;
            }
        }
    }
}
