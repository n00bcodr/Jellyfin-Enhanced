using System;
using System.Collections.Generic;
using System.Linq;
using MediaBrowser.Controller.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>One file of a film as Reclaimerr holds it: its own number there, and its item in this Jellyfin (empty: it is on another media server).</summary>
    public sealed record FilmFile(int Id, Guid Item);

    /// <summary>One title of the Leaving soon list as one account sees it.</summary>
    public readonly record struct LeavingTitle(Guid ItemId, long? DeleteAt, bool OneVersion, long? Size);

    /// <summary>
    /// The films on Reclaimerr's removal list, file by file, and the one rule for the words "One version". Reclaimerr goes by files, so
    /// it says "version" of the only file of a film too, and then the film goes completely. JE says "One version" only when it knows
    /// which file goes and which one stays: a file stays when Reclaimerr has it on its list of the film's files and no entry of the
    /// removal list names it. It counts only for an account that can open it. When any of this is not known, nothing is said.
    /// </summary>
    public sealed class LeavingFilms
    {
        /// <summary>
        /// One entry of the removal list about a film. <see cref="Owner"/> is what its badge goes by
        /// (<see cref="LeavingSoonService.CollectionOf"/>), <see cref="File"/> the number of the file that goes, null for the whole film,
        /// and <see cref="Items"/> the Jellyfin items of what goes.
        /// </summary>
        public sealed record Entry(int Owner, int? File, List<Guid> Items, long At, long? Size);

        /// <summary>Whether the whole removal list was read: a file may be named further down.</summary>
        public bool Complete { get; set; }

        /// <summary>What leaves, by Reclaimerr's number of the film.</summary>
        public Dictionary<int, List<Entry>> Films { get; set; } = new();

        /// <summary>The films of which an entry names one file.</summary>
        internal IEnumerable<int> InVersions => Films.Where(film => film.Value.Any(entry => entry.File != null)).Select(film => film.Key);

        /// <summary>The files of those films as last read, for after a restart. A film that is missing: not known.</summary>
        public Dictionary<int, List<FilmFile>> Files { get; set; } = new();

        /// <summary>The files that an entry names, whatever its state: a deletion that is blocked or failed comes back.</summary>
        public HashSet<int> Named { get; set; } = new();

        /// <summary>The films that an entry names whole, whatever its state.</summary>
        public HashSet<int> Whole { get; set; } = new();

        /// <summary>The film Jellyfin showed a hidden version under when the list was read. Absent in older snapshots until the next read.</summary>
        public Dictionary<Guid, Guid> Mains { get; set; } = new();

        /// <summary>
        /// Whether an account may open an item, its library included; one Jellyfin throws about, not. A film's other files do not have
        /// the tags and the rating that an administrator gave the film, so what those close to the account is closed with all its files.
        /// A film that is only in a library they may not open does not close the file they have in another one.
        /// </summary>
        internal static bool CanOpen(BaseItem item, JUser user, Func<Guid, BaseItem?> find)
        {
            try
            {
                return item.IsVisibleStandalone(user)
                    && (item is not Video { PrimaryVersionId: { } main } || main == Guid.Empty || find(main) is not { } film || film.IsParentalAllowed(user, false));
            }
            catch { return false; }
        }

        /// <summary>Notes that something is to be deleted: a file, or the whole film when no file is named.</summary>
        internal void Name(int film, int? file)
        {
            if (file is { } one) Named.Add(one); else Whole.Add(film);
        }

        /// <summary>
        /// Whether only one version of a film goes, or went: another file of it stays. For a file that may be gone already,
        /// <paramref name="before"/> is a time when it was still there, and the other one must have been there too: Reclaimerr counts
        /// up, so its number is lower, and as numbers of deleted files can be given out again, its item in Jellyfin is older as well.
        /// </summary>
        internal bool OneVersion(int film, int file, IReadOnlyList<FilmFile>? files, Func<Guid, BaseItem?> find, Func<BaseItem, bool> canOpen, DateTimeOffset? before = null)
            => files != null && (before != null || files.Any(f => f.Id == file))
                && Staying(film, [file], files, find, canOpen).Any(other => before == null || (other.File < file && other.Item.DateCreated < before.Value.UtcDateTime));

        /// <summary>The files of a film that stay when those in <paramref name="going"/> go, as far as the account can open them.</summary>
        private IEnumerable<(int File, BaseItem Item)> Staying(int film, IReadOnlyCollection<int> going, IReadOnlyList<FilmFile> files, Func<Guid, BaseItem?> find, Func<BaseItem, bool> canOpen)
        {
            if (!Complete || Whole.Contains(film)) return [];
            var goes = files.ToLookup(f => going.Contains(f.Id) || Named.Contains(f.Id));
            // The same file can be on the list a second time, read from another media server.
            var gone = goes[true].Select(f => f.Item).ToHashSet();
            return goes[false].Where(f => f.Item != Guid.Empty && !gone.Contains(f.Item))
                .Select(f => (f.Id, Item: find(f.Item))).Where(f => f.Item != null && canOpen(f.Item)).Select(f => (f.Id, f.Item!));
        }

        /// <summary>
        /// The list as one account sees it, soonest first (undated last), with <paramref name="others"/>, what is no film. Which day a film
        /// leaves depends on who looks, but it is never before its first entry's: a film is looked at when its turn comes, so whoever
        /// wants the first twenty does not wait for all of them. <paramref name="filesOf"/> has the files of a film, null when not known.
        /// </summary>
        internal IEnumerable<LeavingTitle> Listed(IEnumerable<LeavingTitle> others, Func<int, IReadOnlyList<FilmFile>?> filesOf, Func<Guid, BaseItem?> find, Func<BaseItem, bool> canOpen)
        {
            var turns = Films.Select(f => (First: f.Value.Min(e => e.At), Titles: Cards(f.Key, f.Value, filesOf, find, canOpen).Select(card => card.Title)))
                .Concat(others.Select(o => (First: o.DeleteAt ?? long.MaxValue, Titles: (IEnumerable<LeavingTitle>)[o])));
            var waiting = new PriorityQueue<LeavingTitle, (long Day, int Turn)>();
            var count = 0;
            foreach (var (first, titles) in turns.OrderBy(t => t.First))
            {
                while (waiting.TryPeek(out _, out var next) && next.Day <= first) yield return waiting.Dequeue();
                foreach (var title in titles) waiting.Enqueue(title, (title.DeleteAt ?? long.MaxValue, count++));
            }

            while (waiting.TryDequeue(out var title, out _)) yield return title;
        }

        /// <summary>The day on the poster of each item of these films that leaves for the account: what <see cref="Listed"/> says of its card.</summary>
        internal IEnumerable<(Guid Item, long Day)> Signs(IEnumerable<int> films, Func<int, IReadOnlyList<FilmFile>?> filesOf, Func<Guid, BaseItem?> find, Func<BaseItem, bool> canOpen)
            => films.SelectMany(film => Cards(film, Films[film], filesOf, find, canOpen)).SelectMany(card => card.Items.Select(item => (item, card.Title.DeleteAt!.Value)));

        /// <summary>
        /// A film as the account sees it: one title for each card Jellyfin has for it (merged versions share one). A card of which a file
        /// stays shows the first file that goes; one that goes completely shows the day of the last file, and what all of them free. Files
        /// that the account cannot open are not mentioned, in words or in bytes. With each title the items whose posters stand for it: the
        /// film's own, and those of the files that go.
        /// </summary>
        private IEnumerable<(LeavingTitle Title, IEnumerable<Guid> Items)> Cards(int film, List<Entry> entries, Func<int, IReadOnlyList<FilmFile>?> filesOf, Func<Guid, BaseItem?> find, Func<BaseItem, bool> canOpen)
        {
            var going = entries.SelectMany(entry => entry.Items.Select(id => (Entry: entry, Item: find(id)!))).Where(g => g.Item != null && canOpen(g.Item)).ToList();
            foreach (var card in going.GroupBy(g => CardOf(g.Item)))
            {
                var shown = find(card.Key) is { } primary && canOpen(primary) ? card.Key : card.First().Item.Id;
                var items = card.Select(g => g.Item.Id).Append(shown).Distinct();
                var here = card.GroupBy(g => g.Entry).Select(e => (Entry: e.Key, Size: SizeOf(e.Key, e.Select(g => g.Item).ToList(), find))).OrderBy(e => e.Entry.At).ToList();
                if (here.FirstOrDefault(e => e.Entry.File == null) is { Entry: { } whole } all)
                {
                    // (One that was merged into another film after the last read is still itself.)
                    yield return (new LeavingTitle(whole.Items.Contains(card.Key) ? shown : card.First().Item.Id, whole.At, false, all.Size), items);
                    continue;
                }

                var versions = here.DistinctBy(e => e.Entry.File).ToList();
                var numbers = versions.Select(e => e.Entry.File!.Value).ToList();
                var known = Complete && filesOf(film) is { } files && numbers.All(n => files.Any(f => f.Id == n)) ? files : null;
                var staying = known == null ? [] : Staying(film, numbers, known, find, canOpen).ToList();
                var completely = known != null && staying.All(s => CardOf(s.Item) != card.Key);
                yield return (completely
                    ? new LeavingTitle(shown, versions[^1].Entry.At, staying.Count > 0, versions.All(v => v.Size != null) ? versions.Sum(v => v.Size) : null)
                    : new LeavingTitle(shown, versions[0].Entry.At, staying.Count > 0, versions[0].Size), items);
            }
        }

        /// <summary>What an entry frees on this card: Reclaimerr's figure when all it names is here, else the files' own.</summary>
        private static long? SizeOf(Entry entry, IReadOnlyList<BaseItem> here, Func<Guid, BaseItem?> find)
        {
            if (entry.Size != null && entry.Items.All(id => find(id) is not { } item || here.Contains(item))) return entry.Size;
            var sizes = here.Distinct().Select(item => (item as Video)?.Size).ToList();
            return sizes.All(size => size != null) ? sizes.Sum() : null;
        }

        /// <summary>The card Jellyfin shows an item on: a hidden version of a merged film is on its main version's.</summary>
        private static Guid CardOf(BaseItem item) => item is Video { PrimaryVersionId: { } primary } && primary != Guid.Empty ? primary : item.Id;
    }

    /// <summary>
    /// The Leaving soon sign on films as one account has it. The entries of the tag cache are stamped with the first day that any file of a
    /// film leaves, one fact for everybody, and only when the cache is free after a read. What the sign says is what the list says
    /// (<see cref="LeavingFilms.Listed"/>), from the last read.
    /// </summary>
    /// <param name="films">The items of the films on Reclaimerr's removal list (N format) → what the list says of them to the account, null for nothing.</param>
    /// <param name="last">What the last read says of any other item, the same for everybody; null while no removal tool or collection is set.</param>
    /// <param name="unstamped">Set while the entries are not stamped with the last read, or still are after everything was switched off.</param>
    internal sealed class FilmSigns(IReadOnlyDictionary<string, TagLeaving?> films, Func<string, TagLeaving?>? last, string unstamped)
    {
        internal static readonly FilmSigns None = new(new Dictionary<string, TagLeaving?>(), null, string.Empty);

        /// <summary>Nothing is known to leave, and the entries are not stamped with that.</summary>
        internal static FilmSigns Nothing(string unstamped) => new(None.Films, _ => null, unstamped);

        internal IReadOnlyDictionary<string, TagLeaving?> Films => films;

        internal string Unstamped => unstamped;

        /// <summary>The leaving collections (N format) of the same read.</summary>
        internal IReadOnlyList<string> Collections { get; init; } = [];

        /// <summary>What these were worked out from: they are good for as long as it is the same.</summary>
        internal object? From { get; init; }

        /// <summary>The sign of any item, a film or not.</summary>
        internal TagLeaving? Of(string key) => films.TryGetValue(key, out var own) ? own : last?.Invoke(key);

        /// <summary>Whether the sign of an entry can be another one than it is stamped with.</summary>
        internal bool Concern(string key, TagCacheEntry entry) => films.ContainsKey(key) || (last != null && entry is { Type: "Movie", Leaving.DeleteAt: not null });

        /// <summary>The entry with the account's sign. The shared entry is never changed.</summary>
        internal TagCacheEntry On(string key, TagCacheEntry entry)
        {
            if (!Concern(key, entry)) return entry;
            var sign = Of(key);
            if (sign == entry.Leaving) return entry;
            var signed = entry.Clone();
            signed.Leaving = sign;
            return signed;
        }
    }
}
