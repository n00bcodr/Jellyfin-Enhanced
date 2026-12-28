using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;
using Microsoft.Extensions.DependencyInjection;

namespace JE.Tests.Features.ArrSearch;

[Collection("Plugin singleton")]
public sealed class IntegrationArrSearchTests : IDisposable
{
    private static readonly ArrResolvedItem Movie = new(Guid.NewGuid(), ArrMediaKind.Movie, TmdbId: 27205);
    private static readonly ArrResolvedItem Series = new(Guid.NewGuid(), ArrMediaKind.Series, SeriesTvdbId: 81189);
    private static readonly ArrResolvedItem Episode = Series with { Kind = ArrMediaKind.Episode, SeasonNumber = 1, EpisodeNumber = 2 };
    private static readonly string MovieData = """[{"id":42,"tmdbId":27205,"monitored":true,"hasFile":true}]""";
    private static readonly string SeriesData = """[{"id":7,"tvdbId":81189,"seasons":[{"seasonNumber":0},{"seasonNumber":1,"monitored":true}]}]""";
    private static readonly string Releases = """[{"guid":"guid-xyz","indexerId":4,"title":"Release"}]""";

    private static readonly Guid Caller = Guid.NewGuid();

    private readonly CoreFixture _fixture = new();
    private readonly IntegrationTransport _transport;
    private readonly ConcurrentQueue<Request> _requests = new();
    private readonly TestClock _clock = new();
    private readonly ArrActionService _service;
    private readonly PluginConfiguration _config = new()
    {
        RadarrInstances = JsonSerializer.Serialize(new[] { Instance("movies", "rk") }),
        SonarrInstances = JsonSerializer.Serialize(new[] { Instance("tv", "sk") }),
        ArrSearchManageEnabled = true
    };

    private ArrSearchConfiguration Snapshot => ArrInstanceConfiguration.Capture(_config);

    private Func<Request, CancellationToken, Task<HttpResponseMessage>> _reply = (request, _) => Task.FromResult(Standard(request));

    public IntegrationArrSearchTests()
    {
        _transport = new(async (request, ct) =>
        {
            var captured = new Request(request.Method, request.RequestUri!.PathAndQuery,
                request.Headers.GetValues("X-Api-Key").Single(),
                request.Content == null ? null : JsonNode.Parse(await request.Content.ReadAsStringAsync(ct)));
            _requests.Enqueue(captured);
            return await _reply(captured, ct);
        });
        _service = new ArrActionService(_transport, _fixture.Logger, _clock);
    }

    public void Dispose()
    {
        _transport.Dispose();
        _fixture.Dispose();
    }

    [Fact]
    public async Task MovieAutoSearchWritesOnceAndMissingIdentityDoesNotLookUp()
    {
        var result = await _service.DispatchAutoSearchAsync(Movie, Snapshot, null, default);
        Assert.Equal("MoviesSearch", Assert.Single(result.Dispatched).CommandName);
        Assert.Empty(result.Errors);
        var command = Assert.Single(_requests, request => request.Method == HttpMethod.Post);
        Assert.Equal(("/api/v3/command", "rk", 42), (command.Path, command.Key, command.Body!["movieIds"]![0]!.GetValue<int>()));
        var count = _transport.Calls;
        await _service.DispatchAutoSearchAsync(Movie with { TmdbId = null }, Snapshot, null, default);
        Assert.Equal(count, _transport.Calls);
    }

    [Fact]
    public async Task OverallAutoBudgetPreservesDispatchesAndReportsOnlyTheSentWriteAsUnknown()
    {
        _config.RadarrInstances = JsonSerializer.Serialize(new[] { Instance("first", "one"), Instance("late", "two"), Instance("unreached", "three") });
        _reply = async (request, ct) =>
        {
            if (request.Method == HttpMethod.Post && request.Key == "two")
            {
                Assert.NotNull(request.Body);
                _clock.ExpireBudget!();
                await Task.Delay(Timeout.Infinite, ct);
            }
            return Standard(request);
        };

        var result = await _service.DispatchAutoSearchAsync(Movie, Snapshot, null, default);
        Assert.Equal("first", Assert.Single(result.Dispatched).InstanceName);
        Assert.Collection(result.Errors, error =>
        {
            Assert.Equal("late", error.InstanceName);
            Assert.True(error.OutcomeUnknown);
        }, error =>
        {
            Assert.Equal("unreached", error.InstanceName);
            Assert.Equal("not attempted (time budget)", error.Reason);
            Assert.False(error.OutcomeUnknown);
        });
        Assert.DoesNotContain(_requests, request => request.Key == "three" && request.Method == HttpMethod.Post);
    }

    [Fact]
    public async Task UntrackedMovieDoesNotWrite()
    {
        _reply = (_, _) => Task.FromResult(IntegrationTransport.Response("[]"));
        var result = await _service.DispatchAutoSearchAsync(Movie, Snapshot, null, default);
        Assert.Empty(result.Dispatched);
        Assert.Equal("not tracked in any configured instance", Assert.Single(result.Errors).Reason);
        Assert.Equal(HttpMethod.Get, Assert.Single(_requests).Method);
    }

    [Theory]
    [InlineData(null, null, 701)]
    [InlineData(900, null, 901)]
    [InlineData(800, 3, 701, 702)]
    public async Task EpisodeUsesProviderMatchThenExpandsRange(int? providerId, int? end, params int[] expected)
    {
        Respond(request => request.Path.StartsWith("/api/v3/episode?", StringComparison.Ordinal)
            ? IntegrationTransport.Response("""
                [{"id":701,"seasonNumber":1,"episodeNumber":2,"tvdbId":800},{"id":702,"seasonNumber":1,"episodeNumber":3},
                 {"id":901,"seasonNumber":2,"episodeNumber":8,"tvdbId":900}]
                """)
            : Standard(request));
        var result = await _service.DispatchAutoSearchAsync(Episode with { EpisodeTvdbId = providerId, EpisodeNumberEnd = end }, Snapshot, "tv", default);
        Assert.Equal("EpisodeSearch", Assert.Single(result.Dispatched).CommandName);
        var sent = Assert.Single(_requests, request => request.Method == HttpMethod.Post);
        Assert.Equal(JsonSerializer.Serialize(expected), sent.Body!["episodeIds"]!.ToJsonString());
    }

    /// <summary>Conflicting episode ordering blocks writes and queue reads for that Sonarr instance.</summary>
    [Theory]
    [InlineData(2, 2)]
    [InlineData(1, 8)]
    public async Task RefusesMultiEpisodeFileWhenProviderMatchUsesDifferentNumbers(int season, int episode)
    {
        var rows = JsonSerializer.Serialize(new[]
        {
            new { id = 901, seasonNumber = season, episodeNumber = episode, tvdbId = 900 },
            new { id = 702, seasonNumber = 1, episodeNumber = 3, tvdbId = 801 }
        });
        Respond(request => request.Path.StartsWith("/api/v3/episode?", StringComparison.Ordinal)
            ? IntegrationTransport.Response(rows)
            : Standard(request));
        var item = Episode with { EpisodeTvdbId = 900, EpisodeNumberEnd = 3 };

        var search = await _service.DispatchAutoSearchAsync(item, Snapshot, "tv", default);
        var status = await _service.GetStatusAsync(item, Snapshot, default);
        var context = await _service.BuildContextAsync(item, Snapshot, default);

        const string reason = "Sonarr numbers this multi-episode file differently; act on it in Sonarr";
        Assert.Empty(search.Dispatched);
        var error = Assert.Single(search.Errors);
        Assert.Equal(("tv", reason), (error.InstanceName, error.Reason));
        // A definite answer, not an unreadable instance: Manage names the reason and doesn't offer Try again.
        Assert.Empty(context.Targets);
        Assert.True(context.ResolutionComplete);
        Assert.Equal(reason, Assert.Single(context.Errors).Reason);
        Assert.True(status.IsComplete);
        Assert.Empty(status.Items);
        Assert.Empty(status.Errors);
        Assert.All(_requests, request => Assert.Equal(HttpMethod.Get, request.Method));
        Assert.DoesNotContain(_requests, request => request.Path.StartsWith("/api/v3/queue", StringComparison.Ordinal));
    }

    [Fact]
    public async Task SeasonSearchIncludesSpecials()
    {
        var season = Series with { Kind = ArrMediaKind.Season, SeasonNumber = 0 };
        var result = await _service.DispatchAutoSearchAsync(season, Snapshot, "tv", default);
        Assert.Equal("SeasonSearch", Assert.Single(result.Dispatched).CommandName);
        var sent = Assert.Single(_requests, request => request.Method == HttpMethod.Post);
        Assert.Equal(7, sent.Body!["seriesId"]!.GetValue<int>());
        Assert.Equal(0, sent.Body["seasonNumber"]!.GetValue<int>());
    }

    [Fact]
    public async Task ListingAndGrabUseOpaqueItemBoundExpiringKeys()
    {
        var list = await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default);
        var release = Assert.Single(list.Releases);
        Assert.Equal(22, release.Key.Length);
        var dto = JsonSerializer.Serialize(list);
        Assert.DoesNotContain("guid", dto);
        Assert.DoesNotContain("indexerId", dto);
        var wrongItem = await _service.GrabAsync(Movie with { ItemId = Guid.NewGuid() }, Snapshot, release.Key, Caller, default);
        Assert.Equal(("This release belongs to another item.", 400), (wrongItem.Error, wrongItem.Status));
        Assert.Equal(410, (await _service.GrabAsync(Movie, Snapshot, new string('x', 22), Caller, default)).Status);
        Assert.Equal(200, (await _service.GrabAsync(Movie, Snapshot, release.Key, Caller, default)).Status);
        var sent = Assert.Single(_requests, request => request.Method == HttpMethod.Post);
        Assert.Equal("/api/v3/release", sent.Path);
        Assert.Equal("guid-xyz", sent.Body!["guid"]!.GetValue<string>());
        Assert.Equal(4, sent.Body["indexerId"]!.GetValue<int>());
        _clock.Now += TimeSpan.FromMinutes(30);
        Assert.Equal(410, (await _service.GrabAsync(Movie, Snapshot, release.Key, Caller, default)).Status);
        Assert.Single(_requests, request => request.Method == HttpMethod.Post);
    }

    [Fact]
    public async Task ListingCapsRowsAndEvictsWholeLeastRecentlyUsedLists()
    {
        var large = JsonSerializer.Serialize(Enumerable.Range(0, ArrReleaseHandles.MaxRows + 1)
            .Select(index => new { guid = $"release-{index}", indexerId = 4 }));
        Respond(request => request.Path.StartsWith("/api/v3/release?", StringComparison.Ordinal)
            ? IntegrationTransport.Response(large)
            : Standard(request));
        var first = await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default);
        Assert.True(first.Truncated);
        Assert.Equal(2000, first.Releases.Count);
        Respond(Standard);
        var second = await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default);
        for (var index = 2; index < ArrReleaseHandles.MaxListings; index++)
            await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default);
        Assert.Equal(200, (await _service.GrabAsync(Movie, Snapshot, first.Releases[^1].Key, Caller, default)).Status);
        await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default);
        Assert.Equal(410, (await _service.GrabAsync(Movie, Snapshot, Assert.Single(second.Releases).Key, Caller, default)).Status);
        Assert.Equal(200, (await _service.GrabAsync(Movie, Snapshot, first.Releases[0].Key, Caller, default)).Status);
    }

    [Fact]
    public async Task ListingRetainsResolutionError()
    {
        Respond(_ => IntegrationTransport.Response(status: 401));
        var list = await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default);
        Assert.Equal("authentication failed (401)", list.Error);
        Assert.Equal("/api/v3/movie?tmdbId=27205", Assert.Single(_requests).Path);
    }

    [Theory]
    [InlineData("movies", "http://127.0.0.2")]
    [InlineData("new-name", "http://127.0.0.1")]
    public async Task ParsedInstanceChangeExpiresHandles(string name, string url)
    {
        var key = Assert.Single((await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default)).Releases).Key;
        _config.RadarrInstances = JsonSerializer.Serialize(new[] { Instance(name, "replacement", url) });
        var count = _transport.Calls;
        Assert.Equal(("This release list has expired. Search again.", 410),
            Pair(await _service.GrabAsync(Movie, Snapshot, key, Caller, default)));
        Assert.Equal(count, _transport.Calls);
    }

    [Fact]
    public async Task SaveInvalidatesHandlesAndAnInFlightListing()
    {
        var key = Assert.Single((await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default)).Releases).Key;
        var reached = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var finish = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _reply = async (request, cancellation) =>
        {
            if (request.Path.StartsWith("/api/v3/release?", StringComparison.Ordinal))
            {
                reached.SetResult();
                await finish.Task.WaitAsync(cancellation);
            }
            return Standard(request);
        };
        var pending = _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default);
        await reached.Task.WaitAsync(Until.Hang);
        ArrInstanceConfiguration.Invalidate();
        _config.RadarrInstances = JsonSerializer.Serialize(new[] { Instance("movies", "new-key", "http://127.0.0.2") });
        finish.SetResult();
        var stale = await pending;
        Assert.Equal("This release list has expired. Search again.", stale.Error);
        Assert.Empty(stale.Releases);
        var count = _transport.Calls;
        Assert.Equal(410, (await _service.GrabAsync(Movie, Snapshot, key, Caller, default)).Status);
        Assert.Equal(count, _transport.Calls);
    }

    [Theory]
    [InlineData(ArrMediaKind.Movie, "/api/v3/movie/editor", "movieIds", "[42]")]
    [InlineData(ArrMediaKind.Series, "/api/v3/series/editor", "seriesIds", "[7]")]
    [InlineData(ArrMediaKind.Episode, "/api/v3/episode/monitor", "episodeIds", "[701,702]")]
    public async Task MonitorWritesTheCorrectEditorBody(ArrMediaKind kind, string path, string field, string ids)
    {
        var item = kind switch { ArrMediaKind.Movie => Movie, ArrMediaKind.Series => Series, _ => Episode with { EpisodeNumberEnd = 3 } };
        var result = await _service.SetMonitoredAsync(item, Snapshot, false, item.IsRadarr ? "movies" : "tv", default);
        Assert.Equal("unmonitor", Assert.Single(result.Dispatched).CommandName);
        var write = Assert.Single(_requests, request => request.Method == HttpMethod.Put);
        Assert.Equal(path, write.Path);
        Assert.Equal(ids, write.Body![field]!.ToJsonString());
        Assert.False(write.Body["monitored"]!.GetValue<bool>());
    }

    [Theory]
    [InlineData(1, null)]
    [InlineData(4, "season not found")]
    public async Task MonitorSeasonPreservesOtherFields(int season, string? expectedError)
    {
        Respond(request => request.Path == "/api/v3/series/7" && request.Method == HttpMethod.Get
            ? IntegrationTransport.Response("""{"id":7,"title":"Title","seasons":[{"seasonNumber":0,"monitored":true},{"seasonNumber":1,"monitored":true}]}""")
            : Standard(request));
        var result = await _service.SetMonitoredAsync(Series with { Kind = ArrMediaKind.Season, SeasonNumber = season },
            Snapshot, false, "tv", default);
        var writes = _requests.Where(request => request.Method == HttpMethod.Put);
        if (expectedError != null)
        {
            Assert.Equal(expectedError, Assert.Single(result.Errors).Reason);
            Assert.Empty(writes);
            return;
        }
        Assert.Single(result.Dispatched);
        var write = Assert.Single(writes);
        Assert.Equal("/api/v3/series/7", write.Path);
        Assert.Equal("""{"id":7,"title":"Title","seasons":[{"seasonNumber":0,"monitored":true},{"seasonNumber":1,"monitored":false}]}""", write.Body!.ToJsonString());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task MonitorBudgetCoversTheLockedReadAndMarksOnlyASentWriteUnknown(bool duringWrite)
    {
        _reply = async (request, ct) =>
        {
            var seriesRead = request.Method == HttpMethod.Get && request.Path == "/api/v3/series/7";
            if (duringWrite ? request.Method == HttpMethod.Put : seriesRead)
            {
                _clock.ExpireBudget!();
                await Task.Delay(Timeout.Infinite, ct);
            }
            return seriesRead
                ? IntegrationTransport.Response("""{"id":7,"seasons":[{"seasonNumber":1,"monitored":true}]}""")
                : Standard(request);
        };

        var result = await _service.SetMonitoredAsync(Series with { Kind = ArrMediaKind.Season, SeasonNumber = 1 },
            Snapshot, false, "tv", default);
        Assert.Empty(result.Dispatched);
        var error = Assert.Single(result.Errors);
        Assert.Equal(duringWrite, error.OutcomeUnknown);
        Assert.Equal(duringWrite ? ArrHttp.OutcomeUnknown : "timeout", error.Reason);
        Assert.Equal(duringWrite ? 1 : 0, _requests.Count(request => request.Method == HttpMethod.Put));
    }

    [Theory]
    [InlineData("[]", null)]
    [InlineData("{}", "invalid response")]
    [InlineData("", "invalid response")]
    public async Task OnlyAnEmptyListSaysThatThereAreNoReleases(string body, string? error)
    {
        Respond(request => request.Path == "/api/v3/release?movieId=42" ? IntegrationTransport.Response(body) : Standard(request));
        var list = await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default);
        Assert.Empty(list.Releases);
        Assert.Equal(error, list.Error);
    }

    /// <summary>Sonarr can save a monitoring change before the read that builds its response fails.</summary>
    [Theory]
    [InlineData(ArrMediaKind.Season, "applied")]
    [InlineData(ArrMediaKind.Season, "unchanged")]
    [InlineData(ArrMediaKind.Season, "unreadable")]
    [InlineData(ArrMediaKind.Episode, "applied")]
    [InlineData(ArrMediaKind.Episode, "unchanged")]
    [InlineData(ArrMediaKind.Episode, "half applied")]
    [InlineData(ArrMediaKind.Episode, "unreadable")]
    public async Task Monitor500ReadsBackTheRequestedFlags(ArrMediaKind kind, string outcome)
    {
        var item = Episode with { Kind = kind, EpisodeNumberEnd = 3 };
        var path = kind == ArrMediaKind.Season ? "/api/v3/series/7" : "/api/v3/episode?seriesId=7&seasonNumber=1";
        var sent = false;
        var monitored = true;
        Respond(request =>
        {
            if (request.Method == HttpMethod.Put)
            {
                sent = true;
                if (outcome == "applied")
                    monitored = false;
                return IntegrationTransport.Response(status: 500);
            }
            if (kind == ArrMediaKind.Season && sent && outcome == "unchanged"
                && request.Path == "/api/v3/episode?seriesId=7&seasonNumber=1")
                return IntegrationTransport.Response("""[{"id":701,"monitored":true},{"id":702,"monitored":true}]""");
            if (request.Path != path)
                return Standard(request);
            if (sent && outcome == "unreadable")
                return IntegrationTransport.Response(status: 503);
            var flag = monitored ? "true" : "false";
            var second = sent && outcome == "half applied" ? "false" : flag;
            return IntegrationTransport.Response(kind == ArrMediaKind.Season
                ? $$"""{"id":7,"seasons":[{"seasonNumber":1,"monitored":{{flag}}}]}"""
                : $$"""[{"id":701,"seasonNumber":1,"episodeNumber":2,"monitored":{{flag}}},{"id":702,"seasonNumber":1,"episodeNumber":3,"monitored":{{second}}}]""");
        });

        var result = await _service.SetMonitoredAsync(item, Snapshot, false, "tv", default);
        if (outcome == "applied")
        {
            Assert.Empty(result.Errors);
            Assert.Equal("unmonitor", Assert.Single(result.Dispatched).CommandName);
        }
        else
        {
            Assert.Empty(result.Dispatched);
            var error = Assert.Single(result.Errors);
            Assert.Equal(outcome != "unchanged", error.OutcomeUnknown);
            Assert.Equal(outcome != "unchanged" ? ArrHttp.OutcomeUnknown : "HTTP 500", error.Reason);
        }
        Assert.Single(_requests, request => request.Method == HttpMethod.Put);
        Assert.Equal(2, _requests.Count(request => request.Method == HttpMethod.Get && request.Path == path));
    }

    /// <summary>An unchanged season flag can hide an episode update after a sent Sonarr write.</summary>
    [Theory]
    [InlineData("""[{"id":701,"monitored":false},{"id":702,"monitored":false}]""", true)]
    [InlineData("""[{"id":701,"monitored":true},{"id":702,"monitored":false}]""", true)]
    [InlineData(null, true)]
    [InlineData("""[{"id":701,"monitored":true},{"id":702}]""", true)]
    [InlineData("""[{"id":701,"monitored":true},{"id":702,"monitored":true}]""", false)]
    [InlineData("[]", false)]
    public async Task SeasonMonitor500ChecksEpisodesWhenTheSeasonIsUnchanged(string? episodes, bool unknown)
    {
        const string episodePath = "/api/v3/episode?seriesId=7&seasonNumber=1";
        Respond(request => request.Path switch
        {
            "/api/v3/series/7" when request.Method == HttpMethod.Put => IntegrationTransport.Response(status: 500),
            "/api/v3/series/7" => IntegrationTransport.Response("""{"id":7,"seasons":[{"seasonNumber":1,"monitored":true}]}"""),
            episodePath => episodes == null ? IntegrationTransport.Response(status: 503) : IntegrationTransport.Response(episodes),
            _ => Standard(request)
        });

        var item = Series with { Kind = ArrMediaKind.Season, SeasonNumber = 1 };
        var result = await _service.SetMonitoredAsync(item, Snapshot, false, "tv", default);
        Assert.Empty(result.Dispatched);
        var error = Assert.Single(result.Errors);
        Assert.Equal(unknown, error.OutcomeUnknown);
        Assert.Equal(unknown ? ArrHttp.OutcomeUnknown : "HTTP 500", error.Reason);
        Assert.Single(_requests, request => request.Method == HttpMethod.Put);
        Assert.Single(_requests, request => request.Method == HttpMethod.Get && request.Path == episodePath);
        if (unknown)
        {
            var retry = await _service.SetMonitoredAsync(item, Snapshot, false, "tv", default);
            Assert.Empty(retry.Dispatched);
            Assert.Contains("hasn't settled yet", Assert.Single(retry.Errors).Reason);
            Assert.Single(_requests, request => request.Method == HttpMethod.Put);
        }
    }

    /// <summary>A sent Sonarr monitor write can still apply after its caller times out.</summary>
    [Theory]
    [InlineData(ArrMediaKind.Season, ArrMediaKind.Season, false)]
    [InlineData(ArrMediaKind.Series, ArrMediaKind.Season, false)]
    [InlineData(ArrMediaKind.Season, ArrMediaKind.Season, true)]
    [InlineData(ArrMediaKind.Season, ArrMediaKind.Episode, false)]
    [InlineData(ArrMediaKind.Episode, ArrMediaKind.Season, false)]
    public async Task UncertainSeriesMonitorRefusesTheNextWriteUntilExpiryOrSettingsSave(
        ArrMediaKind firstKind, ArrMediaKind secondKind, bool saveSettings)
    {
        var season = Series with { Kind = ArrMediaKind.Season, SeasonNumber = 1 };
        var firstItem = firstKind switch
        {
            ArrMediaKind.Season => season,
            ArrMediaKind.Episode => Episode,
            _ => Series
        };
        var secondItem = secondKind == ArrMediaKind.Episode ? Episode : season;
        var writes = 0;
        _reply = async (request, ct) =>
        {
            if (request.Method == HttpMethod.Put && ++writes == 1)
            {
                _clock.ExpireBudget!();
                await Task.Delay(Timeout.Infinite, ct);
            }
            return request.Path == "/api/v3/series/7"
                ? IntegrationTransport.Response("""{"id":7,"seasons":[{"seasonNumber":1,"monitored":true}]}""")
                : Standard(request);
        };

        var first = await _service.SetMonitoredAsync(firstItem, Snapshot, false, "tv", default);
        Assert.True(Assert.Single(first.Errors).OutcomeUnknown);

        var second = await _service.SetMonitoredAsync(secondItem, Snapshot, false, "tv", default);
        Assert.Empty(second.Dispatched);
        var refusal = Assert.Single(second.Errors);
        Assert.False(refusal.OutcomeUnknown);
        Assert.Contains("previous change", refusal.Reason);
        Assert.Equal(1, writes);

        if (saveSettings)
            ArrInstanceConfiguration.Invalidate();
        else
            _clock.Now += TimeSpan.FromMinutes(2);
        var retry = await _service.SetMonitoredAsync(secondItem, Snapshot, false, "tv", default);
        Assert.Empty(retry.Errors);
        Assert.Single(retry.Dispatched);
        Assert.Equal(2, writes);
    }

    // Until a monitor change waits for the one that holds its series, or has ended without waiting.
    internal static Task QueuesForTheSeries(ArrActionService service, Task change)
    {
        const System.Reflection.BindingFlags Private = System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic;
        var gate = typeof(ArrActionService).GetField("_monitorGate", Private)!.GetValue(service)!;
        var locks = (System.Collections.IDictionary)typeof(ArrActionService).GetField("_monitorLocks", Private)!.GetValue(service)!;
        return Until.True(() =>
        {
            lock (gate)
                return change.IsCompleted || locks.Values.Cast<object>().Any(entry =>
                    Until.Queue((SemaphoreSlim)entry.GetType().GetProperty("Semaphore")!.GetValue(entry)!) > 0);
        }, "the second change waits for the first");
    }

    [Fact]
    public async Task EpisodeMonitorWaitsForAHeldSeasonWrite()
    {
        var season = Series with { Kind = ArrMediaKind.Season, SeasonNumber = 1 };
        var seasonWriting = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var finishSeason = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var episodeResolved = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var writes = new ConcurrentQueue<string>();
        _reply = async (request, ct) =>
        {
            if (request.Method == HttpMethod.Put)
            {
                if (request.Path == "/api/v3/series/7")
                {
                    seasonWriting.SetResult();
                    await finishSeason.Task.WaitAsync(ct);
                }
                writes.Enqueue(request.Path);
            }
            if (request.Path == "/api/v3/episode?seriesId=7&seasonNumber=1")
                episodeResolved.SetResult();
            return request.Path == "/api/v3/series/7"
                ? IntegrationTransport.Response("""{"id":7,"seasons":[{"seasonNumber":1,"monitored":true}]}""")
                : Standard(request);
        };

        var first = _service.SetMonitoredAsync(season, Snapshot, false, "tv", default);
        Task<ArrDispatchResultDto> second;
        try
        {
            await seasonWriting.Task.WaitAsync(Until.Hang);
            second = _service.SetMonitoredAsync(Episode, Snapshot, true, "tv", default);
            await episodeResolved.Task.WaitAsync(Until.Hang);
            await QueuesForTheSeries(_service, second);
        }
        finally { finishSeason.TrySetResult(); }

        Assert.Single((await first).Dispatched);
        Assert.Single((await second).Dispatched);
        Assert.Equal(new[] { "/api/v3/series/7", "/api/v3/episode/monitor" }, writes);
    }

    [Fact]
    public async Task AddMovieSetsProfileRootAndDefaults()
    {
        var result = await _service.AddAsync(Movie, Snapshot, AddRequest(true), default);
        Assert.Null(result.Error);
        Assert.Equal(88, result.ArrId);
        var write = Assert.Single(_requests, request => request.Method == HttpMethod.Post);
        Assert.Equal("/api/v3/movie", write.Path);
        Assert.Equal(27205, write.Body!["tmdbId"]!.GetValue<int>());
        Assert.Equal(4, write.Body["qualityProfileId"]!.GetValue<int>());
        Assert.Equal("/movies", write.Body["rootFolderPath"]!.GetValue<string>());
        Assert.Equal("released", write.Body["minimumAvailability"]!.GetValue<string>());
        Assert.Equal("""{"monitor":"movieOnly","searchForMovie":true}""", write.Body["addOptions"]!.ToJsonString());
    }

    [Theory]
    [InlineData(200, null, "daily")]
    [InlineData(404, "anime", "anime")]
    public async Task AddSeriesSetsSeasonFolderAndAppliesOptionalLanguageAndType(int languageStatus, string? type, string expected)
    {
        Respond(request => request.Path == "/api/v3/languageprofile"
            ? IntegrationTransport.Response("""[{"id":1}]""", languageStatus)
            : Standard(request));
        var add = AddRequest(false);
        add.SeriesType = type;
        add.SearchOnAdd = false;
        var result = await _service.AddAsync(Series, Snapshot, add, default);
        Assert.Null(result.Error);
        var body = Assert.Single(_requests, request => request.Method == HttpMethod.Post).Body!;
        Assert.Equal(expected, body["seriesType"]!.GetValue<string>());
        Assert.True(body["seasonFolder"]!.GetValue<bool>());
        Assert.Equal(languageStatus == 200 ? 1 : (int?)null, body["languageProfileId"]?.GetValue<int>());
        Assert.Equal("""{"monitor":"all","searchForMissingEpisodes":false}""", body["addOptions"]!.ToJsonString());
    }

    /// <summary>A failed add response may follow a successful insert in either arr.</summary>
    [Theory]
    [InlineData(true, "applied")]
    [InlineData(true, "unchanged")]
    [InlineData(true, "unreadable")]
    [InlineData(false, "applied")]
    [InlineData(false, "unchanged")]
    [InlineData(false, "unreadable")]
    public async Task Add500ReadsBackByProviderId(bool radarr, string outcome)
    {
        var path = radarr ? "/api/v3/movie?tmdbId=27205" : "/api/v3/series?tvdbId=81189";
        var applied = false;
        Respond(request =>
        {
            if (request.Method == HttpMethod.Post)
            {
                applied = outcome == "applied";
                return IntegrationTransport.Response(status: 500);
            }
            if (request.Path != path)
                return Standard(request);
            return outcome == "unreadable" ? IntegrationTransport.Response(status: 503)
                : applied ? Standard(request) : IntegrationTransport.Response("[]");
        });

        var result = await _service.AddAsync(radarr ? Movie : Series, Snapshot, AddRequest(radarr), default);
        Assert.Equal(outcome switch
        {
            "applied" => (null, radarr ? 42 : (int?)7, false, false),
            "unchanged" => ("HTTP 500", null, false, false),
            _ => (ArrHttp.OutcomeUnknown, null, false, true)
        }, result);
        Assert.Single(_requests, request => request.Method == HttpMethod.Post);
        Assert.Equal(path, _requests.Last().Path);
    }

    [Theory]
    [InlineData(0, "/movies", null, "Choose a quality profile and root folder.")]
    [InlineData(4, " ", null, "Choose a quality profile and root folder.")]
    [InlineData(4, "/gone", null, "That quality profile or root folder is no longer on movies.")]
    [InlineData(5, "/movies", null, "That quality profile or root folder is no longer on movies.")]
    [InlineData(4, "/movies", "unknown", "Unknown minimum availability.")]
    public async Task AddRefusesInvalidOptions(int profile, string root, string? availability, string expected)
    {
        var add = AddRequest(true);
        add.QualityProfileId = profile;
        add.RootFolderPath = root;
        add.MinimumAvailability = availability;
        var result = await _service.AddAsync(Movie, Snapshot, add, default);
        Assert.True(result.IsRefusal);
        Assert.Equal(expected, result.Error);
        Assert.DoesNotContain(_requests, request => request.Method == HttpMethod.Post);
    }

    [Theory]
    [InlineData("""[{"tvdbId":81190}]""")]
    [InlineData("""[{"tvdbId":81189},{"tvdbId":81189}]""")]
    [InlineData("""[{"tmdbId":81189}]""")]
    public async Task AddRequiresExactlyOneProviderMatch(string lookup)
    {
        Respond(request => request.Path.Contains("/lookup?", StringComparison.Ordinal) ? IntegrationTransport.Response(lookup) : Standard(request));
        var result = await _service.AddAsync(Series, Snapshot, AddRequest(false), default);
        Assert.Equal("Couldn't find exactly one match for this item on tv.", result.Error);
        Assert.True(result.IsRefusal);
        Assert.DoesNotContain(_requests, request => request.Method == HttpMethod.Post);
    }

    [Fact]
    public async Task InvalidSeriesTypeAndMissingTvdbAreRefusedBeforeTransport()
    {
        var request = AddRequest(false);
        request.SeriesType = "anything";
        Assert.Equal("Unknown series type.", (await _service.AddAsync(Series, Snapshot, request, default)).Error);
        Assert.Equal("This series needs a TVDB id.", (await _service.AddAsync(Series with { SeriesTvdbId = null, SeriesTmdbId = 123 }, Snapshot, request, default)).Error);
        Assert.Equal(0, _transport.Calls);
    }

    [Theory]
    [InlineData("This movie has already been added, https://example.invalid/key", "Already in movies.")]
    [InlineData("quality profile id was invalid: secret", "That quality profile is not valid on movies.")]
    [InlineData("root folder was invalid: /secret", "That root folder is not valid on movies.")]
    [InlineData("unexpected secret https://example.invalid/key", "HTTP 400")]
    public async Task AddUpstreamReasonsNeverForwardRawValidationText(string upstream, string expected)
    {
        var body = JsonSerializer.Serialize(new[] { new { errorMessage = upstream } });
        Respond(request => request.Method == HttpMethod.Post ? IntegrationTransport.Response(body, 400) : Standard(request));
        var result = await _service.AddAsync(Movie, Snapshot, AddRequest(true), default);
        Assert.Equal(expected, result.Error);
        Assert.False(result.IsRefusal);
    }

    [Fact]
    public async Task ContextDistinguishesTrackedUntrackedAndUnreachableInstances()
    {
        _config.RadarrInstances = JsonSerializer.Serialize(new[]
        {
            Instance("movies", "rk"), Instance("empty", "missing"), Instance("down", "fail"),
            Instance("duplicate", "one"), Instance("duplicate", "two"), Instance("", "blank")
        });
        Respond(request => request.Key switch
        {
            "missing" => IntegrationTransport.Response("[]"),
            "fail" => IntegrationTransport.Response(status: 500),
            _ => Standard(request)
        });
        var result = await _service.BuildContextAsync(Movie, Snapshot, default);
        var target = Assert.Single(result.Targets);
        Assert.Equal(("movies", true, true), (target.InstanceName, target.Monitored, target.HasFile));
        Assert.Equal("empty", Assert.Single(result.AddableInstances));
        Assert.Contains(result.Errors, error => error.InstanceName == "down" && error.Reason == "HTTP 500");
        Assert.Single(result.Errors, error => error.InstanceName == "duplicate");
        Assert.Single(result.Errors, error => error.Reason == "an instance has no name; name it in the *arr settings");
        Assert.Equal(3, _transport.Calls);
        Assert.False((await _service.BuildContextAsync(Series, Snapshot, default)).SupportsInteractive);
        var count = _transport.Calls;
        Assert.Single((await _service.DispatchAutoSearchAsync(Movie, Snapshot, "duplicate", default)).Errors);
        Assert.Equal(count, _transport.Calls);
        await _service.DispatchAutoSearchAsync(Movie, Snapshot, " ", default);
        Assert.DoesNotContain(_requests, request => request.Key is "blank" or "one" or "two");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ResolutionBudgetReturnsCompletedTargetsAndReportsUnfinishedInstances(bool status)
    {
        _config.RadarrInstances = JsonSerializer.Serialize(Enumerable.Range(1, 13)
            .Select(index => Instance($"slow-{index}", $"slow-{index}"))
            .Prepend(Instance("healthy", "healthy")));
        var gateFull = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var active = 0;
        _reply = async (request, ct) =>
        {
            if (request.Key.StartsWith("slow-", StringComparison.Ordinal))
            {
                if (Interlocked.Increment(ref active) == 4)
                    gateFull.SetResult();
                await Task.Delay(Timeout.Infinite, ct);
            }
            return request.Path.StartsWith("/api/v3/queue?", StringComparison.Ordinal)
                ? IntegrationTransport.Response("""{"records":[{"movieId":42,"status":"queued"}],"totalRecords":1}""")
                : Standard(request);
        };

        using var caller = new CancellationTokenSource();
        var pending = ReadAsync();
        List<ArrErrorDto> errors;
        try
        {
            await gateFull.Task.WaitAsync(Until.Hang);
            _clock.ExpireResolution?.Invoke();
            errors = await pending.WaitAsync(Until.Hang);
        }
        finally { caller.Cancel(); }

        Assert.Equal(4, errors.Count(error => error.Reason == "timeout"));
        Assert.Equal(9, errors.Count(error => error.Reason == "not checked in time"));
        Assert.Equal(Enumerable.Range(1, 13).Select(index => $"slow-{index}"), errors.Select(error => error.InstanceName));
        Assert.All(errors, error => Assert.NotNull(error.Revision));
        Assert.Equal(4, _requests.Count(request => request.Key.StartsWith("slow-", StringComparison.Ordinal)));

        async Task<List<ArrErrorDto>> ReadAsync()
        {
            if (status)
            {
                var result = await _service.GetStatusAsync(Movie, Snapshot, caller.Token);
                Assert.False(result.IsComplete);
                var tracking = JsonSerializer.SerializeToElement(result).GetProperty("targets");
                Assert.Equal("healthy", Assert.Single(tracking.EnumerateArray()).GetProperty("instanceName").GetString());
                Assert.Equal("healthy", Assert.Single(result.Items).InstanceName);
                return result.Errors;
            }

            var context = await _service.BuildContextAsync(Movie, Snapshot, caller.Token);
            Assert.False(context.ResolutionComplete);
            Assert.Equal("healthy", Assert.Single(context.Targets).InstanceName);
            Assert.Empty(context.AddableInstances);
            return context.Errors;
        }
    }

    [Fact]
    public async Task MissingTvdbMatchesTmdbBeforeImdbAndCachesOnlyCurrentSeriesList()
    {
        Respond(request => request.Path == "/api/v3/series" ? IntegrationTransport.Response("""
            [{"id":10,"imdbId":"tt456"},{"id":11,"tmdbId":123}]
            """) : Standard(request));
        var item = Series with { SeriesTvdbId = null, SeriesTmdbId = 123, SeriesImdbId = "tt456" };
        for (var index = 0; index < 2; index++)
            Assert.Single((await _service.DispatchAutoSearchAsync(item, Snapshot, "tv", default)).Dispatched);
        Assert.Single(_requests, request => request.Path == "/api/v3/series");
        Assert.All(_requests.Where(request => request.Method == HttpMethod.Post), request => Assert.Equal(11, request.Body!["seriesId"]!.GetValue<int>()));
        _config.SonarrInstances = JsonSerializer.Serialize(new[] { Instance("tv", "new-key", "http://127.0.0.2") });
        await _service.DispatchAutoSearchAsync(item with { SeriesTmdbId = null }, Snapshot, "tv", default);
        Assert.Equal(2, _requests.Count(request => request.Path == "/api/v3/series"));
        Assert.Equal(10, _requests.Last().Body!["seriesId"]!.GetValue<int>());
    }

    /// <summary>Fallback identity stays cached while each context reads current Sonarr monitoring and counts.</summary>
    [Theory]
    [InlineData(ArrMediaKind.Series)]
    [InlineData(ArrMediaKind.Season)]
    public async Task FallbackSeriesStateIsReadLiveWhileIdentityIsCached(ArrMediaKind kind)
    {
        const string original = """{"id":11,"tmdbId":123,"monitored":true,"statistics":{"episodeFileCount":1,"episodeCount":3},"seasons":[{"seasonNumber":1,"monitored":true,"statistics":{"episodeFileCount":1,"episodeCount":3}}]}""";
        var live = original;
        Respond(request => IntegrationTransport.Response(request.Path == "/api/v3/series" ? $"[{original}]" : live));
        var item = Series with { Kind = kind, SeasonNumber = 1, SeriesTvdbId = null, SeriesTmdbId = 123 };
        Assert.True(Assert.Single((await _service.BuildContextAsync(item, Snapshot, default)).Targets).Monitored);
        live = original.Replace("true", "false").Replace("episodeFileCount\":1", "episodeFileCount\":3");
        var target = Assert.Single((await _service.BuildContextAsync(item, Snapshot, default)).Targets);
        Assert.False(target.Monitored);
        Assert.Equal(3, target.EpisodeFileCount);
        Assert.Single(_requests, request => request.Path == "/api/v3/series");
        Assert.Equal(2, _requests.Count(request => request.Path == "/api/v3/series/11"));
    }

    /// <summary>A stale fallback match is re-resolved once after the live detail lookup returns 404.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task StaleFallbackSeriesIdIsReResolvedOn404(bool readded)
    {
        var changed = false;
        Respond(request => request.Path switch
        {
            "/api/v3/series" => IntegrationTransport.Response(!changed ? """[{"id":11,"imdbId":"tt456","monitored":true}]"""
                : readded ? """[{"id":12,"imdbId":"tt456"}]""" : "[]"),
            "/api/v3/series/11" => changed ? IntegrationTransport.Response(status: 404)
                : IntegrationTransport.Response("""{"id":11,"monitored":true}"""),
            "/api/v3/series/12" => IntegrationTransport.Response("""{"id":12,"monitored":false}"""),
            _ => Standard(request)
        });
        var item = Series with { SeriesTvdbId = null, SeriesImdbId = "TT456" };
        Assert.True(Assert.Single((await _service.BuildContextAsync(item, Snapshot, default)).Targets).Monitored);

        changed = true;
        var context = await _service.BuildContextAsync(item, Snapshot, default);
        Assert.True(context.ResolutionComplete);
        Assert.Empty(context.Errors);
        if (readded)
            Assert.False(Assert.Single(context.Targets).Monitored);
        else
            Assert.Empty(context.Targets);
        Assert.Equal(2, _requests.Count(request => request.Path == "/api/v3/series"));
    }

    [Fact]
    public async Task CapDoesNotBlockNamedSelectionAndMissingNameSendsNothing()
    {
        _config.RadarrInstances = JsonSerializer.Serialize(Enumerable.Range(0, 33).Select(index => Instance($"movies-{index}", $"key-{index}")));
        var context = await _service.BuildContextAsync(Movie, Snapshot, default);
        Assert.Equal(32, context.Targets.Count);
        Assert.Equal("resolution is limited to 32 configured instances", Assert.Single(context.Errors).Reason);
        Assert.Equal(32, _transport.Calls);
        var named = await _service.DispatchAutoSearchAsync(Movie, Snapshot, "movies-32", default);
        Assert.Equal("movies-32", Assert.Single(named.Dispatched).InstanceName);
        Assert.All(_requests.Skip(32), request => Assert.Equal("key-32", request.Key));
        Assert.Equal(34, _transport.Calls);
        Assert.Equal("instance not found", Assert.Single((await _service.DispatchAutoSearchAsync(Movie, Snapshot, "missing", default)).Errors).Reason);
        Assert.Equal(34, _transport.Calls);
    }

    [Fact]
    public async Task ResolutionGateIsSharedAndCanceledWaiterStartsNothing()
    {
        _config.RadarrInstances = JsonSerializer.Serialize(Enumerable.Range(0, 4).Select(index => Instance($"movies-{index}", $"key-{index}")));
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var live = 0;
        _reply = async (request, ct) =>
        {
            var concurrent = Interlocked.Increment(ref live);
            Assert.InRange(concurrent, 1, 4);
            if (concurrent == 4)
                entered.TrySetResult();
            try { await resume.Task.WaitAsync(ct); }
            finally { Interlocked.Decrement(ref live); }
            return Standard(request);
        };
        var first = _service.BuildContextAsync(Movie, Snapshot, default);
        await entered.Task.WaitAsync(Until.Hang);
        using var cancellation = new CancellationTokenSource();
        var canceled = _service.BuildContextAsync(Movie, Snapshot, cancellation.Token);
        var second = _service.BuildContextAsync(Movie, Snapshot, default);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => canceled.WaitAsync(Until.Hang));
        Assert.Equal(4, _transport.Calls);
        resume.SetResult();
        Assert.Equal(4, (await first.WaitAsync(Until.Hang)).Targets.Count);
        Assert.Equal(4, (await second.WaitAsync(Until.Hang)).Targets.Count);
        Assert.Equal(8, _transport.Calls);
    }

    [Theory]
    [InlineData("http://169.254.169.254")]
    [InlineData("http://0.1.2.3")]
    [InlineData("http://224.0.0.10")]
    [InlineData("http://240.0.0.1")]
    public async Task GuardRejectsDisallowedHosts(string url)
    {
        var http = new ArrHttp(_transport, _fixture.Logger);
        var result = await http.SendAsync(Instance("bad", "secret", url), HttpMethod.Get, "/api/v3/movie", null, ArrHttp.LookupTimeout, default);
        Assert.Equal("URL rejected by SSRF guard", result.Error);
        Assert.Equal(0, _transport.Calls);
    }

    [Fact]
    public async Task UnresolvableHostIsReportedAsNotFoundAndNeverContacted()
    {
        // A stopped container or a mistyped name is an unreachable instance, not a blocked one.
        var http = new ArrHttp(_transport, _fixture.Logger);
        var result = await http.SendAsync(Instance("gone", "secret", "http://arr-search-does-not-resolve.invalid"), HttpMethod.Get, "/api/v3/movie", null, ArrHttp.LookupTimeout, default);
        Assert.Equal("host name not found (DNS lookup failed)", result.Error);
        Assert.Equal(0, _transport.Calls);
    }

    [Theory]
    [InlineData(401, "authentication failed (401)")]
    [InlineData(403, "authentication failed (403)")]
    [InlineData(500, "HTTP 500")]
    [InlineData(200, "invalid response")]
    [InlineData(201, "response too large")]
    [InlineData(0, "network error")]
    [InlineData(1, "timeout")]
    public async Task TransportReturnsSafeReasons(int status, string expected)
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        _reply = async (_, ct) =>
        {
            if (status == 0)
                throw new HttpRequestException("secret");
            if (status == 1)
            {
                clock.Advance(ArrHttp.LookupTimeout);
                await Task.Delay(Timeout.Infinite, ct);
            }
            var response = IntegrationTransport.Response("not json", status);
            if (status == 201)
                response.Content.Headers.ContentLength = ArrHttp.MaxResponseBytes + 1;
            return response;
        };
        var http = new ArrHttp(_transport, _fixture.Logger) { Clock = clock };
        var result = await http.SendAsync(Instance("movies", "rk"), HttpMethod.Get, "/", null, ArrHttp.LookupTimeout, default).WaitAsync(Until.Hang);
        Assert.Equal(expected, result.Error);
        Assert.Equal(1, _transport.Calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task CallerCancellationPropagates(bool status)
    {
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _reply = async (_, ct) =>
        {
            entered.SetResult();
            await Task.Delay(Timeout.Infinite, ct);
            return IntegrationTransport.Response();
        };
        using var cancellation = new CancellationTokenSource();
        Task call = status ? _service.GetStatusAsync(Movie, Snapshot, cancellation.Token)
            : _service.BuildContextAsync(Movie, Snapshot, cancellation.Token);
        await entered.Task.WaitAsync(Until.Hang);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => call.WaitAsync(Until.Hang));
    }

    [Fact]
    public async Task NamedClientDoesNotFollowLoopbackRedirect()
    {
        using var destination = StartListener(out var redirectedUrl);
        using var source = StartListener(out var sourceUrl);
        using var cancellation = new CancellationTokenSource(Until.Hang);
        var destinationCall = destination.GetContextAsync();
        var redirect = Task.Run(async () =>
        {
            var caller = await source.GetContextAsync().WaitAsync(cancellation.Token);
            Assert.Equal("secret", caller.Request.Headers["X-Api-Key"]);
            caller.Response.Redirect(redirectedUrl);
            caller.Response.Close();
        }, cancellation.Token);
        var services = new ServiceCollection();
        ArrHttp.AddHttpClient(services);
        using var provider = services.BuildServiceProvider();
        var http = new ArrHttp(provider.GetRequiredService<IHttpClientFactory>(), _fixture.Logger) { Clock = VirtualClock.Stopped };
        var response = await http.SendAsync(Instance("movies", "secret", sourceUrl), HttpMethod.Get, "/api/v3/movie", null, ArrHttp.LookupTimeout, cancellation.Token);
        await redirect;
        Assert.Equal("redirected (redirects are not followed)", response.Error);
        Assert.False(destinationCall.IsCompleted);
        destination.Stop();
        var stopped = await Record.ExceptionAsync(() => destinationCall);
        Assert.True(stopped is HttpListenerException or ObjectDisposedException);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task NamedClientDistinguishesPreSendTimeoutFromLostReply(bool sendBody, bool dropConnection)
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var endpoint = (IPEndPoint)listener.LocalEndpoint;
        // A silent TLS peer stalls before any HTTP request can be written.
        var url = new UriBuilder(sendBody ? "http" : "https", endpoint.Address.ToString(), endpoint.Port).Uri.ToString();
        using var cancellation = new CancellationTokenSource(Until.Hang);
        var services = new ServiceCollection();
        HttpContent? content = null;
        ArrHttp.AddHttpClient(services).AddHttpMessageHandler(() => new Sending(request => content = request.Content));
        using var provider = services.BuildServiceProvider();
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        var http = new ArrHttp(provider.GetRequiredService<IHttpClientFactory>(), _fixture.Logger) { Clock = clock };
        var body = new JsonObject { ["movieId"] = 42 };
        var pending = http.SendWriteAsync(Instance("movies", "secret", url), HttpMethod.Post, "/api/v3/release",
            body, TimeSpan.FromSeconds(2), cancellation.Token, Snapshot.Generation);

        using var socket = await listener.AcceptTcpClientAsync(cancellation.Token);
        if (sendBody)
        {
            using var reader = new StreamReader(socket.GetStream(), leaveOpen: true);
            Assert.StartsWith("POST /api/v3/release ", await reader.ReadLineAsync(cancellation.Token));
            while (await reader.ReadLineAsync(cancellation.Token) is { Length: > 0 }) { }
            var contents = new char[body.ToJsonString().Length];
            Assert.Equal(contents.Length, await reader.ReadBlockAsync(contents, cancellation.Token));
            Assert.Equal(body.ToJsonString(), new string(contents));
            // The body can arrive before the client knows that it is out.
            await Until.True(() => (bool)content!.GetType().GetProperty("Sent")!.GetValue(content)!, "the client marks the write as sent");
        }
        if (dropConnection)
            socket.Dispose();
        else
            clock.Advance(TimeSpan.FromSeconds(2));

        var response = await pending.WaitAsync(Until.Hang);
        Assert.Equal(sendBody && !dropConnection, response.OutcomeUnknown);
        Assert.Equal(dropConnection, response.ConnectionLostAfterSend);
        Assert.Equal(dropConnection ? "network error" : sendBody ? ArrHttp.OutcomeUnknown : "timeout", response.Error);
    }

    [Theory]
    [InlineData("auto")]
    [InlineData("grab")]
    [InlineData("add")]
    public async Task SuccessfulWritesInvalidateManageQueue(string write)
    {
        Respond(request => request.Path.StartsWith("/api/v3/queue?", StringComparison.Ordinal) ? IntegrationTransport.Response("""{"records":[]}""") : Standard(request));
        await _service.GetStatusAsync(Movie, Snapshot, default);
        await _service.GetStatusAsync(Movie, Snapshot, default);
        Assert.Single(_requests, request => request.Path.StartsWith("/api/v3/queue?", StringComparison.Ordinal));
        switch (write)
        {
            case "auto":
                Assert.Single((await _service.DispatchAutoSearchAsync(Movie, Snapshot, null, default)).Dispatched);
                break;
            case "grab":
                var list = await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default);
                Assert.Equal(200, (await _service.GrabAsync(Movie, Snapshot, Assert.Single(list.Releases).Key, Caller, default)).Status);
                break;
            case "add":
                Assert.Null((await _service.AddAsync(Movie, Snapshot, AddRequest(true), default)).Error);
                break;
        }
        await _service.GetStatusAsync(Movie, Snapshot, default);
        Assert.Equal(2, _requests.Count(request => request.Path.StartsWith("/api/v3/queue?", StringComparison.Ordinal)));
    }

    [Theory]
    [InlineData("auto")]
    [InlineData("grab")]
    [InlineData("monitor")]
    [InlineData("add")]
    [InlineData("addAccepted")]
    public async Task CallerLeavingAfterAWriteIsSentStillReportsItAndRefreshesTheQueue(string write)
    {
        // The admin closes or reloads the tab (Jellyfin cancels RequestAborted) once the write is on the wire.
        using var caller = new CancellationTokenSource();
        _reply = async (request, ct) =>
        {
            if (request.Path.StartsWith("/api/v3/queue?", StringComparison.Ordinal))
                return IntegrationTransport.Response("""{"records":[],"totalRecords":0}""");
            if (request.Method == HttpMethod.Get)
                return Standard(request);
            caller.Cancel();
            if (write == "addAccepted")
                return new HttpResponseMessage(HttpStatusCode.Created) { Content = new CancelledBody() };
            await Task.Delay(Timeout.Infinite, ct);
            return Standard(request);
        };
        var key = write == "grab" ? Assert.Single((await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default)).Releases).Key : null;
        await _service.GetStatusAsync(Movie, Snapshot, default);

        switch (write)
        {
            case "auto":
                Assert.True(Assert.Single((await _service.DispatchAutoSearchAsync(Movie, Snapshot, null, caller.Token)).Errors).OutcomeUnknown);
                break;
            case "grab":
                Assert.Equal((ArrHttp.OutcomeUnknown, 504), Pair(await _service.GrabAsync(Movie, Snapshot, key!, Caller, caller.Token)));
                break;
            case "monitor":
                Assert.True(Assert.Single((await _service.SetMonitoredAsync(Movie, Snapshot, false, "movies", caller.Token)).Errors).OutcomeUnknown);
                break;
            default:
                var (error, _, _, unknown) = await _service.AddAsync(Movie, Snapshot, AddRequest(true), caller.Token);
                Assert.Equal(write == "add" ? ArrHttp.OutcomeUnknown : null, error);
                Assert.Equal(write == "add", unknown);
                break;
        }

        // A monitoring change never touches the queue, so only the others read it again.
        await _service.GetStatusAsync(Movie, Snapshot, default);
        Assert.Equal(write == "monitor" ? 1 : 2, _requests.Count(request => request.Path.StartsWith("/api/v3/queue?", StringComparison.Ordinal)));
    }

    [Theory]
    [InlineData(408)]
    [InlineData(502)]
    [InlineData(504)]
    [InlineData(520)]
    [InlineData(524)]
    public async Task GatewayTimeoutOnAReadIsAFailureNotAnUnknownOutcome(int status)
    {
        // Nothing is written by a GET, so a proxy timeout on a lookup, queue or release read is just a failure.
        _reply = (request, _) => Task.FromResult(request.Method == HttpMethod.Get
            ? IntegrationTransport.Response("<html>gateway</html>", status, "text/html") : Standard(request));

        var auto = Assert.Single((await _service.DispatchAutoSearchAsync(Movie, Snapshot, null, default)).Errors);
        Assert.Equal(($"HTTP {status}", false), (auto.Reason, auto.OutcomeUnknown));
        var monitor = Assert.Single((await _service.SetMonitoredAsync(Movie, Snapshot, false, "movies", default)).Errors);
        Assert.Equal(($"HTTP {status}", false), (monitor.Reason, monitor.OutcomeUnknown));
        Assert.Equal($"HTTP {status}", (await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default)).Error);
        var statusRead = await _service.GetStatusAsync(Movie, Snapshot, default);
        Assert.False(statusRead.IsComplete);
        Assert.Equal($"HTTP {status}", Assert.Single(statusRead.Errors).Reason);
        var (error, _, _, unknown) = await _service.AddAsync(Movie, Snapshot, AddRequest(true), default);
        Assert.Equal(($"HTTP {status}", false), (error, unknown));
        Assert.DoesNotContain(_requests, request => request.Method != HttpMethod.Get);
    }

    [Fact]
    public async Task AWriteAnsweredWithAWebPageIsNotDone()
    {
        // The sign-in page of a proxy in front of the arr, sent with 200: the arr itself never saw the write.
        var key = Assert.Single((await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default)).Releases).Key;
        _reply = (request, _) => Task.FromResult(request.Method == HttpMethod.Get ? Standard(request)
            : IntegrationTransport.Response("<!DOCTYPE html><title>Sign in</title>", 200, "text/html"));

        var auto = await _service.DispatchAutoSearchAsync(Movie, Snapshot, null, default);
        Assert.Empty(auto.Dispatched);
        Assert.Equal((ArrHttp.WebPage, false), (Assert.Single(auto.Errors).Reason, auto.Errors[0].OutcomeUnknown));
        var monitor = await _service.SetMonitoredAsync(Movie, Snapshot, false, "movies", default);
        Assert.Empty(monitor.Dispatched);
        Assert.Equal(ArrHttp.WebPage, Assert.Single(monitor.Errors).Reason);
        Assert.Equal("Grab failed: " + ArrHttp.WebPage, Pair(await _service.GrabAsync(Movie, Snapshot, key, Caller, default)).Item1);
        _reply = (request, _) => Task.FromResult(request.Method == HttpMethod.Post ? IntegrationTransport.Response("<!DOCTYPE html><title>Sign in</title>", 200, "text/html")
            : request.Path.StartsWith("/api/v3/movie?", StringComparison.Ordinal) ? IntegrationTransport.Response("[]") : Standard(request));
        var (error, _, _, unknown) = await _service.AddAsync(Movie, Snapshot, AddRequest(true), default);
        Assert.Equal((ArrHttp.WebPage, false), (error, unknown));
    }

    [Theory]
    [InlineData("grab", 504, true)]
    [InlineData("grab", 524, true)]
    [InlineData("grab", 520, true)]
    [InlineData("grab", 408, true)]
    [InlineData("grab", 502, true)]
    [InlineData("grab", 500, false)]
    [InlineData("add", 504, true)]
    [InlineData("add", 502, true)]
    [InlineData("add", 500, false)]
    [InlineData("monitor", 524, true)]
    [InlineData("monitor", 502, true)]
    [InlineData("auto", 504, true)]
    [InlineData("auto", 502, true)]
    public async Task GatewayTimeoutInFrontOfTheArrLeavesASentWriteUnknown(string write, int status, bool unknown)
    {
        // A proxy in front of Sonarr/Radarr (nginx, Cloudflare) that stopped waiting after the write went out,
        // or (502) lost the arr after forwarding it: nginx answers 502 when the upstream closes after reading.
        _reply = (request, _) => Task.FromResult(request.Method == HttpMethod.Get
            ? request.Path == "/api/v3/movie?tmdbId=27205" && write == "add"
                ? IntegrationTransport.Response("[]") : Standard(request)
            : IntegrationTransport.Response("<html>gateway</html>", status, "text/html"));
        var key = write == "grab" ? Assert.Single((await _service.ListReleasesAsync(Movie, Snapshot, "movies", Caller, default)).Releases).Key : null;

        switch (write)
        {
            case "grab":
                Assert.Equal(unknown ? (ArrHttp.OutcomeUnknown, 504) : ($"Grab failed: HTTP {status}", 502),
                    Pair(await _service.GrabAsync(Movie, Snapshot, key!, Caller, default)));
                break;
            case "add":
                var (error, _, refusal, outcomeUnknown) = await _service.AddAsync(Movie, Snapshot, AddRequest(true), default);
                Assert.Equal((unknown ? ArrHttp.OutcomeUnknown : $"HTTP {status}", false, unknown), (error, refusal, outcomeUnknown));
                break;
            case "monitor":
                Assert.Equal(unknown, Assert.Single((await _service.SetMonitoredAsync(Movie, Snapshot, false, "movies", default)).Errors).OutcomeUnknown);
                break;
            default:
                Assert.Equal(unknown, Assert.Single((await _service.DispatchAutoSearchAsync(Movie, Snapshot, null, default)).Errors).OutcomeUnknown);
                break;
        }
    }

    /// <summary>A success answer whose body read is cancelled (the caller left after the arr accepted the write).</summary>
    private sealed class CancelledBody : HttpContent
    {
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) =>
            throw new OperationCanceledException("caller left");

        protected override Task<Stream> CreateContentReadStreamAsync(CancellationToken cancellationToken) =>
            throw new OperationCanceledException("caller left");

        protected override bool TryComputeLength(out long length)
        {
            length = 0;
            return false;
        }
    }

    private static HttpListener StartListener(out string url)
    {
        var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        var port = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();
        url = $"http://127.0.0.1:{port}";
        var listener = new HttpListener();
        listener.Prefixes.Add(url + "/");
        listener.Start();
        return listener;
    }

    private void Respond(Func<Request, HttpResponseMessage> respond) => _reply = (request, _) => Task.FromResult(respond(request));

    private static ArrInstance Instance(string name, string key, string url = "http://127.0.0.1") =>
        new() { Name = name, Url = url, ApiKey = key };

    private static ArrAddRequest AddRequest(bool radarr) => new()
    {
        InstanceName = radarr ? "movies" : "tv", RootFolderPath = radarr ? "/movies" : "/tv", QualityProfileId = 4
    };

    private static (string?, int) Pair((string? Error, int Status, string? Instance) value) => (value.Error, value.Status);

    private static HttpResponseMessage Standard(Request request) => IntegrationTransport.Response(request.Path switch
    {
        "/api/v3/movie?tmdbId=27205" => MovieData,
        "/api/v3/series?tvdbId=81189" => SeriesData,
        "/api/v3/series/10" => """{"id":10}""",
        "/api/v3/series/11" => """{"id":11}""",
        "/api/v3/episode?seriesId=7&seasonNumber=1" => """[{"id":701,"seasonNumber":1,"episodeNumber":2},{"id":702,"seasonNumber":1,"episodeNumber":3}]""",
        "/api/v3/release?movieId=42" => Releases,
        "/api/v3/qualityprofile" => """[{"id":4,"name":"HD"}]""",
        "/api/v3/rootfolder" => """[{"path":"/movies","freeSpace":200},{"path":"/tv","freeSpace":300}]""",
        "/api/v3/movie/lookup?term=tmdb:27205" => """[{"tmdbId":27205,"title":"Film"}]""",
        "/api/v3/series/lookup?term=tvdb:81189" => """[{"tvdbId":81189,"seriesType":"daily","seasonFolder":false}]""",
        "/api/v3/movie" or "/api/v3/series" => """{"id":88}""",
        _ => "{}"
    });

    // Shows a test the requests that go out.
    private sealed class Sending(Action<HttpRequestMessage> seen) : DelegatingHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            seen(request);
            return base.SendAsync(request, cancellationToken);
        }
    }

    private sealed record Request(HttpMethod Method, string Path, string Key, JsonNode? Body);

    private sealed class TestClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
        public Action? ExpireBudget { get; private set; }
        public Action? ExpireResolution { get; private set; }

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            if (dueTime == TimeSpan.FromSeconds(45))
                ExpireBudget = () => callback(state);
            if (dueTime == TimeSpan.FromSeconds(15))
                ExpireResolution = () => callback(state);
            // It never fires by itself: a test says when time is up.
            return base.CreateTimer(callback, state, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
        }
    }
}
