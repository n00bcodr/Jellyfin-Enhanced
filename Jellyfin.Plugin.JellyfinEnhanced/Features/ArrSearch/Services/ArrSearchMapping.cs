using System.Globalization;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

internal static class ArrSearchMapping
{
    internal static string? Str(JsonNode? node) => node is JsonValue value ? value.ToString() : null;

    internal static int? IntN(JsonNode? node) =>
        int.TryParse(Str(node), NumberStyles.Integer, CultureInfo.InvariantCulture, out var value) ? value : null;

    internal static int Int(JsonNode? node) => IntN(node) ?? 0;

    internal static long? LongN(JsonNode? node) =>
        long.TryParse(Str(node), NumberStyles.Integer, CultureInfo.InvariantCulture, out var value) ? value : null;

    internal static long Long(JsonNode? node) => LongN(node) ?? 0;

    internal static double? DblN(JsonNode? node) =>
        double.TryParse(Str(node), NumberStyles.Float, CultureInfo.InvariantCulture, out var value)
        && double.IsFinite(value) ? value : null;

    internal static double Dbl(JsonNode? node) => DblN(node) ?? 0;

    internal static bool Bool(JsonNode? node) => bool.TryParse(Str(node), out var value) && value;

    internal static IEnumerable<JsonObject> Objects(JsonNode? node) =>
        node is JsonArray array ? array.OfType<JsonObject>() : Enumerable.Empty<JsonObject>();

    private static List<string> StringArray(JsonNode? node) =>
        node is JsonArray array ? NonBlankStrings(array.Select(Str)) : new();

    private static List<string> NamedArray(JsonNode? node, string key) =>
        NonBlankStrings(Objects(node).Select(row => Str(row[key])));

    private static List<string> NonBlankStrings(IEnumerable<string?> values) =>
        values.Where(value => !string.IsNullOrWhiteSpace(value)).Select(value => value!).ToList();

    public static ArrReleaseRow MapRelease(JsonNode? node)
    {
        var row = node as JsonObject;
        var quality = (row?["quality"] as JsonObject)?["quality"] as JsonObject;
        return new(Str(row?["guid"]) ?? string.Empty, Int(row?["indexerId"]), new ArrReleaseDto
        {
            Indexer = Str(row?["indexer"]),
            Title = Str(row?["title"]),
            Quality = Str(quality?["name"]),
            QualityWeight = Int(row?["qualityWeight"]),
            Size = Long(row?["size"]),
            AgeHours = Dbl(row?["ageHours"]),
            Seeders = IntN(row?["seeders"]),
            Leechers = IntN(row?["leechers"]),
            Protocol = Str(row?["protocol"]),
            Approved = Bool(row?["approved"]),
            DownloadAllowed = Bool(row?["downloadAllowed"]),
            Rejections = StringArray(row?["rejections"]),
            SeasonNumber = IntN(row?["seasonNumber"]),
            FullSeason = Bool(row?["fullSeason"]),
            ReleaseGroup = Str(row?["releaseGroup"]),
            CustomFormatScore = Int(row?["customFormatScore"]),
            Languages = NamedArray(row?["languages"], "name"),
            IndexerFlags = StringArray(row?["indexerFlags"])
        });
    }

    public static IEnumerable<ArrReleaseRow> MapReleases(JsonNode? node) =>
        Objects(node).Select(MapRelease).Where(row => !string.IsNullOrWhiteSpace(row.Guid));

    public static ArrCommand? AutoSearchCommand(ArrResolvedItem item, int arrId, IReadOnlyList<int> episodeIds)
    {
        var command = item.Kind switch
        {
            ArrMediaKind.Movie => new ArrCommand("MoviesSearch", new() { ["movieIds"] = new JsonArray(arrId) }),
            ArrMediaKind.Series => new ArrCommand("SeriesSearch", new() { ["seriesId"] = arrId }),
            ArrMediaKind.Season when item.SeasonNumber is int sn =>
                new ArrCommand("SeasonSearch", new() { ["seriesId"] = arrId, ["seasonNumber"] = sn }),
            ArrMediaKind.Episode when episodeIds.Count > 0 =>
                new ArrCommand("EpisodeSearch", new() { ["episodeIds"] = IdArray(episodeIds) }),
            _ => null
        };
        if (command != null)
            command.Body["name"] = command.Name;
        return command;
    }

    internal static JsonArray IdArray(IEnumerable<int> ids) => new(ids.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());

    public static string? InteractiveReleasePath(ArrResolvedItem item, int arrId, int? episodeId) => item.Kind switch
    {
        ArrMediaKind.Movie => $"/api/v3/release?movieId={arrId}",
        ArrMediaKind.Season when item.SeasonNumber is int sn => $"/api/v3/release?seriesId={arrId}&seasonNumber={sn}",
        ArrMediaKind.Episode when episodeId is int eid => $"/api/v3/release?episodeId={eid}",
        _ => null
    };
}

internal sealed record ArrReleaseRow(string Guid, int IndexerId, ArrReleaseDto Dto);
internal sealed record ArrCommand(string Name, JsonObject Body);
