using System.Text.Json.Serialization;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;

public sealed class ArrContextDto
{
    [JsonPropertyName("kind")]
    public string Kind { get; set; } = "unknown";

    [JsonPropertyName("service")]
    public string? Service { get; set; }

    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("seasonNumber")]
    public int? SeasonNumber { get; set; }

    [JsonPropertyName("episodeNumber")]
    public int? EpisodeNumber { get; set; }

    [JsonPropertyName("hasIdentity")]
    public bool HasIdentity { get; set; }

    [JsonPropertyName("serviceConfigured")]
    public bool ServiceConfigured { get; set; }

    [JsonPropertyName("supportsInteractive")]
    public bool SupportsInteractive { get; set; }

    [JsonPropertyName("canManage")]
    public bool CanManage { get; set; }

    [JsonPropertyName("resolutionComplete")]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public bool ResolutionComplete { get; set; }

    [JsonPropertyName("targets")]
    public List<ArrTargetDto> Targets { get; set; } = new();

    [JsonPropertyName("addableInstances")]
    public List<string> AddableInstances { get; set; } = new();

    [JsonPropertyName("errors")]
    public List<ArrErrorDto> Errors { get; set; } = new();
}

public sealed class ArrTargetDto
{
    [JsonPropertyName("instanceName")]
    public string InstanceName { get; set; } = string.Empty;

    /// <summary>Revision of the configured destination that supplied this target.</summary>
    [JsonPropertyName("revision")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Revision { get; set; }

    [JsonPropertyName("service")]
    public string Service { get; set; } = string.Empty;

    [JsonPropertyName("monitored")]
    public bool Monitored { get; set; }

    [JsonPropertyName("hasFile")]
    public bool HasFile { get; set; }

    [JsonPropertyName("episodeFileCount")]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public int? EpisodeFileCount { get; set; }

    [JsonPropertyName("episodeCount")]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public int? EpisodeCount { get; set; }
}

public class ArrErrorDto
{
    [JsonPropertyName("instanceName")]
    public string InstanceName { get; set; } = string.Empty;

    /// <summary>Destination revision when the error is about one configured instance.</summary>
    [JsonPropertyName("revision")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Revision { get; set; }

    [JsonPropertyName("reason")]
    public string Reason { get; set; } = string.Empty;
}

public sealed class ArrDispatchErrorDto : ArrErrorDto
{
    [JsonPropertyName("outcomeUnknown")]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public bool OutcomeUnknown { get; set; }

    /// <summary>Machine-readable code for a configuration change that prevented dispatch.</summary>
    [JsonPropertyName("code")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Code { get; set; }
}

public sealed class ArrDispatchDto
{
    [JsonPropertyName("instanceName")]
    public string InstanceName { get; set; } = string.Empty;

    [JsonPropertyName("commandName")]
    public string CommandName { get; set; } = string.Empty;
}

public sealed class ArrDispatchResultDto
{
    [JsonPropertyName("dispatched")]
    public List<ArrDispatchDto> Dispatched { get; set; } = new();

    [JsonPropertyName("errors")]
    public List<ArrDispatchErrorDto> Errors { get; set; } = new();
}

public sealed class ArrReleaseDto
{
    [JsonPropertyName("key")]
    public string Key { get; set; } = string.Empty;

    [JsonPropertyName("indexer")]
    public string? Indexer { get; set; }

    [JsonPropertyName("title")]
    public string? Title { get; set; }

    [JsonPropertyName("quality")]
    public string? Quality { get; set; }

    [JsonPropertyName("qualityWeight")]
    public int QualityWeight { get; set; }

    [JsonPropertyName("size")]
    public long Size { get; set; }

    [JsonPropertyName("ageHours")]
    public double AgeHours { get; set; }

    [JsonPropertyName("seeders")]
    public int? Seeders { get; set; }

    [JsonPropertyName("leechers")]
    public int? Leechers { get; set; }

    [JsonPropertyName("protocol")]
    public string? Protocol { get; set; }

    [JsonPropertyName("approved")]
    public bool Approved { get; set; }

    [JsonPropertyName("downloadAllowed")]
    public bool DownloadAllowed { get; set; }

    [JsonPropertyName("rejections")]
    public List<string> Rejections { get; set; } = new();

    [JsonPropertyName("seasonNumber")]
    public int? SeasonNumber { get; set; }

    [JsonPropertyName("fullSeason")]
    public bool FullSeason { get; set; }

    [JsonPropertyName("releaseGroup")]
    public string? ReleaseGroup { get; set; }

    [JsonPropertyName("customFormatScore")]
    public int CustomFormatScore { get; set; }

    [JsonPropertyName("languages")]
    public List<string> Languages { get; set; } = new();

    [JsonPropertyName("indexerFlags")]
    public List<string> IndexerFlags { get; set; } = new();
}

public sealed class ArrReleaseListDto
{
    [JsonPropertyName("instanceName")]
    public string InstanceName { get; set; } = string.Empty;

    [JsonPropertyName("service")]
    public string Service { get; set; } = string.Empty;

    [JsonPropertyName("releases")]
    public List<ArrReleaseDto> Releases { get; set; } = new();

    [JsonPropertyName("error")]
    public string? Error { get; set; }

    [JsonPropertyName("truncated")]
    public bool Truncated { get; set; }
}

public sealed class ArrQualityProfileDto
{
    [JsonPropertyName("id")]
    public int Id { get; set; }

    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;
}

public sealed class ArrRootFolderDto
{
    [JsonPropertyName("path")]
    public string Path { get; set; } = string.Empty;

    [JsonPropertyName("freeSpace")]
    public long FreeSpace { get; set; }
}

public sealed class ArrAddOptionsDto
{
    [JsonPropertyName("service")]
    public string Service { get; set; } = string.Empty;

    [JsonPropertyName("instanceName")]
    public string InstanceName { get; set; } = string.Empty;

    [JsonPropertyName("revision")]
    public string? Revision { get; set; }

    [JsonPropertyName("qualityProfiles")]
    public List<ArrQualityProfileDto> QualityProfiles { get; set; } = new();

    [JsonPropertyName("rootFolders")]
    public List<ArrRootFolderDto> RootFolders { get; set; } = new();

    [JsonPropertyName("minimumAvailabilityOptions")]
    public List<string>? MinimumAvailabilityOptions { get; set; }

    [JsonPropertyName("error")]
    public string? Error { get; set; }
}

public sealed class ArrItemQueueRowDto
{
    [JsonPropertyName("instanceName")]
    public string InstanceName { get; set; } = string.Empty;

    /// <summary>Revision of the configured destination that supplied this row.</summary>
    [JsonPropertyName("revision")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Revision { get; set; }

    [JsonPropertyName("service")]
    public string Service { get; set; } = string.Empty;

    [JsonPropertyName("groupKey")]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public string? GroupKey { get; set; }

    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    [JsonPropertyName("progress")]
    public double? Progress { get; set; }

    [JsonPropertyName("timeRemaining")]
    public string? TimeRemaining { get; set; }

    [JsonPropertyName("totalSize")]
    public long? TotalSize { get; set; }

    [JsonPropertyName("sizeRemaining")]
    public long? SizeRemaining { get; set; }

    /// <summary>The release's quality name (e.g. "Bluray-1080p"), or null when the arr gives none.</summary>
    [JsonPropertyName("quality")]
    public string? Quality { get; set; }

    /// <summary>
    /// The download's release title as the arr lists it (the same kind of name Interactive Search shows),
    /// or null. Manage shows it only to tell apart downloads whose other labels are the same.
    /// </summary>
    [JsonPropertyName("releaseTitle")]
    public string? ReleaseTitle { get; set; }

    [JsonPropertyName("seasonNumber")]
    public int? SeasonNumber { get; set; }

    [JsonPropertyName("episodeNumber")]
    public int? EpisodeNumber { get; set; }
}

public sealed class ArrItemStatusDto
{
    [JsonPropertyName("items")]
    public List<ArrItemQueueRowDto> Items { get; set; } = new();

    [JsonPropertyName("errors")]
    public List<ArrErrorDto> Errors { get; set; } = new();

    [JsonPropertyName("isComplete")]
    public bool IsComplete { get; set; } = true;

    /// <summary>Resolved tracking instances, including those with an empty or unreadable queue.</summary>
    [JsonPropertyName("targets")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<ArrStatusTargetDto>? Targets { get; set; }
}

/// <summary>A tracking instance and the revision of its configured destination.</summary>
public sealed class ArrStatusTargetDto
{
    [JsonPropertyName("instanceName")]
    public string InstanceName { get; set; } = string.Empty;

    [JsonPropertyName("revision")]
    public string Revision { get; set; } = string.Empty;
}

public sealed class ArrAutoSearchRequest
{
    [JsonPropertyName("itemId")]
    public Guid? ItemId { get; set; }

    [JsonPropertyName("instanceName")]
    public string? InstanceName { get; set; }
}

public sealed class ArrGrabRequest
{
    [JsonPropertyName("itemId")]
    public Guid? ItemId { get; set; }

    [JsonPropertyName("key")]
    public string? Key { get; set; }
}

public sealed class ArrMonitorRequest
{
    [JsonPropertyName("itemId")]
    public Guid? ItemId { get; set; }

    [JsonPropertyName("monitored")]
    public bool? Monitored { get; set; }

    [JsonPropertyName("instanceName")]
    public string? InstanceName { get; set; }

    /// <summary>Optional destination revision from the context target that supplied the switch.</summary>
    [JsonPropertyName("revision")]
    public string? Revision { get; set; }
}

public sealed class ArrAddRequest
{
    [JsonPropertyName("itemId")]
    public Guid? ItemId { get; set; }

    [JsonPropertyName("instanceName")]
    public string? InstanceName { get; set; }

    [JsonPropertyName("revision")]
    public string? Revision { get; set; }

    [JsonPropertyName("qualityProfileId")]
    public int QualityProfileId { get; set; }

    [JsonPropertyName("rootFolderPath")]
    public string? RootFolderPath { get; set; }

    [JsonPropertyName("monitored")]
    public bool Monitored { get; set; } = true;

    [JsonPropertyName("searchOnAdd")]
    public bool SearchOnAdd { get; set; } = true;

    [JsonPropertyName("minimumAvailability")]
    public string? MinimumAvailability { get; set; }

    [JsonPropertyName("seriesType")]
    public string? SeriesType { get; set; }
}
