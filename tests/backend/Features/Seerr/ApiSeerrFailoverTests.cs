using System.Text.Json;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.Seerr;

/// <summary>What a read answers when one of two configured Seerr URLs refuses, fails or does not respond.</summary>
[Collection("Plugin singleton")]
public class ApiSeerrFailoverTests
{
    private static ApiSeerrTests.SeerrFixture Two(Func<string, HttpResponseMessage> answer)
    {
        var f = new ApiSeerrTests.SeerrFixture();
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://first-seerr.invalid\nhttp://second-seerr.invalid";
        f.Reply = request => answer(request.RequestUri!.Host);
        return f;
    }

    private static HttpResponseMessage Refused() => throw new HttpRequestException(HttpRequestError.ConnectionError, "Connection refused");
    private static HttpResponseMessage TimedOut() => throw new TaskCanceledException("The request was canceled due to the configured HttpClient.Timeout elapsing.", new TimeoutException());

    private static (int Status, JsonElement Body) Failure(IActionResult result)
    {
        var failure = Assert.IsAssignableFrom<ObjectResult>(result);
        return (failure.StatusCode ?? 0, JsonSerializer.SerializeToElement(failure.Value, Jellyfin.Extensions.Json.JsonDefaults.Options));
    }

    // The status and the text come from the same Seerr: the one that answered.
    [Theory]
    [InlineData(403, true)]
    [InlineData(403, false)]
    [InlineData(404, true)]
    [InlineData(404, false)]
    public async Task AReadOneSeerrRefusedAndTheOtherNeverAnsweredReportsTheRefusal(int status, bool refusalFirst)
    {
        using var f = Two(host => host == "first-seerr.invalid" == refusalFirst ? IntegrationTransport.Response("{\"message\":\"no\"}", status) : Refused());
        var (answered, body) = Failure(await f.Controller.GetMovie(603));
        Assert.Equal(status, answered);
        Assert.NotEqual("unreachable", body.GetProperty("code").GetString());
    }

    [Fact]
    public async Task AReadNoSeerrAnsweredIsUnreachable()
    {
        using var f = Two(host => host == "first-seerr.invalid" ? TimedOut() : Refused());
        var (answered, body) = Failure(await f.Controller.GetMovie(603));
        Assert.Equal(502, answered);
        Assert.Equal("unreachable", body.GetProperty("code").GetString());
    }

    [Theory]
    [InlineData("refused")]
    [InlineData("timeout")]
    [InlineData("500")]
    [InlineData("403")]
    [InlineData("200")]
    public async Task TheArrSettingsImportReadsTheNextSeerrWhenTheFirstFails(string first)
    {
        using var f = Two(host => host == "second-seerr.invalid" ? IntegrationTransport.Response("[{\"name\":\"Radarr\"}]") : First(first));
        f.SetUser(f.UserId, admin: true);
        Assert.Equal("[{\"name\":\"Radarr\"}]", Assert.IsType<ContentResult>(await f.Controller.GetJellyseerrArrSettings("radarr")).Content);
    }

    [Theory]
    [InlineData("refused", 502, "Unreachable")]
    [InlineData("timeout", 502, "Unreachable")]
    [InlineData("403", 403, "Administrator permission")]
    [InlineData("html", 502, "HtmlResponse")]
    [InlineData("200", 502, "ParseError")]
    public async Task TheArrSettingsImportSaysWhyItFailed(string first, int status, string says)
    {
        using var f = Two(host => host == "second-seerr.invalid" ? Refused() : First(first));
        f.SetUser(f.UserId, admin: true);
        var (answered, body) = Failure(await f.Controller.GetJellyseerrArrSettings("radarr"));
        Assert.Equal(status, answered);
        Assert.Contains(says, body.GetRawText());
    }

    private static HttpResponseMessage First(string how) => how switch
    {
        "refused" => Refused(),
        "timeout" => TimedOut(),
        "html" => IntegrationTransport.Response("<html>login</html>", 200, "text/html"),
        _ => IntegrationTransport.Response("{\"message\":\"no\"}", int.Parse(how)),
    };
}
