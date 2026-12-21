using System.Runtime.CompilerServices;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace JE.Tests;

// The configuration page's load-and-save test (tests/frontend/features/features-admin-config-round-trip.test.mjs) starts
// from this dump of every setting's default. Run with JE_UPDATE_FIXTURES=1 to rewrite it after changing a setting.
public class ConfigurationDefaultsFixtureTests
{
    [Fact]
    public void DefaultsFixtureMatchesPluginConfiguration()
    {
        var path = Path.GetFullPath(Path.Combine(Folder(), "..", "..", "frontend", "fixtures", "plugin-configuration.json"));
        var options = new JsonSerializerOptions { WriteIndented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
        options.Converters.Add(new JsonStringEnumConverter());
        var current = JsonSerializer.Serialize(new PluginConfiguration(), options).ReplaceLineEndings("\n") + "\n";
        if (Environment.GetEnvironmentVariable("JE_UPDATE_FIXTURES") == "1")
        {
            File.WriteAllText(path, current);
        }

        Assert.Equal(current, File.ReadAllText(path).ReplaceLineEndings("\n"));
    }

    private static string Folder([CallerFilePath] string file = "") => Path.GetDirectoryName(file)!;
}
