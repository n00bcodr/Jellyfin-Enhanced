using System.Security.Cryptography;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

/// <summary>
/// Which settings decide what Seerr, TMDB, Sonarr, Radarr and Shoko answer. The server keeps their answers for everybody
/// (<see cref="SeerrCaches"/>, the trending lists, the native status badges, the calendar), so a save drops them only when
/// <see cref="Of"/> gives something else than before it: every other save would make all users wait for the services again.
/// What a setting changes only in how an answer is shown or filtered is applied after the cache is read and is not here.
/// </summary>
internal static class ServiceAnswerSource
{
    /// <summary>A hash of those settings (they hold API keys, so the values themselves are never kept or logged).</summary>
    /// <param name="config">The configuration.</param>
    /// <returns>Equal for two configurations the services answer the same for.</returns>
    internal static string Of(PluginConfiguration config) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new object?[]
    {
        config.TMDB_API_KEY,
        config.JellyseerrEnabled, config.JellyseerrUrls, config.JellyseerrApiKey,
        // Whether and for how long an answer is kept at all.
        config.JellyseerrDisableCache, config.JellyseerrResponseCacheTtlMinutes, config.JellyseerrUserIdCacheTtlMinutes,
        // Who has a Seerr account: a lookup that found none is kept as well.
        config.JellyseerrAutoImportUsers, config.JellyseerrImportBlockedUsers,
        // The instances, and the single ones of earlier releases they are read from when there are none.
        config.SonarrInstances, config.SonarrUrl, config.SonarrApiKey, config.SonarrUrlMappings,
        config.RadarrInstances, config.RadarrUrl, config.RadarrApiKey, config.RadarrUrlMappings,
        // Which of its episodes the calendar holds is asked of Shoko, not filtered afterwards.
        config.ShokoUrl, config.ShokoApiKey, config.ShokoUrlMappings,
        config.ShokoShowEpisodes, config.ShokoShowSpecials, config.ShokoShowCredits, config.ShokoShowTrailers, config.ShokoShowParodies, config.ShokoShowOther,
    })));
}
