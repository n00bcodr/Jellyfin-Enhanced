using System.Text.RegularExpressions;

namespace JE.Tests.Architecture;

/// <summary>
/// Every line of the plugin's log says which part of JE wrote it: "[TagCache] Saved 6 changed entries". A message that is
/// written in place begins with that area, or with the constant that holds it.
/// </summary>
public partial class LogAreaTests
{
    // A call on a logger, up to the text it begins with. A message made elsewhere has no text here and is not looked at.
    [GeneratedRegex(@"\b\w*[lL]og(?:ger)?\??\.(?:Log)?(?:Info|Information|Debug|Warning|Error)\(\s*(?:exception, |ex, )?(?:[^""\n;]*\?\s*)?\$?""(?<text>[^""\n]*)")]
    private static partial Regex Call();

    [GeneratedRegex(@"^(?:\[[^\]]+\]|\{Tag\}|\{_logTag\}) ")]
    private static partial Regex Area();

    [Fact]
    public void ALogLineSaysWhichPartWroteIt()
    {
        var calls = SourceFolders.RawSources
            .Where(source => source.Path != "Logger.cs")
            .SelectMany(source => Call().Matches(source.Text).Select(match => (Text: match.Groups["text"].Value,
                Place: $"{source.Path}:{source.Text.AsSpan(0, match.Index).Count('\n') + 1}")))
            .ToList();

        Assert.True(calls.Count > 900, $"Only {calls.Count} calls were found: the pattern no longer fits the code.");
        var bare = calls.Where(call => !Area().IsMatch(call.Text)).Select(call => $"{call.Place} {call.Text}").ToList();
        Assert.True(bare.Count == 0, "Begin these with the area that writes them, such as \"[TagCache] \":\n" + string.Join("\n", bare));
    }
}
