using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities.Movies;

namespace JE.Tests.Shared.Library;

public class ReplacedFilesWriterTests
{
    // A scan that finds a moved library reports a film every few milliseconds, and each pass reads and writes the files of all
    // users it is about.
    [Fact]
    public async Task WhatComesSoonAfterAPassIsWrittenTogetherByTheNextOne()
    {
        var user = Guid.NewGuid();
        var written = new List<int>();
        var work = new List<Task>();
        var writer = new ReplacedFilesWriter<Guid>(
            () => [user],
            due =>
            {
                written.Add(due[user].Count);
                return [];
            },
            _ => { },
            () => TimeSpan.FromDays(1),
            pass => work.Add(pass()));
        var files = new ReplacedFiles(writer.Add);
        files.Removed(new Movie { Id = Guid.NewGuid(), Path = "/films/0/Film.mkv" });
        await work[0].WaitAsync(Until.Hang);
        Assert.Equal([1], written);

        for (var i = 1; i <= 300; i++) files.Removed(new Movie { Id = Guid.NewGuid(), Path = $"/films/{i}/Film.mkv" });
        Assert.Equal(2, work.Count);
        await writer.StopAsync().WaitAsync(Until.Hang);
        Assert.Equal([1, 300], written);
        await Task.WhenAll(work).WaitAsync(Until.Hang);
    }

    // Many films with one wrong number are found again as each other, all in the seconds between two passes. What has happened to
    // the others meanwhile is not lost for that.
    [Fact]
    public async Task FilmsWithOneWrongNumberPushOutNothingElse()
    {
        var user = Guid.NewGuid();
        var written = new List<ReplacedFiles.Change>();
        var writer = new ReplacedFilesWriter<Guid>(
            () => [user],
            due =>
            {
                written.AddRange(due[user]);
                return [];
            },
            _ => { },
            () => TimeSpan.FromDays(1),
            _ => { });
        var files = new ReplacedFiles(writer.Add);
        Movie Film(string path, int number) => new() { Id = Guid.NewGuid(), Path = path, ProviderIds = { ["Tmdb"] = $"{number}" } };
        for (var i = 1; i <= 20_000; i++) files.Removed(Film($"/films/{i}/Film.mkv", i));
        for (var i = 1; i <= 20_000; i++) files.Saved(Film($"/movies/{i}/Film.mkv", i), added: true);
        for (var i = 0; i < 300; i++) files.Removed(Film($"/a/{i}/Film.mkv", 30_000));
        for (var i = 0; i < 300; i++) files.Saved(Film($"/b/{i}/Film.mkv", 30_000), added: true);
        await writer.StopAsync().WaitAsync(Until.Hang);
        Assert.Equal((2 * 20_000) + 300 + (300 * 300), written.Count);
    }
}
