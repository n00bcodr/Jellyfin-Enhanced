using System.Collections;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services
{
    /// <summary>
    /// jellyfin-web declares its fonts for Chinese, Japanese and Korean in about 1,100 rules. That is a megabyte which every
    /// browser loads and reads before the first page is drawn, also where no such letter is ever shown. This makes a second sheet
    /// without them. An empty font stands in for them, which a browser asks for in the moment it draws such a letter; then a script in the
    /// page (<see cref="WebFontScript"/>) brings the sheet as Jellyfin made it.
    ///
    /// Jellyfin's own stays at its address for everybody. Only that script asks for this one, at the same address with <see cref="Query"/>:
    /// a page without JE never has a sheet that nobody completes.
    ///
    /// The page's own list of fonts has two stand-ins. <see cref="StandIn"/> is for letters of these languages alone. The fonts claim arrows, stars, emoji
    /// and Arabic letters as well, which are on pages without a word of Chinese, and all the rules would come for one of them. For the signs that the fonts
    /// really have there is <see cref="SignsFamily"/>: the script brings a third, small sheet for it (<see cref="SignsQuery"/>) with one rule for each of them. The
    /// browser then loads the one font with that sign, and it looks as it does without JE. What none of the fonts has comes from the system, as without JE.
    /// The rules of the signs are not in the first sheet: while Noto Sans is on its way a browser goes through all of them for each size of text.
    /// Each of the five fonts has another stand-in under its own name, for all letters: a theme or a person can name one of them.
    /// </summary>
    internal sealed partial class WebFontSheet
    {
        internal const string Query = "?je-slim", SignsQuery = "?je-signs";

        /// <summary>
        /// Used at once and asked about behind the page, as the web client's other files (<see cref="WebFiles"/>). Not for a cache on the way,
        /// which may leave out the query and hand it out for Jellyfin's own.
        /// </summary>
        internal const string CacheControl = "private, max-age=0, " + WebFiles.UseThenAsk;

        private const string StandIn = "Noto Sans Asian", SignsFamily = "JE Signs";

        private const int BigFile = 256 * 1024;

        /// <summary>A sheet with fewer of them is not the one meant.</summary>
        private const int FewRules = 200;

        private const int LastLetter = 0x10FFFF;

        /// <summary>
        /// So many letters between two covered ones are covered as well: the list is a twentieth as long, and a letter too many only loads the sheet.
        /// </summary>
        private const int Bridge = 64;

        /// <summary>Not letters of these languages, whatever their fonts claim: everything in front of them but the Korean Jamo, how the sign before is drawn (U+FE0F), the sign for a broken letter (U+FFFD), and emoji.</summary>
        private const string OtherLetters = "U+0-10FF,U+1200-2E7F,U+FE00-FE0F,U+FFFD,U+1F000-1F1FF,U+1F300-1FAFF";

        /// <summary>
        /// Of those, what the Asian fonts have and Noto Sans has not, → ★ ✓ ⚠ ① for example (read from the font files of jellyfin-web 12.4). They claim
        /// twice as many: ✕ ⋮ ⭐ and every emoji are in none. What Noto Sans has must not be in it: while that is on its way, Chromium and WebKit
        /// ask the next font that covers the letter.
        /// </summary>
        private const string Signs = "U+251,U+261,U+2C7,U+2C9-2CB,U+2D9,U+2EA-2EB,U+300-301,U+304,U+307,U+30C,U+2003,U+2010-2012,U+2015-2016,U+2021,U+2025,U+2027,U+2030,U+2035,U+203B-203C,U+2042,U+2047-2049,U+2051,U+2074,U+20DD-20DE,U+2100-210F,U+2121,U+2126-212E,U+2135,U+213B,U+2160-2199,U+21B8-21B9,U+21C4-21C6,U+21CB-21CC,U+21D0,U+21D2,U+21D4,U+21E6-220B,U+220F-2211,U+2213-2215,U+221A-2220,U+2223-2237,U+223D-224C,U+2260-226F,U+2272-2277,U+2282-22A0,U+22A5,U+22BF,U+22DA-22DB,U+22EF,U+2305-2307,U+2312,U+2318,U+2329-232A,U+23B0-23DB,U+2423,U+2460-25AB,U+25B1-25B3,U+25B6-25B7,U+25BC-25BD,U+25C0-25C1,U+25C6-25C7,U+25C9-25CB,U+25CF-25D3,U+25E2-25E6,U+25EF,U+2600-2603,U+2605-2606,U+2609,U+260E-260F,U+2616-2617,U+261C-261F,U+262F,U+2640-2642,U+2660-267D,U+26A0,U+26BD-26BE,U+2702,U+2713,U+271A,U+273D,U+273F-2740,U+2756,U+2776-2793,U+27A1,U+2934-2935,U+29BF-29FB,U+2B05-2B1A,U+2B95,U+2E3A-2E3B,U+1F100-1F1AC";

        /// <summary>
        /// A valid font without a letter (fontTools: a FontBuilder with one triangle as .notdef). Browsers report an invalid one in the console.
        /// The name in front, which no computer has a font for, keeps WebKit from loading it early: a font in the sheet itself is loaded with the first text when it stands first.
        /// </summary>
        private const string EmptyFont = "local(\"JE has none\"),url(data:font/woff2;base64,d09GMgABAAAAAADAAAoAAAAAAfgAAAB3AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAALAoUMgE2AiQDBAsEAAQgBQYHIBthAfgfBe7WzXK2zRfhJMfT9/fs7N1X2oc/UxhZANRMgVBA8WsEHk9rnST1ZQw24DiHSDWk5QwAgQsqVfJxscRL+PYEg+JUwWl5YAzszd4CCBgExQIskOaOAEF4/7ebf+qAn/H6RVADggMERAAAEQRRAQMAAK4KAAAA)";

        // Looked up once: a jellyfin-web that is updated under a running server has a file of another name, which no page asks this for.
        private readonly Lazy<string?> _bigSheet = new(() => BigSheet(JellyfinEnhanced.Instance?.WebPath));
        private volatile bool _built = true;

        /// <summary>The sheet's file name; null when there is none that is built as expected.</summary>
        internal string? Name => _built ? _bigSheet.Value : null;

        internal bool IsAsked(HttpRequest request) => request.QueryString.Value is Query or SignsQuery && request.Path.Value is { } path && Name is { } name && path.EndsWith("/web/" + name, StringComparison.OrdinalIgnoreCase);

        /// <summary>The sheet without those rules; null when another plugin has made something else of it: then it stays as it is, from now on.</summary>
        internal string? Slim(string css)
        {
            var sheets = WithoutThem(css);
            _built = sheets != null;
            return sheets?.Slim;
        }

        /// <summary>The rules of the signs alone; null as above.</summary>
        internal static string? SignsOf(string css) => WithoutThem(css)?.Signs;

        private static string? BigSheet(string? webPath)
        {
            try
            {
                if (string.IsNullOrEmpty(webPath) || !Directory.Exists(webPath)) return null;
                return new DirectoryInfo(webPath).EnumerateFiles("*.css").FirstOrDefault(file => file.Length is > BigFile and <= ScriptInjectionStartupFilter.MaxCaptureBytes
                    && HashedName().IsMatch(file.Name) && WithoutThem(File.ReadAllText(file.FullName)) != null)?.Name;
            }
            catch (Exception)
            {
                // Whatever it is: every page asks for the name, and goes out without one.
                return null;
            }
        }

        private static (string Slim, string Signs)? WithoutThem(string css)
        {
            var asian = new BitArray(LastLetter + 1);
            var families = new SortedSet<string>(StringComparer.Ordinal);
            // The signs that no rule has yet, by how bold it is. The rules are in the order in which the page asks the fonts, and the first one with a sign keeps it.
            var free = new Dictionary<string, HashSet<int>>(StringComparer.Ordinal);
            StringBuilder rest = new(), signs = new();
            int at = 0, rules = 0;
            foreach (Match rule in FontRule().Matches(css))
            {
                if (Letters(UnicodeRange().Match(rule.Value).Groups[1].Value) is not { } letters) return null;
                foreach (var letter in letters) asian[letter] = true;
                var weight = Weight().Match(rule.Value).Value;
                if (!free.TryGetValue(weight, out var left)) free.Add(weight, left = [.. Letters(Signs)!]);
                letters.RemoveAll(letter => !left.Remove(letter));
                if (letters.Count > 0) signs.Append($"@font-face{{font-family:{SignsFamily};font-display:swap;{weight};src:{Address().Match(rule.Value).Value};unicode-range:{string.Join(',', letters.Select(letter => $"U+{letter:X}"))}}}");
                families.Add(rule.Groups["family"].Value);
                rest.Append(css, at, rule.Index - at);
                at = rule.Index + rule.Length;
                rules++;
            }

            var slim = PagesFonts().Replace(rest.Append(css, at, css.Length - at).ToString(), $"Noto Sans,{SignsFamily},{StandIn}");
            if (rules < FewRules || !slim.Contains(StandIn, StringComparison.Ordinal)) return null;
            var others = new BitArray(LastLetter + 1);
            foreach (var letter in Letters(OtherLetters)!) others[letter] = true;
            var standIns = families.Select(family => $"@font-face{{font-family:{family};src:{EmptyFont}}}");
            // At an address of its own: for Chromium all fonts at one address are there with the first of them, and Jellyfin's sheet would come for a sign.
            var empty = EmptyFont.Replace("font/woff2;", "font/woff2;for=signs;", StringComparison.Ordinal);
            return (slim + $"@font-face{{font-family:{StandIn};src:{EmptyFont};unicode-range:{Without(asian, others)}}}" + string.Concat(standIns) + $"@font-face{{font-family:{SignsFamily};src:{empty};unicode-range:{Signs}}}", signs.ToString());
        }

        /// <summary>The letters of a unicode-range, U+26, U+0-7F or U+4??; null when it is none.</summary>
        private static List<int>? Letters(string ranges)
        {
            var letters = new List<int>();
            foreach (var range in ranges.Split(',', StringSplitOptions.TrimEntries))
            {
                if (!range.StartsWith("U+", StringComparison.OrdinalIgnoreCase)) return null;
                var ends = range[2..].Split('-');
                if (ends.Length > 2 || !Code(ends[0].Replace('?', '0'), out var from) || !Code(ends[^1].Replace('?', 'F'), out var to) || from > to || to > LastLetter) return null;
                letters.AddRange(Enumerable.Range(from, to - from + 1));
            }

            return letters;
            static bool Code(string hex, out int code) => int.TryParse(hex, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out code) && code >= 0;
        }

        /// <summary>The first letters without the second ones, as a unicode-range.</summary>
        private static string Without(BitArray letters, BitArray others)
        {
            var ranges = new List<string>();
            int from = -1, to = -1;
            for (var letter = 0; letter <= LastLetter; letter++)
            {
                if (from >= 0 && (others[letter] || letter - to > Bridge + 1)) End();
                if (!letters[letter] || others[letter]) continue;
                if (from < 0) from = letter;
                to = letter;
            }

            if (from >= 0) End();
            return string.Join(',', ranges);

            void End()
            {
                ranges.Add(string.Create(CultureInfo.InvariantCulture, $"U+{from:X}-{to:X}"));
                from = -1;
            }
        }

        [GeneratedRegex(@"@font-face\s*\{[^{}]*?font-family:\s*[""']?(?<family>Noto Sans (?:HK|JP|KR|SC|TC))[""']?\s*[;}][^{}]*\}")]
        private static partial Regex FontRule();

        [GeneratedRegex(@"unicode-range:([^;}]*)")]
        private static partial Regex UnicodeRange();

        [GeneratedRegex(@"font-weight:[^;}]*")]
        private static partial Regex Weight();

        /// <summary>Not the names in front of it that a computer may have the font by: Chromium on Linux asks the system for each name of all rules of a family.</summary>
        [GeneratedRegex(@"url\([^)]*\)\s*format\([""']woff2[""']\)")]
        private static partial Regex Address();

        /// <summary>Noto Sans and behind it the others, in any order.</summary>
        [GeneratedRegex(@"[""']?Noto Sans[""']?(?:\s*,\s*[""']?Noto Sans (?:HK|JP|KR|SC|TC)[""']?)+")]
        private static partial Regex PagesFonts();

        [GeneratedRegex(@"^\d+\.[0-9a-f]{16,40}\.css\z")]
        private static partial Regex HashedName();
    }
}
