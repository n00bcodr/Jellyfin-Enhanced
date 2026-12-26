using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Logging;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests;

/// <summary>What JE writes into logs, which people post when they ask for help.</summary>
public class LogTextTests
{
    [Fact]
    public void ALineHasNoKeyInJesOwnFileNorInJellyfinsLog()
    {
        using var f = new CoreFixture();
        var jellyfins = new Mock<ILogger>();
        var factory = new Mock<ILoggerFactory>();
        factory.Setup(x => x.CreateLogger(It.IsAny<string>())).Returns(jellyfins.Object);
        var logger = new Logger(f.Paths.Object, factory.Object);
        logger.Error("Could not read http://sonarr:8989/api/v3/queue?apikey=0123abcd");

        Assert.EndsWith($"queue?apikey=***{Environment.NewLine}", File.ReadAllText(logger.CurrentLogFilePath));
        var line = Assert.Single(jellyfins.Invocations, call => call.Method.Name == nameof(ILogger.Log)).Arguments[2].ToString();
        Assert.Equal("Could not read http://sonarr:8989/api/v3/queue?apikey=***", line);
    }

    [Theory]
    [InlineData("GET https://api.themoviedb.org/3/movie/603?api_key=0123abcd&language=de failed", "GET https://api.themoviedb.org/3/movie/603?api_key=***&language=de failed")]
    [InlineData("https://api.mdblist.com/user?apikey=0123abcd", "https://api.mdblist.com/user?apikey=***")]
    [InlineData("(http://sonarr:8989/api/v3/queue?page=1&ApiKey=0123abcd)", "(http://sonarr:8989/api/v3/queue?page=1&ApiKey=***)")]
    [InlineData("ws://host/socket?access_token=abc.def-1 closed", "ws://host/socket?access_token=*** closed")]
    [InlineData("Could not reach http://anna:pa55@radarr:7878/base", "Could not reach http://***@radarr:7878/base")]
    [InlineData("refused http://anna:pa#ss@radarr:7878, no answer", "refused http://***@radarr:7878, no answer")]
    [InlineData("refused http://anna:pa/ss@radarr:7878", "refused http://***@radarr:7878")]
    [InlineData("refused http://anna:p@ss?'@radarr:7878/base", "refused http://***@radarr:7878/base")]
    [InlineData("to: http://anna:2024,Berlin@seerr:5055/api/v1/status", "to: http://***@seerr:5055/api/v1/status")]
    [InlineData("to: http://anna:12)ab;c@seerr:5055/api/v1/user", "to: http://***@seerr:5055/api/v1/user")]
    [InlineData("failed for http://anna:2024/Berlin@seerr:5055: no answer", "failed for http://***@seerr:5055: no answer")]
    [InlineData("failed for http://anna:correct horse@radarr:7878: no answer", "failed for http://***@radarr:7878: no answer")]
    [InlineData("{\"url\":\"http://anna:pa/ss@radarr\",\"mail\":\"a@b\"}", "{\"url\":\"http://***@radarr\",\"mail\":\"a@b\"}")]
    [InlineData("answer: {\"apiKey\":\"0123\\\"abcd\",\"url\":\"http://a\"}", "answer: {\"apiKey\":\"***\",\"url\":\"http://a\"}")]
    [InlineData("{\"X-Api-Key\" : \"0123abcd\", \"password\":\"p\"}", "{\"X-Api-Key\" : \"***\", \"password\":\"***\"}")]
    public void NoKeyAndNoPasswordIsInIt(string message, string written) => Assert.Equal(written, LogText.Safe(message));

    [Theory]
    [InlineData("Seerr URL or API key not configured.")]
    [InlineData("Saved user settings for anna@example.org: Volume: 1 → 2, Theme=dark")]
    [InlineData("http://seerr:5055/api/v1/user?take=10&sort=displayname → 200")]
    [InlineData("http://radarr:7878/images/logo@2x.png, http://[::1]:7878/a@b")]
    [InlineData("{\"url\":\"http://radarr\",\"mail\":\"a@b\"}")]
    [InlineData("no answer from http://seerr:5055, (http://radarr:7878) or \"http://sonarr:8989\": ask a@b")]
    [InlineData("Seerr failed for http://nas:5055/seerr: code=UpstreamError status=500, ask a@b")]
    [InlineData("The token: expired. key=value\tanna")]
    [InlineData("Nausicaä — 風の谷のナウシカ 🍿")]
    public void AnythingElseStaysAsItIs(string message) => Assert.Equal(message, LogText.Safe(message));

    // A connection test refuses what somebody typed, and says so in the log.
    [Theory]
    [InlineData("anna:pa55@radarr:7878", "***@radarr:7878")]
    [InlineData("htp:/anna:p@/s 5@radarr:7878", "***@radarr:7878")]
    [InlineData("ftp://anna:pa55@radarr", "ftp://***@radarr")]
    [InlineData("radarr:7878", "radarr:7878")]
    public async Task ARefusedAddressIsNamedWithoutItsSignIn(string typed, string written)
    {
        using var f = new CoreFixture();
        Assert.False(await ArrUrlGuard.IsAllowedUrlAsync(typed, f.Logger, CancellationToken.None));
        var log = File.ReadAllText(f.Logger.CurrentLogFilePath);
        Assert.Contains("rejected outbound URL: " + written, log);
        Assert.DoesNotContain("anna", log);
    }

    // Where such a password ends cannot be told from a finished message; it is known from the address by itself.
    [Theory]
    [InlineData("http://anna:2024 Berlin@192.0.2.1:5055")]
    [InlineData("http://anna:2024, Berlin@192.0.2.1:5055")]
    [InlineData("http://anna:2024,Berlin@192.0.2.1:5055")]
    [InlineData("http://anna:2024/Berlin/b@192.0.2.1:5055")]
    [InlineData("http://anna Berlin:2024@192.0.2.1:5055")]
    [InlineData("http://anna:20@24 Berlin@192.0.2.1:5055/base")]
    [InlineData("anna:Berlin2024@192.0.2.1:5055")]
    public async Task ASignInOfAnyKindStaysOutOfWhatIsWrittenAboutAnAddress(string address)
    {
        var expected = "***@192.0.2.1:5055" + (address.EndsWith("/base", StringComparison.Ordinal) ? "/base" : string.Empty);
        void NothingIn(string url)
        {
            foreach (var message in new[] { $"Fetching tags from {url}", $"No answer at {url}/api/v1/user: refused; ask a@b" })
            {
                var written = LogText.Safe(message);
                Assert.Contains(expected, written);
                Assert.DoesNotMatch("anna|Berlin|Hamburg|2024|20@24", written);
            }
        }

        // Seerr's setting is read with its own commas, and the other addresses come by the guard.
        NothingIn(Assert.Single(SeerrAddresses.Parse(address + "\n", SeerrAddressSeparators.LinesAndCommas)));
        var other = address.Replace("Berlin", "Hamburg", StringComparison.Ordinal);
        _ = await Record.ExceptionAsync(() => ArrUrlGuard.IsAllowedUrlAsync(other, new CancellationToken(canceled: true))); // no name is looked up
        NothingIn(other);
    }

    // .NET names a computer that does not answer without the rest of the address, and takes a password with a slash apart.
    [Fact]
    public async Task ASignInStaysOutOfWhatNetSaysAboutItsAddress()
    {
        var closed = new TcpListener(IPAddress.Loopback, 0);
        closed.Start();
        var port = ((IPEndPoint)closed.LocalEndpoint).Port;
        closed.Stop();
        var address = $"http://localhost:{port}/Berlin@192.0.2.1:5055"; // user "localhost", password "PORT/Berlin"
        using var handler = new SocketsHttpHandler { UseProxy = false };
        using var client = new HttpClient(handler);
        var error = await Assert.ThrowsAsync<HttpRequestException>(() => client.GetAsync(address + "/api/v1/status"));
        Assert.EndsWith($"(localhost:{port})", error.Message);

        LogText.KeepSignInOut(address);
        var written = LogText.Safe($"Seerr validate failed for {address}: {error.Message}");
        Assert.StartsWith("Seerr validate failed for http://***@192.0.2.1:5055: ", written);
        Assert.EndsWith("(***)", written);
        // An address nobody has told the log about, with the same beginning.
        Assert.Equal("at http://***@nas:5055", LogText.Safe($"at http://localhost:{port}/Hamburg@nas:5055"));
    }

    [Theory]
    [InlineData("http://anna:pw@nas:5055/")]
    [InlineData("http://anna:pw@nas:5055/seerr")]
    [InlineData("http://anna:p w@nas:5055/seerr")]
    public void WhyItFailedStaysBetweenTwoMentionsOfAnAddress(string address)
    {
        LogText.KeepSignInOut(address);
        var rest = address[(address.IndexOf('@') + 1)..];
        Assert.Equal(
            $"Seerr validate failed for http://***@{rest}: code=UpstreamError status=500 cf-ray= — Seerr returned 500 from http://***@{rest}/api/v1/user.",
            LogText.Safe($"Seerr validate failed for {address}: code=UpstreamError status=500 cf-ray= — Seerr returned 500 from {address}/api/v1/user."));
    }

    [Theory]
    [InlineData("refused (jürgen:2024)")]
    [InlineData("refused (xn--jrgen-kva:2024)")]
    public void TheBeginningOfASignInIsHiddenInBothSpellingsOfItsName(string message)
    {
        LogText.KeepSignInOut("http://jürgen:2024/Berlin@192.0.2.1");
        Assert.Equal("refused (***)", LogText.Safe(message));
    }

    [Fact]
    public void ManySignInsDoNotPileUpAndTheNewestIsKnown()
    {
        for (var i = 0; i < 200; i++) LogText.KeepSignInOut($"http://user{i}:1 word@192.0.2.1");
        Assert.Equal("at http://***@192.0.2.1", LogText.Safe("at http://user199:1 word@192.0.2.1"));
        LogText.KeepSignInOut("http://user0:1 word@192.0.2.1");
        Assert.Equal("at http://***@192.0.2.1", LogText.Safe("at http://user0:1 word@192.0.2.1"));
    }

    [Fact]
    public void AMessageIsOneLineOfASensibleLength()
    {
        Assert.Equal("a\\r\\nb\\x1b[31mred\\x07\\x9b\\u2028c", LogText.Safe("a\r\nb\u001b[31mred\a\u009b\u2028c"));
        var written = LogText.Safe(new string('x', 1_000_000));
        Assert.InRange(written.Length, LogText.MostCharacters, LogText.MostCharacters + 40);
        Assert.EndsWith("… (984000 more characters)", written);
        Assert.Equal(string.Empty, LogText.Safe(null));
    }

    [Fact]
    public void ADaysFileStopsGrowingAndSaysSo()
    {
        using var f = new CoreFixture();
        var logger = new Logger(f.Paths.Object, NullLoggerFactory.Instance) { MostFileBytes = 2000 };
        for (var i = 0; i < 500; i++) logger.Info($"line {i} {new string('x', i % 2 * 300)}");
        var text = File.ReadAllText(logger.CurrentLogFilePath);
        Assert.InRange(Encoding.UTF8.GetByteCount(text), 2000, 2500);
        Assert.EndsWith(Logger.FileIsFull + Environment.NewLine, text);
        Assert.Single(text.Split(Environment.NewLine), Logger.FileIsFull);
        Assert.Contains("line 0", text);
    }

    // As after an update on a day with a very long log.
    [Fact]
    public void AFileThatIsFullAtTheStartSaysSoOnce()
    {
        using var f = new CoreFixture();
        var logger = new Logger(f.Paths.Object, NullLoggerFactory.Instance) { MostFileBytes = 10 };
        File.WriteAllText(logger.CurrentLogFilePath, "an old and long line" + Environment.NewLine);
        logger.Info("one");
        logger.Info("two");
        Assert.Equal(["an old and long line", Logger.FileIsFull], File.ReadAllLines(logger.CurrentLogFilePath));

        // Somebody deletes it to make room: the new one ends in the same way.
        File.Delete(logger.CurrentLogFilePath);
        logger.Info("three");
        logger.Info("four");
        var lines = File.ReadAllLines(logger.CurrentLogFilePath);
        Assert.EndsWith("three", lines[0]);
        Assert.Equal([Logger.FileIsFull], lines[1..]);
    }
}
