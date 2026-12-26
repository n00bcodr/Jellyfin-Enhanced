using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace JE.Tests;

/// <summary>Answers of Seerr that JE keeps: about the film 603, lists with and without it, and one that never shows a request.</summary>
internal static class KeptSeerrAnswers
{
    /// <summary>The answers that name the film 603.</summary>
    public static readonly string[] OfTheFilm = ["movie/603", "movie/603/similar", "search?query=it", "discover/trending"];

    private static readonly string[] Others = ["tv/603", "movie/6031", "discover/movies", "discover/genreslider/movie"];

    public static readonly string[] All = [.. OfTheFilm, .. Others];

    /// <summary>Keeps all of them, and nothing else.</summary>
    public static void Keep()
    {
        SeerrCaches.SeerrResponses.Clear();
        foreach (var path in All)
            SeerrCaches.SeerrResponses.Set($"user:/api/v1/{path}", path is "search?query=it" or "discover/trending" ? "{\"results\":[{\"id\":603}]}" : "{\"results\":[{\"id\":6031}]}", () => TimeSpan.FromMinutes(10));
    }

    /// <summary>Those of them that are gone.</summary>
    public static string[] Gone() => [.. All.Where(path => !SeerrCaches.SeerrResponses.TryGet($"user:/api/v1/{path}", () => TimeSpan.FromMinutes(10), out _))];
}
