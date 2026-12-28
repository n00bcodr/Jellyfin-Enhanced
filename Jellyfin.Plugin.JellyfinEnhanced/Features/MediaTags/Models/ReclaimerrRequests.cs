using System;
using System.Collections.Generic;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Models
{
    /// <summary>Body of the Reclaimerr item actions (upstream da0ea773).</summary>
    public class ReclaimerrItemRequest
    {
        /// <summary>Gets or sets the item to act on.</summary>
        [JsonPropertyName("itemId")]
        public Guid? ItemId { get; set; }

        /// <summary>Gets or sets, for postpone, how many days later the removal moves (1-3650).</summary>
        [JsonPropertyName("days")]
        public int? Days { get; set; }

        /// <summary>Gets or sets, for mark or postpone, the exact day (ISO 8601). A cleanup candidate only moves later; a scheduled deletion either way.</summary>
        [JsonPropertyName("date")]
        public DateTimeOffset? Date { get; set; }

        /// <summary>Gets or sets, for request, an optional note for the administrator.</summary>
        [JsonPropertyName("reason")]
        public string? Reason { get; set; }

        /// <summary>Gets or sets the version picked on the item page; it tells apart the 4K and 1080p copies of one movie.</summary>
        [JsonPropertyName("mediaSourceId")]
        public string? MediaSourceId { get; set; }

        /// <summary>Gets or sets, for mark of a series or season, the Sonarr copies (Reclaimerr's instance ids) to remove when it is kept more than once.</summary>
        [JsonPropertyName("copyIds")]
        public List<int>? CopyIds { get; set; }

        /// <summary>Gets or sets, for mark of a series or season kept more than once, whether every copy is removed.</summary>
        [JsonPropertyName("allCopies")]
        public bool AllCopies { get; set; }

        /// <summary>
        /// Gets or sets the <c>source</c> of the copies that <see cref="CopyIds"/> was chosen from (<c>reclaimerr/item/{itemId}/copies</c>):
        /// each Reclaimerr numbers its own, so the action is refused (409) when the Reclaimerr address changed since.
        /// </summary>
        [JsonPropertyName("source")]
        public string? Source { get; set; }
    }

    /// <summary>Body of the request review routes (approve, deny).</summary>
    public class ReclaimerrReviewRequest
    {
        /// <summary>Gets or sets the administrator's note.</summary>
        [JsonPropertyName("note")]
        public string? Note { get; set; }

        /// <summary>
        /// Gets or sets, for approve only, when the request is deleted (upstream 1de354c0): <c>default</c> (Reclaimerr's grace
        /// period, none unless set; the same as none given), <c>now</c>, or <c>date</c> (needs <see cref="Date"/>).
        /// </summary>
        [JsonPropertyName("when")]
        public string? When { get; set; }

        /// <summary>Gets or sets, for approve with <c>when</c> <c>date</c>, the moment it is deleted (ISO 8601, in the future).</summary>
        [JsonPropertyName("date")]
        public DateTimeOffset? Date { get; set; }

        /// <summary>
        /// Gets or sets the <c>source</c> of the list the request was shown in (<c>leaving-soon/list</c>; upstream da3d9ee9): the
        /// review is refused (409) when the Reclaimerr address changed since.
        /// </summary>
        [JsonPropertyName("source")]
        public string? Source { get; set; }

        /// <summary>
        /// Gets or sets, for approve with the grace period, the days the administrator was shown (upstream da3d9ee9): nothing is
        /// approved when Reclaimerr's setting differs now or cannot be read.
        /// </summary>
        [JsonPropertyName("graceDays")]
        public int? GraceDays { get; set; }
    }

    /// <summary>Body of the import-users route (upstream da3d9ee9): what every new Reclaimerr account gets.</summary>
    public class ReclaimerrImportUsersRequest
    {
        /// <summary>Gets or sets the permissions every new account gets (only the grantable ones are used).</summary>
        [JsonPropertyName("permissions")]
        public string[]? Permissions { get; set; }

        /// <summary>Gets or sets the Reclaimerr pages every new account can open (at least one grantable page).</summary>
        [JsonPropertyName("pages")]
        public string[]? Pages { get; set; }
    }

    /// <summary>
    /// A deletion request as the Leaving soon page draws it, with the Jellyfin title and person it is about, what it would
    /// delete (<c>scope</c>: movie, series, season, episode or movie_version), how an approved one ended (upstream 40738412),
    /// and when an approved one is deleted (<c>scheduledAt</c>, <c>scheduleState</c>; upstream 1de354c0).
    /// </summary>
    public sealed record LeavingSoonRequestDto(
        [property: JsonPropertyName("id")] int Id,
        [property: JsonPropertyName("title")] string Title,
        [property: JsonPropertyName("year")] int? Year,
        [property: JsonPropertyName("mediaType")] string MediaType,
        [property: JsonPropertyName("status")] string Status,
        [property: JsonPropertyName("createdAt")] string? CreatedAt,
        [property: JsonPropertyName("requestedBy")] string? RequestedBy,
        [property: JsonPropertyName("note")] string? Note,
        [property: JsonPropertyName("jellyfinUser")] string? JellyfinUser,
        [property: JsonPropertyName("jellyfinUserId")] string? JellyfinUserId,
        [property: JsonPropertyName("itemId")] string? ItemId,
        [property: JsonPropertyName("posterPath")] string? PosterPath,
        [property: JsonPropertyName("scope")] string Scope,
        [property: JsonPropertyName("seasonNumber")] int? SeasonNumber,
        [property: JsonPropertyName("episodeNumber")] int? EpisodeNumber,
        [property: JsonPropertyName("versionResolution")] string? VersionResolution,
        [property: JsonPropertyName("versionSize")] long? VersionSize,
        [property: JsonPropertyName("adminNotes")] string? AdminNotes,
        [property: JsonPropertyName("executionError")] string? ExecutionError,
        [property: JsonPropertyName("deferred")] bool Deferred,
        [property: JsonPropertyName("scheduledAt")] string? ScheduledAt,
        [property: JsonPropertyName("scheduleState")] string? ScheduleState)
    {
        // What a review sent from Jellyfin adds to the note (ReclaimerrActions.ReviewRequestAsync).
        private static readonly Regex Reviewer = new(@"^(?:Approved|Denied) by .+ in Jellyfin\z| \((?:Approved|Denied) by [^()]+ in Jellyfin\)\z", RegexOptions.CultureInvariant);

        /// <summary>
        /// The request as its requester reads it: the note written for them without the administrator who reviewed it, and that the
        /// removal failed without the technical reason.
        /// </summary>
        /// <param name="reasonShown">Whether users are told technical reasons (Dev Mode).</param>
        /// <returns>The request for somebody who is no administrator.</returns>
        public LeavingSoonRequestDto ForRequester(bool reasonShown) => this with
        {
            AdminNotes = AdminNotes == null || Reviewer.Replace(AdminNotes.Trim(), string.Empty) is not { Length: > 0 } note ? null : note,
            ExecutionError = reasonShown ? ExecutionError : null,
            ScheduleState = string.IsNullOrWhiteSpace(ExecutionError) || ScheduleState is "blocked" or "canceled" or "completed" ? ScheduleState : "failed",
        };
    }
}
