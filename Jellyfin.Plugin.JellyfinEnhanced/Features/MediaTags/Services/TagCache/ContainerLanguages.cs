namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// A container's audio-language union, its partial languages and its subtitle union, from its episodes in walk
    /// order (<c>TagCacheService.ScanContainerEpisodes</c> and the per-user filter of a restricted container both feed it, so a
    /// user's languages come only from the episodes that user can see).
    /// </summary>
    internal sealed class ContainerLanguages
    {
        private readonly bool _isSeason;
        private readonly Func<string, string> _identity;
        // Union keeps insertion order (deterministic for a stable library), so
        // the order-sensitive ContentEquals compare stays no-op on re-saves.
        private readonly HashSet<string> _union = new();
        // Subtitle languages: a plain union over the episodes with streams
        // (same insertion-order rule), with no partial list.
        private readonly HashSet<string> _subtitles = new();
        // Distinct per-episode identity sets: a series has a handful of
        // track layouts however many episodes it has, so these stay tiny.
        private readonly Dictionary<string, string[]> _regularSets = new(StringComparer.Ordinal);
        private readonly Dictionary<string, string[]> _specialSets = new(StringComparer.Ordinal);

        public ContainerLanguages(bool isSeason, Func<string, string> identity)
        {
            _isSeason = isSeason;
            _identity = identity;
        }

        /// <summary>One episode's contribution, in walk order; the result is the "usable streams" answer the representative pick needs.</summary>
        public bool Add(int? parentIndexNumber, string[]? languages, string[]? subtitles)
        {
            if (languages == null) return false; // no streams: not a tag source
            if (subtitles != null) _subtitles.UnionWith(subtitles);
            if (languages.Length == 0) return true; // streams but untagged audio: neutral

            _union.UnionWith(languages);
            var identities = languages.Select(_identity).Distinct().OrderBy(id => id, StringComparer.Ordinal).ToArray();
            var isSpecial = parentIndexNumber == 0 && !_isSeason;
            (isSpecial ? _specialSets : _regularSets).TryAdd(string.Join('|', identities), identities);
            return true;
        }

        public (string[] Languages, string[]? Partial, string[] Subtitles) Result()
        {
            // Two regional variants are separate dubs only when some episode
            // carries both as separate tracks; otherwise they're one dub tagged
            // differently from one release to the next.
            var separateDubs = new HashSet<string>(StringComparer.Ordinal);
            foreach (var set in _regularSets.Values.Concat(_specialSets.Values))
            {
                for (var i = 0; i < set.Length; i++)
                {
                    for (var j = i + 1; j < set.Length; j++)
                    {
                        if (SubtagVariants(set[i], set[j])) separateDubs.Add(set[i] + "|" + set[j]);
                    }
                }
            }

            var counted = _regularSets.Count > 0 ? _regularSets.Values : _specialSets.Values;
            var partial = _union
                .Where(lang =>
                {
                    var identity = _identity(lang);
                    return !counted.All(set => Covers(set, identity, separateDubs));
                })
                .ToArray();
            return (_union.ToArray(), partial.Length > 0 ? partial : null, _subtitles.ToArray());
        }

        /// <summary>
        /// Whether an episode whose audio has the given (ordinal-sorted)
        /// <see cref="LanguageIdentities.Of"/> set carries <paramref name="identity"/>:
        /// the same identity, or the same base language unless both sides name
        /// different region/script subtags that <paramref name="separateDubs"/>
        /// (sorted "a|b" pairs) proves are different dubs. A bare "fre" says
        /// nothing about the region, so it matches "fr-FR" and "fr-CA"; "es-419"
        /// on every episode doesn't complete an "es-ES" track that shares
        /// episodes with it.
        /// </summary>
        private static bool Covers(string[] episodeIdentities, string identity, HashSet<string> separateDubs)
        {
            foreach (var other in episodeIdentities)
            {
                if (string.Equals(other, identity, StringComparison.Ordinal)) return true;
                if (!string.Equals(BaseOf(other), BaseOf(identity), StringComparison.Ordinal)) continue;
                if (!SubtagVariants(other, identity)) return true; // one side is bare

                var pair = string.CompareOrdinal(other, identity) < 0 ? other + "|" + identity : identity + "|" + other;
                if (!separateDubs.Contains(pair)) return true;
            }

            return false;
        }

        /// <summary>
        /// Two different identities of the same base language that both carry a
        /// region/script subtag ("es-419" and "es-es").
        /// </summary>
        private static bool SubtagVariants(string a, string b)
        {
            return a.IndexOf('-') > 0
                && b.IndexOf('-') > 0
                && !string.Equals(a, b, StringComparison.Ordinal)
                && string.Equals(BaseOf(a), BaseOf(b), StringComparison.Ordinal);
        }

        /// <summary>
        /// Base language of a <see cref="LanguageIdentities.Of"/> ("pt-br" → "pt").
        /// </summary>
        private static string BaseOf(string identity)
        {
            var dash = identity.IndexOf('-');
            return dash > 0 ? identity[..dash] : identity;
        }
    }
}
