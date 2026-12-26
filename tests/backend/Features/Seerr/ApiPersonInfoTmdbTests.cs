using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>The TMDB part of people/info. Without a TMDB key there is none, and that is a setting, not a fault.</summary>
[Collection("Plugin singleton")]
public class ApiPersonInfoTmdbTests
{
    [Theory]
    [InlineData("", 0)]
    [InlineData("test-tmdb", 1)]
    public async Task ATmdbThatFailsIsOneWarningForAllPeopleAndNoneWhenItWasNotAsked(string tmdbKey, int warnings)
    {
        var people = Enumerable.Range(1, 3).Select(n => new Person { Id = Guid.NewGuid(), Name = $"Actor {n}", PremiereDate = new DateTime(1970, 1, n), ProviderIds = new() { ["Tmdb"] = (700 + n).ToString() } }).ToArray();
        var library = Mock.Of<ILibraryManager>(l => l.GetItemList(It.IsAny<InternalItemsQuery>()) == people);
        using var tmdb = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", 500)));
        using var f = new ApiSeerrTests.SeerrFixture((_, _) => [library, new TmdbResponseCache(tmdb, TimeProvider.System)]);
        f.Plugin.Plugin.Configuration.TMDB_API_KEY = tmdbKey;

        var answer = Assert.IsType<OkObjectResult>(await f.Controller.GetPeopleInfo(string.Join(',', people.Select(p => p.Id.ToString("N")))));

        var body = JsonSerializer.Serialize(answer.Value);
        Assert.All(people, p => Assert.Contains(p.Name, body));
        Assert.Contains("1970-01-01", body);
        var warned = Directory.GetFiles(f.Plugin.Core.Root, "JellyfinEnhanced_*.log").SelectMany(File.ReadAllLines).Where(line => line.Contains("TMDB")).ToList();
        Assert.Equal(warnings, warned.Count);
        Assert.All(warned, line => Assert.Contains("500", line));
    }
}
