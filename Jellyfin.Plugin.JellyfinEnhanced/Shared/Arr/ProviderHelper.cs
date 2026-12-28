using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    public static class ProviderHelper
    {
        /// <summary>The library's movie or series an event is about, or null when the library has none.</summary>
        public static Guid? FindTitle(ArrItem e, IReadOnlyDictionary<(string Provider, string Value), List<ProviderMatch>> matches, Func<Guid, bool> canOpen)
            => FindItem(GetProviders(e), matches, e.Type == "Series" ? BaseItemKind.Series : BaseItemKind.Movie, canOpen);

        /// <summary>The library's episode an event is about, or null when the library has none.</summary>
        public static Guid? FindEpisode(ArrItem e, IReadOnlyDictionary<(string Provider, string Value), List<ProviderMatch>> matches, Func<Guid, bool> canOpen)
            => FindItem(GetEpisodeProviders(e), matches, BaseItemKind.Episode, canOpen);

        /// <summary>
        /// Notes on an event every library item its title and its episode are, whether the caller can open them or not: a
        /// title can be in several libraries, known by another number in each.
        /// </summary>
        public static void FindCopies(ArrItem e, IReadOnlyDictionary<(string Provider, string Value), List<ProviderMatch>> matches)
        {
            var copies = Candidates(GetProviders(e), matches, e.Type == "Series" ? BaseItemKind.Series : BaseItemKind.Movie);
            // Shokofin's episodes have the number of their season: where that is known, they lead to the same show.
            var whole = copies.Where(copy => copy.Value.Kind != BaseItemKind.Episode).Select(copy => copy.Key).ToList();
            e.Copies = whole.Count > 0 ? whole : [.. copies.Keys];
            e.EpisodeCopies = [.. Candidates(GetEpisodeProviders(e), matches, BaseItemKind.Episode).Keys];
        }

        /// <summary>
        /// Of the items of the wanted kind: one the caller can open, then the one that carries most of the ids.
        /// </summary>
        private static Guid? FindItem(
            List<(string Provider, string Value)> providers,
            IReadOnlyDictionary<(string Provider, string Value), List<ProviderMatch>> matches,
            BaseItemKind wanted,
            Func<Guid, bool> canOpen)
        {
            var candidates = Candidates(providers, matches, wanted);
            if (candidates.Count == 0) return null;
            if (candidates.Count == 1) return candidates.Keys.First();
            return candidates
                .OrderByDescending(c => c.Value.Fit)
                .ThenByDescending(c => canOpen(c.Key))
                .ThenByDescending(c => c.Value.Ids)
                .First().Key;
        }

        /// <summary>The items that have one of the ids and can be what is wanted, each with how well it fits and how many ids it has.</summary>
        private static Dictionary<Guid, (int Fit, int Ids, BaseItemKind? Kind)> Candidates(
            List<(string Provider, string Value)> providers,
            IReadOnlyDictionary<(string Provider, string Value), List<ProviderMatch>> matches,
            BaseItemKind wanted)
        {
            var candidates = new Dictionary<Guid, (int Fit, int Ids, BaseItemKind? Kind)>();
            foreach (var key in providers)
            {
                if (!matches.TryGetValue(key, out var items)) continue;
                foreach (var item in items)
                {
                    var fit = Fit(key.Provider, item.Kind, wanted);
                    if (fit == 0) continue;
                    var known = candidates.GetValueOrDefault(item.ItemId);
                    candidates[item.ItemId] = (Math.Max(known.Fit, fit), known.Ids + 1, item.Kind);
                }
            }

            return candidates;
        }

        /// <summary>How well an item fits: 2 is the wanted kind, 1 possible, 0 another title.</summary>
        private static int Fit(string provider, BaseItemKind? kind, BaseItemKind wanted)
        {
            if (kind == wanted) return 2;
            // An item of unknown kind stays, so that its access is checked.
            if (kind == null) return 1;
            // Shoko's numbers name one title whatever its kind: Shokofin files an anime film as a movie, and
            // puts the series' number on its seasons and episodes too.
            if (!provider.StartsWith("Shoko ", StringComparison.Ordinal)) return 0;
            return wanted == BaseItemKind.Series && kind == BaseItemKind.Movie ? 2 : 1;
        }

        public static List<(string Provider, string Value)> GetProviders(ArrItem e) 
            => GetProviders(e, includeNormal: true, includeEpisode: false);

        public static List<(string Provider, string Value)> GetEpisodeProviders(ArrItem e) 
            => GetProviders(e, includeNormal: false, includeEpisode: true);

        public static List<(string Provider, string Value)> GetAllProviders(ArrItem e)
             => GetProviders(e, includeNormal: true, includeEpisode: true);

        /// <summary>
        /// Builds a provider list from the ARR item based on which ID groups should be included.
        /// </summary>
        /// <param name="e">ARR item containing provider IDs.</param>
        /// <param name="includeNormal">Include series/movie providers (Tvdb/Tmdb/Imdb).</param>
        /// <param name="includeEpisode">Include episode providers (episode Tvdb/Imdb, mapped to Tvdb/Imdb keys).</param>
        /// <returns>Ordered list of (Provider, Value) pairs.</returns>
        private static List<(string Provider, string Value)> GetProviders(ArrItem e, bool includeNormal, bool includeEpisode)
        {
            var providers = new List<(string, string)>();

            void Add(string p, string? v)
            {
                if (!string.IsNullOrWhiteSpace(v))
                    providers.Add((p, v));
            }

            // Sonarr sends 0 for an id it does not know.
            void AddNumber(string p, int? id)
            {
                if (id > 0) Add(p, id.Value.ToString(System.Globalization.CultureInfo.InvariantCulture));
            }

            if (includeNormal)
            {
                AddNumber("Tvdb", e.TvdbId);
                AddNumber("Tmdb", e.TmdbId);
                Add("Imdb", e.ImdbId);
                Add("Shoko Series", e.ShokoSeriesId?.ToString());
            }

            if (includeEpisode)
            {
                AddNumber("Tvdb", e.EpisodeTvdbId);
                Add("Imdb", e.EpisodeImdbId);
                Add("Shoko Episode", e.ShokoEpisodeId?.ToString());
            }

            return providers;
        }
    }
}
