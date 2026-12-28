using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

/// <summary>
/// Hands what <see cref="ReplacedFiles"/> found out to whoever writes it into the users' files, off the scan's thread and in the
/// order it happened. An owner is a user, or a user and one of their files: what fails for one is tried again for that one alone.
/// There is a pause between two passes, and what comes meanwhile is taken together by the next one: a deleted series costs a few
/// writes for each user and not hundreds, and a library that moves one in some seconds for as long as the scan runs. What could
/// not be written is tried again, a little later each time.
/// </summary>
/// <typeparam name="TOwner">Whose files are written.</typeparam>
/// <param name="owners">Lists the owners.</param>
/// <param name="write">Gets what is due for each owner, and returns those for whom it has to be tried again.</param>
/// <param name="unlisted">Told when the owners could not be listed: nothing is lost by it.</param>
/// <param name="wait">How long the pause is, and half of the time until the second try.</param>
/// <param name="run">Runs work in the background.</param>
/// <param name="standing">What counts now (<see cref="ReplacedFiles.Standing"/>), for <see cref="Again"/>.</param>
internal sealed class ReplacedFilesWriter<TOwner>(
    Func<IEnumerable<TOwner>> owners,
    Func<IReadOnlyDictionary<TOwner, List<ReplacedFiles.Change>>, IEnumerable<TOwner>> write,
    Action<Exception> unlisted,
    Func<TimeSpan> wait,
    Action<Func<Task>> run,
    Func<IReadOnlyList<ReplacedFiles.Change>>? standing = null)
    where TOwner : notnull
{
    // A title can go, get one in its place, and lose it again. Of those with one number each counts for each.
    private const int Most = (3 * ReplacedFiles.Most) + (ReplacedFiles.MostAlike * ReplacedFiles.MostAlike);

    // How often the wait doubles: from seconds to minutes.
    private const int MostWaits = 6;

    private readonly BoundedMap<long, ReplacedFiles.Change> _changes = new(Most);
    private readonly CancellationTokenSource _stopping = new();
    private readonly Lock _passLock = new();
    private long _count;
    private int _scheduled;
    private int _againScheduled;
    private long _endedAt;

    // What could not be written, by owner. Under _passLock.
    private readonly BoundedMap<TOwner, List<ReplacedFiles.Change>> _left = new(ReplacedFiles.Most, ReplacedFiles.KeepFor);
    private int _tries;

    // Whose file has been saved since the last pass.
    private readonly BoundedMap<TOwner, bool> _saved = new(ReplacedFiles.Most);

    /// <summary>Notes a change. It may be called on the scan's thread.</summary>
    public void Add(ReplacedFiles.Change change)
    {
        _changes[Interlocked.Increment(ref _count)] = change;
        Schedule();
    }

    /// <summary>
    /// An owner's file was saved, and something in it can be about a title that had gone by then: what was told is written for it
    /// once more. Nothing comes of that when there is nothing of the kind.
    /// </summary>
    public void Again(TOwner owner)
    {
        _saved[owner] = true;
        Schedule();
    }

    private void Schedule()
    {
        if (Interlocked.Exchange(ref _scheduled, 1) == 0) run(() => PassAsync(Interlocked.Read(ref _endedAt) is var at and > 0 ? wait() - Stopwatch.GetElapsedTime(at) : TimeSpan.Zero, again: false));
    }

    /// <summary>Writes what is left, for the last time, once a pass that is under way has ended.</summary>
    public Task StopAsync()
    {
        _stopping.Cancel();
        return Task.Run(() =>
        {
            Pass();
            Pass();
        });
    }

    private void Pass()
    {
        lock (_passLock)
        {
            Interlocked.Exchange(ref _scheduled, 0);
            if (_changes.Count == 0 && _left.Count == 0 && _saved.Count == 0) return;
            var listed = false;
            try
            {
                var noted = _changes.ToList().OrderBy(change => change.Key).ToList();
                // Before anything is taken off the lists.
                var everybody = owners().Distinct().ToList();
                listed = true;
                foreach (var (number, _) in noted) _changes.Remove(number);
                var saved = _saved.ToList().Select(owner => owner.Key).ToHashSet();
                foreach (var owner in saved) _saved.Remove(owner);
                var told = saved.Count > 0 && standing != null ? standing() : [];
                var changes = noted.Select(change => change.Value).ToList();
                var left = _left.ToList().ToDictionary();
                _left.Clear();
                var due = everybody.Select(owner => (Owner: owner, Changes: left.TryGetValue(owner, out var before) ? [.. before.TakeLast(Most), .. changes] : changes))
                    .Select(one => told.Count > 0 && saved.Contains(one.Owner) ? one with { Changes = [.. one.Changes, .. told] } : one)
                    .Where(one => one.Changes.Count > 0).ToDictionary(one => one.Owner, one => one.Changes);
                foreach (var owner in write(due)) _left[owner] = due[owner];
            }
            catch (Exception ex) when (!listed)
            {
                unlisted(ex);
            }

            Interlocked.Exchange(ref _endedAt, Stopwatch.GetTimestamp());
            _tries = listed && _left.Count == 0 ? 0 : Math.Min(_tries + 1, MostWaits);
            if (_tries > 0 && !_stopping.IsCancellationRequested && Interlocked.Exchange(ref _againScheduled, 1) == 0) run(() => PassAsync(wait() * (1 << _tries), again: true));
        }
    }

    private async Task PassAsync(TimeSpan pause, bool again)
    {
        try
        {
            if (pause > TimeSpan.Zero) await Task.Delay(pause, _stopping.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            return; // the last pass takes it
        }

        if (again) Interlocked.Exchange(ref _againScheduled, 0);
        Pass();
    }
}
