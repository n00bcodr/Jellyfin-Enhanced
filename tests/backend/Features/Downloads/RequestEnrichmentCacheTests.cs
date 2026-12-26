using JE.Tests.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using static JE.Tests.Features.Downloads.ApiRequestRowsTests;

namespace JE.Tests.Features.Downloads;

/// <summary>The title details kept for the Requests page.</summary>
[Collection("Plugin singleton")]
public class RequestEnrichmentCacheTests
{
    // An older list is shown as a page opens, with the titles from when it was read.
    [Fact]
    public void TitleDetailsWhoseTimeIsOverStayWhileThereIsRoom()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        lock (SeerrCaches._tmdbEnrichmentCacheLock)
        {
            SeerrCaches._tmdbEnrichmentCache.Clear();
            for (var n = 0; n < 99; n++) SeerrCaches._tmdbEnrichmentCache[$"yesterday:{n}"] = (new SeerrCaches.TmdbEnrichmentResult { Title = "Film" }, DateTime.UtcNow.AddDays(-1));
            SeerrCaches.CacheTmdbEnrichment("today", new SeerrCaches.TmdbEnrichmentResult { Title = "Film" }, SeerrCaches.TmdbEnrichmentGeneration);
            Assert.Equal(100, SeerrCaches._tmdbEnrichmentCache.Count);
        }
    }

    [Fact]
    public async Task TheKeptTitleDetailsAreBoundedEvenWhileAllOfThemAreFresh()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        var title = NewTitleIds(1);
        var now = DateTime.UtcNow;
        lock (SeerrCaches._tmdbEnrichmentCacheLock)
        {
            // 500 titles read within the last minutes, the first one longest ago.
            for (var n = 0; n < 500; n++) SeerrCaches._tmdbEnrichmentCache[$"seed:{n}"] = (new SeerrCaches.TmdbEnrichmentResult { Title = "Film" }, now.AddMilliseconds(n - 500));
        }
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath.StartsWith("/api/v1/movie/")
            ? "{\"title\":\"Newest\",\"releaseDate\":\"2099-05-01\",\"posterPath\":\"/m.jpg\"}"
            : $"{{\"pageInfo\":{{\"results\":1}},\"results\":[{{\"id\":1,\"type\":\"movie\",\"status\":1,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{{\"tmdbId\":{title},\"mediaType\":\"movie\",\"status\":2}},\"requestedBy\":{{\"id\":27}}}}]}}");

        await f.Downloads().GetRequests(take: 20);

        lock (SeerrCaches._tmdbEnrichmentCacheLock)
        {
            Assert.Contains(SeerrCaches._tmdbEnrichmentCache.Values, v => v.Data.Title == "Newest");
            Assert.Equal(500, SeerrCaches._tmdbEnrichmentCache.Count);
            Assert.DoesNotContain("seed:0", SeerrCaches._tmdbEnrichmentCache.Keys);
            Assert.Contains("seed:1", SeerrCaches._tmdbEnrichmentCache.Keys);
        }
    }
}
