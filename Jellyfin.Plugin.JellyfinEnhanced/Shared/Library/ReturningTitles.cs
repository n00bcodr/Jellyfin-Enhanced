using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Database.Implementations;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

/// <summary>
/// Titles that were deleted and are back. Jellyfin keeps aside what a person had of a deleted title and gives it to the next
/// copy with one of its names (<see cref="BaseItem.GetUserDataKeys"/>), at the end of that one's first read-in. It tells nobody,
/// and of two states it keeps only the one that was played last. So nothing is saved here for the person and the title before
/// that: it would be lost, or, in the same moment, put the empty state it was made from in the place of everything they had.
/// </summary>
internal static class ReturningTitles
{
    /// <summary>
    /// Jellyfin gives back right after the read-in. What is still aside so long after it is of another copy that was deleted, and
    /// does not come any more.
    /// </summary>
    internal static readonly TimeSpan GivenBackWithin = TimeSpan.FromMinutes(10);

    /// <summary>
    /// While a source of metadata fails, Jellyfin never notes that a title was read in, and gives back all the same. A title that
    /// nobody has saved for so long is not being read in any more. Nor does one that is tried at every scan wait for longer than
    /// this and <see cref="GivenBackWithin"/>.
    /// </summary>
    internal static readonly TimeSpan TriesFor = TimeSpan.FromHours(1);

    /// <summary>How long it is waited for a title. One that is read in later than that is a new one at its next event.</summary>
    internal static readonly TimeSpan WaitsFor = TimeSpan.FromDays(1);

    /// <summary>When it is looked for the first time whether Jellyfin has given back.</summary>
    internal static readonly TimeSpan Settles = TimeSpan.FromSeconds(3);

    /// <summary>
    /// Whether Jellyfin has given the title what the person had of it before, or never will. At once for a title they never had:
    /// one that is not read in yet waits only when something is aside that can be of it, under a name it does not have yet.
    /// </summary>
    /// <param name="databases">Jellyfin's database.</param>
    /// <param name="user">The person.</param>
    /// <param name="title">The film or series, as Jellyfin keeps it now.</param>
    /// <param name="now">The time.</param>
    /// <param name="since">Since when it is waited for the title; null for the first look.</param>
    internal static bool HasItsOwn(this IDbContextFactory<JellyfinDbContext> databases, Guid user, BaseItem title, DateTime now, DateTime? since = null)
        => databases.HasItsOwn(user, title, now, since, out _);

    /// <summary>The same, and when the answer is no, whether they can get the title back as one they like: then it was on their watchlist.</summary>
    internal static bool HasItsOwn(this IDbContextFactory<JellyfinDbContext> databases, Guid user, BaseItem title, DateTime now, DateTime? since, out bool wasLiked)
    {
        wasLiked = false;
        var isReadIn = title.DateLastRefreshed.Year > 1900;
        if (isReadIn && now - title.DateLastRefreshed > GivenBackWithin) return true;
        // Asked before anybody reads the state: the other way round it could be given back in between.
        var aside = databases.GetKeptAside(user);
        var names = title.GetUserDataKeys();
        var its = aside.Where(kept => kept.Any(one => names.Contains(one.Key))).ToList();
        wasLiked = (its.Count > 0 ? its : aside.AsEnumerable()).Any(kept => kept.Any(one => one.IsLiked));
        if (its.Count > 0) return false;
        return isReadIn || !CanBeOf(names, aside) || IsNotReadInAnyMore(title, now, since ?? now);
    }

    /// <summary>
    /// Saves something for a person and a title as soon as it <see cref="HasItsOwn"/>. No event tells that: it is looked soon, and
    /// then less and less often, until the title is gone or <see cref="WaitsFor"/> is over.
    /// </summary>
    /// <param name="databases">Jellyfin's database.</param>
    /// <param name="library">Jellyfin's library.</param>
    /// <param name="user">The person.</param>
    /// <param name="title">The film or series.</param>
    /// <param name="save">Gets the title as Jellyfin keeps it then. Says whether that is done; if not, or if it throws, it is called again later.</param>
    /// <param name="clock">The clock.</param>
    /// <param name="stopping">Ends the wait.</param>
    internal static async Task WhenItHasItsOwnAsync(this IDbContextFactory<JellyfinDbContext> databases, ILibraryManager library, Guid user, Guid title, Func<BaseItem, bool> save, TimeProvider clock, CancellationToken stopping = default)
    {
        var since = clock.GetUtcNow().UtcDateTime;
        for (var pause = Settles; ; pause = pause * 2 < GivenBackWithin ? pause * 2 : GivenBackWithin)
        {
            await Task.Delay(pause, clock, stopping).ConfigureAwait(false);
            var now = clock.GetUtcNow().UtcDateTime;
            if (now - since > WaitsFor) return;
            try
            {
                if (library.FindItem(title) is not { } kept) return;
                // Found and nothing else yet: a scan finds all titles first, and the read-in begins with a save.
                if (kept.DateLastRefreshed.Year <= 1900 && kept.DateLastSaved.Year <= 1900) continue;
                if (databases.HasItsOwn(user, kept, now, since) && save(kept)) return;
            }
            catch (Exception) when (!stopping.IsCancellationRequested)
            {
                // The database is busy: not known yet.
            }
        }
    }

    // A deleted title is aside under all its names, put there in one moment. A name of a kind that this title has already, and
    // another one, is of another title. Films and series have numbers (TMDB, TVDB) and IMDb ids; that the folder names the
    // number is no help for the old copy that was known by its IMDb id alone.
    private static bool CanBeOf(List<string> names, ILookup<DateTime?, (string Key, bool IsLiked)> aside)
    {
        static bool IsNumber(string name) => name.Length > 0 && name.All(char.IsAsciiDigit);
        static bool IsImdb(string name) => name.StartsWith("tt", StringComparison.Ordinal);
        var (hasNumber, hasImdb) = (names.Any(IsNumber), names.Any(IsImdb));
        return aside.Any(together =>
        {
            var (numbers, imdbs) = (together.Count(one => IsNumber(one.Key)), together.Count(one => IsImdb(one.Key)));
            return hasNumber ? !hasImdb && imdbs > numbers : hasImdb ? numbers > imdbs : numbers + imdbs > 0;
        });
    }

    private static bool IsNotReadInAnyMore(BaseItem title, DateTime now, DateTime since)
        => title.DateLastSaved.Year > 1900 && now - title.DateLastSaved > (now - since > TriesFor ? GivenBackWithin : TriesFor);
}
