using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Endpoint = JE.Tests.Features.MediaTags.PerfRound2TagCacheResponseTests.Endpoint;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// Facet patches on GET /tag-cache deltas (<c>facets=1</c>): an entry whose only change since the caller's
/// cursor is its facets (MDBList scores, Awards, Logos, Scenes, Leaving soon) goes as those facets, and the
/// entry the caller rebuilds from it equals the whole entry a delta without the flag sends.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheFacetPatchTests
{
    private static readonly string[] FacetNames = ["Ratings", "Awards", "Logos", "Scenes", "Leaving"];

    // The latest-episode and Status facts the per-user projection hides with a source episode the user cannot see
    // (TagCacheService.WithoutHiddenLatestEpisode), which a patch also carries as the user receives them.
    private static readonly string[] ProjectedFactNames = ["LatestEpisodeAdded", "EpisodeIndex", "LatestEpisodeAired", "LatestEpisodeIndex", "SeasonPremiere", "SeasonAddedSpan"];

    // The ones a season carries (EpisodeIndex is an episode's own place in its season).
    private static readonly string[] ContainerFactNames = [.. ProjectedFactNames.Where(name => name != "EpisodeIndex")];

    private static JsonObject Root(string body) => JsonNode.Parse(body)!.AsObject();

    private static JsonObject? Items(string body, Guid id) => Root(body)["items"]![id.ToString("N")]?.AsObject();

    private static JsonObject? Patch(string body, Guid id) => Root(body)["facets"]?[id.ToString("N")]?.AsObject();

    private static string Revision(string body) => Root(body)["filterRevision"]!.GetValue<string>();

    private static long Timestamp(string body) => Root(body)["timestamp"]!.GetValue<long>();

    /// <summary>What the client does with a patch: the held entry with the facets, the projected facts and the stamp replaced.</summary>
    private static JsonObject Apply(JsonObject held, JsonObject patch)
    {
        var merged = held.DeepClone().AsObject();
        foreach (var name in FacetNames.Concat(ProjectedFactNames))
        {
            merged.Remove(name);
            if (patch.TryGetPropertyValue(name, out var value)) merged[name] = value?.DeepClone();
        }

        merged["LastUpdated"] = patch["LastUpdated"]!.DeepClone();
        return merged;
    }

    /// <summary>The same JSON fields and values, in any order.</summary>
    private static void AssertSameEntry(JsonObject expected, JsonObject actual)
    {
        Assert.Equal(expected.Select(p => p.Key).Order(StringComparer.Ordinal), actual.Select(p => p.Key).Order(StringComparer.Ordinal));
        foreach (var (key, value) in expected) Assert.Equal(value?.ToJsonString(), actual[key]?.ToJsonString());
    }

    /// <summary>The published entry itself (TryGetEntry hands out a projection).</summary>
    private static TagCacheEntry Stored(Endpoint endpoint, Guid id)
    {
        var cache = (System.Collections.Concurrent.ConcurrentDictionary<string, TagCacheEntry>)typeof(TagCacheService)
            .GetField("_cache", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(endpoint.Cache)!;
        return cache[id.ToString("N")];
    }

    /// <summary>A copy of the stored entry with the given change and stamp, stored as a publisher would.</summary>
    private static void Republish(Endpoint endpoint, Guid id, long stamp, Action<TagCacheEntry> change)
    {
        var updated = Stored(endpoint, id).Clone();
        change(updated);
        updated.LastUpdated = stamp;
        endpoint.Cache.PutEntry(id, updated);
    }

    [Fact]
    public async Task ALogosToggleReachesACurrentCopyAsPatchesThatRebuildTheWholeEntries()
    {
        // The administrator turns the Logos group on: every movie, series, season and episode is republished with
        // its logos (RefreshLogos). An episode and a movie go as patches; the season, whose quality comes from its
        // episodes' entries, goes whole as before.
        var season = Guid.NewGuid();
        var episode = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [episode.ToString("N")] = new() { Type = "Episode", SeriesId = e.SeriesId.ToString("N"), Genres = ["Drama"], EpisodeIndex = new() { Season = 1, Episode = 1, IsLast = true }, StatusEpisodeIds = [episode.ToString("N")], LastUpdated = 150 },
            [season.ToString("N")] = new() { Type = "Season", SeriesId = e.SeriesId.ToString("N"), AudioLanguages = ["ja"], QualityEpisodeIds = [episode.ToString("N")], LastUpdated = 160 },
        });
        endpoint.AliceAccess = [endpoint.First, episode, season];
        var full = await endpoint.Read(endpoint.Alice);
        var known = Revision(full.Body);
        var since = Timestamp(full.Body);

        var config = endpoint.Fixture.Plugin.Configuration;
        config.LogoTagsEnabled = true;
        var movie = new TagCacheSubtitleLanguagesTests.Movie { Id = endpoint.First, Name = "First", Studios = ["First Studio"] };
        var series = new Series { Id = endpoint.SeriesId, Name = "Show", Studios = ["Show Network"] };
        foreach (var item in new BaseItem[] { movie, series })
        {
            endpoint.Library.Setup(x => x.GetItemById(item.Id)).Returns(item);
            endpoint.Library.Setup(x => x.GetItemById<BaseItem>(item.Id)).Returns(item);
        }

        endpoint.Library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => new BaseItem[] { movie, series }.Where(item => q.ItemIds.Contains(item.Id)).ToArray());
        endpoint.Cache.OnLogoSettingsChanged();
        await endpoint.Cache.LogoWorkQueue.WaitAsync(Until.Hang);
        Assert.NotNull(Stored(endpoint, endpoint.First).Logos);

        var plain = await endpoint.Read(endpoint.Alice, since: since, known: known);
        var patched = await endpoint.Read(endpoint.Alice, since: since, known: known, facets: 1);
        Assert.Null(Root(plain.Body)["facets"]);
        Assert.NotEqual(plain.ETag, patched.ETag);
        // The patch map is a segment of its own: the ETag is still the hash of the whole body but servedAt.
        var unstamped = System.Text.RegularExpressions.Regex.Replace(patched.Body, ",\"servedAt\":\\d+", "");
        Assert.Equal("\"" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(unstamped))) + "\"", patched.ETag);
        Assert.Contains("},\"count\":1,\"items\":{", patched.Body);
        var floor = Root(patched.Body)["facetFloor"]!.GetValue<long>();
        Assert.True(floor > 200, "the floor is past every loaded stamp");
        foreach (var id in new[] { endpoint.First, episode })
        {
            Assert.Null(Items(patched.Body, id));
            var patch = Patch(patched.Body, id)!;
            var held = Items(full.Body, id)!;
            // The loaded version the copy holds is exactly the one its other fields date from.
            Assert.Equal(held["LastUpdated"]!.GetValue<long>(), patch["ContentStamp"]!.GetValue<long>());
            Assert.True(patch["LastUpdated"]!.GetValue<long>() > floor);
            AssertSameEntry(Items(plain.Body, id)!, Apply(held, patch));
        }

        Assert.Contains("Show Network", Items(patched.Body, season)!.ToJsonString());
        Assert.Null(Patch(patched.Body, season));
        Assert.Equal(1, Root(patched.Body)["count"]!.GetValue<int>());
    }

    [Fact]
    public async Task OnlyAnEntryWhoseOtherFieldsAreAsTheCursorLeftThemIsPatched()
    {
        using var endpoint = new Endpoint();
        var full = await endpoint.Read(endpoint.Alice);
        var known = Revision(full.Body);
        TagLogo[] logos = [new() { Kind = "studio", Name = "One" }];

        // Two facet-only changes in a row: the patch still applies to the loaded version.
        Republish(endpoint, endpoint.First, 300, e => e.Logos = logos);
        Republish(endpoint, endpoint.First, 400, e => e.Awards = new TagAwards());
        Assert.Equal(100, Stored(endpoint, endpoint.First).ContentStamp);
        var patched = await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1);
        Assert.Equal(100, Patch(patched.Body, endpoint.First)!["ContentStamp"]!.GetValue<long>());

        // Genres changed after the cursor: the whole entry, even when its facets change again later.
        Republish(endpoint, endpoint.First, 500, e => e.Genres = ["Changed"]);
        Assert.Equal(0, Stored(endpoint, endpoint.First).ContentStamp);
        Republish(endpoint, endpoint.First, 600, e => e.Logos = null);
        Assert.Equal(500, Stored(endpoint, endpoint.First).ContentStamp);
        var whole = await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1);
        Assert.Null(Root(whole.Body)["facets"]);
        Assert.Equal("Changed", Items(whole.Body, endpoint.First)!["Genres"]![0]!.GetValue<string>());

        // A copy already past the genre change gets the patch, dated from that change.
        var later = await endpoint.Read(endpoint.Alice, since: 550, known: known, facets: 1);
        var patch = Patch(later.Body, endpoint.First)!;
        Assert.Equal(500, patch["ContentStamp"]!.GetValue<long>());
        Assert.False(patch.ContainsKey("Logos"));
    }

    [Fact]
    public async Task GuardedQualityAndCollectionMatchedEntriesGoWhole()
    {
        var season = Guid.NewGuid();
        var collected = Guid.NewGuid();
        var tagged = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [season.ToString("N")] = new() { Type = "Season", SeriesId = Guid.NewGuid().ToString("N"), QualityEpisodeIds = [Guid.NewGuid().ToString("N")], LastUpdated = 110 },
            [collected.ToString("N")] = new() { Type = "Movie", CustomTags = [CustomTagRuleSet.MatchCollection + ":Favourites"], LastUpdated = 120 },
            [tagged.ToString("N")] = new() { Type = "Movie", CustomTags = ["tag:Favourites"], LastUpdated = 130 },
        });
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode, season, collected, tagged];
        endpoint.GuardSeries();
        var full = await endpoint.Read(endpoint.Alice);
        var known = Revision(full.Body);
        TagLogo[] logos = [new() { Kind = "network", Name = "Net" }];
        foreach (var id in new[] { endpoint.Episode, season, collected, tagged }) Republish(endpoint, id, 300, e => e.Logos = logos);

        var delta = await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1);
        Assert.Equal(Revision(full.Body), Revision(delta.Body));
        Assert.NotNull(Patch(delta.Body, tagged));
        foreach (var id in new[] { endpoint.Episode, season, collected })
        {
            Assert.Null(Patch(delta.Body, id));
            Assert.NotNull(Items(delta.Body, id));
        }

        // The guarded episode is stripped exactly as without the flag.
        Assert.DoesNotContain("Episode secret", delta.Body);
        AssertSameEntry(Items((await endpoint.Read(endpoint.Alice, since: 200, known: known)).Body, endpoint.Episode)!, Items(delta.Body, endpoint.Episode)!);
    }

    /// <summary>An episode of a season whose Status facts come from <paramref name="sources"/>.</summary>
    private static TagCacheEntry StatusEpisode(Endpoint endpoint, int season, int episode, params Guid[] sources) => new()
    {
        Type = "Episode", SeriesId = endpoint.SeriesId.ToString("N"), Genres = ["Drama"],
        EpisodeIndex = new() { Season = season, Episode = episode, IsLast = episode == sources.Length },
        StatusEpisodeIds = [.. sources.Select(id => id.ToString("N"))], LastUpdated = 110,
    };

    /// <summary>A season (its quality not from episodes) whose latest-episode and Status facts all come from <paramref name="source"/>.</summary>
    private static TagCacheEntry StatusContainer(Endpoint endpoint, Guid source) => new()
    {
        Type = "Season", SeriesId = endpoint.SeriesId.ToString("N"), LatestEpisodeAdded = 5, LatestEpisodeId = source.ToString("N"),
        LatestEpisodeAired = 6, LatestEpisodeIndex = new() { Season = 1, Episode = 1 }, SeasonPremiere = new() { Season = 1, Aired = 6 },
        SeasonAddedSpan = new() { First = 5, Last = 5, Count = 1 }, StatusEpisodeIds = [source.ToString("N")], LastUpdated = 120,
    };

    [Fact]
    public async Task HiddenLatestEpisodeAndStatusFactsStayHiddenThroughAPatch()
    {
        // A sibling Alice cannot see (it has its own entry) hides the Status facts of its season's episodes and the
        // newest-member date of a collection it is the newest member of. After a Logos republish their patches
        // carry none of those facts, and the entries rebuilt from them equal the whole entries a plain delta sends.
        var shown = Guid.NewGuid();
        var hidden = Guid.NewGuid();
        var counted = Guid.NewGuid();
        var collection = Guid.NewGuid();
        var season = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [shown.ToString("N")] = StatusEpisode(e, 2, 1, shown),
            [hidden.ToString("N")] = StatusEpisode(e, 1, 2, counted, hidden),
            [counted.ToString("N")] = StatusEpisode(e, 1, 1, counted, hidden),
            [collection.ToString("N")] = new() { Type = "BoxSet", LatestEpisodeAdded = 5, LatestEpisodeId = hidden.ToString("N"), LastUpdated = 130 },
            [season.ToString("N")] = StatusContainer(e, hidden),
        });
        endpoint.AliceAccess = [endpoint.First, shown, counted, collection, season];
        var full = await endpoint.Read(endpoint.Alice);
        foreach (var id in new[] { counted, collection, season })
        {
            foreach (var name in ProjectedFactNames) Assert.False(Items(full.Body, id)!.ContainsKey(name), name);
        }

        Assert.True(Items(full.Body, shown)!.ContainsKey("EpisodeIndex"));
        var known = Revision(full.Body);
        foreach (var id in new[] { shown, counted, collection, season }) Republish(endpoint, id, 300, e => e.Logos = [new() { Kind = "network", Name = "Net" }]);

        var plain = await endpoint.Read(endpoint.Alice, since: 200, known: known);
        var delta = await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1);
        Assert.Equal(known, Revision(delta.Body));
        foreach (var id in new[] { shown, counted, collection, season })
        {
            Assert.Null(Items(delta.Body, id));
            var patch = Patch(delta.Body, id)!;
            if (id != shown)
            {
                foreach (var name in ProjectedFactNames) Assert.False(patch.ContainsKey(name), name);
            }

            AssertSameEntry(Items(plain.Body, id)!, Apply(Items(full.Body, id)!, patch));
        }

        Assert.Equal(2, Patch(delta.Body, shown)!["EpisodeIndex"]!["Season"]!.GetValue<int>());
        Assert.DoesNotContain(hidden.ToString("N"), delta.Body);
    }

    [Fact]
    public async Task AFactSourceHiddenAfterTheCopyWasMadeSendsTheEntriesWholeWithTheFactsDropped()
    {
        // A sibling with an entry that Alice could see when her copy was made is hidden from her: the filter revision
        // moves, so the reconciling delta sends no patches, and the episode and the collection come whole without
        // the facts.
        var sibling = Guid.NewGuid();
        var counted = Guid.NewGuid();
        var collection = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [sibling.ToString("N")] = StatusEpisode(e, 1, 2, counted, sibling),
            [counted.ToString("N")] = StatusEpisode(e, 1, 1, counted, sibling),
            [collection.ToString("N")] = new() { Type = "BoxSet", LatestEpisodeAdded = 5, LatestEpisodeId = sibling.ToString("N"), LastUpdated = 130 },
        });
        endpoint.AliceAccess = [endpoint.First, sibling, counted, collection];
        var full = await endpoint.Read(endpoint.Alice);
        Assert.True(Items(full.Body, counted)!.ContainsKey("EpisodeIndex"));
        Assert.True(Items(full.Body, collection)!.ContainsKey("LatestEpisodeAdded"));
        var known = Revision(full.Body);

        endpoint.AliceAccess = [endpoint.First, counted, collection];
        endpoint.Cache.InvalidateUserAccess();
        foreach (var id in new[] { counted, collection }) Republish(endpoint, id, 300, e => e.Logos = [new() { Kind = "network", Name = "Net" }]);
        var delta = await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1);
        Assert.NotEqual(known, Revision(delta.Body));
        Assert.NotNull(Root(delta.Body)["visible"]);
        Assert.Null(Root(delta.Body)["facets"]);
        Assert.False(Items(delta.Body, counted)!.ContainsKey("EpisodeIndex"));
        Assert.False(Items(delta.Body, collection)!.ContainsKey("LatestEpisodeAdded"));
        Assert.Contains("Net", Items(delta.Body, counted)!.ToJsonString());
    }

    [Fact]
    public async Task AFactSourceWithoutAnEntryHiddenAfterTheCopyWasMadeIsHiddenThroughThePatch()
    {
        // The filter revision pins only cache keys' visibility: a source without an entry that Alice could see when
        // her copy was made can be hidden from her with the revision unchanged. The patches carry the facts as she
        // receives them now (none), so the rebuilt entries drop what her copy showed, exactly as the whole entries do.
        var unbuilt = Guid.NewGuid();
        var counted = Guid.NewGuid();
        var season = Guid.NewGuid();
        var collection = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [counted.ToString("N")] = StatusEpisode(e, 1, 1, counted, unbuilt),
            [season.ToString("N")] = StatusContainer(e, unbuilt),
            [collection.ToString("N")] = new() { Type = "BoxSet", LatestEpisodeAdded = 5, LatestEpisodeId = unbuilt.ToString("N"), LastUpdated = 130 },
        });
        endpoint.AliceAccess = [endpoint.First, counted, season, collection, unbuilt];
        var full = await endpoint.Read(endpoint.Alice);
        foreach (var name in ContainerFactNames) Assert.True(Items(full.Body, season)!.ContainsKey(name), name);
        Assert.True(Items(full.Body, counted)!.ContainsKey("EpisodeIndex"));
        var known = Revision(full.Body);

        endpoint.AliceAccess = [endpoint.First, counted, season, collection];
        endpoint.Cache.InvalidateUserAccess();
        foreach (var id in new[] { counted, season, collection }) Republish(endpoint, id, 300, e => e.Logos = [new() { Kind = "network", Name = "Net" }]);
        var plain = await endpoint.Read(endpoint.Alice, since: 200, known: known);
        var delta = await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1);
        Assert.Equal(known, Revision(delta.Body));
        foreach (var id in new[] { counted, season, collection })
        {
            var patch = Patch(delta.Body, id)!;
            foreach (var name in ProjectedFactNames) Assert.False(patch.ContainsKey(name), name);
            var rebuilt = Apply(Items(full.Body, id)!, patch);
            foreach (var name in ProjectedFactNames) Assert.False(rebuilt.ContainsKey(name), name);
            AssertSameEntry(Items(plain.Body, id)!, rebuilt);
        }
    }

    [Fact]
    public async Task AFactSourceThatGainsAnEntryAndAccessShowsTheFactsThroughThePatch()
    {
        // A new episode is named by its season's Status facts before its own entry is stored, and Alice's access set
        // (cached for a minute) does not have it yet: her copy gets the season's episodes and the season without
        // those facts. Then its entry lands and her access catches up, which leaves the filter revision as it was
        // (it was no cache key, and now it is one she can see). A facet-only republish must bring the facts back,
        // as the whole entries would.
        var arriving = Guid.NewGuid();
        var counted = Guid.NewGuid();
        var season = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [counted.ToString("N")] = StatusEpisode(e, 1, 1, counted, arriving),
            [season.ToString("N")] = StatusContainer(e, arriving),
        });
        endpoint.AliceAccess = [endpoint.First, counted, season];
        var full = await endpoint.Read(endpoint.Alice);
        Assert.False(Items(full.Body, counted)!.ContainsKey("EpisodeIndex"));
        foreach (var name in ProjectedFactNames) Assert.False(Items(full.Body, season)!.ContainsKey(name), name);
        var known = Revision(full.Body);

        var newcomer = StatusEpisode(endpoint, 1, 2, counted, arriving);
        newcomer.LastUpdated = 250;
        endpoint.Cache.PutEntry(arriving, newcomer);
        endpoint.AliceAccess = [endpoint.First, counted, season, arriving];
        endpoint.Cache.InvalidateUserAccess();
        foreach (var id in new[] { counted, season }) Republish(endpoint, id, 300, e => e.Logos = [new() { Kind = "network", Name = "Net" }]);
        var plain = await endpoint.Read(endpoint.Alice, since: 200, known: known);
        var delta = await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1);
        Assert.Equal(known, Revision(plain.Body));
        Assert.Equal(known, Revision(delta.Body));
        Assert.NotNull(Items(delta.Body, arriving));
        foreach (var id in new[] { counted, season })
        {
            var rebuilt = Apply(Items(full.Body, id)!, Patch(delta.Body, id)!);
            Assert.True(rebuilt.ContainsKey("EpisodeIndex") || id == season);
            AssertSameEntry(Items(plain.Body, id)!, rebuilt);
        }

        foreach (var name in ContainerFactNames) Assert.True(Apply(Items(full.Body, season)!, Patch(delta.Body, season)!).ContainsKey(name), name);
    }

    [Fact]
    public async Task GuardedMoviesAndSeriesGoWholeAndStripped()
    {
        // Spoiler Guard on a movie and on a series (the series' own entry and its unwatched episode): they ride every
        // delta and go whole, stripped exactly as without the flag, never as a patch of the unstripped facets.
        var movie = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [e.SeriesId.ToString("N")] = new() { Type = "Series", Genres = ["Series secret"], LastUpdated = 140 },
            [movie.ToString("N")] = new() { Type = "Movie", Genres = ["Movie secret"], LastUpdated = 145 },
        });
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode, endpoint.SeriesId, movie];
        endpoint.GuardSeries();
        var state = new UserSpoilerBlur();
        state.Series[endpoint.SeriesId.ToString("N")] = new();
        state.Movies[movie.ToString("N")] = new();
        endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        var full = await endpoint.Read(endpoint.Alice);
        var known = Revision(full.Body);
        TagLogo[] logos = [new() { Kind = "network", Name = "Net" }];
        foreach (var id in new[] { endpoint.First, endpoint.Episode, endpoint.SeriesId, movie }) Republish(endpoint, id, 300, e => e.Logos = logos);

        var plain = await endpoint.Read(endpoint.Alice, since: 200, known: known);
        var delta = await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1);
        Assert.Equal(known, Revision(delta.Body));
        AssertSameEntry(Items(plain.Body, endpoint.First)!, Apply(Items(full.Body, endpoint.First)!, Patch(delta.Body, endpoint.First)!));
        foreach (var id in new[] { endpoint.Episode, endpoint.SeriesId, movie })
        {
            Assert.Null(Patch(delta.Body, id));
            AssertSameEntry(Items(plain.Body, id)!, Items(delta.Body, id)!);
            Assert.False(Items(delta.Body, id)!.ContainsKey("Logos"));
        }

        Assert.DoesNotContain("secret\"", delta.Body.Replace("First secret\"", "", StringComparison.Ordinal));
    }

    [Fact]
    public async Task PatchesAnswerOnlyACallerCurrentUnderItsFilter()
    {
        using var endpoint = new Endpoint();
        endpoint.AliceAccess = [endpoint.First, endpoint.Second];
        var full = await endpoint.Read(endpoint.Alice);
        Republish(endpoint, endpoint.First, 300, e => e.Logos = [new() { Kind = "studio", Name = "One" }]);

        // No filter named, or no flag: whole entries.
        Assert.Null(Root((await endpoint.Read(endpoint.Alice, since: 200, facets: 1)).Body)["facets"]);
        Assert.Null(Root((await endpoint.Read(endpoint.Alice, since: 200, known: Revision(full.Body))).Body)["facets"]);
        Assert.NotNull(Root((await endpoint.Read(endpoint.Alice, since: 200, known: Revision(full.Body), facets: 1)).Body)["facets"]);

        // Access changed since the copy was made: the reconciling delta carries whole entries and the visible ids.
        endpoint.AliceAccess = [endpoint.First];
        endpoint.Cache.InvalidateUserAccess();
        var reconcile = await endpoint.Read(endpoint.Alice, since: 200, known: Revision(full.Body), facets: 1);
        Assert.NotNull(Root(reconcile.Body)["visible"]);
        Assert.Null(Root(reconcile.Body)["facets"]);
        Assert.Contains("One", Items(reconcile.Body, endpoint.First)!.ToJsonString());
    }

    [Fact]
    public async Task TheFlagChangesNoByteWhenNothingCanBePatched()
    {
        using var endpoint = new Endpoint();
        var full = await endpoint.Read(endpoint.Alice);
        var known = Revision(full.Body);
        // Nothing changed, then a change to more than facets.
        Assert.Equal((await endpoint.Read(endpoint.Alice, since: 200, known: known)).ETag, (await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1)).ETag);
        Republish(endpoint, endpoint.First, 300, e => { e.Genres = ["Changed"]; e.Logos = [new() { Kind = "studio", Name = "One" }]; });
        var plain = await endpoint.Read(endpoint.Alice, since: 200, known: known);
        var flagged = await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1);
        Assert.Equal(plain.ETag, flagged.ETag);
        Assert.Equal(Without(plain.Body, "servedAt"), Without(flagged.Body, "servedAt"));
        // Any other flag value is not this format.
        Republish(endpoint, endpoint.First, 400, e => e.Logos = null);
        Assert.Null(Root((await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 2)).Body)["facets"]);

        static string Without(string body, string name)
        {
            var root = Root(body);
            root.Remove(name);
            return root.ToJsonString();
        }
    }

    [Fact]
    public async Task APatchCarriesTheFacetsAsTheUserReceivesThem()
    {
        // MDBList without a key and Awards switched off: the whole entry leaves both out, and so does the patch,
        // so a copy holding an award drops it as it would from the whole entry.
        using var endpoint = new Endpoint();
        var config = endpoint.Fixture.Plugin.Configuration;
        config.MdblistApiKey = "";
        config.AwardsTagsEnabled = true;
        Republish(endpoint, endpoint.First, endpoint.Cache.NextStamp(), e => { e.Ratings = new TagSourceRatings { Imdb = 8.1 }; e.Awards = new TagAwards { OscarWinner = true }; });
        var full = await endpoint.Read(endpoint.Alice);
        Assert.True(Items(full.Body, endpoint.First)!.ContainsKey("Awards"));
        Assert.False(Items(full.Body, endpoint.First)!.ContainsKey("Ratings"));
        config.AwardsTagsEnabled = false;
        var known = Revision(full.Body);
        Republish(endpoint, endpoint.First, endpoint.Cache.NextStamp(), e => e.Logos = [new() { Kind = "studio", Name = "One" }]);

        var plain = await endpoint.Read(endpoint.Alice, since: 200, known: known);
        Assert.Equal(known, Revision(plain.Body));
        var patch = Patch((await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1)).Body, endpoint.First)!;
        Assert.False(patch.ContainsKey("Ratings"));
        Assert.False(patch.ContainsKey("Awards"));
        Assert.Equal("One", patch["Logos"]![0]!["name"]!.GetValue<string>());
        AssertSameEntry(Items(plain.Body, endpoint.First)!, Apply(Items(full.Body, endpoint.First)!, patch));
    }

    [Fact]
    public async Task ACollectionMadeLeavingFactReachesThroughAPatchOnlyAUserWhoCanSeeTheCollection()
    {
        // Leaving soon facts that only the administrator's leaving collections produced: Alice can open one of the
        // collections and not the other. After a facet-only republish (logos, and a new collection for the denied
        // fact) the patches carry the fact she may see without its provenance, and leave the other out, exactly as
        // the whole entries do; neither collection's id reaches her.
        var seenCollection = Guid.NewGuid();
        var unseenCollection = Guid.NewGuid();
        var otherUnseen = Guid.NewGuid();
        var shown = Guid.NewGuid();
        var denied = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [shown.ToString("N")] = new() { Type = "Movie", Genres = ["Drama"], Leaving = new TagLeaving { Collections = seenCollection.ToString("N") }, LastUpdated = 110 },
            [denied.ToString("N")] = new() { Type = "Movie", Genres = ["Drama"], Leaving = new TagLeaving { Collections = unseenCollection.ToString("N") }, LastUpdated = 120 },
        });
        endpoint.Fixture.Plugin.Configuration.LeavingSoonCollections = "Leaving Soon";
        endpoint.AliceAccess = [endpoint.First, shown, denied, seenCollection];
        var full = await endpoint.Read(endpoint.Alice);
        Assert.True(Items(full.Body, shown)!.ContainsKey("Leaving"));
        Assert.False(Items(full.Body, denied)!.ContainsKey("Leaving"));
        var known = Revision(full.Body);

        Republish(endpoint, shown, 300, e => e.Logos = [new() { Kind = "studio", Name = "One" }]);
        Republish(endpoint, denied, 310, e =>
        {
            e.Logos = [new() { Kind = "studio", Name = "One" }];
            e.Leaving = new TagLeaving { Collections = string.Join(",", new[] { unseenCollection, otherUnseen }.Select(id => id.ToString("N")).Order(StringComparer.Ordinal)) };
        });
        Assert.Equal(120, Stored(endpoint, denied).ContentStamp);
        Assert.NotNull(Stored(endpoint, denied).Leaving!.Collections);

        var plain = await endpoint.Read(endpoint.Alice, since: 200, known: known);
        var delta = await endpoint.Read(endpoint.Alice, since: 200, known: known, facets: 1);
        Assert.Equal(known, Revision(delta.Body));
        foreach (var id in new[] { shown, denied })
        {
            Assert.Null(Items(delta.Body, id));
            AssertSameEntry(Items(plain.Body, id)!, Apply(Items(full.Body, id)!, Patch(delta.Body, id)!));
        }

        Assert.False(Patch(delta.Body, denied)!.ContainsKey("Leaving"));
        Assert.False(Patch(delta.Body, shown)!["Leaving"]!.AsObject().ContainsKey("Collections"));
        foreach (var collection in new[] { seenCollection, unseenCollection, otherUnseen }) Assert.DoesNotContain(collection.ToString("N"), delta.Body);
    }

    [Fact]
    public async Task ContentStampsNeverLeaveTheServer()
    {
        using var endpoint = new Endpoint();
        Republish(endpoint, endpoint.First, 300, e => e.Logos = [new() { Kind = "studio", Name = "One" }]);
        var stored = Stored(endpoint, endpoint.First);
        Assert.Equal(100, stored.ContentStamp);

        // Not in a whole entry on the wire, not on disk, not in the native posters' content hash.
        foreach (var since in new long?[] { null, 200 })
        {
            var body = (await endpoint.Read(endpoint.Alice, since: since)).Body;
            Assert.DoesNotContain("ContentStamp", Root(body)["items"]!.ToJsonString());
        }

        endpoint.Cache.SaveToDisk();
        Assert.DoesNotContain("ContentStamp", File.ReadAllText(Path.Combine(endpoint.Fixture.Core.ConfigRoot, "tag-cache.json")));
        var twin = stored.Clone();
        Assert.Equal(0, twin.ContentStamp);
        Assert.Equal(PosterTagDataProvider.ContentHash(stored), PosterTagDataProvider.ContentHash(twin));
        Assert.True(TagCacheEntry.ContentEquals(stored, twin));
    }

    [Fact]
    public void EveryLaterStampIsPastTheFloorOfTheLastLoad()
    {
        using var endpoint = new Endpoint();
        var floor = (long)typeof(TagCacheService).GetField("_facetFloor", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(endpoint.Cache)!;
        Assert.True(floor > 200);
        Assert.True(endpoint.Cache.NextStamp() > floor);
        // A loaded entry vouches for its own version only.
        Assert.Equal(0, Stored(endpoint, endpoint.First).ContentStamp);
    }

    [Fact]
    public void TheFacetsAreExactlyTheFieldsNonFacetEqualsLeavesOut()
    {
        foreach (var property in PerfRound2TagCacheResponseTests.ContentProperties())
        {
            var a = new TagCacheEntry();
            var b = new TagCacheEntry();
            property.SetValue(b, PerfRound2TagCacheResponseTests.SampleValue(property.PropertyType));
            var facet = FacetNames.Contains(property.Name);
            Assert.False(TagCacheEntry.ContentEquals(a, b), property.Name);
            Assert.Equal(!facet, TagCacheEntry.FacetsEqual(a, b));
            Assert.Equal(facet, TagCacheEntry.NonFacetEquals(a, b));
        }

        // The patch is exactly the stamps, every facet and every projected fact, under the entry's own names and types.
        var patchProperties = typeof(TagCacheFacetPatch).GetProperties().ToDictionary(p => p.Name, p => p.PropertyType);
        Assert.Equal(FacetNames.Concat(ProjectedFactNames).Append("LastUpdated").Append("ContentStamp").Order(StringComparer.Ordinal), patchProperties.Keys.Order(StringComparer.Ordinal));
        foreach (var name in FacetNames.Concat(ProjectedFactNames)) Assert.Equal(typeof(TagCacheEntry).GetProperty(name)!.PropertyType, patchProperties[name]);
    }
}
