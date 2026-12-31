using System.Collections.Concurrent;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Configuration;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>A source of a title's certification that never answers does not keep the parental gate from asking the next one.</summary>
[Collection("Plugin singleton")]
public class SeerrParentalSourceTimeoutTests
{
    private sealed class Lab : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        public VirtualClock Clock { get; } = new(DateTimeOffset.UtcNow);
        public ConcurrentQueue<string> Certifications { get; } = new();
        public JeSeerrController Controller { get; }
        /// <summary>What a certification lookup gets from a host; null: the certification, at once.</summary>
        public Func<string, CancellationToken, Task<HttpResponseMessage?>> Answer { get; set; } = (_, _) => Task.FromResult<HttpResponseMessage?>(null);

        // `hangs` names the host that accepts the request and never answers it.
        public Lab(string hangs, string tmdbKey, string urls)
        {
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            var config = _plugin.Plugin.Configuration;
            config.JellyseerrEnabled = true;
            config.JellyseerrAutoImportUsers = false;
            config.JellyseerrUrls = urls;
            config.JellyseerrApiKey = "seerr-key";
            config.TMDB_API_KEY = tmdbKey;
            var kid = new User("kid", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 12 };
            var transport = new IntegrationTransport(async (request, ct) =>
            {
                var uri = request.RequestUri!;
                if (uri.AbsolutePath == "/api/v1/user") return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 27, jellyfinUserId = kid.Id.ToString("N"), permissions = (int)JellyseerrPermission.REQUEST } } }));
                if (uri.AbsolutePath.EndsWith("/ratingscombined", StringComparison.Ordinal)) return IntegrationTransport.Response("{\"rt\":{}}");
                Certifications.Enqueue(uri.Host);
                if (uri.Host == hangs) await Task.Delay(Timeout.Infinite, ct);
                return await Answer(uri.Host, ct) ?? IntegrationTransport.Response("{\"id\":1,\"adult\":false,\"releases\":{\"results\":[{\"iso_3166_1\":\"US\",\"release_dates\":[{\"certification\":\"PG\",\"type\":3}]}]}}");
            });
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(kid.Id)).Returns(kid);
            var localization = new Mock<ILocalizationManager>();
            localization.Setup(l => l.GetRatingScore("PG", It.IsAny<string?>())).Returns(new ParentalRatingScore(10, null));
            var server = new Mock<IServerConfigurationManager>();
            server.Setup(s => s.Configuration).Returns(new ServerConfiguration { MetadataCountryCode = "US" });
            var filter = new SeerrParentalFilter(transport, users.Object, localization.Object, server.Object, _plugin.Core.Logger) { Clock = Clock };
            Controller = (JeSeerrController)ApiAssetTests.Controller(typeof(JeSeerrController), _plugin.Core, transport, users.Object, filter, _plugin.Core.Manager);
            Controller.HttpContext.User = JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(kid.Id);
        }

        public void Dispose() { SeerrCaches.ClearAllSeerrCachesOnConfigChange(); _plugin.Dispose(); }
    }

    private static bool Shown(IActionResult result) => result is ContentResult { StatusCode: null or 200 };

    [Fact]
    public async Task ATmdbThatHangsLeavesTimeForSeerrAndIsNotAskedAgainAtOnce()
    {
        using var lab = new Lab("api.themoviedb.org", "tmdb-key", "http://seerr.invalid");
        var first = lab.Controller.GetMovieRatingsCombined(1);
        await Until.True(() => !lab.Certifications.IsEmpty, "the TMDB lookup");
        await lab.Clock.Waiting(2);    // the time limit and the head start
        lab.Clock.Advance(TimeSpan.FromSeconds(3));
        Assert.True(Shown(await first));
        Assert.Equal(["api.themoviedb.org", "seerr.invalid"], lab.Certifications);

        // The next title of the page goes straight to Seerr; a minute later TMDB is asked again.
        Assert.True(Shown(await lab.Controller.GetMovieRatingsCombined(2)));
        Assert.Equal(["api.themoviedb.org", "seerr.invalid", "seerr.invalid"], lab.Certifications);
        lab.Clock.Advance(TimeSpan.FromMinutes(1));
        var later = lab.Controller.GetMovieRatingsCombined(3);
        await Until.True(() => lab.Certifications.Count == 4, "another TMDB lookup");
        await lab.Clock.Waiting(2);    // the time limit and the head start
        lab.Clock.Advance(TimeSpan.FromSeconds(3));
        Assert.True(Shown(await later));
        Assert.Equal("api.themoviedb.org", lab.Certifications.ElementAt(3));
    }

    [Theory]
    [InlineData(false)]    // Seerr answers 500
    [InlineData(true)]     // Seerr is as slow as TMDB, which it asks itself
    public async Task ATmdbThatIsOnlySlowStillAnswersWhenSeerrCannot(bool seerrHangs)
    {
        using var lab = new Lab("", "tmdb-key", "http://one.invalid\nhttp://two.invalid");
        var tmdb = new TaskCompletionSource<HttpResponseMessage?>();
        var slow = true;
        lab.Answer = async (host, ct) =>
        {
            if (host == "api.themoviedb.org") return slow ? await tmdb.Task.WaitAsync(ct) : null;
            if (seerrHangs) await Task.Delay(Timeout.Infinite, ct);
            return IntegrationTransport.Response("{}", 500);
        };
        var first = lab.Controller.GetMovieRatingsCombined(1);
        await Until.True(() => !lab.Certifications.IsEmpty, "the TMDB lookup");
        await lab.Clock.Waiting(2);    // the time limit and the head start
        lab.Clock.Advance(TimeSpan.FromSeconds(3));
        await Until.True(() => lab.Certifications.Count > 1, "the Seerr lookup");
        lab.Clock.Advance(TimeSpan.FromSeconds(1));
        tmdb.SetResult(null);
        Assert.True(Shown(await first));

        // TMDB is quick again: within the minute in which Seerr goes first it is still asked.
        slow = false;
        var asked = lab.Certifications.Count;
        var second = lab.Controller.GetMovieRatingsCombined(2);
        await Until.True(() => lab.Certifications.Count > asked, "the next Seerr lookup");
        Assert.Equal("one.invalid", lab.Certifications.ElementAt(asked));
        if (seerrHangs)
        {
            await lab.Clock.Waiting(3);    // this Seerr address has a limit of its own
            lab.Clock.Advance(TimeSpan.FromSeconds(3));
        }

        Assert.True(Shown(await second));
    }

    [Fact]
    public async Task ATitleNoSourceKnowsInTimeStaysHidden()
    {
        using var lab = new Lab("", "tmdb-key", "http://one.invalid");
        lab.Answer = async (_, ct) => { await Task.Delay(Timeout.Infinite, ct); return null; };
        var title = lab.Controller.GetMovieRatingsCombined(1);
        await Until.True(() => !lab.Certifications.IsEmpty, "the TMDB lookup");
        await lab.Clock.Waiting(2);    // the time limit and the head start
        lab.Clock.Advance(TimeSpan.FromSeconds(3));
        await Until.True(() => lab.Certifications.Count == 2, "the Seerr lookup");
        lab.Clock.Advance(TimeSpan.FromSeconds(5));
        Assert.False(Shown(await title));
    }

    [Fact]
    public async Task ASeerrUrlThatHangsLeavesTimeForTheNextOne()
    {
        using var lab = new Lab("one.invalid", "", "http://one.invalid\nhttp://two.invalid");
        // The page itself comes from the first address, which answers everything but the title's details.
        var shown = lab.Controller.GetMovieRatingsCombined(1);
        await Until.True(() => !lab.Certifications.IsEmpty, "the first Seerr lookup");
        lab.Clock.Advance(TimeSpan.FromSeconds(4));
        Assert.True(Shown(await shown));
        Assert.Equal(["one.invalid", "two.invalid"], lab.Certifications);
    }
}
