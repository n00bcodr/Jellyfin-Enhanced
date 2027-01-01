using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Events;
using MediaBrowser.Controller.Library;
using Microsoft.Extensions.Hosting;
using Newtonsoft.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Analytics;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent.Events
{
    internal static class CwEventHelpers
    {
        public static bool IdMatches(string entryId, string targetId)
        {
            if (string.IsNullOrEmpty(entryId) || string.IsNullOrEmpty(targetId)) return false;
            if (TryParseId(entryId, out var a) && TryParseId(targetId, out var b))
            {
                return a == b;
            }
            return string.Equals(entryId, targetId, StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Parses a stored hidden-content item id the way <see cref="IdMatches"/> parses each side. Against a
        /// real item id, <c>IdMatches(entryId, id.ToString())</c> is true exactly when this returns true with
        /// <paramref name="id"/>: IdMatches' string fallback can only equal a hyphenated hex id, which this
        /// parse already accepts.
        /// </summary>
        public static bool TryParseId(string? entryId, out Guid id)
        {
            id = Guid.Empty;
            return !string.IsNullOrEmpty(entryId)
                && (Guid.TryParse(entryId, out id) || Guid.TryParseExact(entryId, "N", out id));
        }
    }

    public sealed class ContinueWatchingPlaybackConsumer : IEventConsumer<PlaybackStartEventArgs>
    {
        private static readonly HashSet<string> AutoRemoveScopes =
            new(StringComparer.OrdinalIgnoreCase) { "continuewatching", "homesections" };

        private readonly UserConfigurationManager _configManager;
        private readonly UsageEventCounterService _usageEventCounterService;
        private readonly Logger _logger;

        public ContinueWatchingPlaybackConsumer(
            UserConfigurationManager configManager,
            UsageEventCounterService usageEventCounterService,
            Logger logger)
        {
            _configManager = configManager;
            _usageEventCounterService = usageEventCounterService;
            _logger = logger;
        }

        public Task OnEvent(PlaybackStartEventArgs eventArgs)
        {
            try
            {
                var item = eventArgs?.Item;
                var session = eventArgs?.Session;
                if (item == null || session == null) return Task.CompletedTask;

                var userId = session.UserId;
                if (userId == Guid.Empty) return Task.CompletedTask;

                // Mirror the response filter's HC + RCW gate (HiddenContentResponseFilter.cs). With RCW=on /
                // HC=off, the filter still strips continuewatching-scope entries; without this branch
                // resume would never auto-clear those entries and the user would see them stay hidden forever.
                var hcEnabled = JellyfinEnhanced.Instance?.Configuration?.HiddenContentEnabled == true;
                var rcwEnabled = HiddenContentResponseFilter.RemovalIsOn(_configManager, userId);
                if (!hcEnabled && !rcwEnabled)
                {
                    return Task.CompletedTask;
                }

                var itemIdStr = item.Id.ToString();
                var seriesIdStr = item is Episode ep && ep.SeriesId != Guid.Empty
                    ? ep.SeriesId.ToString()
                    : null;

                int changed;
                try
                {
                    changed = _configManager.RmwUserConfiguration<UserHiddenContent>(
                        userId.ToString("N"), "hidden-content.json", hidden =>
                    {
                        if (hidden?.Items == null || hidden.Items.Count == 0) return 0;
                        var keysToDrop = new List<string>();
                        var keysToDemote = new List<string>();
                        foreach (var kvp in hidden.Items)
                        {
                            var entry = kvp.Value;
                            if (entry == null) continue;
                            var scope = string.IsNullOrEmpty(entry.HideScope) ? "global" : entry.HideScope;
                            if (!AutoRemoveScopes.Contains(scope)) continue;
                            if (string.IsNullOrEmpty(entry.ItemId)) continue;

                            if (!(CwEventHelpers.IdMatches(entry.ItemId, itemIdStr)
                                || (seriesIdStr != null && CwEventHelpers.IdMatches(entry.ItemId, seriesIdStr))))
                            {
                                continue;
                            }

                            // Resume signals the CW filter is unwanted; demote homesections to nextup rather than drop.
                            if (string.Equals(scope, "homesections", StringComparison.OrdinalIgnoreCase))
                            {
                                keysToDemote.Add(kvp.Key);
                            }
                            else
                            {
                                keysToDrop.Add(kvp.Key);
                            }
                        }
                        foreach (var k in keysToDrop) hidden.Items.Remove(k);
                        foreach (var k in keysToDemote)
                        {
                            if (hidden.Items.TryGetValue(k, out var e) && e != null) e.HideScope = "nextup";
                        }
                        return keysToDrop.Count + keysToDemote.Count;
                    });
                }
                catch (InvalidDataException ex)
                {
                    _logger.Warning($"[ContinueWatching] Skipping playback drop for user {userId} due to corrupt hidden-content.json: {ex.Message}");
                    return Task.CompletedTask;
                }

                if (changed > 0)
                {
                    // The response filter caches each user's hidden content for 30s; drop it so the
                    // resumed item is back in Continue Watching on the next request, as after any other write.
                    HiddenContentResponseFilter.InvalidateUser(userId.ToString("N"));
                    _logger.Info($"[ContinueWatching] Dropped/demoted {changed} hidden-content entr{(changed == 1 ? "y" : "ies")} for user {userId} on resume of item {item.Id}");
                    // Attribute to RCW specifically (not HC) so this counter answers
                    // "did Remove Continue Watching actually remove something for a real
                    // user", not just "is the shared HC/RCW removal path being reached".
                    if (rcwEnabled)
                    {
                        _usageEventCounterService.Increment("continue_watching.auto_removed");
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[ContinueWatching] Playback-start consumer failed: {ex.Message}");
            }

            return Task.CompletedTask;
        }
    }

    /// <summary>
    /// What users keep under a title's id goes with it when its file is replaced: what they have hidden, and what the other
    /// features keep (<see cref="IKeptThings"/>). All of it is written in one pass, so one listener finds out what stands for what.
    /// </summary>
    public sealed class ContinueWatchingLibraryHook : IHostedService
    {
        private readonly ILibraryManager _libraryManager;
        private readonly UserConfigurationManager _configManager;
        private readonly Logger _logger;

        // Jellyfin 12 raises ItemRemoved once per recursive child of a deleted folder (and once per person or studio it cleans
        // up), so a series delete brings hundreds at once; a pass prunes all of them with one read-modify-write per user.
        private readonly ReplacedFilesWriter<KeptFile> _replaced;
        private readonly ReplacedFiles _files;
        private readonly IReadOnlyList<IKeptThings> _addedLate;
        // What a user had hidden of an item that is gone, for the items it counts for now.
        private readonly BoundedMap<(Guid User, Guid Item), List<Kept>> _kept = new(ReplacedFiles.Most, ReplacedFiles.KeepFor);
        // The entries an item got that way, by their key: one that is not in the list any more was shown again.
        private readonly BoundedMap<(Guid User, Guid Item), Dictionary<string, Given>> _given = new(ReplacedFiles.Most, ReplacedFiles.KeepFor);

        /// <summary>How long until a failed save is tried again, a little later each time (tests shorten it).</summary>
        internal TimeSpan TryAgainAfter { get; set; } = TimeSpan.FromSeconds(5);

        // One file: what a user has hidden, or something else of theirs or everybody's.
        private readonly record struct KeptFile(Guid User, IKeptThings? Things = null);

        // An entry, and the items that got it with the key it has there.
        private sealed record Kept(string Key, HiddenContentItem Entry, IReadOnlyList<(Guid Item, string Key)> For);

        // When an item got an entry, with the time of that; Own when the user had one there already.
        private sealed record Given(DateTimeOffset At, string HiddenAt, bool Own);

        public ContinueWatchingLibraryHook(
            ILibraryManager libraryManager,
            UserConfigurationManager configManager,
            IUserManager userManager,
            Logger logger)
        {
            _libraryManager = libraryManager;
            _configManager = configManager;
            _logger = logger;
            TitleIs IsWhat(Guid user, Guid item) => libraryManager.GetItemById(item) == null ? TitleIs.Gone
                : userManager.GetUserById(user) is { } one && libraryManager.FindItem(item, one) == null ? TitleIs.Closed : TitleIs.Open;
            IKeptThings[] kept = [BookmarksApi.Documents.Kept(configManager, IsWhat), new KeptTagLooks.OfUsers(configManager), new KeptTagLooks.ForEverybody(), ActivityApi.Rows.Kept(configManager, IsWhat)];
            _replaced = new ReplacedFilesWriter<KeptFile>(
                () =>
                {
                    var users = userManager.GetUsersIds().ToList();
                    return [.. users.Select(user => new KeptFile(user)), .. kept.SelectMany(things => things.IsEverybodys ? [new KeptFile(Guid.Empty, things)] : users.Select(user => new KeptFile(user, things)))];
                },
                due => due.Where(file => !(file.Key.Things is { } things ? Follow(things, file.Key.User, file.Value) : PruneOrphans(file.Key.User, file.Value))).Select(file => file.Key).ToList(),
                ex => logger.Warning($"[ContinueWatching] Orphan-prune background task failed: {ex.Message}"),
                () => TryAgainAfter,
                work => _ = Task.Run(work),
                () => _files!.Standing());
            _files = new ReplacedFiles(_replaced.Add);
            _addedLate = [.. kept.Where(things => things.AddedLateTo != null)];
        }

        public Task StartAsync(CancellationToken cancellationToken)
        {
            _libraryManager.ItemRemoved += OnItemRemoved;
            _libraryManager.ItemAdded += OnItemAdded;
            _libraryManager.ItemUpdated += OnItemUpdated;
            _configManager.UserConfigurationSaved += OnUserFileSaved;
            return Task.CompletedTask;
        }

        public async Task StopAsync(CancellationToken cancellationToken)
        {
            _libraryManager.ItemRemoved -= OnItemRemoved;
            _libraryManager.ItemAdded -= OnItemAdded;
            _libraryManager.ItemUpdated -= OnItemUpdated;
            _configManager.UserConfigurationSaved -= OnUserFileSaved;
            // Prune whatever is still queued before the host goes down: ItemRemoved never re-fires for these
            // items. The pass waits for one already running (the pass lock), then takes the rest. It runs off
            // the host's thread so a pass stuck on I/O or a file lock cannot hold shutdown past the host's token.
            try
            {
                await _replaced.StopAsync().WaitAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                // The host gave up waiting; the pass finishes on its own.
            }
        }

        private void OnItemRemoved(object? sender, ItemChangeEventArgs e)
        {
            // The library's events fire synchronously on Jellyfin's library-scan thread. Only take
            // note here (O(1)); the user enumeration and the per-user hidden-content prune
            // (file I/O) run off-thread. IUserManager is a thread-safe singleton, safe to read from
            // the worker.
            if (e?.Item is { } item && item.Id != Guid.Empty) _files.Removed(item);
        }

        private void OnItemAdded(object? sender, ItemChangeEventArgs e) => _files.Saved(e.Item, added: true);

        private void OnItemUpdated(object? sender, ItemChangeEventArgs e) => _files.Saved(e.Item, added: false);

        // On the thread that saved it.
        private void OnUserFileSaved(string userId, string fileName)
        {
            foreach (var things in _addedLate) if (things.AddedLateTo == fileName && Guid.TryParse(userId, out var user)) _replaced.Again(new KeptFile(user, things));
        }

        /// <returns>False when it could not be written, and has to be tried again.</returns>
        private bool Follow(IKeptThings things, Guid user, List<ReplacedFiles.Change> changes)
        {
            try
            {
                things.Follow(user, changes);
                return true;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[ContinueWatching] Replaced files: {things.Name}{(things.IsEverybodys ? string.Empty : $" of user {user}")} could not be moved to the new ones: {ex.Message}");
                // Neither a damaged file nor one that is full takes them the next time.
                return UserConfigurationManager.IsDamage(ex) || ex is UserDocumentTooLargeException;
            }
        }

        /// <summary>
        /// Drops every entry for a removed item from one user's hidden-content.json, and puts it back for every one it counts for
        /// now: a better file of a film or an episode is a new item, and what it shows is still hidden.
        /// </summary>
        /// <returns>False when the read-modify-write failed, as on a failed save; true when it ran or the file is damaged.</returns>
        private bool PruneOrphans(Guid userId, List<ReplacedFiles.Change> changes)
        {
            try
            {
                var kept = new Dictionary<Guid, List<Kept>>();
                var given = new Dictionary<Guid, Dictionary<string, Given>>();
                var changed = _configManager.RmwUserConfiguration<UserHiddenContent>(
                    userId.ToString("N"), "hidden-content.json", hidden =>
                {
                    if (hidden?.Items == null) return 0;
                    var keysOf = hidden.Items.GroupBy(entry => CwEventHelpers.TryParseId(entry.Value?.ItemId, out var id) ? id : Guid.Empty)
                        .ToDictionary(entries => entries.Key, entries => entries.Select(entry => entry.Key).ToList());
                    return changes.Sum(change => Move(hidden, keysOf, userId, change, kept, given));
                });
                // Only what is saved counts.
                Note(_kept, kept.Select(item => (item.Key, item.Value, item.Value.Count)));
                Note(_given, given.Select(item => (item.Key, item.Value, item.Value.Count)));
                void Note<T>(BoundedMap<(Guid User, Guid Item), T> notes, IEnumerable<(Guid Item, T Entries, int Count)> items)
                {
                    foreach (var (item, entries, count) in items)
                    {
                        if (count > 0) notes[(userId, item)] = entries;
                        else notes.Remove((userId, item));
                    }
                }

                if (changed > 0) HiddenContentResponseFilter.InvalidateUser(userId.ToString("N"));
                return true;
            }
            catch (InvalidDataException ex)
            {
                // Nothing is saved over a damaged list. An entry of a title that is gone hides nothing.
                _logger.Warning($"[ContinueWatching] Skipping orphan-prune for user {userId} due to corrupt hidden-content.json: {ex.Message}");
                return true;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[ContinueWatching] Orphan-prune failed for user {userId}: {ex.Message}");
                // A damaged file reads no better the next time.
                return UserConfigurationManager.IsDamage(ex);
            }
        }

        // How many entries of the list have changed.
        private int Move(UserHiddenContent hidden, Dictionary<Guid, List<string>> keysOf, Guid userId, ReplacedFiles.Change change, Dictionary<Guid, List<Kept>> kept, Dictionary<Guid, Dictionary<string, Given>> given)
        {
            var gone = change.Gone;
            var changed = 0;
            if (change.By is not { } by)
            {
                kept[gone.Id] = [.. (keysOf.GetValueOrDefault(gone.Id) ?? []).Where(key => Has(gone.Id, key)).Distinct().Select(key => new Kept(key, hidden.Items[key], []))];
                foreach (var entry in kept[gone.Id]) hidden.Items.Remove(entry.Key);
                return kept[gone.Id].Count;
            }

            if (KeptOf(gone.Id).Count == 0 && !change.Wrong) return 0;
            var got = given[by.Id] = new Dictionary<string, Given>(GivenTo(by.Id));
            if (change.Wrong)
            {
                foreach (var (key, one) in got.Where(one => Has(by.Id, one.Key)).ToList())
                {
                    if (!one.Own && hidden.Items[key].HiddenAt == one.HiddenAt && hidden.Items.Remove(key)) changed++;
                    got.Remove(key);
                }

                // What the user has decided there was about another title.
                kept[gone.Id] = [.. KeptOf(gone.Id).Select(entry => entry with { For = [.. entry.For.Where(item => item.Item != by.Id)] })];
                return changed;
            }

            // What the user has shown again under one title counts for none any more.
            var entries = KeptOf(gone.Id).Where(entry => !entry.For.Any(item => ShownAgain(item.Item, item.Key) != null)).ToList();
            for (var i = 0; i < entries.Count; i++)
            {
                var (from, entry, items) = entries[i];
                if (!change.Covers(entry.HiddenAt)) continue;
                // Played since under a title it came to, it is narrower there, and so it is for every later one.
                entry = items.Select(item => EntryOf(item.Item, item.Key)).OfType<HiddenContentItem>().Where(now => now.HiddenAt == entry.HiddenAt).Append(entry)
                    .MinBy(now => JeHiddenContentController.ScopeRank(HiddenContentTitles.ScopeOf(now)))!;
                var id = entry.ItemId.Contains('-', StringComparison.Ordinal) ? by.Id.ToString() : by.Key;
                // A title is mostly stored under its id. Under another key there can be only one.
                var key = from.Replace(gone.Id.ToString(), by.Id.ToString(), StringComparison.OrdinalIgnoreCase).Replace(gone.Key, by.Key, StringComparison.OrdinalIgnoreCase);
                if (hidden.Items.GetValueOrDefault(key) != null && !Has(by.Id, key)) key = id;
                if (ShownAgain(by.Id, key) is { } before && !ReplacedFiles.IsLater(entry.HiddenAt, before.At)) continue;
                var (there, at) = (Has(by.Id, key), Has(by.Id, key) ? hidden.Items[key].HiddenAt : entry.HiddenAt);
                // What a title that is back had itself is its own, unless it had got that too.
                var own = got.TryGetValue(key, out var mine) && mine.HiddenAt == at ? mine.Own : there || gone.Id == by.Id;
                if (there)
                {
                    // When it has got this very choice before, it is as wide as the user has left it there.
                    if (mine?.HiddenAt != at || at != entry.HiddenAt) hidden.Items[key].HideScope = JeHiddenContentController.WiderScope(HiddenContentTitles.ScopeOf(hidden.Items[key]), HiddenContentTitles.ScopeOf(entry))!;
                }
                else
                {
                    var copy = JsonConvert.DeserializeObject<HiddenContentItem>(JsonConvert.SerializeObject(entry))!;
                    copy.ItemId = id;
                    hidden.Items[key] = copy;
                    if (!keysOf.TryGetValue(by.Id, out var keys)) keysOf[by.Id] = keys = [];
                    keys.Add(key);
                }

                got[key] = new Given(DateTimeOffset.UtcNow, hidden.Items[key].HiddenAt, own);
                entries[i] = new Kept(from, entry, [.. items, (by.Id, key)]);
                changed++;
            }

            // One that is back has them itself.
            kept[gone.Id] = gone.Id == by.Id ? [] : entries;
            return changed;

            List<Kept> KeptOf(Guid item) => kept.TryGetValue(item, out var now) ? now : _kept.TryGetValue((userId, item), out var before) ? before : [];
            Dictionary<string, Given> GivenTo(Guid item) => given.TryGetValue(item, out var now) ? now : _given.TryGetValue((userId, item), out var before) ? before : [];
            bool Has(Guid item, string key) => hidden.Items.TryGetValue(key, out var entry) && entry != null && CwEventHelpers.IdMatches(entry.ItemId, item.ToString("N"));
            HiddenContentItem? EntryOf(Guid item, string key) => Has(item, key) ? hidden.Items[key] : KeptOf(item).Find(entry => entry.Key == key)?.Entry;
            // Or shown again and hidden anew: that is a choice of its own.
            Given? ShownAgain(Guid item, string key) => GivenTo(item).TryGetValue(key, out var one) && EntryOf(item, key)?.HiddenAt != one.HiddenAt ? one : null;
        }
    }
}
