using System.Net.Sockets;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>POST jellyseerr/import-users, the "import all users now" button.</summary>
[Collection("Plugin singleton")]
public class ApiSeerrUserImportTests
{
    private sealed class Lab : IDisposable
    {
        private readonly ApiPluginFixture plugin = new();
        private readonly IntegrationTransport transport;
        public List<string> Hosts { get; } = [];
        public JeSeerrController Controller { get; }

        public Lab(Func<string, HttpResponseMessage> answer)
        {
            SeerrCaches._lastManualImport = DateTime.MinValue;
            var config = plugin.Plugin.Configuration;
            config.JellyseerrEnabled = true;
            config.JellyseerrUrls = "http://first.test\nhttp://second.test";
            config.JellyseerrApiKey = "test";
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUsersIds()).Returns([Guid.NewGuid()]);
            transport = new IntegrationTransport((request, _) =>
            {
                Hosts.Add(request.RequestUri!.Host);
                return Task.FromResult(answer(request.RequestUri.Host));
            });
            Controller = (JeSeerrController)ApiAssetTests.Controller(typeof(JeSeerrController), plugin.Core, transport, users.Object);
            Controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
                new Claim("Jellyfin-UserId", Guid.NewGuid().ToString()), new Claim(ClaimTypes.Role, "Administrator")], "test"));
        }

        public void Dispose()
        {
            SeerrCaches._lastManualImport = DateTime.MinValue;
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            transport.Dispose();
            plugin.Dispose();
        }
    }

    // How HttpClient reports its own timeout; nobody cancelled anything.
    private static HttpResponseMessage TimedOut() => throw new TaskCanceledException("The request was canceled due to the configured HttpClient.Timeout of 30 seconds elapsing.", new TimeoutException());

    private static HttpResponseMessage Failed(HttpRequestError error) => throw new HttpRequestException(error, "The request failed.");

    // As SeerrHttpHelper.ConnectAsync reports it: the socket's error says that no connection was made.
    private static HttpResponseMessage NotConnected(HttpRequestError error) => throw new HttpRequestException(error, "The request failed.",
        new SocketException((int)(error == HttpRequestError.NameResolutionError ? SocketError.HostNotFound : SocketError.ConnectionRefused)));

    // Nothing was sent, or Seerr said no: the next address gets its turn.
    [Theory]
    [InlineData("refused")]
    [InlineData("unknown host")]
    [InlineData("busy")]
    [InlineData("failed")]
    [InlineData("wrong key")]
    public async Task AnImportTheFirstSeerrCannotTakeMovesOnToTheNext(string how)
    {
        using var lab = new Lab(host => host != "first.test" ? IntegrationTransport.Response("[{\"id\":27}]") : how switch
        {
            "refused" => NotConnected(HttpRequestError.ConnectionError),
            "unknown host" => NotConnected(HttpRequestError.NameResolutionError),
            "busy" => IntegrationTransport.Response("{\"message\":\"busy\"}", 503),
            "failed" => IntegrationTransport.Response("{\"message\":\"failed\"}", 500),
            _ => IntegrationTransport.Response("{\"message\":\"no\"}", 401),
        });
        var result = Assert.IsType<OkObjectResult>(await lab.Controller.ImportJellyseerrUsers());
        Assert.Equal(["first.test", "second.test"], lab.Hosts);
        var answer = JsonSerializer.SerializeToElement(result.Value);
        Assert.Equal(1, answer.GetProperty("usersImported").GetInt32());
        Assert.Contains("first.test", Assert.Single(answer.GetProperty("errors").EnumerateArray()).GetString());
    }

    // The addresses usually lead to one Seerr, where the import may still be running: it is not started a second time,
    // neither at the next address nor by another click, and users it created are not hidden by an older lookup.
    [Theory]
    [InlineData("timeout")]
    [InlineData("connection lost")]
    [InlineData("TLS failure")]
    [InlineData("gateway page")]
    [InlineData("gateway timeout")]
    [InlineData("login page")]
    [InlineData("cut short")]
    [InlineData("no list")]
    public async Task AnImportWithoutAnAnswerIsNotSentAgain(string how)
    {
        using var lab = new Lab(_ => Late(how) switch
        {
            "timeout" => TimedOut(),
            "connection lost" => Failed(HttpRequestError.ResponseEnded),
            "TLS failure" => Failed(HttpRequestError.SecureConnectionError),
            "gateway page" => IntegrationTransport.Response("<html>524</html>", 524, "text/html"),
            "gateway timeout" => IntegrationTransport.Response("{\"message\":\"upstream timed out\"}", 504),
            "login page" => IntegrationTransport.Response("<html>login</html>", 200, "text/html"),
            "no list" => IntegrationTransport.Response("{\"status\":\"ok\"}"),
            _ => IntegrationTransport.Response("[{\"id\":27"),
        });
        SeerrCaches.CacheJellyseerrUser("someone", null, SeerrCaches.UserCacheGeneration);
        var result = Assert.IsType<ObjectResult>(await lab.Controller.ImportJellyseerrUsers());
        Assert.Equal(502, result.StatusCode);
        Assert.Equal(["first.test"], lab.Hosts);
        var answer = JsonSerializer.SerializeToElement(result.Value);
        Assert.Contains("may still be running", answer.GetProperty("error").GetString());
        Assert.Contains("certificate", answer.GetProperty("error").GetString()); // some of these are turned away every time
        Assert.Contains("may still be running", Assert.Single(answer.GetProperty("errors").EnumerateArray()).GetString());
        Assert.Empty(SeerrCaches._userCache);

        Assert.Equal(429, Assert.IsType<ObjectResult>(await lab.Controller.ImportJellyseerrUsers()).StatusCode);
        Assert.Equal(["first.test"], lab.Hosts);

        // Seerr was silent for as long as another click is refused after an import.
        static string Late(string how)
        {
            SeerrCaches._lastManualImport -= TimeSpan.FromSeconds(31);
            return how;
        }
    }

    // An address that swallows the connection and a slow one after it take longer together than another click is refused for.
    [Fact]
    public async Task AnImportIsNotStartedAgainWhileOneIsRunning()
    {
        Task<IActionResult>? meanwhile = null;
        var asked = false;
        Lab? lab = null;
        using (lab = new Lab(_ =>
        {
            SeerrCaches._lastManualImport -= TimeSpan.FromSeconds(31);
            if (!asked)
            {
                asked = true;
                meanwhile = lab!.Controller.ImportJellyseerrUsers();
            }
            return IntegrationTransport.Response("[]");
        }))
        {
            Assert.IsType<OkObjectResult>(await lab.Controller.ImportJellyseerrUsers());
            Assert.Equal(429, Assert.IsType<ObjectResult>(await meanwhile!).StatusCode);
            Assert.Equal(["first.test"], lab.Hosts);

            Assert.IsType<OkObjectResult>(await lab.Controller.ImportJellyseerrUsers()); // it has ended
        }
    }

    [Fact]
    public async Task AnImportThatReachedNoSeerrCanBeRetriedAtOnce()
    {
        var down = true;
        using var lab = new Lab(_ => down ? NotConnected(HttpRequestError.ConnectionError) : IntegrationTransport.Response("[]"));
        var result = Assert.IsType<ObjectResult>(await lab.Controller.ImportJellyseerrUsers());
        Assert.Equal(502, result.StatusCode);
        Assert.Equal(2, JsonSerializer.SerializeToElement(result.Value).GetProperty("errors").GetArrayLength());

        down = false;
        Assert.IsType<OkObjectResult>(await lab.Controller.ImportJellyseerrUsers());
    }

    // Only a list of users, an empty one included, says that the import was done.
    [Theory]
    [InlineData("wrong key everywhere")]
    [InlineData("busy, then down")]
    public async Task AnImportEveryAddressRefusedIsAFailureThatCanBeRetriedAtOnce(string how)
    {
        using var lab = new Lab(host => how == "wrong key everywhere" ? IntegrationTransport.Response("{\"message\":\"no\"}", 401)
            : host == "first.test" ? IntegrationTransport.Response("{\"message\":\"busy\"}", 503) : NotConnected(HttpRequestError.ConnectionError));
        for (var i = 0; i < 2; i++)
        {
            var result = Assert.IsType<ObjectResult>(await lab.Controller.ImportJellyseerrUsers());
            Assert.Equal(502, result.StatusCode);
            Assert.Equal(2, JsonSerializer.SerializeToElement(result.Value).GetProperty("errors").GetArrayLength());
        }
        Assert.Equal(["first.test", "second.test", "first.test", "second.test"], lab.Hosts);
    }

    [Fact]
    public async Task AnImportWithNobodyNewIsASuccess()
    {
        using var lab = new Lab(_ => IntegrationTransport.Response("[]"));
        var answer = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await lab.Controller.ImportJellyseerrUsers()).Value);
        Assert.True(answer.GetProperty("success").GetBoolean());
        Assert.Equal(0, answer.GetProperty("usersImported").GetInt32());
        Assert.Equal(["first.test"], lab.Hosts);
    }
}
