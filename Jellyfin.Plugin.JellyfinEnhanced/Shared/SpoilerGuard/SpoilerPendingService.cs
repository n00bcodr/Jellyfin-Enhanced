using System;
using System.Collections.Generic;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// Spoiler Guard's pre-acquisition pending write path (restructure S2.13, moved verbatim from
    /// JellyfinEnhancedController): library lookup + read-modify-write of spoilerblur.json. Used by Spoiler Guard's
    /// <c>spoiler-blur/pending</c> route and by the Seerr request route's auto-enable hook, so it lives in
    /// Shared/SpoilerGuard (backend.md §7.7). Built with <c>new</c> by both controllers; no DI registration.
    /// Reads no <c>User</c>: the callers resolve and authorize the user.
    /// </summary>
    public sealed class SpoilerPendingService
    {
        private readonly UserConfigurationManager _userConfigurationManager;
        private readonly Logger _logger;
        private readonly LibraryItemLookup _libraryItemLookup;
        private readonly SpoilerUserResolver _spoilerResolver;

        public SpoilerPendingService(UserConfigurationManager userConfigurationManager, Logger logger, LibraryItemLookup libraryItemLookup, SpoilerUserResolver spoilerResolver)
        {
            _userConfigurationManager = userConfigurationManager;
            _logger = logger;
            _libraryItemLookup = libraryItemLookup;
            _spoilerResolver = spoilerResolver;
        }

        // Shared core for the manual modal-button POST and the auto-on-Seerr-request
        // hook: library lookup + RMW, returning a structured result both the HTTP
        // layer and the fire-and-forget log layer can reason about.
        public SpoilerBlurPendingResult AddSpoilerBlurPendingInternal(
            Guid userId,
            Jellyfin.Database.Implementations.Entities.User jUser,
            string mediaType,
            string canonicalTmdb,
            string? displayName)
        {
            var pendingKey = $"{mediaType}:{canonicalTmdb}";
            var userKey = userId.ToString("N");
            // Log attribution from the user this was handed, so the auto-on-request
            // task (which runs after the request) names the user it just read.
            var userDisplay = UserDisplayResolver.FormatUserDisplay(jUser, userKey);
            if (_libraryItemLookup.FindLibraryItemByTmdb(jUser, mediaType, canonicalTmdb) is { } existingItem)
            {
                return GuardLibraryItem(jUser, userDisplay, existingItem, pendingKey, onlyIfPending: false);
            }

            var sanitized = SanitizePendingDisplayName(displayName);
            var capExceeded = new[] { false };
            // This also tells the promoter to look for this user when the title arrives.
            var pendingChanged = SpoilerSeerrPendingPromoter.ChangeGuards(
                _userConfigurationManager, userId, pendingKey, state =>
                {
                    if (state.PendingTmdb.TryGetValue(pendingKey, out var existing))
                    {
                        if (string.Equals(existing.DisplayName, sanitized, StringComparison.Ordinal))
                        {
                            return 0;
                        }
                        existing.DisplayName = sanitized;
                        return 1;
                    }
                    if (state.PendingTmdb.Count >= MaxPendingTmdbPerUser)
                    {
                        capExceeded[0] = true;
                        return 0;
                    }
                    state.PendingTmdb[pendingKey] = new SpoilerBlurPendingEntry
                    {
                        MediaType = mediaType,
                        TmdbId = canonicalTmdb,
                        DisplayName = sanitized,
                        RequestedAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    };
                    return 1;
                });
            if (capExceeded[0])
            {
                _logger.Warning($"[SpoilerGuard] Pending: cap of {MaxPendingTmdbPerUser} reached for {userDisplay} — rejecting new {pendingKey}");
                return new SpoilerBlurPendingResult("cap-exceeded", null, null, false);
            }
            _logger.Info($"[SpoilerGuard] Pending recorded {pendingKey} for {userDisplay} (not yet in library)");

            // TOCTOU recovery: the scanner may have added the item between the
            // top-of-method lookup and this write — ItemAdded fired before our
            // pending row existed, so the promoter skipped this user. Re-check
            // once and promote inline if so.
            try
            {
                if (_libraryItemLookup.FindLibraryItemByTmdb(jUser, mediaType, canonicalTmdb) is { } raceItem)
                {
                    return GuardLibraryItem(jUser, userDisplay, raceItem, pendingKey, onlyIfPending: true);
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] Pending TOCTOU recheck threw {ex.GetType().Name}: {ex.Message}");
            }
            return new SpoilerBlurPendingResult("pending", null, null, pendingChanged > 0);
        }

        /// <summary><see cref="SpoilerBlurPendingResult.Promoted"/> when another request took the title off the list meanwhile, so nothing is guarded.</summary>
        public const string Withdrawn = "withdrawn";

        /// <summary>
        /// Guards a title that is in the library, in place of its pending entry. With <paramref name="onlyIfPending"/> it
        /// does so only if that entry is still there: gone, either the background promotion has already guarded the title,
        /// which is as good, or the user has switched it off meanwhile, and then it stays off.
        /// </summary>
        private SpoilerBlurPendingResult GuardLibraryItem(
            Jellyfin.Database.Implementations.Entities.User jUser, string userDisplay, BaseItem item, string pendingKey, bool onlyIfPending)
        {
            var itemKey = item.Id.ToString("N");
            var kind = item is Series ? "series" : "movie";
            IReadOnlyList<Guid> versions = item is Series ? [] : _spoilerResolver.VisibleMovieVersions(item.Id, jUser);
            var guarded = false;
            var changed = SpoilerSeerrPendingPromoter.ChangeGuards(
                _userConfigurationManager, jUser.Id, pendingKey, state =>
                {
                    var taken = state.PendingTmdb.Remove(pendingKey);
                    var added = false;
                    if (taken || !onlyIfPending)
                    {
                        added = item is Series
                            ? state.Series.TryAdd(itemKey, new SpoilerBlurSeriesEntry
                            {
                                SeriesId = itemKey,
                                SeriesName = item.Name ?? string.Empty,
                                EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                            })
                            : MovieGuardEntries.Add(state, versions, item.Name) > 0;
                    }

                    guarded = item is Series ? state.Series.ContainsKey(itemKey) : MovieGuardEntries.HasAny(state, versions);
                    return taken || added ? 1 : 0;
                });
            if (!guarded)
            {
                _logger.Info($"[SpoilerGuard] Pending {pendingKey} was switched off for {userDisplay} while its title arrived");
                return new SpoilerBlurPendingResult(Withdrawn, null, null, false);
            }

            _logger.Info($"[SpoilerGuard] Pending resolved to {kind} '{item.Name}' ({itemKey}) for {userDisplay}");
            return new SpoilerBlurPendingResult(kind, itemKey, item.Name, changed > 0);
        }

        public sealed record SpoilerBlurPendingResult(string Promoted, string? JellyfinId, string? Name, bool WroteSomething);

        // Clamp + strip control / format chars so a poisoned modal
        // payload can't grow spoilerblur.json without bound or sneak null
        // bytes / bidi-override (U+202E) tricks through the JSON
        // serializer + management UI. Strips Unicode Cf (Format) and Cc
        // (Control) categories explicitly so RTL spoofing
        // (e.g. `‮gnP.exe`) is neutralized. Truncates surrogate-pair-
        // safe so we don't emit lone surrogates that round-trip as U+FFFD
        // through Newtonsoft.
        private static string SanitizePendingDisplayName(string? raw)
        {
            if (string.IsNullOrEmpty(raw)) return string.Empty;
            const int max = 200;
            int end = raw.Length > max ? max : raw.Length;
            if (end > 0 && end < raw.Length && char.IsHighSurrogate(raw[end - 1]))
            {
                end -= 1;
            }
            var s = raw.Substring(0, end);
            var buf = new System.Text.StringBuilder(s.Length);
            foreach (var c in s)
            {
                if (c == '\r' || c == '\n' || c == '\t') { buf.Append(' '); continue; }
                var cat = System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c);
                if (cat == System.Globalization.UnicodeCategory.Control
                    || cat == System.Globalization.UnicodeCategory.Format)
                {
                    continue;
                }
                buf.Append(c);
            }
            return buf.ToString().Normalize(System.Text.NormalizationForm.FormC);
        }

        // Hard cap on PendingTmdb — defensive against an auth'd user spamming the
        // modal/Seerr hook to grow spoilerblur.json without bound. 500 is well above
        // any real watchlist. Reaching it rejects NEW inserts only; existing entries
        // still promote and DELETE still works, so users can prune to recover.
        public const int MaxPendingTmdbPerUser = 500;
    }
}
