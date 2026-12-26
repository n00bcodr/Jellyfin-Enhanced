using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Configuration;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// A title TMDB marks as adult is refused to a user with a parental limit wherever it comes from, also when it is
/// unrated and the user may see unrated titles. The mark comes with the lookup of the rating, not with a second one.
/// </summary>
[Collection("Plugin singleton")]
public class SeerrParentalAdultTests
{
    private const int Adult = 701;
    private const int Plain = 702;
    private const int Unstated = 703;

    private sealed class Lab : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        private readonly IntegrationTransport _transport;
        private readonly TmdbResponseCache _tmdb;
        private readonly Mock<IUserManager> _users = new();
        private readonly User _kid = new("kid", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 12 };

        public SeerrParentalFilter Filter { get; }
        public Dictionary<string, string> Answers { get; } = new(StringComparer.Ordinal);
        public ConcurrentQueue<string> Lookups { get; } = new();
        public ConcurrentQueue<string> Writes { get; } = new();
        /// <summary>Answers a lookup in place of <see cref="Answers"/>, when it has an answer.</summary>
        public Func<string, Task<HttpResponseMessage>?> Instead { get; set; } = _ => null;
        public string TmdbKey { set => _plugin.Plugin.Configuration.TMDB_API_KEY = value; }

        public Lab(bool tmdbKey)
        {
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            var config = _plugin.Plugin.Configuration;
            config.JellyseerrEnabled = true;
            config.JellyseerrAutoImportUsers = false;
            config.JellyseerrUrls = "http://seerr.invalid";
            config.JellyseerrApiKey = "seerr-key";
            config.TMDB_API_KEY = tmdbKey ? "tmdb-key" : string.Empty;
            config.AddRequestedMediaToWatchlist = true;
            config.SpoilerAutoEnableOnSeerrRequest = false;
            _transport = new IntegrationTransport((request, _) =>
            {
                var uri = request.RequestUri!;
                if (uri.AbsolutePath == "/api/v1/user") return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] {
                    new { id = 27, jellyfinUserId = _kid.Id.ToString("N"), permissions = (int)(JellyseerrPermission.REQUEST | JellyseerrPermission.VIEW_ISSUES) } } })));
                if (request.Method != HttpMethod.Get)
                {
                    Writes.Enqueue(uri.AbsolutePath);
                    return Task.FromResult(IntegrationTransport.Response("{\"id\":99}", 201));
                }

                Lookups.Enqueue(uri.Host + uri.AbsolutePath);
                if (Instead(uri.AbsolutePath) is { } instead) return instead;
                return Task.FromResult(Answers.TryGetValue(uri.AbsolutePath, out var body) ? IntegrationTransport.Response(body) : IntegrationTransport.Response("{}", 404));
            });
            _tmdb = new TmdbResponseCache(_transport, TimeProvider.System);
            _users.Setup(u => u.GetUserById(_kid.Id)).Returns(_kid);
            var server = new Mock<IServerConfigurationManager>();
            server.Setup(s => s.Configuration).Returns(new ServerConfiguration { MetadataCountryCode = "US" });
            Filter = new SeerrParentalFilter(_transport, _users.Object, new Mock<ILocalizationManager>().Object, server.Object, _plugin.Core.Logger);
            foreach (var (id, adult) in new (int, bool?)[] { (Adult, true), (Plain, false), (Unstated, null) })
            {
                var flag = adult == null ? string.Empty : ",\"adult\":" + (adult.Value ? "true" : "false");
                Answers["/3/movie/" + id] = "{\"id\":" + id + flag + ",\"release_dates\":{\"results\":[]}}";
                Answers["/3/movie/" + id + "/release_dates"] = "{\"id\":" + id + ",\"results\":[]}";
                Answers["/api/v1/movie/" + id] = "{\"id\":" + id + flag + ",\"releases\":{\"results\":[]}}";
                Answers["/api/v1/movie/" + id + "/ratingscombined"] = "{\"rt\":{\"title\":\"Title\",\"criticsScore\":1}}";
                Answers["/api/v1/movie/" + id + "/similar"] = "{\"results\":[]}";
                Answers["/api/v1/issue/" + id] = "{\"id\":" + id + ",\"media\":{\"mediaType\":\"movie\",\"tmdbId\":" + id + "}}";
            }
        }

        // ASP.NET creates a controller per request.
        public JeSeerrController Request()
        {
            var controller = (JeSeerrController)ApiAssetTests.Controller(typeof(JeSeerrController), _plugin.Core, _transport, _users.Object, Filter, _tmdb, _plugin.Core.Manager);
            controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
                new Claim("Jellyfin-UserId", _kid.Id.ToString()), new Claim(ClaimTypes.Role, "User")], "test"));
            return controller;
        }

        /// <summary>A series as Seerr has it: unrated, without a word on whether it is for adults only.</summary>
        public void AddSeries(int id)
        {
            Answers["/api/v1/tv/" + id] = "{\"id\":" + id + ",\"contentRatings\":{\"results\":[]},\"keywords\":[],\"genres\":[]}";
            Answers["/api/v1/tv/" + id + "/similar"] = "{\"results\":[]}";
        }

        public void TmdbSaysAdult(int id) => Answers["/3/tv/" + id] = "{\"id\":" + id + ",\"adult\":true,\"content_ratings\":{\"results\":[]}}";

        public void BlockTag(string tag)
        {
            _kid.AddDefaultPreferences();
            _kid.SetPreference(Jellyfin.Database.Implementations.Enums.PreferenceKind.BlockedTags, [tag]);
        }

        public Task<ParentalTitleBatch.Verdict?> Permitted(params int[] movies)
            => ParentalTitleBatch.PermittedAsync(Filter, movies.Select(id => ((string, int)?)("movie", id)), _kid.Id.ToString(), id => _users.Object.GetUserById(id), default);

        public void Dispose() { SeerrCaches.ClearAllSeerrCachesOnConfigChange(); _tmdb.Dispose(); _transport.Dispose(); _plugin.Dispose(); }
    }

    private static readonly Dictionary<string, Func<JeSeerrController, int, Task<IActionResult>>> Surfaces = new()
    {
        ["request"] = (c, id) => c.JellyseerrRequest(JsonSerializer.SerializeToElement(new { mediaType = "movie", mediaId = id })),
        ["watchlist"] = (c, id) => c.AddJellyseerrWatchlist(JsonSerializer.SerializeToElement(new { mediaType = "movie", tmdbId = id })),
        ["detail"] = (c, id) => c.GetMovie(id),
        ["ratings"] = (c, id) => c.GetMovieRatingsCombined(id),
        ["similar"] = (c, id) => c.GetSimilarMovies(id),
        ["issue"] = (c, id) => c.GetJellyseerrIssueById(id),
        ["tmdb"] = (c, id) => c.ProxyTmdbRequest("movie/" + id),
    };

    private static bool Refused(IActionResult result) => result is ObjectResult { StatusCode: 403 } or StatusCodeResult { StatusCode: 403 };

    public static TheoryData<string, bool> EverySurface()
    {
        var data = new TheoryData<string, bool>();
        foreach (var surface in Surfaces.Keys)
        {
            data.Add(surface, true);
            if (surface != "tmdb") data.Add(surface, false);    // the passthrough needs the key
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(EverySurface))]
    public async Task AnUnratedAdultMovieIsRefusedOnEverySurface(string surface, bool tmdbKey)
    {
        using var lab = new Lab(tmdbKey);
        Assert.True(Refused(await Surfaces[surface](lab.Request(), Adult)), "the adult movie");
        // From the kept answer too.
        Assert.True(Refused(await Surfaces[surface](lab.Request(), Adult)), "the adult movie, again");
        // A movie of which no source says whether it is adult could not be checked.
        Assert.True(Refused(await Surfaces[surface](lab.Request(), Unstated)), "the movie without the mark");
        Assert.Empty(lab.Writes);
        Assert.False(Refused(await Surfaces[surface](lab.Request(), Plain)), "the plain movie");
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ACalendarOrDownloadRowTellsAnAdultTitleFromOneThatCouldNotBeChecked(bool tmdbKey)
    {
        using var lab = new Lab(tmdbKey);
        var verdict = (await lab.Permitted(Adult, Plain))!;
        Assert.Equal([("movie", Plain)], verdict.Titles);
        Assert.False(verdict.SomeUnchecked);
        Assert.Equal(2, lab.Lookups.Count);    // one lookup per title

        verdict = (await lab.Permitted(Unstated, Plain))!;
        Assert.Equal([("movie", Plain)], verdict.Titles);
        Assert.True(verdict.SomeUnchecked);
    }

    // Seerr passes the mark on for movies only: its series never carry one, and are not hidden for that. TMDB's do.
    [Fact]
    public async Task ASeriesIsRefusedByTmdbsMarkAndASeerrBodyWithoutOneDoesNotEraseIt()
    {
        const string Series = "/api/v1/tv/801";
        using (var seerrOnly = new Lab(tmdbKey: false))
        {
            seerrOnly.Answers[Series] = "{\"id\":801,\"contentRatings\":{\"results\":[]}}";
            Assert.False(Refused(await seerrOnly.Request().GetTvShow(801)));
        }

        using var lab = new Lab(tmdbKey: true);
        lab.Answers[Series] = "{\"id\":801,\"contentRatings\":{\"results\":[]}}";
        lab.Answers["/3/tv/801"] = "{\"id\":801,\"adult\":true,\"content_ratings\":{\"results\":[]}}";
        lab.Answers["/3/tv/801/content_ratings"] = "{\"id\":801,\"results\":[]}";
        Assert.True(Refused(await lab.Request().ProxyTmdbRequest("tv/801")));
        Assert.True(Refused(await lab.Request().GetTvShow(801)));
        Assert.True(Refused(await lab.Request().ProxyTmdbRequest("tv/801")));
    }

    // Whether a child may open a series does not depend on which row it was opened from first.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AnAdultSeriesIsRefusedAlsoWhenItIsFirstOpenedFromSeerr(bool tagRules)
    {
        using var lab = new Lab(tmdbKey: true);
        if (tagRules) lab.BlockTag("gore");
        const string Keywords = ",\"keywords\":[],\"genres\":[]";
        foreach (var (id, adult) in new[] { (801, true), (802, false) })
        {
            lab.Answers["/api/v1/tv/" + id] = "{\"id\":" + id + ",\"contentRatings\":{\"results\":[]}" + Keywords + "}";
            lab.Answers["/api/v1/tv/" + id + "/similar"] = "{\"results\":[]}";
            lab.Answers["/3/tv/" + id] = "{\"id\":" + id + ",\"adult\":" + (adult ? "true" : "false") + ",\"content_ratings\":{\"results\":[]}}";
        }

        Assert.True(Refused(await lab.Request().GetTvShow(801)), "its page");
        Assert.True(Refused(await lab.Request().GetSimilarTvShows(801)), "what is like it");
        // TMDB is asked once for a series, not at each look.
        lab.Lookups.Clear();
        for (var look = 0; look < 3; look++) Assert.False(Refused(await lab.Request().GetTvShow(802)), "another series");
        Assert.Single(lab.Lookups, "api.themoviedb.org/3/tv/802");
    }

    // As without a TMDB key: a series is not hidden because TMDB cannot be asked. The next one does not ask it again at once.
    [Fact]
    public async Task ASeriesTmdbSaysNothingAboutIsShown()
    {
        using var lab = new Lab(tmdbKey: true);
        lab.Answers["/api/v1/tv/803"] = "{\"id\":803,\"contentRatings\":{\"results\":[]}}";
        for (var look = 0; look < 3; look++) Assert.False(Refused(await lab.Request().GetTvShow(803)));
        Assert.Single(lab.Lookups, "api.themoviedb.org/3/tv/803");
    }

    // What is known of a series stays: only whether it is adult is asked for, and only once TMDB can say. That is at once
    // after the administrator enters a key, or corrects it.
    [Theory]
    [InlineData("", true)]
    [InlineData("", false)]
    [InlineData("wrong", true)]
    [InlineData("wrong", false)]
    public async Task ATmdbKeyCountsForTheSeriesThatAreKnownAlready(string before, bool tagRules)
    {
        using var lab = new Lab(tmdbKey: true) { TmdbKey = before };
        if (tagRules) lab.BlockTag("gore");
        lab.AddSeries(804);
        for (var look = 0; look < 2; look++) Assert.False(Refused(await lab.Request().GetSimilarTvShows(804)), "TMDB cannot say");
        Assert.True(lab.Lookups.Count(asked => asked.EndsWith("/3/tv/804", StringComparison.Ordinal)) <= 1, "TMDB was asked again at once");

        lab.TmdbSaysAdult(804);
        lab.TmdbKey = "right";
        lab.Lookups.Clear();
        for (var look = 0; look < 2; look++) Assert.True(Refused(await lab.Request().GetSimilarTvShows(804)), "TMDB can say");
        Assert.Equal(["api.themoviedb.org/3/tv/804"], lab.Lookups);
    }

    // The administrator saves the key while the series is looked up: TMDB was not asked with it yet.
    [Fact]
    public async Task AKeyThatIsSavedDuringTheLookupCountsForItToo()
    {
        using var lab = new Lab(tmdbKey: false);
        lab.AddSeries(806);
        lab.TmdbSaysAdult(806);
        lab.Instead = path =>
        {
            if (path == "/api/v1/tv/806") lab.TmdbKey = "right";
            return null;
        };
        Assert.True(Refused(await lab.Request().GetSimilarTvShows(806)));
    }

    // Two children meet one series: TMDB does not answer for the first and does for the second.
    [Fact]
    public async Task WhatAnotherLookLearntMeanwhileCounts()
    {
        using var lab = new Lab(tmdbKey: true);
        lab.AddSeries(805);
        lab.TmdbSaysAdult(805);
        var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var goOn = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var looks = 0;
        async Task<HttpResponseMessage> Fails()
        {
            asked.SetResult();
            await goOn.Task;
            return IntegrationTransport.Response("{}", 500);
        }

        lab.Instead = path => path == "/3/tv/805" && Interlocked.Increment(ref looks) == 1 ? Fails() : null;
        var page = lab.Request().GetTvShow(805);
        await asked.Task.WaitAsync(Until.Hang);
        Assert.True(Refused(await lab.Request().GetSimilarTvShows(805).WaitAsync(Until.Hang)));
        goOn.SetResult();
        Assert.True(Refused(await page.WaitAsync(Until.Hang)));
    }
}
