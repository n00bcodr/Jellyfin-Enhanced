using System.Collections.Concurrent;
using MediaBrowser.Model.Globalization;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>The canonical identity of each stream language code, so differently tagged files count as the same dub.</summary>
    internal sealed class LanguageIdentities
    {
        private readonly ILocalizationManager _localization;

        // Memo for Of: a library uses a few dozen distinct codes,
        // and the culture lookup behind it is a linear scan.
        private readonly ConcurrentDictionary<string, string> _identities = new(StringComparer.Ordinal);

        public LanguageIdentities(ILocalizationManager localization) => _localization = localization;

        /// <summary>
        /// Canonical identity of a stream language code, for deciding whether two
        /// episodes carry "the same" dub. Files are tagged inconsistently — ISO
        /// 639-2 from Jellyfin's probe ("eng", "ger"/"deu") next to Matroska
        /// BCP-47 ("en", "de-DE") — so the base is mapped through Jellyfin's
        /// culture table to its two-letter code and any subtag is kept, lower-cased
        /// ("fre" → "fr", "fr-FR" → "fr-fr"). Unknown codes, and ones such as "zxx"
        /// with no two-letter form, stay as their lower-cased selves so they still
        /// compare consistently with themselves.
        /// </summary>
        public string Of(string code)
        {
            return _identities.GetOrAdd(code, static (raw, localization) =>
            {
                var lowered = raw.ToLowerInvariant();
                var dash = lowered.IndexOf('-');
                var baseCode = dash > 0 ? lowered[..dash] : lowered;
                var subtag = dash > 0 ? lowered[dash..] : string.Empty;
                try
                {
                    var twoLetter = localization.FindLanguageInfo(baseCode)?.TwoLetterISOLanguageName;
                    if (!string.IsNullOrEmpty(twoLetter))
                    {
                        // A few culture rows carry a region of their own ("pob" → "pt-br").
                        twoLetter = twoLetter.ToLowerInvariant();
                        return twoLetter.Contains('-', StringComparison.Ordinal) ? twoLetter : twoLetter + subtag;
                    }
                }
                catch
                {
                    // A lookup failure only costs canonicalization for this code.
                }

                return lowered;
            }, _localization);
        }
    }
}
