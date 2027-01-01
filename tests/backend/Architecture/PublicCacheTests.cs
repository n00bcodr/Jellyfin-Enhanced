using System.Text.RegularExpressions;

namespace JE.Tests.Architecture;

/// <summary>
/// "public" lets a cache between Jellyfin and its users (a reverse proxy, Cloudflare) hand one person's answer to another,
/// signed in or not. Only what is the same for everybody may say it; everything else is "private" or "no-store".
/// </summary>
public class PublicCacheTests
{
    /// <summary>How many answers of a file say "public", and what they are.</summary>
    private static readonly Dictionary<string, (int Count, string What)> Allowed = new(StringComparer.Ordinal)
    {
        ["Features/Chrome/JeChromeController.cs"] = (1, "the server's branding pictures"),
        ["Features/MediaTags/JeMediaTagsController.cs"] = (1, "logos of studios and networks"),
        ["Features/MediaTags/JeMediaTagsController.TagImages.cs"] = (1, "the administrator's pictures for the quality tags and awards"),
        ["Features/Platform/JePlatformController.Assets.cs"] = (3, "JE's own scripts, styles and icons"),
    };

    [Fact]
    public void OnlyWhatIsTheSameForEverybodyMayBeKeptByASharedCache()
    {
        var found = Directory.EnumerateFiles(Arch.PluginSource, "*.cs", SearchOption.AllDirectories)
            .Select(file => (Name: Path.GetRelativePath(Arch.PluginSource, file).Replace('\\', '/'), file))
            .Where(source => !source.Name.StartsWith("obj/", StringComparison.Ordinal) && !source.Name.StartsWith("bin/", StringComparison.Ordinal))
            .Select(source => (source.Name, Count: Regex.Matches(File.ReadAllText(source.file), "\"public\\s*,\\s*(?:max-age|s-maxage|immutable)").Count))
            .Where(source => source.Count > 0)
            .Select(source => $"{source.Name}: {source.Count}").Order(StringComparer.Ordinal);

        Assert.Equal(Allowed.Select(entry => $"{entry.Key}: {entry.Value.Count}").Order(StringComparer.Ordinal), found);
    }
}
