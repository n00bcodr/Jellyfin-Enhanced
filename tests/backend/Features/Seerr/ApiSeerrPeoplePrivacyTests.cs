using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Mvc;
using Moq;
using SeerrFixture = JE.Tests.Features.Seerr.ApiSeerrTests.SeerrFixture;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// Seerr sends whole accounts with a request, an issue and a comment. People's e-mail addresses, and what stands for
/// them, reach only Jellyfin administrators.
/// </summary>
[Collection("Plugin singleton")]
public class ApiSeerrPeoplePrivacyTests
{
    // An account with a name, one whose only name is its address, and one named by its address in Jellyfin too.
    private const string Anna = "{\"id\":1,\"email\":\"anna@example.test\",\"displayName\":\"Anna\",\"jellyfinUsername\":\"anna.j\",\"avatar\":\"/avatarproxy/a1?v=2\",\"settings\":{\"telegramChatId\":\"12345\"}}";
    private const string Bert = "{\"id\":2,\"email\":\"bert@example.test\",\"username\":\"bert@example.test\",\"displayName\":\"bert@example.test\",\"jellyfinUsername\":\"bert.j\",\"avatar\":\"https://gravatar.com/avatar/0a1b\"}";
    private const string Cleo = "{\"id\":3,\"email\":\"cleo@example.test\",\"displayName\":\"cleo@example.test\",\"jellyfinUsername\":\"cleo@example.test\"}";
    // Title, list and issue in one, so that every route below takes it for the answer it asked for.
    private const string Answer = "{\"id\":550,\"results\":[],\"title\":\"Title\",\"voteAverage\":7.10,\"createdBy\":" + Anna
        + ",\"mediaInfo\":{\"tmdbId\":550,\"requests\":[{\"id\":9,\"requestedBy\":" + Bert + ",\"modifiedBy\":" + Cleo + "}]},\"comments\":[{\"message\":\"Broken\",\"user\":" + Cleo + "}]}";

    private static async Task<IActionResult> Ask(SeerrFixture f, string route) => route switch
    {
        "movie" => await f.Controller.GetMovie(550),
        "requests" => await f.Controller.GetJellyseerrRequests(),
        "issues" => await f.Controller.GetJellyseerrIssues(null),
        "issue" => await f.Controller.GetJellyseerrIssueById(550),
        "request" => await f.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":550}")),
        _ => throw new ArgumentOutOfRangeException(nameof(route)),
    };

    /// <param name="unlimited">An account that sees every library and every title. Otherwise Jellyfin knows no account, which counts as limited.</param>
    private static SeerrFixture Seerr(string body, bool admin, bool unlimited = false)
    {
        var f = new SeerrFixture((f, users) =>
        {
            var user = new User("caller", "default", "default") { Id = f.UserId };
            user.SetPermission(PermissionKind.EnableAllFolders, true);
            if (unlimited) Mock.Get(users).Setup(u => u.GetUserById(f.UserId)).Returns(user);
            return [];
        }) { Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.VIEW_ISSUES, Reply = _ => IntegrationTransport.Response(body) };
        f.SetUser(f.UserId, admin);
        return f;
    }

    [Theory]
    [InlineData("movie")][InlineData("requests")][InlineData("issues")][InlineData("issue")][InlineData("request")]
    public async Task NobodysEmailAddressReachesAnOrdinaryUser(string route)
    {
        using var f = Seerr(Answer, admin: false);
        // The second read comes from the response cache where there is one.
        foreach (var result in new[] { await Ask(f, route), await Ask(f, route) })
        {
            var json = Assert.IsType<ContentResult>(result).Content!;
            Assert.DoesNotContain("@", json);
            Assert.DoesNotContain("gravatar", json);
            Assert.DoesNotContain("12345", json);

            var answer = JsonSerializer.Deserialize<JsonElement>(json);
            Assert.Equal("7.10", answer.GetProperty("voteAverage").GetRawText());
            var anna = answer.GetProperty("createdBy");
            Assert.Equal((1, "Anna", "anna.j", "/avatarproxy/a1?v=2"), (anna.GetProperty("id").GetInt32(), anna.GetProperty("displayName").GetString(), anna.GetProperty("jellyfinUsername").GetString(), anna.GetProperty("avatar").GetString()));
            var request = answer.GetProperty("mediaInfo").GetProperty("requests")[0];
            Assert.Equal("bert.j", request.GetProperty("requestedBy").GetProperty("displayName").GetString());
            Assert.Null(request.GetProperty("requestedBy").GetProperty("username").GetString());
            Assert.Null(request.GetProperty("requestedBy").GetProperty("avatar").GetString());
            Assert.Null(request.GetProperty("modifiedBy").GetProperty("displayName").GetString());
            var comment = answer.GetProperty("comments")[0];
            Assert.Equal(("Broken", 3), (comment.GetProperty("message").GetString(), comment.GetProperty("user").GetProperty("id").GetInt32()));
            Assert.Null(comment.GetProperty("user").GetProperty("jellyfinUsername").GetString());
        }
    }

    // Neither of them has an address, a picture or settings, which is what gave an account away before.
    private const string Dora = "{\"id\":4,\"permissions\":2,\"plexUsername\":\"dora.plex\",\"plexId\":77,\"jellyfinUsername\":\"dora\",\"jellyfinUserId\":\"0d0ra\",\"displayName\":\"Dora\",\"username\":\"Dora\",\"userType\":3,\"requestCount\":41,"
        + "\"movieQuotaLimit\":5,\"tvQuotaDays\":7,\"createdAt\":\"2026-01-01T00:00:00Z\",\"somethingNew\":{\"email\":null},\"warnings\":[]}";

    [Theory]
    [InlineData("movie")][InlineData("requests")][InlineData("issues")][InlineData("issue")][InlineData("request")]
    public async Task AnAccountIsOnlyWhoItIs(string route)
    {
        // TMDB's creator of a show and its reviewer are no accounts.
        const string creator = "{\"id\":9,\"creditId\":\"5c\",\"name\":\"Vince\",\"gender\":2,\"profilePath\":\"/v.jpg\"}", reviewer = "{\"name\":\"\",\"username\":\"critic\",\"avatarPath\":\"/c.jpg\",\"rating\":8}";
        const string answer = "{\"id\":550,\"results\":[],\"mediaInfo\":{\"tmdbId\":550,\"requests\":[{\"id\":9,\"is4k\":true,\"requestedBy\":" + Dora + "}]},\"creators\":[" + creator + "],\"author\":" + reviewer + "}";
        using var f = Seerr(answer, admin: false);
        foreach (var result in new[] { await Ask(f, route), await Ask(f, route) })
        {
            var json = Assert.IsType<ContentResult>(result).Content!;
            var request = JsonSerializer.Deserialize<JsonElement>(json).GetProperty("mediaInfo").GetProperty("requests")[0];
            Assert.True(request.GetProperty("is4k").GetBoolean());
            Assert.Equal("{\"id\":4,\"jellyfinUsername\":\"dora\",\"displayName\":\"Dora\",\"username\":\"Dora\"}", request.GetProperty("requestedBy").GetRawText());
            Assert.Contains(creator, json);
            Assert.Contains(reviewer, json);
        }
    }

    // As a real Seerr 3.5 sends a title it knows (mediaInfo, or a request's or issue's media), without anybody's account.
    private const string Servers = "\"serviceUrl\":\"http://radarr.internal:7878/movie/550\",\"serviceUrl4k\":\"http://radarr4k.internal:7878/movie/550\",\"mediaUrl\":\"http://jellyfin.internal:8096/web/#/details?id=1\",\"mediaUrl4k\":\"http://jellyfin.internal:8096/web/#/details?id=2\"";
    private const string Located = "{\"id\":550,\"results\":[],\"title\":\"Title\",\"voteAverage\":7.10,\"mediaInfo\":{\"id\":3,\"tmdbId\":550,\"status\":5," + Servers
        + ",\"requests\":[{\"id\":9,\"status\":2,\"profileId\":4,\"profileName\":\"Ultra\",\"rootFolder\":\"/mnt/films\"}]}}";

    [Theory]
    [InlineData("movie")][InlineData("requests")][InlineData("issues")][InlineData("issue")][InlineData("request")]
    public async Task WhereTheServersKeepATitleStaysWithTheAdministrators(string route)
    {
        using var f = Seerr(Located, admin: false);
        foreach (var result in new[] { await Ask(f, route), await Ask(f, route) })
        {
            var json = Assert.IsType<ContentResult>(result).Content!;
            Assert.DoesNotContain(".internal", json);
            Assert.DoesNotContain("/mnt/films", json);
            Assert.DoesNotContain("Ultra", json);
            Assert.Contains("\"voteAverage\":7.10", json);
            Assert.Contains("\"requests\":[{\"id\":9,\"status\":2,\"profileId\":4}]", json);
        }

        using var admin = Seerr(Located, admin: true);
        // One issue comes back with canComment added.
        Assert.StartsWith(Located[..^1], Assert.IsType<ContentResult>(await Ask(admin, route)).Content);
    }

    // A rule's folder is not where a title is kept but what the caller's own request is to use: JE puts it in the request of a
    // Seerr administrator, whom Seerr before 3.5 applies no rule to. Seerr decides who may read the rules.
    [Fact]
    public async Task ASeerrAdministratorWhoIsNoneInJellyfinGetsTheFolderOfARule()
    {
        const string rules = "[{\"id\":4,\"radarrServiceId\":0,\"genre\":\"16\",\"profileId\":7,\"rootFolder\":\"/mnt/anime\",\"tags\":\"3\"}]";
        using var f = Seerr(rules, admin: false);
        f.Permissions = JellyseerrPermission.ADMIN;
        foreach (var _ in new[] { "from Seerr", "from the response cache" })
            Assert.Equal(rules, Assert.IsType<ContentResult>(await f.Controller.GetOverrideRules()).Content);

        // The same person's titles stay without it.
        f.Reply = _ => IntegrationTransport.Response(Located);
        Assert.DoesNotContain("/mnt/films", Assert.IsType<ContentResult>(await Ask(f, "movie")).Content);
    }

    // What the request window lets people choose from, as a real Seerr 3.5 sends it.
    [Fact]
    public async Task TheChoicesOfAServerReachWhoeverMayRequest()
    {
        const string server = "{\"server\":{\"id\":0,\"name\":\"Radarr\",\"is4k\":false,\"isDefault\":true,\"activeDirectory\":\"/movies\",\"activeProfileId\":4,\"activeTags\":[]},"
            + "\"profiles\":[{\"id\":4,\"name\":\"HD-1080p\"}],\"rootFolders\":[{\"id\":1,\"freeSpace\":525214527488,\"path\":\"/movies\"}],\"tags\":[{\"label\":\"4k\",\"id\":4}]}";
        using var f = Seerr(server, admin: false, unlimited: true);
        Assert.Equal(server, Assert.IsType<ContentResult>(await f.Controller.GetServiceDetails("radarr", 0)).Content);
    }

    // Servers and folders are often named after who may see what is in them ("Radarr for adults", "/films/adults"). Seerr gives
    // its lists to whoever may request, so the names are left out here, by the rule of the calendar and the Requests page.
    [Theory]
    [InlineData("radarr", "Radarr")]
    [InlineData("sonarr", "Sonarr")]
    public async Task SomebodyFromWhomSomethingIsKeptReadsNeitherTheNamesOfTheServersNorTheirFolders(string type, string kind)
    {
        const string first = "{\"id\":0,\"name\":\"Main\",\"is4k\":false,\"isDefault\":true,\"activeDirectory\":\"/films\",\"activeProfileId\":4,\"activeAnimeProfileId\":5,\"activeAnimeDirectory\":\"/films/adults\",\"activeTags\":[1],\"hostname\":\"nas.internal\"}";
        const string second = "{\"id\":3,\"name\":\"For adults\",\"is4k\":true,\"isDefault\":true,\"activeDirectory\":\"/gone/adults\",\"activeProfileId\":4,\"activeTags\":[]}";
        const string details = "{\"server\":" + first + ",\"profiles\":[{\"id\":4,\"name\":\"HD-1080p\"},{\"id\":5,\"name\":\"Any\"}],\"rootFolders\":[{\"id\":7,\"freeSpace\":500,\"totalSpace\":900,\"path\":\"/films\"},{\"id\":9,\"freeSpace\":600,\"path\":\"/films/adults\"}],"
            + "\"languageProfiles\":[{\"id\":1,\"name\":\"Adults\"}],\"tags\":[{\"id\":1,\"label\":\"kids\"}]}";
        async Task<string> Read(SeerrFixture f, string answer, int? server)
        {
            f.Reply = _ => IntegrationTransport.Response(answer);
            return Assert.IsType<ContentResult>(server is { } id ? await f.Controller.GetServiceDetails(type, id)
                : type == "radarr" ? await f.Controller.GetRadarrInstances() : await f.Controller.GetSonarrInstances()).Content!;
        }

        using (var limited = Seerr("", admin: false))
        {
            // The number of a folder is told only with the folders themselves.
            var list = await Read(limited, $"[{first},{second}]", null);
            string Key(int place, string of) => JsonSerializer.Deserialize<JsonElement>(of)[place].GetProperty("key").GetString()!;
            Assert.Equal("[{\"id\":0,\"name\":\"" + kind + " 1\",\"is4k\":false,\"isDefault\":true,\"activeProfileId\":4,\"activeAnimeProfileId\":5,\"activeTags\":[1],\"key\":\"" + Key(0, list) + "\"},"
                + "{\"id\":3,\"name\":\"" + kind + " 2\",\"is4k\":true,\"isDefault\":true,\"activeProfileId\":4,\"activeTags\":[],\"key\":\"" + Key(1, list) + "\"}]", list);
            var alone = await Read(limited, $"[{second}]", null);
            Assert.Equal(kind, JsonSerializer.Deserialize<JsonElement>(alone)[0].GetProperty("name").GetString());

            // Which server it is stays the same beside other servers, and is another one by another name or in another Seerr.
            Assert.Equal(Key(1, list), Key(0, alone));
            var others = new List<string> { Key(0, list), Key(1, list), Key(0, await Read(limited, $"[{second.Replace("For adults", "Other")}]", null)) };
            Assert.True(SeerrServices.TryUnname($"[{second}]", kind, "the key of another Seerr", out var elsewhere));
            others.Add(Key(0, elsewhere));
            Assert.Equal(4, others.Distinct().Count());
            Assert.Equal("{\"server\":{\"id\":0,\"is4k\":false,\"isDefault\":true,\"activeDirectory\":\"#7\",\"activeProfileId\":4,\"activeAnimeProfileId\":5,\"activeAnimeDirectory\":\"#9\",\"activeTags\":[1]},"
                + "\"profiles\":[{\"id\":4,\"name\":\"HD-1080p\"},{\"id\":5,\"name\":\"Any\"}],\"rootFolders\":[{\"id\":7,\"freeSpace\":500,\"path\":\"#7\"},{\"id\":9,\"freeSpace\":600,\"path\":\"#9\"}],"
                + "\"tags\":[{\"id\":1,\"label\":\"kids\"}]}", await Read(limited, details, 0));
            Assert.DoesNotContain("adults", await Read(limited, details.Replace(first, second), 3), StringComparison.OrdinalIgnoreCase);

            // Another Seerr is saved while this one answers: it is still this one's list.
            limited.Reply = _ =>
            {
                limited.Plugin.Plugin.UpdateConfiguration(new Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration { JellyseerrApiKey = "another" });
                return IntegrationTransport.Response($"[{second}]");
            };
            Assert.Equal(Key(0, alone), Key(0, Assert.IsType<ContentResult>(type == "radarr" ? await limited.Controller.GetRadarrInstances() : await limited.Controller.GetSonarrInstances()).Content!));
        }

        foreach (var admin in new[] { false, true })
        {
            using var whole = Seerr("", admin, unlimited: !admin);
            var list = await Read(whole, $"[{first},{second}]", null);
            // Only the settings page asks which Seerr the list is of (below).
            if (admin && type == "radarr") list = System.Text.RegularExpressions.Regex.Replace(list, ",\"seerrMark\":\"[0-9A-F]{16}\"}", "}");
            Assert.Equal($"[{first},{second}]", list);
            Assert.Equal(details, await Read(whole, details, 0));
        }
    }

    // The settings page stores it with a server chosen from the list. Settings it read earlier can be of a former Seerr.
    [Fact]
    public async Task AnAdministratorsListOfRadarrServersSaysWhichSeerrItCameFrom()
    {
        const string servers = "[{\"id\":1,\"name\":\"Films\"}]";
        using var f = Seerr("", admin: true);
        async Task<string> Mark() => JsonSerializer.Deserialize<JsonElement>(Assert.IsType<ContentResult>(await f.Controller.GetRadarrInstances()).Content!)[0].GetProperty("seerrMark").GetString()!;
        f.Reply = _ =>
        {
            // Another Seerr is saved while this one answers: it is still this one's list.
            f.Plugin.Plugin.UpdateConfiguration(new Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration { JellyseerrEnabled = true, JellyseerrUrls = "http://another.invalid", JellyseerrApiKey = "another" });
            return IntegrationTransport.Response(servers);
        };
        var mark = await Mark();
        f.Key = "another";
        f.Reply = _ => IntegrationTransport.Response(servers);
        var another = await Mark();

        var config = f.Plugin.Plugin.Configuration;
        config.AutoMovieRequestCustomServerId = 1;
        new AutoMovieChoice(config).Keep(config);
        Assert.Equal(another, config.AutoMovieRequestCustomSeerr);
        Assert.NotEqual(another, mark);
        Assert.DoesNotContain("another", another, StringComparison.OrdinalIgnoreCase);
    }

    // Sonarr answers a title with its own record of a series it has already, and that says where the series is kept.
    [Fact]
    public async Task ASeriesThatSonarrHasAlreadyComesWithoutItsFolder()
    {
        const string known = "{\"tvdbId\":7,\"title\":\"Known\",\"year\":2020,\"overview\":\"About\",\"remotePoster\":\"https://x/p.jpg\"";
        const string found = "[" + known + ",\"path\":\"/tv/adults/Known\",\"folder\":\"Known\",\"rootFolderPath\":\"/tv/adults\"},{\"tvdbId\":8,\"title\":\"New\"}]";
        foreach (var (admin, unlimited, read) in new[] { (false, false, "[" + known + "},{\"tvdbId\":8,\"title\":\"New\"}]"), (false, true, found), (true, false, found) })
        {
            using var f = Seerr(found, admin, unlimited);
            Assert.Equal(read, Assert.IsType<ContentResult>(await f.Controller.GetSonarrLookup(5)).Content);
        }
    }

    [Theory]
    [InlineData("{\"message\":\"odd\"}", null)]
    [InlineData("[7]", null)]
    [InlineData("{\"server\":{\"id\":0},\"rootFolders\":[{\"path\":\"/films/adults\"}]}", 0)]
    [InlineData("{\"server\":7,\"rootFolders\":\"/films/adults\"}", 0)]
    public async Task AListOfServersThatCannotBeReadIsNotSentOnToThem(string answer, int? server)
    {
        using var f = Seerr(answer, admin: false);
        var failure = Assert.IsType<ObjectResult>(server is { } id ? await f.Controller.GetServiceDetails("radarr", id) : await f.Controller.GetRadarrInstances());
        Assert.Equal(502, failure.StatusCode);
        Assert.DoesNotContain("adults", JsonSerializer.Serialize(failure.Value));
    }

    // A server's key made without a secret would let anybody try out names until one fits.
    [Fact]
    public void WithoutAnApiKeyNoListOfServersIsSentOnToThem()
    {
        Assert.False(SeerrServices.TryUnname("[{\"id\":1,\"name\":\"For adults\"}]", "Radarr", "", out var unnamed));
        Assert.Empty(unnamed);
    }

    [Theory]
    [InlineData("movie")][InlineData("requests")][InlineData("request")]
    public async Task AnAdministratorSeesTheAnswerAsSeerrSentIt(string route)
    {
        using var f = Seerr(Answer, admin: true);
        Assert.Equal(Answer, Assert.IsType<ContentResult>(await Ask(f, route)).Content);
    }

    [Theory]
    [InlineData("{\"requestedBy\":{\"email\":\"anna@example.test\"")]
    [InlineData("{\"requestedBy\":{\"email\":\"anna@example.test\",\"email\":\"anna@example.test\"}}")]
    public async Task AnAnswerThatCannotBeCheckedIsAFailureForAnOrdinaryUser(string body)
    {
        using var f = Seerr(body, admin: false);
        var failure = Assert.IsType<ObjectResult>(await Ask(f, "movie"));
        Assert.Equal(502, failure.StatusCode);
        var envelope = JsonSerializer.SerializeToElement(failure.Value);
        Assert.Equal("ParseError", envelope.GetProperty("code").GetString());
        Assert.DoesNotContain("anna", envelope.GetRawText());
    }

    // Seerr did what was asked, so nobody may be told that it failed.
    [Fact]
    public async Task AWriteWhoseAnswerCannotBeCheckedHasAnUnknownOutcome()
    {
        using var f = Seerr("{\"email\":\"anna@example.test\",\"email\":\"\"}", admin: false);
        var failure = Assert.IsType<ObjectResult>(await Ask(f, "request"));
        Assert.Equal("unknown", JsonSerializer.SerializeToElement(failure.Value, Jellyfin.Extensions.Json.JsonDefaults.Options).GetProperty("requestOutcome").GetString());
    }

    [Theory]
    [InlineData(false, Anna, "Anna")]
    [InlineData(false, Bert, "bert.j")]
    [InlineData(false, Cleo, "Unknown")]
    [InlineData(true, Cleo, "cleo@example.test")]
    public async Task TheRequestsPageNamesARequesterByTheSameRule(bool admin, string account, string expected)
    {
        using var f = Seerr("{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"movie\",\"status\":2,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{\"tmdbId\":550,\"status\":3},\"requestedBy\":" + account + "}]}", admin);
        f.Permissions |= JellyseerrPermission.REQUEST_VIEW;
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = false;
        var answer = JsonSerializer.SerializeToElement(Assert.IsAssignableFrom<ObjectResult>(await f.Downloads().GetRequests()).Value);
        var row = answer.GetProperty("requests")[0];
        Assert.Equal(expected, row.GetProperty("requestedBy").GetString());
        Assert.Equal(account == Anna ? "/JellyfinEnhanced/proxy/avatar?path=%2Favatarproxy%2Fa1%3Fv%3D2" : null, row.GetProperty("requestedByAvatar").GetString());
    }
}
