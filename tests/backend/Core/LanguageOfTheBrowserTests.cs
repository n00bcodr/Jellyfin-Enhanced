using System.Text.RegularExpressions;
using JE.Tests.Architecture;

namespace JE.Tests;

/// <summary>
/// Jellyfin runs every request in the language of the browser: another decimal sign, another calendar, other capitals.
/// Nothing that is stored, sent or compared may depend on it.
/// </summary>
public class LanguageOfTheBrowserTests
{
    [Theory]
    [InlineData("th")]
    [InlineData("fa")]
    [InlineData("ar-SA")]
    public void TheLogKeepsItsFileAndItsDates(string language)
    {
        using var f = new CoreFixture();
        f.Logger.Info("before");
        using (new InCulture(language)) f.Logger.Info("after");
        // Two files only when the test ran over midnight.
        var files = Directory.GetFiles(f.Root, "*.log");
        Assert.All(files, file => Assert.Matches(@"_20\d\d-\d\d-\d\d\.log$", file));
        var lines = files.Order().SelectMany(File.ReadAllLines).ToArray();
        Assert.Equal(2, lines.Length);
        Assert.All(lines, line => Assert.StartsWith("[20", line));
    }

    // A date in a form of its own, a number with a decimal sign, small and capital letters. The forms "o", "u", "R" and a
    // Guid's are the same everywhere; ToLower() in a database query (a lambda's `id.`) is the database's.
    [Fact]
    public void NoSourceWritesADateReadsANumberOrFoldsLettersInTheLanguageOfTheRequest()
    {
        var suspect = new Regex(@"\.ToString\(""[^""]*(yy|MM|dd|HH)[^""]*""\)|\{[^{}""]*:[^{}""]*(yy|MM)[^{}""]*\}|\b(double|float|decimal)\.(Try)?Parse\((?!.*[cC]ulture)|(?<!\bid\.ProviderId)\.To(Lower|Upper)\(\)");
        var found = FileSizeTests.SourceFiles()
            .SelectMany(file => File.ReadLines(Path.Combine(Arch.PluginSource, file.Path)).Select((line, at) => (Line: line.Trim(), At: $"{file.Path}:{at + 1}")))
            .Where(source => !source.Line.StartsWith("//", StringComparison.Ordinal) && suspect.IsMatch(source.Line) && !source.Line.Contains("_logger.", StringComparison.Ordinal))
            .Select(source => source.At + ": " + source.Line);
        Assert.Empty(found);
    }
}
