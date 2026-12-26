using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Platform;

// What somebody has who opens JE for the first time on a new server: the documents the bootstrap stores and answers.
// The list shows a changed start value in the diff of the change that causes it, whichever code decides it. So do
// plugin-configuration.json (a new server) and new-user-in-browser.json (what the browser makes of it).
// Run with JE_UPDATE_FIXTURES=1 to rewrite it.
[Collection("Plugin singleton")]
public class NewUserFixtureTests
{
    [Fact]
    public void ANewUserStartsWithTheListedValues()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.UpdateConfiguration(new Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration());
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), f.Core.Paths.Object, f.Core.Logger);
        var platform = ApiAssetTests.Controller(f.Core, maintenance, f.Core.Manager);
        platform.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), false);
        var answer = JsonNode.Parse(JsonSerializer.Serialize(Assert.IsType<JsonResult>(platform.GetBootstrap()).Value))!["UserSettings"]!.AsObject();
        foreach (var (name, document) in answer) Assert.True(document != null, $"{name} could not be read");
        // Names a state of the file, not a value somebody starts with.
        answer.Remove("SettingsRevision");
        answer["BookmarkSnapshot"]?.AsObject().Remove("Revision");

        var path = Path.Combine(Architecture.Arch.RepoRoot, "tests", "frontend", "fixtures", "new-user.json");
        var current = answer.ToJsonString(new JsonSerializerOptions { WriteIndented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }).ReplaceLineEndings("\n") + "\n";
        if (Environment.GetEnvironmentVariable("JE_UPDATE_FIXTURES") == "1") File.WriteAllText(path, current);

        var listed = File.ReadAllText(path).ReplaceLineEndings("\n");
        Assert.True(current == listed, "A new user starts with something else than the list says. If that is meant, run this test with JE_UPDATE_FIXTURES=1 and "
            + "commit the list; the maintainer says yes to every changed line.\nin the list: " + Only(listed, current) + "\nnow: " + Only(current, listed));
    }

    private static string Only(string a, string b) => string.Join(" ", a.Split('\n').Except(b.Split('\n')).Select(line => line.Trim()));
}
