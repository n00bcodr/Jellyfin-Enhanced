using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Data;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services
{
    // Shared "arm many titles for many users" path used by the two bulk
    // auto-enable features: the library-add batcher (SpoilerLibraryAddAutoEnabler)
    // and the admin-triggered "apply to existing titles" run
    // (SpoilerExistingTitlesApplier). Both must agree on:
    //
    //   * scope      — SpoilerAutoEnableFilter (content type + library allow-list)
    //   * audience   — every user, disabled accounts included (maintenance
    //                  mode disables accounts for exactly the window in which
    //                  new media tends to be imported)
    //   * access     — the user's library-access policy (BlockedMediaFolders,
    //                  which counts first, EnableAllFolders or the
    //                  EnabledFolders allow-list), checked in memory
    //                  rather than with an N x U GetItemById probe, and the
    //                  user's parental rating and tag rules, from ONE id
    //                  query per user (SpoilerTitleVisibility)
    //   * writes     — ONE locked read-modify-write of spoilerblur.json per
    //                  user per batch, never touching an existing entry
    internal static class SpoilerAutoEnableArmer
    {
        /// <summary>Why a title was not armed for a particular user.</summary>
        internal enum SkipReason
        {
            None,
            Watched,
            Started,
            KnownBefore,
        }

        /// <summary>An in-scope Series or Movie, resolved once per batch.</summary>
        internal sealed class Candidate
        {
            public Guid Id;
            public string IdN = string.Empty;
            public string Name = string.Empty;
            public bool IsSeries;
            public List<Guid> LibraryIds = new();

            /// <summary>Every version of the film, the primary first; empty for a series and for a film with only one.</summary>
            public IReadOnlyList<Guid> Versions = [];

            /// <summary>Whether this run may arm the title, or only complete a guard the user already has.</summary>
            public Standing Standing;

            /// <summary>The film (its primary version) or the series.</summary>
            public Guid TitleId => Versions.Count > 0 ? Versions[0] : Id;
        }

        /// <summary>What a run may do with a candidate.</summary>
        internal enum Standing
        {
            /// <summary>Arm it.</summary>
            Arm,

            /// <summary>
            /// A version that was there before and could have been guarded then: whether its film has a guard is the
            /// user's choice by now, so another version of it arms nothing.
            /// </summary>
            Settled,

            /// <summary>A version outside the auto-enable scope: it only gets the entry its film's guard lacks for it.</summary>
            CoverOnly,
        }

        /// <summary>Per-user outcome of one <see cref="ArmForUser"/> call.</summary>
        internal readonly record struct ArmResult(int Series, int Movies, int AlreadyArmed, int SkippedWatched, int SkippedStarted, int VersionsCovered = 0)
        {
            public int Armed => Series + Movies;
        }

        /// <summary>
        /// Every user on the server, disabled accounts included (see the class
        /// comment). <paramref name="anyRestrictedUser"/> is true when at least
        /// one user is limited to specific libraries, i.e. when candidates need
        /// their library ids resolved for the per-user access check.
        /// </summary>
        public static List<User> GetTargetUsers(IDbContextFactory<JellyfinDbContext> databases, out bool anyRestrictedUser)
        {
            var users = AllUsers.Read(databases);
            anyRestrictedUser = users.Exists(user => !user.HasPermission(PermissionKind.EnableAllFolders));
            return users;
        }

        /// <summary>
        /// Resolves <paramref name="item"/> into a candidate if it is a Series or
        /// Movie inside the configured auto-enable scope; null otherwise.
        /// Another version of a film (4K beside 1080p) is one too: it can be the only
        /// one in scope, or the only one a user sees. <see cref="VisibleTo"/> makes one
        /// title of a film's versions.
        /// Library resolution walks the parent chain, so it only runs when
        /// <paramref name="needLibraryIds"/> says something needs the answer.
        /// </summary>
        public static Candidate? TryBuildCandidate(
            ILibraryManager libraryManager,
            BaseItem? item,
            PluginConfiguration cfg,
            HashSet<Guid>? allowedLibraries,
            bool needLibraryIds,
            SpoilerUserResolver resolver)
        {
            if (item is not Series && item is not Movie) return null;
            var isSeries = item is Series;
            if (!SpoilerAutoEnableFilter.AllowsType(cfg, isSeries)) return null;

            var libraryIds = needLibraryIds
                ? SpoilerAutoEnableFilter.GetLibraryIds(libraryManager, item)
                : new List<Guid>();
            if (!SpoilerAutoEnableFilter.AllowsLibrary(allowedLibraries, libraryIds)) return null;

            return new Candidate
            {
                Id = item.Id,
                IdN = item.Id.ToString("N"),
                Name = item.Name ?? string.Empty,
                IsSeries = isSeries,
                LibraryIds = libraryIds,
                Versions = VersionsOf(resolver, item),
            };
        }

        /// <summary>The candidate for a version that is only to get the entry its film's guard lacks for it.</summary>
        public static Candidate CoverOnly(SpoilerUserResolver resolver, Movie version) => new()
        {
            Id = version.Id,
            IdN = version.Id.ToString("N"),
            Name = version.Name ?? string.Empty,
            Versions = VersionsOf(resolver, version),
            Standing = Standing.CoverOnly,
        };

        private static IReadOnlyList<Guid> VersionsOf(SpoilerUserResolver resolver, BaseItem item)
        {
            if (item is not Movie movie) return [];
            var known = resolver.TryGetMovieVersions(movie.Id, out var versions);
            if (versions.Count > 1) return versions;
            // Unreadable: the movie itself still names its primary.
            return !known && movie.PrimaryVersionId is { } primary && primary != Guid.Empty ? [primary, movie.Id] : [];
        }

        /// <summary>
        /// <see cref="VisibleTo"/> for the users of one run: asked once for those with the same rights. Most users of a
        /// server have the same ones, and the question is about a whole library.
        /// </summary>
        internal sealed class VisibleCandidates(ILibraryManager libraryManager, IReadOnlyList<Candidate> candidates)
        {
            private readonly Dictionary<string, List<Candidate>> _byRights = new(StringComparer.Ordinal);

            /// <summary>The candidates the user sees; the list belongs to everybody with their rights.</summary>
            public IReadOnlyList<Candidate> To(User user)
            {
                var rights = SpoilerTitleVisibility.RightsOf(user);
                if (!_byRights.TryGetValue(rights, out var visible)) _byRights[rights] = visible = VisibleTo(libraryManager, user, candidates);
                return visible;
            }
        }

        /// <summary>
        /// The candidates sitting in a library <paramref name="user"/> has access to that Jellyfin also lets them see:
        /// an entry names its title, so one the user's parental rating or tags hide is never written to their file.
        /// The versions of one film come back as one candidate, whose <see cref="Candidate.Versions"/> are those the user
        /// sees. It may be armed when a version is new to this run and none the user could have guarded before is in
        /// scope: a film the user switched off is not armed again by its next file, also one that becomes its primary.
        /// </summary>
        public static List<Candidate> VisibleTo(ILibraryManager libraryManager, User user, IReadOnlyList<Candidate> candidates)
        {
            var visible = new List<Candidate>();
            // A list of blocked libraries counts before the chosen ones, as in Jellyfin: the query below leaves out what is in them.
            if (user.HasPermission(PermissionKind.EnableAllFolders) || user.GetPreferenceValues<Guid>(PreferenceKind.BlockedMediaFolders).Length > 0)
            {
                visible.AddRange(candidates);
            }
            else
            {
                var enabledFolders = new HashSet<Guid>(user.GetPreferenceValues<Guid>(PreferenceKind.EnabledFolders));
                if (enabledFolders.Count == 0) return visible;
                foreach (var c in candidates)
                {
                    // The query below knows the libraries of a version that is only covered.
                    if (c.Standing == Standing.CoverOnly || SpoilerAutoEnableFilter.AllowsLibrary(enabledFolders, c.LibraryIds)) visible.Add(c);
                }
            }

            var allowed = visible.Count == 0 ? null : SpoilerTitleVisibility.VisibleTitles(libraryManager, user, visible.SelectMany(c => c.Versions.Append(c.Id)));
            if (allowed != null) visible.RemoveAll(c => !allowed.Contains(c.Id));
            return OnePerFilm(visible, allowed);
        }

        private static List<Candidate> OnePerFilm(List<Candidate> visible, HashSet<Guid>? allowed)
        {
            var titles = new List<Candidate>(visible.Count);
            var films = new Dictionary<Guid, List<Candidate>>();
            foreach (var c in visible)
            {
                if (c.Versions.Count == 0)
                {
                    titles.Add(c);
                    continue;
                }

                if (!films.TryGetValue(c.TitleId, out var known)) films[c.TitleId] = known = [];
                known.Add(c);
            }

            foreach (var (film, versions) in films)
            {
                var added = versions.Exists(c => c.Standing == Standing.Settled)
                    ? null
                    : versions.Find(c => c.Standing == Standing.Arm && c.Id == film) ?? versions.Find(c => c.Standing == Standing.Arm);
                var named = added ?? versions[0];
                titles.Add(new Candidate
                {
                    Id = named.Id,
                    IdN = named.IdN,
                    Name = named.Name,
                    LibraryIds = named.LibraryIds,
                    Versions = named.Versions.Where(version => allowed == null || allowed.Contains(version)).ToArray(),
                    Standing = added == null ? Standing.CoverOnly : Standing.Arm,
                });
            }

            return titles;
        }

        /// <summary>
        /// Arms <paramref name="visible"/> for one user in a single locked
        /// read-modify-write of their spoilerblur.json. Titles the user already
        /// has an entry for are left untouched (never clobbers an EnabledAt,
        /// and the Series/Movies lists are the only record of a user's choice),
        /// except that a guarded film gets the entries its other versions lack.
        /// <paramref name="skip"/> is consulted only for titles not already armed.
        /// With <paramref name="dryRun"/> the same counts are produced from a
        /// strict read with no lock and no write. Neither path quarantines a
        /// corrupt file (it stays in place and throws so Spoiler Guard stays
        /// closed and callers skip that user). Throws what
        /// RmwUserConfiguration throws (e.g. InvalidDataException for a
        /// corrupt file); callers handle per user.
        /// </summary>
        public static ArmResult ArmForUser(
            UserConfigurationManager configManager,
            string userKey,
            IReadOnlyList<Candidate> visible,
            Func<Candidate, SkipReason>? skip,
            bool dryRun,
            string enabledAt)
        {
            int series = 0, movies = 0, already = 0, watched = 0, started = 0, completed = 0;
            int Apply(UserSpoilerBlur? state)
            {
                if (state == null) return 0;
                foreach (var c in visible)
                {
                    if (c.IsSeries ? state.Series.ContainsKey(c.IdN) : state.Movies.ContainsKey(c.IdN) || (c.Versions.Count > 0 && MovieGuardEntries.HasAny(state, c.Versions)))
                    {
                        already++;
                        // A version that came after the guard gets its entry now, so the guard outlives the others.
                        if (c.Versions.Count > 0) completed += MovieGuardEntries.Add(state, c.Versions, c.Name, enabledAt);
                        continue;
                    }

                    if (c.Standing != Standing.Arm) continue;

                    var reason = skip?.Invoke(c) ?? SkipReason.None;
                    if (reason == SkipReason.Watched) { watched++; continue; }
                    if (reason == SkipReason.Started) { started++; continue; }
                    if (reason == SkipReason.KnownBefore) continue;

                    // A preview counts: the entries of a whole library, for every user, would only be thrown away. The ones of
                    // a film with versions are made, for another of its versions may still come.
                    if (dryRun && c.Versions.Count == 0)
                    {
                        if (c.IsSeries) series++;
                        else movies++;
                        continue;
                    }

                    if (c.IsSeries)
                    {
                        series++;
                        state.Series[c.IdN] = new SpoilerBlurSeriesEntry
                        {
                            SeriesId = c.IdN,
                            SeriesName = c.Name,
                            EnabledAt = enabledAt,
                        };
                    }
                    else
                    {
                        movies++;
                        state.Movies[c.IdN] = new SpoilerBlurMovieEntry
                        {
                            MovieId = c.IdN,
                            MovieName = c.Name,
                            EnabledAt = enabledAt,
                        };
                        MovieGuardEntries.Add(state, c.Versions, c.Name, enabledAt);
                    }
                }
                return series + movies + completed;
            }

            if (dryRun)
            {
                // Mutates only this throwaway copy; never saved.
                Apply(configManager.ReadUserConfiguration<UserSpoilerBlur>(userKey, SpoilerBlurImageFilter.SpoilerBlurFileName));
            }
            else
            {
                configManager.RmwUserConfiguration<UserSpoilerBlur>(userKey, SpoilerBlurImageFilter.SpoilerBlurFileName, Apply, quarantineCorrupt: false);
            }
            return new ArmResult(series, movies, already, watched, started, completed);
        }
    }
}
