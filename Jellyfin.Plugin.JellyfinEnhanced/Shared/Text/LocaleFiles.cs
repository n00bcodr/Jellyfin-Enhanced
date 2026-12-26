using System;
using System.Collections.Generic;
using System.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Text;

/// <summary>
/// Which of the plugin's language files (js/locales) speaks a culture's language: the client's rule
/// (features/shared/translations.ts filesFor), so words drawn into a poster are those of the page around it.
/// </summary>
internal static class LocaleFiles
{
    /// <summary>The names of the files to look for, nearest first; English is for the caller to fall back to.</summary>
    internal static IReadOnlyList<string> For(string culture)
    {
        var parts = culture.Split('-');
        return parts[0].ToLowerInvariant() switch
        {
            // Bokmål and Nynorsk share the one Norwegian file.
            "nb" or "nn" => ["no"],
            // Chinese goes by its script: Taiwan and Macau write as Hong Kong does.
            "zh" => parts.Skip(1).Any(part => part.ToUpperInvariant() is "HANT" or "TW" or "HK" or "MO") ? ["zh-HK", "zh-CN"] : ["zh-CN", "zh-HK"],
            _ => parts.Length > 1 ? [culture, parts[0]] : [culture],
        };
    }

    /// <summary>What a variant's token says of the words in it: the culture, with the file where that has another name.</summary>
    internal static string Token(string culture)
        => For(culture)[0] is var file && file != culture ? culture + " " + file : culture;
}
