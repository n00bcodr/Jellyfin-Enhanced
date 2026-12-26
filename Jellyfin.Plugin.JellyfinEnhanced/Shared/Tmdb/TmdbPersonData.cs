using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Text;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb
{
    /// <summary>What JE shows of a person from TMDB, for which Jellyfin's own data has none or a worse one.</summary>
    public sealed record TmdbPersonData(DateTime? BirthDate, DateTime? DeathDate, string? BirthPlace)
    {
        /// <summary>The person in an answer of TMDB, read once while the answer is kept.</summary>
        internal static TmdbPersonData? Of(TmdbResponseCache.TmdbResponse response) => response.Part("person", Read);

        private static TmdbPersonData Read(string body)
        {
            var person = JsonSerializer.Deserialize<JsonElement>(body);
            string? Text(string name) => person.TryGetProperty(name, out var value) && value.ValueKind != JsonValueKind.Null ? value.GetString() : null;
            return new(IsoDates.TryParseIso(Text("birthday")), IsoDates.TryParseIso(Text("deathday")), Text("place_of_birth"));
        }
    }
}
