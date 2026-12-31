using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Xunit.Abstractions;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace JE.Tests.Features.MediaTags;

/// <summary>Real HTTP model binding and body limits at the supported item-look list boundary.</summary>
[Collection("Plugin singleton")]
public class ApiItemLookMutationTests(ITestOutputHelper output)
{
    private sealed class Authentication(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.ContainsKey("X-Test-Admin")) return Task.FromResult(AuthenticateResult.NoResult());
            var principal = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "Administrator")], Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
    }

    // Kestrel, so requests meet its real body limits and the page in Node reaches it over HTTP.
    private static readonly SharedApiHost Host = new(
        (services, _) => services.AddAuthentication("test").AddScheme<AuthenticationSchemeOptions, Authentication>("test", _ => { }),
        kestrel: true,
        map: app => app.MapGet("/test/configuration", () => Results.Json(Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance!.Configuration, Jellyfin.Extensions.Json.JsonDefaults.Options)));

    private static TagLookItemOverride Largest(int index)
    {
        static List<TagLayoutGroupSlot> Slots() => TagLayoutRules.DefaultGroupOrder.Select(g => new TagLayoutGroupSlot { Group = g, Slot = "caption" }).ToList();
        static TagGroupCaps Caps() => new() { Quality = 10, Genre = 10, Language = 10, Rating = 10, AgeRating = 10, Status = 10, Awards = 10, Logos = 10, Custom = 10 };
        static TagShapeLook Shape() => new() { Layout = "caption", Density = "compact", TagScale = "largest", TagGap = "default", Slots = Slots(), Caps = Caps() };
        return new TagLookItemOverride
        {
            ItemId = index.ToString("x32"), Layout = "caption", Density = "compact", ColourPreset = new string('a', 64),
            Slots = Slots(), Caps = Caps(), TagScale = "largest", TagGap = "default", EdgeSpacing = "default", Scope = "item", LockedAt = long.MaxValue - index,
            Shapes = new() { Landscape = Shape(), List = Shape() },
        };
    }

    private static TagLookItemOverride Small(int index) => new() { ItemId = index.ToString("x32"), Layout = "caption", Density = "compact", LockedAt = 1000 - index };

    [Theory]
    [InlineData("POST", "admin/configuration", 8 * 1024 * 1024)]
    [InlineData("POST", "admin/media-tags/preview", 8 * 1024 * 1024)]
    [InlineData("POST", "user-settings/00000000000000000000000000000001/media-tags/preview", 64 * 1024)]
    [InlineData("POST", "user-settings/00000000000000000000000000000001/media-tags/presets", 64 * 1024)]
    public async Task ABodyOverTheRoutesLimitIsAnsweredAsTooLarge(string verb, string path, int limit)
    {
        using var fixture = new ApiPluginFixture();
        using var server = Host.Open(type => ApiAssetTests.Controller(type, fixture.Core));
        using var client = server.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Admin", "1");
        // The server answers without reading a body this long, so the client must ask before it sends one.
        client.DefaultRequestHeaders.ExpectContinue = true;
        using var request = new HttpRequestMessage(new HttpMethod(verb), "/JellyfinEnhanced/" + path)
        {
            Content = new StringContent("{\"x\":\"" + new string('a', limit) + "\"}", Encoding.UTF8, "application/json"),
        };
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        Assert.Equal("too-large", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
    }

    [Fact]
    public async Task FiveHundredLargestLooksCanBeEditedRemovedUndoneExportedAndImportedOverHttp()
    {
        using var fixture = new ApiPluginFixture();
        // A full list: editing one entry needs the two largest looks it touches, the other 498 only count.
        fixture.Plugin.Configuration.TagLookItemOverrides = Enumerable.Range(1, 500).Select(i => i <= 2 ? Largest(i) : Small(i)).ToList();
        // Exercise the merged genre label catalog together with the largest item list.
        var labels = new JsonObject();
        var groups = new JsonObject();
        foreach (var group in TagStyleKeys.Groups)
        {
            JsonObject Colours() => TagStyleKeys.FieldApplies(group, "background")
                ? new() { ["background"] = "rgba(255, 255, 255, 0.502)", ["border"] = "rgba(255, 255, 255, 0.502)", ["text"] = "rgba(255, 255, 255, 0.502)" }
                : new() { ["border"] = "rgba(255, 255, 255, 0.502)" };
            groups[group] = Colours();
            foreach (var (key, _) in TagStyleCatalog.Labels(group)) labels[group + ":" + key] = Colours();
        }
        var styles = new JsonObject { ["v"] = 2, ["preset"] = "default", ["groups"] = groups, ["labels"] = labels }.ToJsonString();
        Assert.True(TagStyleSet.TryValidate(styles, null, out var set, out var error), error);
        fixture.Plugin.Configuration.TagStyleOverrides = set.Serialize();
        output.WriteLine($"merged fixed-label style characters: {set.Serialize().Length}; labels: {set.Labels.Count}");
        using var server = Host.Open(type => ApiAssetTests.Controller(type, fixture.Core));
        using var client = server.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Admin", "1");
        async Task<JsonElement> Patch(object changes)
        {
            var json = JsonSerializer.Serialize(new { Changes = new { TagLookItemOverrides = changes } });
            output.WriteLine($"mutation bytes: {Encoding.UTF8.GetByteCount(json)}");
            using var response = await client.PostAsync("/JellyfinEnhanced/admin/configuration", new StringContent(json, Encoding.UTF8, "application/json"));
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<JsonElement>()).Clone();
        }
        var before = fixture.Plugin.Configuration.TagLookItemOverrides![0];
        var edit = Largest(1); edit.TagScale = "smaller";
        await Patch(new { Set = new[] { edit }, Remove = Array.Empty<string>(), Expected = new Dictionary<string, object?> { [before.ItemId] = before } });
        Assert.Equal(500, fixture.Plugin.Configuration.TagLookItemOverrides!.Count);
        Assert.Equal("smaller", fixture.Plugin.Configuration.TagLookItemOverrides!.Single(e => e.ItemId == edit.ItemId).TagScale);
        var saved = fixture.Plugin.Configuration.TagLookItemOverrides!.Single(e => e.ItemId == edit.ItemId);
        // An unrelated concurrent edit is kept; a conflicting target refuses the whole mutation.
        var other = fixture.Plugin.Configuration.TagLookItemOverrides![1]; other.TagGap = "roomy";
        using (var conflict = await client.PostAsync("/JellyfinEnhanced/admin/configuration", JsonContent.Create(new { Changes = new { TagLookItemOverrides = new { Set = new[] { edit }, Remove = new[] { other.ItemId }, Expected = new Dictionary<string, object?> { [edit.ItemId] = before, [other.ItemId] = null } } } }, options: new JsonSerializerOptions())))
            Assert.True(conflict.StatusCode == HttpStatusCode.Conflict, await conflict.Content.ReadAsStringAsync());
        await Patch(new { Set = Array.Empty<TagLookItemOverride>(), Remove = new[] { edit.ItemId }, Expected = new Dictionary<string, object?> { [edit.ItemId] = saved } });
        Assert.Equal(499, fixture.Plugin.Configuration.TagLookItemOverrides!.Count);
        Assert.Equal("roomy", fixture.Plugin.Configuration.TagLookItemOverrides!.Single(e => e.ItemId == other.ItemId).TagGap);
        await Patch(new { Set = new[] { saved }, Remove = Array.Empty<string>(), Expected = new Dictionary<string, object?> { [edit.ItemId] = null } });
        Assert.Equal(500, fixture.Plugin.Configuration.TagLookItemOverrides!.Count);
        // One look more than the list holds is refused, and nothing is dropped for it.
        var full = fixture.Plugin.Configuration;
        using (var refused = await client.PostAsync("/JellyfinEnhanced/admin/configuration", JsonContent.Create(new { Changes = new { TagLookItemOverrides = new { Set = new[] { Largest(501) }, Remove = Array.Empty<string>(), Expected = new Dictionary<string, object?> { [Largest(501).ItemId] = null } } } }, options: new JsonSerializerOptions())))
        {
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
            Assert.Contains("The item look list is full (500 entries)", await refused.Content.ReadAsStringAsync());
        }
        Assert.Same(full, fixture.Plugin.Configuration);
        // All 500 at their largest, where whole lists travel.
        fixture.Plugin.Configuration.TagLookItemOverrides = Enumerable.Range(1, 500).Select(Largest).ToList();
        using var export = await client.GetAsync("/JellyfinEnhanced/admin/media-tags/export");
        Assert.Equal(HttpStatusCode.OK, export.StatusCode);
        var document = await export.Content.ReadAsStringAsync();
        output.WriteLine($"500 largest looks export bytes: {Encoding.UTF8.GetByteCount(document)}");
        var original = JsonSerializer.Serialize(fixture.Plugin.Configuration.TagLookItemOverrides);
        var fullPatch = JsonSerializer.Serialize(new { Changes = new { fixture.Plugin.Configuration.TagLookItemOverrides, fixture.Plugin.Configuration.TagStyleOverrides }, Expected = new { fixture.Plugin.Configuration.TagLookItemOverrides, fixture.Plugin.Configuration.TagStyleOverrides } });
        output.WriteLine($"full list plus Expected bytes: {Encoding.UTF8.GetByteCount(fullPatch)}");
        Assert.True(Encoding.UTF8.GetByteCount(fullPatch) < PluginConfigurationPatch.MaxRequestBytes / 2, "at least 2x headroom for a largest-look replacement with Expected");
        // Import preview and the full-list replacement contract both traverse real HTTP body limits.
        fixture.Plugin.Configuration.TagLookItemOverrides = null;
        using var preview = await client.PostAsync("/JellyfinEnhanced/admin/media-tags/preview", new StringContent(document, Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        using var parsed = JsonDocument.Parse(await preview.Content.ReadAsStringAsync());
        var changes = parsed.RootElement.GetProperty("imported");
        using var import = await client.PostAsJsonAsync("/JellyfinEnhanced/admin/configuration", new { Changes = changes });
        Assert.Equal(HttpStatusCode.OK, import.StatusCode);
        Assert.Equal(original, JsonSerializer.Serialize(fixture.Plugin.Configuration.TagLookItemOverrides));
        // A two-list import replacement also fits, even when no values differ.
        using var replace = await client.PostAsync("/JellyfinEnhanced/admin/configuration", new StringContent(fullPatch, Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.OK, replace.StatusCode);
    }
    [Theory]
    [InlineData("queued-add")]
    [InlineData("queued-edit")]
    [InlineData("queued-remove")]
    [InlineData("queued-undo")]
    [InlineData("immediate-undo")]
    [InlineData("immediate-undo-with-field")]
    [InlineData("failed-undo-lost-response")]
    [InlineData("failed-undo-rejected")]
    [InlineData("already-absent")]
    [InlineData("import-replace")]
    [InlineData("pending-replace-remove-failure")]
    [InlineData("pending-replace-edit-failure")]
    [InlineData("pending-restore-edit-failure")]
    [InlineData("pending-replace-remove-lost")]
    [InlineData("pending-replace-conflict-mine")]
    [InlineData("pending-replace-conflict-theirs")]
    [InlineData("pending-restore-conflict-mine")]
    [InlineData("pending-restore-conflict-theirs")]
    public async Task ProductionPageSavesThroughRealHttpValidator(string scenario)
    {
        using var fixture = new ApiPluginFixture();
        var first = Largest(1); first.LockedAt = 1;
        fixture.Plugin.Configuration.TagLookItemOverrides = new() { first };
        if (scenario == "queued-edit") { var second = Largest(2); second.LockedAt = 2; fixture.Plugin.Configuration.TagLookItemOverrides.Add(second); }
        // A full list, so that nothing on the way may shorten it. Five looks at their largest tell how large it can get.
        if (scenario == "import-replace") fixture.Plugin.Configuration.TagLookItemOverrides = Enumerable.Range(1, 500).Select(i => { var entry = i <= 5 ? Largest(i) : Small(i); entry.LockedAt = 1000 - i; return entry; }).ToList();
        using var server = Host.Open(type => ApiAssetTests.Controller(type, fixture.Core));
        output.WriteLine(await NodeScenarios.Run("tests/frontend/helpers/item-look-page-http.mjs", [server.Address, server.Id, scenario]));
    }

    [Fact]
    public void ValidatedEmptyMutationIsANoWriteSuccessAndStillValidatesItsShape()
    {
        using var fixture = new ApiPluginFixture();
        var before = fixture.Plugin.Configuration;
        var empty = JsonSerializer.SerializeToElement(new { Set = Array.Empty<object>(), Remove = Array.Empty<string>(), Expected = new { } });
        var changes = new Dictionary<string, JsonElement> { ["TagLookItemOverrides"] = empty };
        var result = PluginConfigurationPatch.Apply(fixture.Plugin, changes, null, MediaTagsPageFields.Allowed);
        Assert.Null(result.Error);
        Assert.Empty(result.Conflicts);
        Assert.True(result.Values.ContainsKey("TagLookItemOverrides"));
        Assert.Same(before, fixture.Plugin.Configuration);
        changes["QualityTagsEnabled"] = JsonSerializer.SerializeToElement(!before.QualityTagsEnabled);
        result = PluginConfigurationPatch.Apply(fixture.Plugin, changes, null, MediaTagsPageFields.Allowed);
        Assert.Null(result.Error);
        Assert.Equal(!before.QualityTagsEnabled, fixture.Plugin.Configuration.QualityTagsEnabled);
        foreach (var invalid in new[] { "{}", "{\"Set\":[],\"Remove\":[],\"Expected\":{\"extra\":null}}", "{\"Set\":null,\"Remove\":[],\"Expected\":{}}" })
        {
            changes = new() { ["TagLookItemOverrides"] = JsonSerializer.Deserialize<JsonElement>(invalid) };
            Assert.NotNull(PluginConfigurationPatch.Apply(fixture.Plugin, changes, null, MediaTagsPageFields.Allowed).Error);
        }
    }

}
