using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using MediaBrowser.Model.Dto;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// Keeps a metadata save from writing Spoiler Guard's stripped values over the real ones (#1156).
    /// The metadata editor loads the item through the same stripped response as every other page, so
    /// for a guarded title it shows blank ratings, the overview placeholder, no tags and so on, then
    /// posts those back. Given the stored item, the copy the poster was shown and what they posted,
    /// this puts the stored value back on every field the strip changed and the poster left as shown.
    /// A field the poster actually changed is kept. Lists are merged: entries the strip hid are added
    /// back, and a cast member's stripped character name is restored.
    /// </summary>
    internal static class SpoilerItemUpdateMerge
    {
        private static readonly PropertyInfo[] Fields = typeof(BaseItemDto)
            .GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(p => p.CanRead && p.CanWrite && p.GetIndexParameters().Length == 0)
            .ToArray();

        /// <summary>
        /// Restores the hidden fields on <paramref name="posted"/> in place.
        /// </summary>
        /// <param name="posted">The item update the client sent.</param>
        /// <param name="stored">The item as stored, built for the same user without the strip.</param>
        /// <param name="shown">The same item after the strip, as this user's client received it.</param>
        /// <param name="onlyWhereUnchangedIn">When given, only fields this copy has as stored are checked,
        /// so a second pass against another stripped copy never touches a field the first pass handled.</param>
        /// <param name="keepBlankRoles">Give a cast row posted without a character name its stored one even
        /// when <paramref name="shown"/> has it, because the editor is known to have loaded the stripped cast
        /// (the episode's title, and so its roles, may have been revealed since).</param>
        /// <returns>The number of fields restored or merged.</returns>
        internal static int Restore(BaseItemDto posted, BaseItemDto stored, BaseItemDto shown, BaseItemDto? onlyWhereUnchangedIn = null, bool keepBlankRoles = false)
        {
            var restored = 0;
            foreach (var field in Fields)
            {
                if (onlyWhereUnchangedIn != null && !Same(field.GetValue(stored), field.GetValue(onlyWhereUnchangedIn))) continue;
                var original = field.GetValue(stored);
                var seen = field.GetValue(shown);
                if (Same(original, seen)) continue;

                var sent = field.GetValue(posted);
                if (Same(sent, seen))
                {
                    field.SetValue(posted, original);
                    restored++;
                }
                else if (sent is Array sentList && original is Array originalList && field.Name != nameof(BaseItemDto.Taglines))
                {
                    // Taglines are left as sent: Jellyfin stores only the first one, so merging the hidden
                    // stored tagline back in ahead of a typed one would throw the edit away.
                    var merged = sentList is BaseItemPerson[] sentPeople
                        ? MergePeople(sentPeople, (BaseItemPerson[])originalList, seen as BaseItemPerson[] ?? [], keepBlankRoles)
                        : MergeList(sentList, originalList, seen as Array, field.PropertyType.GetElementType()!);
                    if (merged != null)
                    {
                        field.SetValue(posted, merged);
                        restored++;
                    }
                }
            }

            return restored;
        }

        /// <summary>Saved fields that advanced mode's title reveal shows.</summary>
        internal static readonly string[] TitleFields =
        [
            nameof(BaseItemDto.Name), nameof(BaseItemDto.SortName), nameof(BaseItemDto.OriginalTitle),
            nameof(BaseItemDto.ForcedSortName), nameof(BaseItemDto.CustomRating),
        ];

        /// <summary>Saved fields that advanced mode's ratings reveal shows.</summary>
        internal static readonly string[] RatingFields = [nameof(BaseItemDto.CommunityRating), nameof(BaseItemDto.CriticRating)];

        // The stripped fields the metadata editor posts and Jellyfin saves; the evidence comes only from these.
        private static readonly PropertyInfo[] Saved = Fields.Where(p => p.Name is nameof(BaseItemDto.Name) or nameof(BaseItemDto.OriginalTitle)
            or nameof(BaseItemDto.ForcedSortName) or nameof(BaseItemDto.CustomRating) or nameof(BaseItemDto.Overview)
            or nameof(BaseItemDto.CommunityRating) or nameof(BaseItemDto.CriticRating) or nameof(BaseItemDto.Tags)
            or nameof(BaseItemDto.Taglines) or nameof(BaseItemDto.PremiereDate) or nameof(BaseItemDto.People)).ToArray();

        /// <summary>
        /// Whether a post shows the editor was given the real values of fields <paramref name="stripped"/>
        /// hides: it still holds a stored value there (a stored tag, guest star, tagline, date, title,
        /// rating). Fields in <paramref name="unreliable"/> (ones an advanced-mode category may have shown
        /// while the rest stayed hidden) prove nothing and are skipped. With no field to tell by, the answer
        /// is false, so the stored values are protected.
        /// </summary>
        internal static bool ShowsHiddenValues(BaseItemDto posted, BaseItemDto stored, BaseItemDto stripped, ISet<string> unreliable)
        {
            foreach (var field in Saved)
            {
                if (unreliable.Contains(field.Name)) continue;
                var original = field.GetValue(stored);
                var hiddenAs = field.GetValue(stripped);
                if (Same(original, hiddenAs)) continue;
                var sent = field.GetValue(posted);
                if (original is Array originalList)
                {
                    if (sent is not Array sentList) continue;
                    var hiddenKeys = new HashSet<string>(Keyed(hiddenAs as Array ?? Array.Empty<object>()).Select(e => e.Key), StringComparer.Ordinal);
                    if (Keyed(sentList).Any(e => !hiddenKeys.Contains(e.Key) && Keyed(originalList).Any(o => o.Key == e.Key))) return true;
                }
                else if (!IsEmpty(original) && !IsEmpty(sent) && Same(sent, original))
                {
                    return true;
                }
            }

            return false;
        }

        /// <summary>Whether <paramref name="stripped"/> differs from <paramref name="stored"/> in any field the editor saves.</summary>
        internal static bool HidesSavedFields(BaseItemDto stored, BaseItemDto stripped) =>
            Saved.Any(f => !Same(f.GetValue(stored), f.GetValue(stripped)));

        /// <summary>
        /// Merges an edited list in stored order: a visible entry stays only if it was sent (with a stripped
        /// cast role restored), an entry the strip hid stays unless the poster sent it themselves, and new
        /// entries follow at the end. Repeated keys (one person credited twice) are matched in order.
        /// Returns null when the result equals what was sent.
        /// </summary>
        private static Array? MergeList(Array sent, Array original, Array? seen, Type elementType)
        {
            var seenByKey = Keyed(seen ?? Array.Empty<object>()).ToDictionary(e => e.Key, e => e.Entry, StringComparer.Ordinal);
            var sentByKey = Keyed(sent).ToDictionary(e => e.Key, e => e.Entry, StringComparer.Ordinal);

            var result = new List<object?>();
            var used = new HashSet<string>(StringComparer.Ordinal);
            var rolesRestored = false;
            foreach (var (key, stored) in Keyed(original))
            {
                if (sentByKey.TryGetValue(key, out var sentEntry))
                {
                    if (sentEntry is BaseItemPerson person
                        && string.IsNullOrWhiteSpace(person.Role)
                        && seenByKey.TryGetValue(key, out var seenEntry) && string.IsNullOrWhiteSpace(((BaseItemPerson)seenEntry).Role)
                        && !string.IsNullOrWhiteSpace(((BaseItemPerson)stored).Role))
                    {
                        person.Role = ((BaseItemPerson)stored).Role;
                        rolesRestored = true;
                    }

                    result.Add(sentEntry);
                    used.Add(key);
                }
                else if (!seenByKey.ContainsKey(key))
                {
                    result.Add(stored);
                }
            }

            foreach (var (key, entry) in Keyed(sent))
            {
                if (!used.Contains(key)) result.Add(entry);
            }

            var sentOrder = sent.Cast<object?>().Where(e => e != null).ToList();
            var reordered = result.Count != sentOrder.Count || result.Where((e, i) => !ReferenceEquals(e, sentOrder[i])).Any();
            if (!rolesRestored && !reordered) return null;

            var array = Array.CreateInstance(elementType, result.Count);
            for (var i = 0; i < result.Count; i++) array.SetValue(result[i], i);
            return array;
        }

        /// <summary>
        /// Merges an edited cast in stored order. The editor keeps its rows in the order it was shown them,
        /// edits a row in place (keeping the person's id), deletes rows and adds new people at the end, so
        /// each sent row is matched in order to the shown row with the same person id, and each shown row to
        /// its stored credit. A matched credit keeps its stored position and, if the strip blanked it, its
        /// character name; a stored credit that was never shown is kept; a shown credit nobody sent was
        /// deleted. Sent rows that match nothing shown are new and go at the end, unless they repeat a
        /// hidden credit (same name and kind), which they then replace. Two credits of the same person and
        /// kind look identical in the editor once roles are stripped, so deleting one of them always drops
        /// the later one. Returns null when the result equals what was sent.
        /// </summary>
        private static BaseItemPerson[]? MergePeople(BaseItemPerson[] sent, BaseItemPerson[] original, BaseItemPerson[] seen, bool keepBlankRoles)
        {
            // Shown row index -> stored index. The strip only removes credits and blanks fields, so the shown
            // cast is the stored cast in order with some credits taken out.
            var shownToStored = new int[seen.Length];
            var cursor = 0;
            for (var i = 0; i < seen.Length; i++)
            {
                shownToStored[i] = -1;
                for (var j = cursor; j < original.Length; j++)
                {
                    if (SameCredit(seen[i], original[j]))
                    {
                        shownToStored[i] = j;
                        cursor = j + 1;
                        break;
                    }
                }
            }

            var shownStored = new HashSet<int>(shownToStored.Where(j => j >= 0));
            var storedToSent = new Dictionary<int, BaseItemPerson>();
            var unmatched = new List<BaseItemPerson>();
            // Credits the strip hid, by name and kind: a sent row that is one of them is the poster's copy
            // of that hidden credit, not a renamed or re-kinded shown row.
            var hidden = new Dictionary<string, int>(StringComparer.Ordinal);
            for (var j = 0; j < original.Length; j++)
            {
                if (original[j] == null || shownStored.Contains(j)) continue;
                var key = Key(original[j]);
                hidden[key] = hidden.TryGetValue(key, out var n) ? n + 1 : 1;
            }

            var shownCursor = 0;
            var rolesRestored = false;
            foreach (var row in sent)
            {
                if (row == null) continue;
                var at = -1;
                if (row.Id != Guid.Empty)
                {
                    // The same person has one id across all their credits, so prefer the shown row with the
                    // same kind and name, then the same kind (renamed), then any (kind changed in the editor).
                    at = FindShown(seen, shownToStored, shownCursor, p => p.Id == row.Id && p.Type == row.Type && string.Equals(p.Name, row.Name, StringComparison.Ordinal));
                    if (at < 0 && hidden.TryGetValue(Key(row), out var left) && left > 0)
                    {
                        hidden[Key(row)] = left - 1;
                        unmatched.Add(row);
                        continue;
                    }

                    if (at < 0) at = FindShown(seen, shownToStored, shownCursor, p => p.Id == row.Id && p.Type == row.Type);
                    if (at < 0) at = FindShown(seen, shownToStored, shownCursor, p => p.Id == row.Id);
                }

                if (at < 0)
                {
                    // A credit the poster could see but this strip hides (the editor loaded the title
                    // watched), edited in the editor: it replaces that credit in place.
                    var hiddenAt = row.Id == Guid.Empty ? -1 : FindHidden(original, shownStored, storedToSent, p => p.Id == row.Id && p.Type == row.Type);
                    if (hiddenAt < 0 && row.Id != Guid.Empty) hiddenAt = FindHidden(original, shownStored, storedToSent, p => p.Id == row.Id);
                    if (hiddenAt >= 0) storedToSent[hiddenAt] = row;
                    else unmatched.Add(row);
                    continue;
                }

                shownCursor = at + 1;
                var stored = original[shownToStored[at]];
                if (string.IsNullOrWhiteSpace(row.Role) && (keepBlankRoles || string.IsNullOrWhiteSpace(seen[at].Role)) && !string.IsNullOrWhiteSpace(stored.Role))
                {
                    row.Role = stored.Role;
                    rolesRestored = true;
                }

                storedToSent[shownToStored[at]] = row;
            }

            var result = new List<BaseItemPerson>();
            for (var j = 0; j < original.Length; j++)
            {
                if (original[j] == null) continue;
                if (storedToSent.TryGetValue(j, out var row))
                {
                    result.Add(row);
                }
                else if (!shownStored.Contains(j))
                {
                    // Hidden from the poster: keep it, or take their own copy of it if they added one.
                    var mine = unmatched.FirstOrDefault(p => Key(p) == Key(original[j]));
                    if (mine != null) unmatched.Remove(mine);
                    result.Add(mine ?? original[j]);
                }
            }

            result.AddRange(unmatched);
            var sentRows = sent.Where(p => p != null).ToList();
            var reordered = result.Count != sentRows.Count || result.Where((p, i) => !ReferenceEquals(p, sentRows[i])).Any();
            return rolesRestored || reordered ? result.ToArray() : null;
        }

        /// <summary>The first shown row from <paramref name="from"/> on that came from a stored credit and matches.</summary>
        private static int FindShown(BaseItemPerson[] seen, int[] shownToStored, int from, Func<BaseItemPerson, bool> match)
        {
            for (var i = from; i < seen.Length; i++)
            {
                if (seen[i] != null && shownToStored[i] >= 0 && match(seen[i])) return i;
            }

            return -1;
        }

        /// <summary>The first stored credit that was never shown, is not yet taken by a sent row, and matches.</summary>
        private static int FindHidden(BaseItemPerson[] original, HashSet<int> shownStored, Dictionary<int, BaseItemPerson> storedToSent, Func<BaseItemPerson, bool> match)
        {
            for (var j = 0; j < original.Length; j++)
            {
                if (original[j] != null && !shownStored.Contains(j) && !storedToSent.ContainsKey(j) && match(original[j])) return j;
            }

            return -1;
        }

        /// <summary>Whether a shown cast row is the stored credit it came from (the strip may blank the role).</summary>
        private static bool SameCredit(BaseItemPerson? shown, BaseItemPerson? stored) =>
            shown != null && stored != null && shown.Id == stored.Id && shown.Type == stored.Type
            && string.Equals(shown.Name, stored.Name, StringComparison.Ordinal);

        /// <summary>The non-null entries of a list with their keys, a repeated key numbered by occurrence.</summary>
        private static IEnumerable<(string Key, object Entry)> Keyed(Array list)
        {
            var counts = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var entry in list)
            {
                if (entry == null) continue;
                var key = Key(entry);
                counts[key] = counts.TryGetValue(key, out var n) ? n + 1 : 1;
                yield return (key + "#" + counts[key], entry);
            }
        }

        /// <summary>
        /// Identity of a list entry: a person by name and kind (the editor sends new people without an id),
        /// text case-insensitively, anything else by value.
        /// </summary>
        private static string Key(object entry) => entry switch
        {
            BaseItemPerson p => "p:" + (p.Name ?? string.Empty).Trim().ToLowerInvariant() + "|" + p.Type,
            string s => "s:" + s.Trim().ToLowerInvariant(),
            _ => "j:" + JsonSerializer.Serialize(entry, entry.GetType()),
        };

        /// <summary>
        /// Whether two field values are the same as far as a save is concerned. The web editor posts an
        /// empty field as an empty string, so null, blank text and an empty list all count as empty.
        /// </summary>
        private static bool Same(object? a, object? b)
        {
            var aEmpty = IsEmpty(a);
            var bEmpty = IsEmpty(b);
            if (aEmpty || bEmpty) return aEmpty && bEmpty;
            if (a is string sa && b is string sb) return string.Equals(sa, sb, StringComparison.Ordinal);
            return JsonSerializer.Serialize(a, a!.GetType()) == JsonSerializer.Serialize(b, b!.GetType());
        }

        private static bool IsEmpty(object? value) => value switch
        {
            null => true,
            string s => string.IsNullOrWhiteSpace(s),
            ICollection c => c.Count == 0,
            _ => false,
        };
    }
}
