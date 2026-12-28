using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

/// <summary>One kind of thing that is kept under a title's id, and goes with the title when its file is replaced.</summary>
internal interface IKeptThings
{
    /// <summary>What it is, for the log.</summary>
    string Name { get; }

    /// <summary>Whether there is one file for everybody, and not one for each user.</summary>
    bool IsEverybodys { get; }

    /// <summary>The user's file it is in, when a user can still add to it for a title that has gone; null when nobody does.</summary>
    string? AddedLateTo { get; }

    /// <summary>Writes what <see cref="ReplacedFiles"/> found out into one file, at once. It throws when that fails: nothing has changed then.</summary>
    /// <param name="owner">The user; nobody's id when it is everybody's.</param>
    /// <param name="changes">What happened, in order.</param>
    void Follow(Guid owner, IReadOnlyList<ReplacedFiles.Change> changes);
}

/// <summary>What a title is for a user.</summary>
internal enum TitleIs
{
    /// <summary>Not in the library any more.</summary>
    Gone,

    /// <summary>There, and the user may not open it.</summary>
    Closed,

    /// <summary>There for the user.</summary>
    Open,
}

/// <summary>
/// Moves what is kept under the id of a title that went to those that count for it now (<see cref="ReplacedFiles"/>). What has no
/// such title stays where it is, for the day the same file is back. Something that says how a title looks is on every new copy of
/// it; something that is there once, like a bookmark, is on one of them, which the user may open if there is such a one. What a
/// user has there already stays, and what they removed there does not come back. What was moved is remembered for a day: another
/// copy can come, or the title turns out to be another.
/// </summary>
/// <typeparam name="T">One thing. It is never changed, only replaced.</typeparam>
/// <param name="name">What it is, for the log.</param>
/// <param name="isEverybodys">Whether there is one file for everybody.</param>
/// <param name="onEveryCopy">Whether every new copy gets it.</param>
/// <param name="isWhat">What a title is for a user. Asked only about what is on one copy, when several have come.</param>
/// <param name="most">How many the file holds: no copy pushes out another one.</param>
internal abstract class KeptThings<T>(string name, bool isEverybodys, bool onEveryCopy, Func<Guid, Guid, TitleIs> isWhat, int most = int.MaxValue) : IKeptThings
    where T : class
{
    private readonly BoundedMap<(Guid Owner, Guid Item), Left> _left = new(ReplacedFiles.Most, ReplacedFiles.KeepFor);
    private readonly BoundedMap<(Guid Owner, Guid Item), Dictionary<string, Got>> _got = new(ReplacedFiles.Most, ReplacedFiles.KeepFor);

    // What was kept under a title that went, for which ones it counts now, and which of those got what.
    private sealed record Left(Dictionary<string, T> Things, List<ReplacedFiles.Change> For, HashSet<(Guid Item, string Slot)> Gave);

    // What a title got from which one, when, and what it had itself.
    private sealed record Got(Guid From, DateTimeOffset At, T Thing, T? Own);

    public string Name => name;

    public bool IsEverybodys => isEverybodys;

    public virtual string? AddedLateTo => null;

    /// <summary>Reads a file, lets it be changed, and saves it if it has. One that holds nothing any more is read, too: the user has removed something.</summary>
    /// <param name="owner">Whose.</param>
    /// <param name="change">Changes what the file holds, and tells whether it has.</param>
    protected abstract void Change(Guid owner, Func<Things, bool> change);

    /// <summary>When the user made it; null when nobody knows.</summary>
    protected abstract string? MadeAt(T thing);

    /// <summary>Whose it is.</summary>
    /// <param name="owner">Whose file it is in.</param>
    /// <param name="thing">The thing.</param>
    protected virtual Guid UserOf(Guid owner, T thing) => owner;

    /// <summary>Whether nobody has changed it since.</summary>
    protected abstract bool IsSame(T now, T then);

    /// <summary>What a title has that had one and gets another.</summary>
    /// <param name="there">The one it has.</param>
    /// <param name="coming">The one that comes.</param>
    /// <param name="isOwn">Whether the user made the one it has, or changed it, there.</param>
    protected virtual T Join(T there, T coming, bool isOwn) => there;

    public void Follow(Guid owner, IReadOnlyList<ReplacedFiles.Change> changes)
    {
        if (changes.All(change => change.By == null)) return;
        var pass = new Pass(this, owner);
        Change(owner, things => pass.Run(things, changes));
        // Only what is saved counts.
        pass.Note();
    }

    /// <summary>What a file holds: under the id of its title, and there under what tells it from the others of that title.</summary>
    internal sealed class Things
    {
        private readonly Dictionary<Guid, Dictionary<string, T>> _of = [];
        private readonly Dictionary<(Guid Item, string Slot), T?> _before = [];

        public int Count { get; private set; }

        /// <summary>What has changed: what was there, and what is there now.</summary>
        public IEnumerable<(Guid Item, T? Before, T? Now)> Changed => _before.Select(one => (one.Key.Item, Before: one.Value, Now: this[one.Key.Item, one.Key.Slot])).Where(one => !ReferenceEquals(one.Before, one.Now));

        public T? this[Guid item, string slot] => Of(item).GetValueOrDefault(slot);

        public IReadOnlyDictionary<string, T> Of(Guid item) => _of.TryGetValue(item, out var things) ? things : ReadOnlyDictionary<string, T>.Empty;

        /// <summary>Adds what the file holds.</summary>
        public void Add(Guid item, string slot, T thing)
        {
            // The same twice: both are kept.
            while (Of(item).ContainsKey(slot)) slot += "+";
            Put(item, slot, thing);
        }

        public void Set(Guid item, string slot, T? thing)
        {
            _before.TryAdd((item, slot), this[item, slot]);
            Put(item, slot, thing);
        }

        private void Put(Guid item, string slot, T? thing)
        {
            if (!_of.TryGetValue(item, out var things)) _of[item] = things = [];
            Count -= things.Count;
            if (thing == null) things.Remove(slot);
            else things[slot] = thing;
            Count += things.Count;
        }
    }

    // What happened since the last one, for one file.
    private sealed class Pass(KeptThings<T> kept, Guid owner)
    {
        private readonly Dictionary<Guid, Left> _leftNow = [];
        private readonly Dictionary<Guid, Dictionary<string, Got>> _gotNow = [];
        private Things _things = new();

        public bool Run(Things things, IReadOnlyList<ReplacedFiles.Change> changes)
        {
            _things = things;
            _leftNow.Clear();
            _gotNow.Clear();
            foreach (var change in changes)
            {
                if (change.By is not { } by) continue;
                if (change.Wrong) TakeBack(change.Gone.Id, by.Id);
                else if (things.Of(change.Gone.Id).Count == 0 && LeftBy(change.Gone.Id).Things.Count == 0) continue;
                else if (change.Gone.Id == by.Id) ComeBack(by.Id);
                else Move(change, by.Id);
            }

            return things.Changed.Any();
        }

        public void Note()
        {
            foreach (var (item, left) in _leftNow) Note(kept._left, item, left, left.Things.Count);
            foreach (var (item, got) in _gotNow) Note(kept._got, item, got, got.Count);
        }

        private void Note<TNote>(BoundedMap<(Guid Owner, Guid Item), TNote> notes, Guid item, TNote note, int count)
        {
            if (count > 0) notes[(owner, item)] = note;
            else notes.Remove((owner, item));
        }

        private Left LeftBy(Guid item)
        {
            if (!_leftNow.TryGetValue(item, out var left)) _leftNow[item] = left = kept._left.TryGetValue((owner, item), out var before) ? new(new(before.Things), [.. before.For], [.. before.Gave]) : new([], [], []);
            return left;
        }

        private Dictionary<string, Got> GotBy(Guid item)
        {
            if (!_gotNow.TryGetValue(item, out var got)) _gotNow[item] = got = kept._got.TryGetValue((owner, item), out var before) ? new(before) : [];
            return got;
        }

        // A title had got it, and the user has removed it there. One made after that is another one.
        private bool IsRemoved(Guid item, string slot, T thing)
            => _things[item, slot] == null && !LeftBy(item).Things.ContainsKey(slot) && GotBy(item).TryGetValue(slot, out var got) && !ReplacedFiles.IsLater(kept.MadeAt(thing), got.At);

        // A title had got it, and the user has made it another one there: changed it, or removed it and made it anew.
        private bool IsChanged(Guid item, string slot)
            => GotBy(item).TryGetValue(slot, out var got) && (_things[item, slot] ?? LeftBy(item).Things.GetValueOrDefault(slot)) is { } now && !kept.IsSame(now, got.Thing);

        // What the user has decided anew about one that got it counts for no other any more.
        private bool IsOver(Left left, string slot, T thing) => left.Gave.Any(one => one.Slot == slot && (IsRemoved(one.Item, slot, thing) || IsChanged(one.Item, slot)));

        private void Move(ReplacedFiles.Change change, Guid to)
        {
            var from = change.Gone.Id;
            var left = LeftBy(from);
            // One that got it has gone as well, and need not be the same title any more: an administrator can have corrected its number.
            // Or the user may not open that one, and may open this one.
            if (!kept.IsOnEveryCopy)
            {
                foreach (var (slot, thing) in left.Things)
                    if (_things[from, slot] == null && left.For.Exists(other => IsBetter(to, other.By!.Id, thing, change) && Take(from, other.By.Id, slot))) _things.Set(from, slot, thing);
            }

            var things = new Dictionary<string, T>(_things.Of(from));
            if (kept.IsOnEveryCopy) foreach (var (slot, thing) in left.Things) things.TryAdd(slot, thing);
            foreach (var (slot, thing) in things)
            {
                if (!change.Covers(kept.MadeAt(thing)) || IsOver(left, slot, thing) || IsRemoved(to, slot, thing)) continue;
                // The first one takes it along.
                if (_things[from, slot] != null) _things.Set(from, slot, null);
                else if (_things.Count >= kept.Most && _things[to, slot] == null) continue;
                Give(from, to, slot, thing);
                left.Things[slot] = thing;
            }

            // Told once more: it counts once.
            left.For.RemoveAll(other => other.By!.Id == to);
            left.For.Add(change);
        }

        private bool IsBetter(Guid to, Guid holder, T thing, ReplacedFiles.Change change)
            => IsWhat(holder, thing) is var its && (its == TitleIs.Gone || (its == TitleIs.Closed && change.Covers(kept.MadeAt(thing)) && IsWhat(to, thing) == TitleIs.Open));

        private TitleIs IsWhat(Guid item, T thing) => kept.IsWhat(kept.UserOf(owner, thing), item);

        private void Give(Guid from, Guid to, string slot, T thing)
        {
            var there = _things[to, slot];
            var before = there != null && GotBy(to).TryGetValue(slot, out var got) && kept.IsSame(there, got.Thing) ? got : null;
            var now = there == null ? thing : kept.Join(there, thing, isOwn: before is not { Own: null });
            if (!ReferenceEquals(there, now)) _things.Set(to, slot, now);
            LeftBy(from).Gave.Add((to, slot));
            GotBy(to)[slot] = new Got(from, DateTimeOffset.UtcNow, now, before == null ? there : before.Own);
        }

        // Takes what is as it came from a title that got it, and gives that back what it had itself.
        private bool Take(Guid from, Guid to, string slot)
        {
            if (!GotBy(to).TryGetValue(slot, out var got) || got.From != from || _things[to, slot] is not { } there || !kept.IsSame(there, got.Thing)) return false;
            GotBy(to).Remove(slot);
            LeftBy(from).Gave.Remove((to, slot));
            if (got.Own == null || !kept.IsSame(there, got.Own)) _things.Set(to, slot, got.Own);
            return true;
        }

        // It is another title than the place said, so nothing it got is about it: that goes to the next one it counts for, or back to
        // where it was. What counts for this one all the same is told again.
        private void TakeBack(Guid gone, Guid to)
        {
            var got = GotBy(to).Where(one => one.Value.From != to).ToList();
            var taken = got.Where(one => Take(one.Value.From, to, one.Key)).ToList();
            foreach (var from in got.Select(one => one.Value.From).Append(gone).Distinct())
            {
                var left = LeftBy(from);
                left.For.RemoveAll(change => change.By!.Id == to);
                var things = !kept.IsOnEveryCopy ? taken.Where(one => one.Value.From == from).ToDictionary(one => one.Key, one => left.Things.GetValueOrDefault(one.Key) ?? one.Value.Thing)
                    : left.For.Count == 0 ? new Dictionary<string, T>(left.Things) : [];
                foreach (var (slot, thing) in things)
                {
                    if (left.For.Where(change => change.Covers(kept.MadeAt(thing)) && IsWhat(change.By!.Id, thing) != TitleIs.Gone).OrderBy(change => IsWhat(change.By!.Id, thing)).LastOrDefault() is { By: { } next })
                    {
                        Give(from, next.Id, slot, thing);
                        continue;
                    }

                    if (_things[from, slot] == null) _things.Set(from, slot, thing);
                    left.Things.Remove(slot);
                }
            }
        }

        // The same file is there again, and has what it had.
        private void ComeBack(Guid item)
        {
            var left = LeftBy(item);
            foreach (var (slot, thing) in left.Things)
            {
                if (_things[item, slot] != null) continue;
                if (kept.IsOnEveryCopy ? _things.Count >= kept.Most || IsOver(left, slot, thing) : !left.For.Exists(other => Take(item, other.By!.Id, slot))) continue;
                _things.Set(item, slot, thing);
                GotBy(item)[slot] = new Got(item, DateTimeOffset.UtcNow, thing, null);
            }

            left.Things.Clear();
            left.For.Clear();
            left.Gave.Clear();
        }
    }

    private bool IsOnEveryCopy => onEveryCopy;

    private int Most => most;

    private TitleIs IsWhat(Guid user, Guid item) => isWhat(user, item);
}
