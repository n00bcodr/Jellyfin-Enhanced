using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace JE.Tests;

/// <summary>Over real HTTP: how much a request may send, and that an administrator's route does not read what others send it.</summary>
[Collection("Plugin singleton")]
public class ApiBodyLimitTests
{
    private const string User = "00000000000000000000000000000001";

    private sealed class Authentication(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var role = Request.Headers["X-Test-Role"].ToString();
            var principal = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, role), new Claim("Jellyfin-UserId", User)], Scheme.Name));
            return Task.FromResult(role.Length == 0 ? AuthenticateResult.NoResult() : AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
    }

    private static readonly SharedApiHost Host = new(
        (services, _) => services.AddAuthentication("test").AddScheme<AuthenticationSchemeOptions, Authentication>("test", _ => { }), kestrel: true);

    private static async Task<HttpResponseMessage> Post(ApiPluginFixture fixture, string role, string path, string json, UserConfigurationManager? manager = null)
    {
        using var content = new StringContent(json, Encoding.UTF8, "application/json");
        return await Post(fixture, role, path, content, manager);
    }

    private static async Task<HttpResponseMessage> Post(ApiPluginFixture fixture, string role, string path, HttpContent content, UserConfigurationManager? manager = null)
    {
        using var server = Host.Open(type => ApiAssetTests.Controller(type, fixture.Core, manager ?? fixture.Core.Manager,
            new UserDisplayResolver(new UserLookupMemo(Moq.Mock.Of<MediaBrowser.Controller.Library.IUserManager>()))));
        using var client = server.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Role", role);
        // The server may answer without reading such a body, so the client asks before it sends one.
        client.DefaultRequestHeaders.ExpectContinue = true;
        return await client.PostAsync("/JellyfinEnhanced/" + path, content);
    }

    /// <summary>A body that says how long it is, and is made while it is sent.</summary>
    private sealed class Announced : HttpContent
    {
        private readonly long length;

        public Announced(long length)
        {
            this.length = length;
            Headers.ContentType = new("application/json");
        }

        protected override bool TryComputeLength(out long computed)
        {
            computed = length;
            return true;
        }

        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        {
            var spaces = Enumerable.Repeat((byte)' ', 64 * 1024).ToArray();
            for (var left = length; left > 0; left -= spaces.Length) await stream.WriteAsync(spaces.AsMemory(0, (int)Math.Min(left, spaces.Length)));
        }
    }

    [Theory]
    [InlineData("user-settings/" + User + "/shortcuts.json", BodyLimits.Default)]
    [InlineData("user-settings/" + User + "/ddd-triggers.json", BodyLimits.Default)]
    [InlineData("user-settings/" + User + "/elsewhere.json", BodyLimits.Default)]
    [InlineData("jellyseerr/request", BodyLimits.Default)]
    [InlineData("reviews/movie/1", BodyLimits.Default)]
    [InlineData("catchup/event", BodyLimits.Event)]
    [InlineData("usage/track", BodyLimits.Event)]
    [InlineData("translate", BodyLimits.Default)]
    [InlineData("user-settings/" + User + "/settings.json", BodyLimits.List)]
    [InlineData("arr/calendar/user-data", BodyLimits.CalendarView)]
    [InlineData("user-settings/" + User + "/bookmark.json", BodyLimits.UserDocument)]
    [InlineData("user-settings/" + User + "/bookmark-document", BodyLimits.UserDocument)]
    [InlineData("user-settings/" + User + "/hidden-content.json", BodyLimits.UserDocument)]
    public async Task ABodyOverTheRoutesLimitIsRefused(string path, long limit)
    {
        using var fixture = new ApiPluginFixture();
        using var response = await Post(fixture, "User", path, new Announced(limit + 1));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        Assert.Equal("too-large", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
    }

    [Theory]
    [InlineData("admin/hidden-content/" + User + "/hide")]
    [InlineData("MaintenanceMode/Enable")]
    [InlineData("active-streams/broadcast")]
    [InlineData("apply-user-settings")]
    [InlineData("usage/preview")]
    public async Task AnAdministratorsRouteRefusesOthersWithoutReadingTheirBody(string path)
    {
        using var fixture = new ApiPluginFixture();
        // Read, this would be a 400 (it is no JSON) or a 413.
        using var response = await Post(fixture, "User", path, new string('{', 2 * 1024 * 1024));
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task ALargeListOfBookmarksIsStillSaved()
    {
        using var fixture = new ApiPluginFixture();
        var bookmarks = Enumerable.Range(0, 5000).ToDictionary(n => $"Bm_{n}", n => new BookmarkItem { ItemId = n.ToString("x32"), Name = "An ordinary title " + n, Label = "Where it gets good", Timestamp = n });
        using var response = await Post(fixture, "User", $"user-settings/{User}/bookmark.json", JsonSerializer.Serialize(new UserBookmark { Bookmarks = bookmarks }));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(5000, fixture.Core.Manager.GetUserConfiguration<UserBookmark>(User, "bookmark.json").Bookmarks.Count);
    }

    [Theory]
    [InlineData('b')][InlineData('風')]
    public async Task OneBookmarkHasALimitOfItsOwn(char letter)
    {
        using var fixture = new ApiPluginFixture();
        async Task<HttpStatusCode> Add(int length)
        {
            using var response = await Post(fixture, "User", $"user-settings/{User}/bookmark.json/add", JsonSerializer.Serialize(new { ItemId = "b", Label = new string(letter, length) }));
            return response.StatusCode;
        }

        Assert.Equal(HttpStatusCode.OK, await Add(BookmarkDocumentService.MaxRecordChars / 2));
        // The second as JSON is over the size of a request before it is a bookmark.
        Assert.Equal(letter > 127 ? HttpStatusCode.RequestEntityTooLarge : HttpStatusCode.BadRequest, await Add(BookmarkDocumentService.MaxRecordChars));
    }

    [Fact]
    public async Task AFileThatWouldOutgrowItsLimitIsRefusedAndStaysAsItWas()
    {
        using var fixture = new ApiPluginFixture();
        var manager = new UserConfigurationManager(fixture.Core.Paths.Object, fixture.Core.Logger) { DocumentLimit = 50_000 };
        // Almost full: one more bookmark with a long label is too much.
        manager.SaveUserConfiguration(User, "bookmark.json", new UserBookmark { Bookmarks = new() { ["full"] = new BookmarkItem { ItemId = "a", Label = new string('a', manager.DocumentLimit - 10_000) } } });
        var before = File.ReadAllBytes(Path.Combine(fixture.Core.ConfigRoot, User, "bookmark.json"));
        using var response = await Post(fixture, "User", $"user-settings/{User}/bookmark.json/add", JsonSerializer.Serialize(new { ItemId = "b", Label = new string('b', 15_000) }), manager);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        Assert.Equal(before, File.ReadAllBytes(Path.Combine(fixture.Core.ConfigRoot, User, "bookmark.json")));
    }
}
