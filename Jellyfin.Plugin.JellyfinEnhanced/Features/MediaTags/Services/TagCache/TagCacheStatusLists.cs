using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The snapshot's contributor lists: every episode of a season holds its season's whole list, so each distinct
    /// list is written once and handed back to its entries, as shared instances, when the snapshot loads.
    /// </summary>
    public partial class TagCacheService
    {
        /// <summary>Value comparer used only while saving and restoring shared immutable contributor arrays (see <see cref="ShareStatusLists"/>).</summary>
        private sealed class StatusSourceComparer : IEqualityComparer<string[]>
        {
            public bool Equals(string[]? a, string[]? b) => ReferenceEquals(a, b)
                || (a != null && b != null && a.SequenceEqual(b, StringComparer.Ordinal));

            public int GetHashCode(string[] values)
            {
                var hash = new HashCode();
                foreach (var value in values) hash.Add(value, StringComparer.Ordinal);
                return hash.ToHashCode();
            }
        }

        // A StatusListRefs value for an entry without a contributor list (see ShareStatusLists).
        private const int NoStatusList = -1;

        /// <summary>
        /// The snapshot's contributor lists: each distinct <see cref="TagCacheEntry.StatusEpisodeIds"/>
        /// list of <paramref name="items"/> once (by content, in first-seen order), and for every entry
        /// the index of its list (an empty one included), or <see cref="NoStatusList"/> when it has none,
        /// so a ref missing from the file is told apart from an entry without a list. Each entry's list
        /// is read once, here, so the ref names the list that entry instance holds.
        /// </summary>
        private static (string[][] Lists, Dictionary<string, int> Refs) ShareStatusLists(Dictionary<string, TagCacheEntry> items)
        {
            var lists = new List<string[]>();
            var refs = new Dictionary<string, int>(StringComparer.Ordinal);
            // Episodes of a season share one instance in memory: look each instance up
            // once, and compare content only for an instance not seen yet (a season's
            // own list usually has the same episodes as its episodes' list).
            var byInstance = new Dictionary<string[], int>(ReferenceEqualityComparer.Instance);
            var byContent = new Dictionary<string[], int>(new StatusSourceComparer());
            foreach (var (key, entry) in items)
            {
                if (entry.StatusEpisodeIds is not { } list)
                {
                    refs[key] = NoStatusList;
                    continue;
                }
                if (!byInstance.TryGetValue(list, out var index))
                {
                    if (!byContent.TryGetValue(list, out index))
                    {
                        index = lists.Count;
                        lists.Add(list);
                        byContent.Add(list, index);
                    }
                    byInstance.Add(list, index);
                }
                refs[key] = index;
            }

            return (lists.ToArray(), refs);
        }

        /// <summary>
        /// Give the loaded entries their contributor lists, one shared instance per distinct
        /// content (as in memory, where sibling refreshes compare lists by instance): the lists
        /// inside the entries of a snapshot written before <see cref="SnapshotSchemaVersion"/>,
        /// or the snapshot's <c>StatusLists</c> through its <c>StatusListRefs</c>. False when a
        /// snapshot of that layout lacks either field, holds a null list, has a ref to a list or
        /// an entry it does not hold, or lacks the ref of one of its entries: its entries can't be
        /// trusted to have their lists (one without would skip the per-user Status filter).
        /// <paramref name="shared"/> holds the instances given out so far, for the saves after a snapshot.
        /// </summary>
        private static bool RestoreStatusLists(TagCacheDiskFormat data, Dictionary<string[], string[]> shared)
        {
            string[] Intern(string[] list)
            {
                if (shared.TryGetValue(list, out var known)) return known;
                shared.Add(list, list);
                return list;
            }

            // A snapshot with the lists inside its entries repeats each sibling's
            // array. Intern once while loading that payload, so later refreshes
            // compare one list per season.
            foreach (var entry in data.Items.Values)
            {
                if (entry.StatusEpisodeIds is { } sources) entry.StatusEpisodeIds = Intern(sources);
            }

            if (data.SchemaVersion < SnapshotLayout) return true;
            // Every entry has a ref (see ShareStatusLists): with each ref naming an entry,
            // equal counts mean none is missing.
            if (data.StatusLists is not { } lists || data.StatusListRefs is not { } refs || refs.Count != data.Items.Count) return false;
            var restored = new string[lists.Length][];
            for (var i = 0; i < lists.Length; i++)
            {
                if (lists[i] is not { } list) return false;
                restored[i] = Intern(list);
            }

            foreach (var (key, index) in refs)
            {
                if (index < NoStatusList || index >= restored.Length || !data.Items.TryGetValue(key, out var entry)) return false;
                entry.StatusEpisodeIds = index == NoStatusList ? null : restored[index];
            }

            return true;
        }
    }
}
