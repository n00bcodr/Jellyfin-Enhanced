using System.Text.RegularExpressions;

namespace JE.Tests.Architecture;

/// <summary>
/// "$" at the end of a pattern also matches before a line break, so a check of a whole text lets "name\n" through: into
/// the log as a second line, into a file name, a style sheet or a key. A pattern for a whole text ends with "\z".
/// </summary>
public class WholeTextPatternTests
{
    // A string that begins with ^ and ends with $: "^…$" or @"^…$".
    private static readonly Regex Whole = new("@?\"\\^(?:[^\"\\n]|\"\")*(?<!\\\\)\\$\"");

    [Fact]
    public void APatternForAWholeTextEndsWhereTheTextEnds()
    {
        List<string> found = [];
        foreach (var file in Directory.EnumerateFiles(Arch.PluginSource, "*.cs", SearchOption.AllDirectories))
        {
            var name = Path.GetRelativePath(Arch.PluginSource, file).Replace('\\', '/');
            if (name.StartsWith("obj/", StringComparison.Ordinal) || name.StartsWith("bin/", StringComparison.Ordinal)) continue;
            found.AddRange(File.ReadLines(file).SelectMany((line, at) => Whole.Matches(line).Select(match => $"{name}:{at + 1} {match.Value}")));
        }

        Assert.True(found.Count == 0, "End these with \\z in the place of $:\n" + string.Join("\n", found));
    }
}
