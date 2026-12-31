
using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr {
    public class ArrItem
    {
        /// <summary>
        /// Your system ID (from Radarr/Sonarr)
        /// </summary>
        [JsonPropertyName("id")]
        public string? Id { get; set; } = string.Empty;

        /// <summary>
        /// Source system (radarr/sonarr)
        /// </summary>
        [JsonPropertyName("source")]
        public string Source { get; set; } = string.Empty;

        /// <summary>
        /// Movie or Series
        /// </summary>
        [JsonPropertyName("type")]
        public string Type { get; set; } = string.Empty;

        /// <summary>
        /// Title of the item
        /// </summary>
        [JsonPropertyName("title")]
        public string Title { get; set; } = string.Empty;

        /// <summary>
        /// Subtitle, e.g., season/episode or year
        /// </summary>
        [JsonPropertyName("subtitle")]
        public string? Subtitle { get; set; }

        /// <summary>
        /// Release date in UTC; a plain day (yyyy-MM-dd) when Shoko gives no air time.
        /// </summary>
        [JsonPropertyName("releaseDate")]
        public string? ReleaseDate { get; set; }

        /// <summary>
        /// Release type (DigitalRelease, PhysicalRelease, Episode, etc.)
        /// </summary>
        [JsonPropertyName("releaseType")]
        public string ReleaseType { get; set; } = string.Empty;

        /// <summary>
        /// Has file locally
        /// </summary>
        [JsonPropertyName("hasFile")]
        public bool HasFile { get; set; }

        /// <summary>
        /// Is monitored in source system
        /// </summary>
        [JsonPropertyName("monitored")]
        public bool Monitored { get; set; }

        /// <summary>
        /// Optional poster URL
        /// </summary>
        [JsonPropertyName("posterUrl")]
        public string? PosterUrl { get; set; }

        /// <summary>
        /// Optional backdrop/fanart URL
        /// </summary>
        [JsonPropertyName("backdropUrl")]
        public string? BackdropUrl { get; set; }

        /// <summary>
        /// IMDb ID
        /// </summary>
        [JsonPropertyName("imdbId")]
        public string? ImdbId { get; set; }

        /// <summary>
        /// Jellyfin ItemId after mapping
        /// </summary>
        [JsonPropertyName("itemId")]
        public Guid? ItemId { get; set; }

        /// <summary>
        /// Jellyfin Episode ItemId after mapping
        /// </summary>
        [JsonPropertyName("itemEpisodeId")]
        public Guid? ItemEpisodeId { get; set; }

        /// <summary>
        /// Optional series or movie overview
        /// </summary>
        [JsonPropertyName("overview")]
        public string? Overview { get; set; }

        /// <summary>
        /// TVDb ID
        /// </summary>
        [JsonPropertyName("tvdbId")]
        public int? TvdbId { get; set; }

        /// <summary>
        /// Season Number
        /// </summary>
        [JsonPropertyName("seasonNumber")]
        public int? SeasonNumber { get; set; }

        /// <summary>
        /// Episode Number
        /// </summary>
        [JsonPropertyName("episodeNumber")]
        public int? EpisodeNumber { get; set; }

        /// <summary>
        /// Episode TVDb ID
        /// </summary>
        [JsonPropertyName("episodeTvdbId")]
        public int? EpisodeTvdbId { get; set; }

        /// <summary>
        /// Episode ImDb ID
        /// </summary>
        [JsonPropertyName("episodeImdbId")]
        public string? EpisodeImdbId { get; set; }

        /// <summary>
        /// Episode Title
        /// </summary>
        [JsonPropertyName("episodeTitle")]
        public string? EpisodeTitle { get; set; }

        /// <summary>
        /// Sonarr v4: "season", "series" or "midseason" on the last episode of a run, else null.
        /// </summary>
        [JsonPropertyName("finaleType")]
        public string? FinaleType { get; set; }

        /// <summary>
        /// Series ID
        /// </summary>
        [JsonPropertyName("seriesId")]
        public int? SeriesId { get; set; }

        /// <summary>
        /// TMDb ID
        /// </summary>
        [JsonPropertyName("tmdbId")]
        public int? TmdbId { get; set; }

        /// <summary>
        /// Shoko's own series ID (Shoko-sourced events only). Used both for the Shoko dedup
        /// key and, together with <see cref="ShokoEpisodeId"/>, as the Shoko-native match key
        /// against the "Shoko Series"/"Shoko Episode" provider IDs Shokofin writes on Jellyfin items.
        /// </summary>
        [JsonPropertyName("shokoSeriesId")]
        public int? ShokoSeriesId { get; set; }

        /// <summary>
        /// Shoko's own episode ID (Shoko-sourced events only). See <see cref="ShokoSeriesId"/>.
        /// </summary>
        [JsonPropertyName("shokoEpisodeId")]
        public int? ShokoEpisodeId { get; set; }

        /// <summary>
        /// User-assigned instance name (e.g., "Anime", "4K Movies").
        /// Used to differentiate items from multiple Sonarr/Radarr instances.
        /// </summary>
        [JsonPropertyName("instanceName")]
        public string? InstanceName { get; set; }

        /// <summary>
        /// Other instance names that also contain this item (populated during dedup).
        /// Empty when the item exists in only one instance. The UI can use this to show
        /// "also in: X, Y" context in tooltips so users see which other instances have the item.
        /// </summary>
        [JsonPropertyName("alsoInInstances")]
        public List<string>? AlsoInInstances { get; set; }

        /// <summary>
        /// Root folder path from Sonarr/Radarr (used server-side for library access fallback).
        /// Not serialized to clients to avoid exposing server filesystem paths.
        /// </summary>
        [JsonIgnore]
        [Newtonsoft.Json.JsonIgnore]
        public string? RootFolderPath { get; set; }

        /// <summary>
        /// Position of the instance among those configured for its <see cref="Source"/>. Names need not be unique, so
        /// only this tells whose folder <see cref="RootFolderPath"/> is. Not serialized to clients.
        /// </summary>
        [JsonIgnore]
        [Newtonsoft.Json.JsonIgnore]
        internal int InstancePosition { get; set; }

        /// <summary>Every copy of the title in the library (<see cref="ProviderHelper.FindCopies"/>), where <see cref="ItemId"/> is one. Not serialized to clients.</summary>
        [JsonIgnore]
        [Newtonsoft.Json.JsonIgnore]
        internal List<Guid> Copies { get; set; } = [];

        /// <summary>Every copy of the episode in the library, as <see cref="Copies"/>.</summary>
        [JsonIgnore]
        [Newtonsoft.Json.JsonIgnore]
        internal List<Guid> EpisodeCopies { get; set; } = [];

        /// <summary>One caller's own item: what is worked out for them must not reach the shared one (<see cref="ArrReads"/>).</summary>
        internal ArrItem Copy() => (ArrItem)MemberwiseClone();
    }
}
