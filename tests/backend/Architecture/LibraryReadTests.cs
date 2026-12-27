using System.Text.RegularExpressions;

namespace JE.Tests.Architecture;

/// <summary>
/// A query for a library's titles with Jellyfin's default options is one joined read of every image, provider id, locked
/// field and watch state of each: a million rows for a library of ten thousand films. A read of the library names what it
/// needs (<c>LibraryReads.StoredColumns</c> or <c>WithProviderIds</c>, and pages through <c>LibraryReads.ReadInPages</c>), and
/// a collection's members are asked for with <c>LibraryReads.MemberIds</c>. A person's state of a title is saved in one place.
/// </summary>
public partial class LibraryReadTests
{
    /// <summary>Reads that may ask for everything, with the reason.</summary>
    private static readonly Dictionary<string, string> Allowed = new(StringComparer.Ordinal)
    {
        ["Shared/Library/LibraryItemLookup.cs"] = "one title, by its TMDB id, for callers that show or guard it",
        ["Features/MediaTags/Services/Status/StatusTagsEpisodeLookup.cs"] = "runs the query it is given; the ones that give it name their options",
        ["Shared/Library/LibraryReads.cs"] = "MemberIds falls back to Jellyfin for a link that has no id",
    };

    [GeneratedRegex(@"\bGet(?:ItemList|ItemsResult)\(")]
    private static partial Regex Read();

    [GeneratedRegex(@"\bnew DtoOptions\(\s*(?:true\s*)?\)|\bnew DtoOptions\(false\)(?!\s*\{[^}]*\bEnableImages = false\b)")]
    private static partial Regex Everything();

    [Fact]
    public void NoReadOfTheLibraryAsksForEverything()
    {
        List<string> found = [];
        foreach (var file in Directory.EnumerateFiles(Arch.PluginSource, "*.cs", SearchOption.AllDirectories))
        {
            var name = Path.GetRelativePath(Arch.PluginSource, file).Replace('\\', '/');
            if (name.StartsWith("obj/", StringComparison.Ordinal) || name.StartsWith("bin/", StringComparison.Ordinal) || Allowed.ContainsKey(name)) continue;
            var source = Comments().Replace(File.ReadAllText(file), string.Empty);
            var reads = Read().Matches(source);
            foreach (Match read in reads)
            {
                // A query built by the statements before the call names its options there.
                var query = Argument(source, read.Index + read.Length);
                if (!(query.Contains("new", StringComparison.Ordinal) ? query : source).Contains("DtoOptions", StringComparison.Ordinal)) found.Add($"{name}: {Line(source, read.Index)}");
            }

            if (reads.Count > 0) found.AddRange(Everything().Matches(source).Select(options => $"{name}: {Line(source, options.Index)}"));
            foreach (Match members in Regex.Matches(source, @"\.GetLinkedChildren\(\)")) found.Add($"{name}: {Line(source, members.Index)}");
        }

        Assert.True(found.Count == 0, "These read titles with everything Jellyfin knows of each. Say what they need (Shared/Library/LibraryReads.cs):\n" + string.Join("\n", found));
    }

    // Jellyfin writes the whole state at each save. Who does it alone takes "watched" back when the film ends in that moment.
    [Fact]
    public void AStateOfAPersonIsSavedByNobodyButSavedMarks()
    {
        var found = Directory.EnumerateFiles(Arch.PluginSource, "*.cs", SearchOption.AllDirectories)
            .Select(file => Path.GetRelativePath(Arch.PluginSource, file).Replace('\\', '/'))
            .Where(name => !name.StartsWith("obj/", StringComparison.Ordinal) && !name.StartsWith("bin/", StringComparison.Ordinal))
            .Where(name => Comments().Replace(File.ReadAllText(Path.Combine(Arch.PluginSource, name)), string.Empty).Contains(".SaveUserData(", StringComparison.Ordinal));
        Assert.Equal(["Shared/Library/SavedMarks.cs"], found);
    }

    [GeneratedRegex(@"(?<=^|\s)//[^\n]*", RegexOptions.Multiline)]
    private static partial Regex Comments();

    /// <summary>The text up to the bracket that closes the call.</summary>
    private static string Argument(string source, int from)
    {
        var depth = 1;
        for (var at = from; at < source.Length; at++)
        {
            if (source[at] == '(') depth++;
            if (source[at] == ')' && --depth == 0) return source[from..at];
        }

        return source[from..];
    }

    private static string Line(string source, int at)
    {
        var from = source.LastIndexOf('\n', at) + 1;
        var to = source.IndexOf('\n', at);
        return source[from..(to < 0 ? source.Length : to)].Trim();
    }
}
