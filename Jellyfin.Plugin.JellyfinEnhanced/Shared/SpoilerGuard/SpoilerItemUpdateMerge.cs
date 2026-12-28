using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using Jellyfin.Data.Enums;
using MediaBrowser.Model.Dto;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// Keeps a metadata save from writing Spoiler Guard's stand-ins over the real values (#1156, #5870). The answer a metadata
    /// editor starts from says which fields were replaced in it (<see cref="Mark"/>), the editor sends that back, and
    /// <see cref="Restore"/> puts the stored value back on each of them that still holds what was shown. What was typed is kept.
    /// </summary>
    internal static class SpoilerItemUpdateMerge
    {
        /// <summary>
        /// The provider id that holds the mark: a letter for each replaced field, with a short hash of the text that was shown
        /// for it, if any. It says nothing about the real values.
        /// </summary>
        internal const string Key = "JeSpoilerGuard";

        private const char Tags = 'T', Regulars = 'A', GuestStars = 'G', Characters = 'R';

        // Copy is null where what was typed is added to the stored list instead. Jellyfin saves no season name and no chapters.
        private static readonly (char Letter, Func<BaseItemDto, string?> Text, Action<BaseItemDto, BaseItemDto>? Copy)[] Fields =
        [
            ('N', i => i.Name, (to, from) => to.Name = from.Name),
            ('L', i => i.OriginalTitle, (to, from) => to.OriginalTitle = from.OriginalTitle),
            ('F', i => i.ForcedSortName, (to, from) => to.ForcedSortName = from.ForcedSortName),
            ('S', i => i.SeasonName, (to, from) => to.SeasonName = from.SeasonName),
            ('O', i => i.Overview, (to, from) => to.Overview = from.Overview),
            ('I', i => string.Concat(i.Taglines ?? []), (to, from) => to.Taglines = from.Taglines),
            ('U', i => i.CustomRating, (to, from) => to.CustomRating = from.CustomRating),
            ('C', i => i.CommunityRating?.ToString(CultureInfo.InvariantCulture), (to, from) => to.CommunityRating = from.CommunityRating),
            ('K', i => i.CriticRating?.ToString(CultureInfo.InvariantCulture), (to, from) => to.CriticRating = from.CriticRating),
            ('D', i => i.PremiereDate?.ToString("O", CultureInfo.InvariantCulture), (to, from) => to.PremiereDate = from.PremiereDate),
            ('H', i => string.Concat((i.Chapters ?? []).Select(c => c?.Name)), (to, from) => to.Chapters = from.Chapters),
            (Tags, i => string.Concat(i.Tags ?? []), null),
            (Regulars, i => HasAny(i, p => p.Type != PersonKind.GuestStar), null),
            (GuestStars, i => HasAny(i, p => p.Type == PersonKind.GuestStar), null),
            (Characters, i => HasAny(i, p => !string.IsNullOrWhiteSpace(p.Role)), null),
        ];

        private static string? HasAny(BaseItemDto item, Func<BaseItemPerson, bool> match) => (item.People ?? []).Any(p => p != null && match(p)) ? "yes" : null;

        /// <summary>The text of every field, for <see cref="Mark"/> to compare with once the stand-ins are in.</summary>
        internal static string?[] Read(BaseItemDto item) => [.. Fields.Select(f => f.Text(item))];

        /// <summary>Adds the key to the item's provider ids if a field no longer holds what it held <paramref name="before"/>.</summary>
        internal static void Mark(BaseItemDto item, string?[] before)
        {
            var mark = string.Concat(Read(item).Select((now, i) => Same(now, before[i]) ? null : Fields[i].Letter + Shown(now)));
            if (mark.Length == 0) return;
            // A copy: these are the stored item's own ids.
            var ids = item.ProviderIds ?? [];
            item.ProviderIds = new(ids, ids.Comparer) { [Key] = mark };
        }

        /// <summary>Takes the key out, however it is written, and returns what it held.</summary>
        internal static string? TakeKey(Dictionary<string, string>? ids)
        {
            string? mark = null;
            foreach (var key in (ids?.Keys ?? Enumerable.Empty<string>()).Where(k => k.Equals(Key, StringComparison.OrdinalIgnoreCase)).ToList()) ids!.Remove(key, out mark);
            return mark;
        }

        /// <summary>Puts the stored value back on every field that <paramref name="mark"/> names and that still holds what was shown.</summary>
        internal static void Restore(BaseItemDto posted, BaseItemDto stored, string mark)
        {
            var replaced = Regex.Matches(mark, "([A-Z])([0-9a-f]{8})?").ToLookup(m => m.Groups[1].Value[0], m => m.Groups[2].Value);
            foreach (var (letter, text, copy) in Fields)
            {
                if (replaced[letter].Contains(Shown(text(posted)))) copy?.Invoke(posted, stored);
            }

            if (replaced.Contains(Tags))
            {
                var tags = stored.Tags ?? [];
                posted.Tags = [.. tags, .. (posted.Tags ?? []).Where(t => !string.IsNullOrWhiteSpace(t) && !tags.Contains(t.Trim(), StringComparer.OrdinalIgnoreCase))];
            }

            // Without a cast in the save, Jellyfin leaves the stored one alone.
            if (posted.People == null || !(replaced.Contains(Regulars) || replaced.Contains(GuestStars) || replaced.Contains(Characters))) return;
            var cast = (stored.People ?? []).Where(p => p != null).ToArray();
            var shown = Enumerable.Range(0, cast.Length).Where(i => !replaced.Contains(cast[i].Type == PersonKind.GuestStar ? GuestStars : Regulars)).ToArray();
            posted.People = MergePeople(posted.People, cast, shown, withoutRoles: replaced.Contains(Characters));
        }

        /// <summary>Whether two texts are the same but for white space, which a form may change by itself.</summary>
        internal static bool Same(string? a, string? b) => Shown(a) == Shown(b);

        // Empty for a blank.
        private static string Shown(string? text) =>
            string.IsNullOrWhiteSpace(text) ? string.Empty : SpoilerFieldStripFilter.ShortHash(string.Concat(text.Where(c => !char.IsWhiteSpace(c))));

        /// <summary>
        /// Merges an edited cast in stored order. The editor keeps its rows in the order it was shown them,
        /// edits a row in place (keeping the person's id), deletes rows and adds new people at the end, so
        /// each sent row is matched in order to the shown credits (<paramref name="shown"/> holds their places in
        /// <paramref name="stored"/>) by person id. A matched credit keeps its stored position and, if the strip
        /// blanked it, its character name; a stored credit that was never shown is kept; a shown credit nobody
        /// sent was deleted. Sent rows that match nothing shown are new and go at the end, unless they repeat a
        /// hidden credit (same name and kind), which they then replace. Two credits of the same person and
        /// kind look identical in the editor once roles are stripped, so deleting one of them always drops
        /// the later one.
        /// </summary>
        private static BaseItemPerson[] MergePeople(BaseItemPerson[] sent, BaseItemPerson[] stored, int[] shown, bool withoutRoles)
        {
            var hidden = Enumerable.Range(0, stored.Length).Except(shown).ToList();
            var rows = new Dictionary<int, BaseItemPerson>();
            var unmatched = new List<BaseItemPerson>();
            var next = 0;
            foreach (var row in sent.Where(p => p != null))
            {
                if (Find(row, shown, next) is var at and >= 0)
                {
                    next = at + 1;
                    if (withoutRoles && string.IsNullOrWhiteSpace(row.Role)) row.Role = stored[shown[at]].Role;
                    rows[shown[at]] = row;
                }
                else if ((at = Find(row, hidden, 0)) >= 0)
                {
                    // Not in the form it was given, but the person's id tells whose credit it is.
                    rows[hidden[at]] = row;
                    hidden.RemoveAt(at);
                }
                else
                {
                    unmatched.Add(row);
                }
            }

            var result = new List<BaseItemPerson>();
            for (var i = 0; i < stored.Length; i++)
            {
                if (rows.TryGetValue(i, out var row))
                {
                    result.Add(row);
                }
                else if (hidden.Contains(i))
                {
                    // Hidden from the poster: keep it, or take their own copy of it if they added one.
                    var mine = unmatched.FirstOrDefault(p => Credit(p) == Credit(stored[i]));
                    if (mine != null) unmatched.Remove(mine);
                    result.Add(mine ?? stored[i]);
                }
            }

            result.AddRange(unmatched);
            return result.ToArray();

            // The same person has one id across all their credits, so prefer the credit with the same kind and
            // name, then the same kind (renamed), then any (kind changed in the editor). A new person has no id.
            int Find(BaseItemPerson row, IReadOnlyList<int> places, int from)
            {
                var own = Enumerable.Range(from, places.Count - from).Where(i => row.Id != Guid.Empty && stored[places[i]].Id == row.Id).ToList();
                return own.Where(i => Credit(stored[places[i]]) == Credit(row)).Concat(own.Where(i => stored[places[i]].Type == row.Type)).Concat(own).DefaultIfEmpty(-1).First();
            }
        }

        /// <summary>A person by name and kind: the editor sends new people without an id.</summary>
        private static string Credit(BaseItemPerson p) => (p.Name ?? string.Empty).Trim().ToLowerInvariant() + "|" + p.Type;
    }
}
