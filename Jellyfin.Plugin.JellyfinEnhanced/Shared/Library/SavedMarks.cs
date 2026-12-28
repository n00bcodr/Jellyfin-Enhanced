using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

/// <summary>What became of a mark that JE wanted to save.</summary>
internal enum MarkOutcome
{
    /// <summary>It is there.</summary>
    Saved,

    /// <summary>The person chose another one meanwhile, and that one stays: there is nothing left to do.</summary>
    ChosenOtherwise,

    /// <summary>It is not there: something else saved the title each time, or the title is gone. It is not done, a later run can do it.</summary>
    LeftOut,
}

/// <summary>
/// The one way to change a person's mark of a title: its rating, which is their watchlist too (Jellyfin's "likes" is a rating
/// of 10). Jellyfin writes the whole state at each save, "watched" and the position with it, and a save can wait a minute for
/// the database. What somebody else saves for the same person and title meanwhile, such as the end of a playback, is an object
/// of its own, and the later of the two writes the other away. So this listens while it saves, puts the two together and saves
/// again. It goes on listening after its save, when the caller is long gone: who read the state before it can be saved a minute
/// later. A mark the person chose meanwhile is the later word and stays.
/// </summary>
internal static class SavedMarks
{
    /// <summary>A player that saves all the time does not keep this busy: after so many saves its state is left as it is.</summary>
    internal const int MostSaves = 3;

    /// <summary>How long after its save a mark is looked after: Jellyfin's saves wait for the database for a minute at most.</summary>
    private static readonly TimeSpan LooksAfter = TimeSpan.FromSeconds(75);

    /// <summary>
    /// What Jellyfin saves for a title that was taken off the watchlist ("likes" is false). Half a star is the same number: whoever
    /// puts a title on the watchlist asks for the person's review first. Where a 1 from another app comes from, nobody can tell.
    /// </summary>
    internal const double NotLiked = 1;

    private static readonly Lock[] Turns = Enumerable.Range(0, 64).Select(_ => new Lock()).ToArray();

    /// <summary>The marks that were saved here a moment ago, to be found by the next save. One that has no room is looked after all the same.</summary>
    private static readonly BoundedMap<(Guid User, Guid Title), Mark> Saved = new(1000);

    /// <summary>
    /// JE's own saves of one person and title take turns, from the look at the state on: two at once would take each other's mark
    /// for the person's. Every save here takes its turn. Who first looks up which mark it is, holds the turn around both. An earlier
    /// mark that somebody just wrote away is back before the turn begins.
    /// </summary>
    internal static Lock.Scope Turn(User user, BaseItem title)
    {
        var turn = Turns[(uint)HashCode.Combine(user.Id, title.Id) % Turns.Length].EnterScope();
        if (Saved.TryGetValue((user.Id, title.Id), out var mark)) mark.BringBack();
        return turn;
    }

    /// <summary>
    /// Puts a title on a user's watchlist, or takes it off (null). JE does this by itself, so what the person chose meanwhile
    /// always counts, and so do the stars they had given it: those stay, and the title is not on the watchlist. <paramref name="title"/>
    /// is the object Jellyfin keeps, so that what is saved shows on its page, and <paramref name="seen"/> the state that was looked
    /// at to decide this: when the mark is another one by now, it stays.
    /// </summary>
    internal static MarkOutcome SaveLikes(this IUserDataManager userData, ILibraryManager library, User user, BaseItem title, UserItemData seen, bool? likes, Logger? logger = null, TimeProvider? clock = null)
        => userData.Save(library, user, title, seen, new UserItemData { Key = seen.Key, Likes = likes }.Rating, false, logger, clock);

    /// <summary>
    /// Gives a title a rating that the person just chose, or takes away the one they had chosen here (null). A mark that is saved
    /// before the new rating is older than it; without a new one, any other mark stays. The rest is as in <see cref="SaveLikes"/>.
    /// </summary>
    internal static MarkOutcome SaveRating(this IUserDataManager userData, ILibraryManager library, User user, BaseItem title, UserItemData seen, double? rating, Logger? logger = null, TimeProvider? clock = null)
        => userData.Save(library, user, title, seen, rating, rating.HasValue, logger, clock);

    private static MarkOutcome Save(this IUserDataManager userData, ILibraryManager library, User user, BaseItem title, UserItemData seen, double? mark, bool chosenNow, Logger? logger, TimeProvider? clock)
    {
        using var turn = Turn(user, title);
        return new Mark(userData, library, user, title, seen, mark, chosenNow, logger, clock ?? TimeProvider.System).Save(Saved.TryGetValue((user.Id, title.Id), out var earlier) ? earlier : null);
    }

    /// <summary>One mark of one person, from its first save until nobody can be left who does not know it. Who calls it has the turn.</summary>
    private sealed class Mark(IUserDataManager userData, ILibraryManager library, User user, BaseItem title, UserItemData seen, double? wanted, bool chosenNow, Logger? logger, TimeProvider clock)
    {
        /// <summary>For the fields: others are heard on threads of their own. Nobody waits for the database or a turn in here.</summary>
        private readonly Lock _lock = new();

        /// <summary>The last marks from before the one that counts. Whoever saves one of them had read the state too early and chose nothing.</summary>
        private double?[] _older = [seen.Rating];

        /// <summary>The state that was looked at to decide this, and the mark that was wanted then.</summary>
        private readonly UserItemData _seen = seen;
        private readonly double? _wanted = wanted;

        /// <summary>The one that counts: what was wanted here, or what the person chose since.</summary>
        private double? _mark = wanted;

        /// <summary>What was read here, or what somebody else saved since. Everything but the mark comes from it.</summary>
        private UserItemData _from = seen;
        private bool _wasHeard;

        /// <summary>The object in which Jellyfin remembers the state before the first save, when a track is in it.</summary>
        private UserItemData? _withTrack;

        /// <summary>What was saved last, by JE or somebody else.</summary>
        private State _known = State.Of(seen);

        /// <summary>What JE saved last.</summary>
        private UserItemData? _own;

        /// <summary>Whether what is heard now is later than what was wanted here.</summary>
        private bool _isLater = !chosenNow;

        /// <summary>Whether it is being saved, or was written away and is to be saved again.</summary>
        private bool _isOwed = true;
        private bool _isOver;
        private int _timesOwed;
        private ITimer? _end;

        internal MarkOutcome Save(Mark? earlier)
        {
            var outcome = MarkOutcome.LeftOut;
            userData.UserDataSaved += Note;
            try
            {
                // Read once more now that others are heard: the caller's look can be from before the saves of other versions. First
                // the object Jellyfin remembers, which says when a track is forgotten, and then the state, which is not always in it.
                if (!userData.WatchStates(user, library.ReadInPages([title.Id])).TryGetValue(title.Id, out var remembered)) return MarkOutcome.LeftOut;
                if (HasTrack(remembered)) _withTrack = remembered;
                var now = userData.StatesToSave(library, user, title.Id).GetValueOrDefault(title.Id) ?? remembered;
                if (now.Rating == _wanted) return MarkOutcome.Saved;
                if (!chosenNow && (now.Rating != _seen.Rating || (_wanted > now.Rating && now.Rating > NotLiked))) return MarkOutcome.ChosenOtherwise;
                lock (_lock)
                {
                    IsOlder([now.Rating, .. earlier == null ? [] : earlier._older.Prepend(earlier._mark)]);
                    if (!_wasHeard) (_from, _known) = (now, State.Of(now));
                }

                outcome = Put(isFirst: true);
                earlier?.End();
                return outcome;
            }
            finally
            {
                if (outcome != MarkOutcome.Saved) End();
            }
        }

        /// <summary>Saves the mark again when somebody wrote it away since.</summary>
        internal void BringBack()
        {
            lock (_lock)
            {
                if (!_isOwed) return;
            }

            var outcome = MarkOutcome.LeftOut;
            try
            {
                // The object Jellyfin keeps by now: its library scan can have made another one.
                if (library.FindItem(title.Id) is { } kept)
                {
                    title = kept;
                    outcome = Put(isFirst: false);
                }
            }
            catch (Exception ex)
            {
                logger?.Warning($"[Marks] The mark of '{title.Name}' for {user.Username} was written away and could not be saved again: {ex.Message}");
            }

            if (outcome != MarkOutcome.Saved) End();
        }

        private void Note(object? sender, UserDataSaveEventArgs saved)
        {
            if (saved.UserId != user.Id || saved.Item?.Id != title.Id) return;
            lock (_lock)
            {
                if (_isOver) return;
                var state = State.Of(saved.UserData);
                if (ReferenceEquals(saved.UserData, _own))
                {
                    (_known, _isLater) = (state, true);
                    return;
                }

                var isChoice = _isLater && IsAChoice(state, saved.SaveReason);
                if (!_isLater) IsOlder(state.Rating);
                if (isChoice)
                {
                    IsOlder(_mark);
                    _mark = state.Rating;
                }

                (_known, _from, _wasHeard) = (state, saved.UserData, true);
                if (_isOwed) return; // whoever saves it looks at this next
                // Jellyfin reads the database once more before it tells of a save. A mark JE made by itself in between is the later save,
                // and the one Jellyfin remembers: it wrote their choice over.
                // A click on the heart of a title they never played is none.
                var isWrittenOver = isChoice && !chosenNow && state is not { Rating: null, IsFavorite: true, LastPlayed: null } && ReferenceEquals(userData.WatchStates(user, [title]).GetValueOrDefault(title.Id), _own);
                if (isChoice && !isWrittenOver) End();
                else if (state.Rating != _mark && ++_timesOwed > MostSaves)
                {
                    LogLeftOut();
                    End();
                }
                else if (isWrittenOver || state.Rating != _mark)
                {
                    // Not in here: the other one's request would wait for the database once more.
                    _isOwed = true;
                    _end?.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
                    _ = Task.Run(() =>
                    {
                        using var turn = Turn(user, title);
                        BringBack();
                    });
                }
            }
        }

        private void IsOlder(params IEnumerable<double?> marks) => _older = marks.Concat(_older).Distinct().Take(20).ToArray();

        /// <summary>
        /// Whether the person changed the mark, or whoever saved knew only an old one. A playback never changes it. Somebody who takes
        /// back what was just written leaves the state as it was written but for the mark. The tracks say nothing: Jellyfin forgets them
        /// without a word.
        /// </summary>
        private bool IsAChoice(State theirs, UserDataSaveReason why)
            => why is UserDataSaveReason.UpdateUserRating or UserDataSaveReason.UpdateUserData or UserDataSaveReason.Import
                && theirs.Rating != _mark && (!_older.Contains(theirs.Rating) || theirs with { Rating = _known.Rating, Audio = _known.Audio, Subtitle = _known.Subtitle } == _known);

        /// <summary>Saves the mark, and again as long as somebody else saves meanwhile. When it is there it is looked after from then on.</summary>
        private MarkOutcome Put(bool isFirst)
        {
            for (var left = MostSaves; ; left--)
            {
                State written;
                lock (_lock)
                {
                    written = left > 0 ? State.Of(_from) with { Rating = _mark } : State.Of(_from);
                    _own = written.ToSave(_from.Key);
                    _wasHeard = false;
                }

                for (var again = isFirst && left == MostSaves ? 0 : MostSaves; ; again--)
                {
                    try
                    {
                        userData.SaveUserData(user, title, _own, UserDataSaveReason.UpdateUserRating, default);
                        break;
                    }
                    catch (Exception ex) when (again > 0)
                    {
                        // The save before this one wrote over what somebody else had saved, and this one brings it back.
                        logger?.Warning($"[Marks] The state of '{title.Name}' for {user.Username} could not be saved and is tried again: {ex.Message}");
                    }
                }

                var isOursLast = left <= 1 && ReferenceEquals(userData.WatchStates(user, [title]).GetValueOrDefault(title.Id), _own);
                lock (_lock)
                {
                    // Jellyfin forgets a remembered track in the object it keeps, without a word: in the one from before the save, or since in ours.
                    if (!_wasHeard && _withTrack != null && !HasTrack(_withTrack)) _from = (State.Of(_from) with { Audio = null, Subtitle = null }).ToSave(_from.Key);
                    if (!_wasHeard && State.Of(_own) != written) _from = _own;
                    _withTrack = null;
                    var next = State.Of(_from);
                    // What was heard can be saved after ours, and then the mark is there only when it is in that too.
                    var isThere = left > 0 && next with { Rating = _mark } == written && (!_wasHeard || next.Rating == _mark);
                    if (!isThere)
                    {
                        if (left == 1 && next.Rating != _mark) LogLeftOut();
                        // After the last try, when ours was the last one, what it wrote over goes back. Others are heard during that save too.
                        if (left > 1 || (isOursLast && next != written)) continue;
                        if (next.Rating != _mark) return MarkOutcome.LeftOut;
                    }

                    if (_mark != _wanted) return MarkOutcome.ChosenOtherwise;
                    _isOwed = false;
                    Saved[(user.Id, title.Id)] = this;
                    _end ??= clock.CreateTimer(_ => End(isTime: true), null, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
                    _end.Change(LooksAfter, Timeout.InfiniteTimeSpan);
                    return MarkOutcome.Saved;
                }
            }
        }

        private static bool HasTrack(UserItemData state) => state.AudioStreamIndex != null || state.SubtitleStreamIndex != null;

        private void LogLeftOut() => logger?.Warning($"[Marks] The mark of '{title.Name}' for {user.Username} was left out: something else saved the title each time it was.");

        private void End(bool isTime = false)
        {
            lock (_lock)
            {
                if (_isOver || (isTime && _isOwed)) return;
                (_isOver, _isOwed) = (true, false);
                _end?.Dispose();
            }

            userData.UserDataSaved -= Note;
            Saved.RemoveWhere((_, mark) => ReferenceEquals(mark, this));
        }
    }

    /// <summary>Everything Jellyfin keeps of a person and a title.</summary>
    private sealed record State(double? Rating, bool Played, int PlayCount, long Position, DateTime? LastPlayed, bool IsFavorite, int? Audio, int? Subtitle)
    {
        internal static State Of(UserItemData state)
            => new(state.Rating, state.Played, state.PlayCount, state.PlaybackPositionTicks, state.LastPlayedDate, state.IsFavorite, state.AudioStreamIndex, state.SubtitleStreamIndex);

        internal UserItemData ToSave(string key) => new()
        {
            Key = key, Rating = Rating, Played = Played, PlayCount = PlayCount, PlaybackPositionTicks = Position,
            LastPlayedDate = LastPlayed, IsFavorite = IsFavorite, AudioStreamIndex = Audio, SubtitleStreamIndex = Subtitle,
        };
    }
}
