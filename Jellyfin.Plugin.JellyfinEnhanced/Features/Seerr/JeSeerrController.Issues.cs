using MediaBrowser.Common.Api;
using Microsoft.AspNetCore.Mvc;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr
{
    public partial class JeSeerrController
    {
        [HttpGet("jellyseerr/issue")]
        [Authorize]
        public Task<IActionResult> GetJellyseerrIssues(
            [FromQuery] int? mediaId,
            [FromQuery] int take = 20,
            [FromQuery] int skip = 0,
            [FromQuery] string? filter = "all",
            [FromQuery] string? sort = "added")
        {
            take = Math.Clamp(take, 1, 200);
            skip = Math.Max(0, skip);

            var queryParts = new List<string>
            {
                $"take={take}",
                $"skip={skip}"
            };

            if (mediaId.HasValue && mediaId.Value > 0)
            {
                queryParts.Add($"mediaId={mediaId.Value}");
            }

            if (!string.IsNullOrWhiteSpace(filter))
            {
                queryParts.Add($"filter={Uri.EscapeDataString(filter)}");
            }

            if (!string.IsNullOrWhiteSpace(sort))
            {
                queryParts.Add($"sort={Uri.EscapeDataString(sort)}");
            }

            var queryString = string.Join("&", queryParts);
            var apiPath = string.IsNullOrWhiteSpace(queryString) ? "/api/v1/issue" : $"/api/v1/issue?{queryString}";

            return ProxyJellyseerrRequest(apiPath, HttpMethod.Get);
        }

        [HttpGet("jellyseerr/issue/{id}")]
        [Authorize]
        public async Task<IActionResult> GetJellyseerrIssueById(int id)
        {
            // V8-style guard. Seerr returns 500 for /issue/0 or /issue/-1.
            if (id <= 0)
            {
                return BadRequest(new
                {
                    error = true,
                    code = "invalid_issue_id",
                    message = "Issue id must be positive."
                });
            }
            // The caller's linked Seerr account, as the proxy resolved it for this read.
            JellyseerrUser? caller = null;
            var result = await ProxyJellyseerrRequest($"/api/v1/issue/{id}", HttpMethod.Get, callerResolved: user => caller = user);
            if (result is ContentResult { Content: { } json } content) content.Content = MarkWhetherCallerCanComment(json, caller);
            return result;
        }

        // Adds canComment to an issue by Seerr's own rule for comments and status changes (upstream 5421beaa), for the
        // Seerr account the change would be sent as, so the page offers those only where Seerr will accept them.
        internal static string MarkWhetherCallerCanComment(string json, JellyseerrUser? user)
        {
            try
            {
                // System.Text.Json nodes keep every other value (timestamps included) as Seerr wrote it.
                if (System.Text.Json.Nodes.JsonNode.Parse(json) is not System.Text.Json.Nodes.JsonObject issue) return json;
                bool Has(JellyseerrPermission permission) => user != null && JellyseerrPermissionHelper.HasAnyPermission(user.Permissions, permission);
                issue["canComment"] = Has(JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_ISSUES)
                    || (Has(JellyseerrPermission.CREATE_ISSUES) && issue["createdBy"] is System.Text.Json.Nodes.JsonObject reporter
                        && reporter["id"] is System.Text.Json.Nodes.JsonValue reporterId && reporterId.TryGetValue(out int id) && id == user!.Id);
                return issue.ToJsonString();
            }
            catch (JsonException)
            {
                return json;
            }
        }

        [HttpPost("jellyseerr/issue")]
        [Authorize]
        public async Task<IActionResult> ReportJellyseerrIssue([FromBody] JsonElement issueBody)
        {
            var settings = SeerrSettings();
            var (numbers, refused) = await NumbersOfChangeAsync(settings.Config);
            if (refused != null) return refused;
            // Seerr answers with the new issue and its media, which have not passed the filters a read does.
            var posted = await ProxyJellyseerrRequest("/api/v1/issue", HttpMethod.Post, issueBody.ToString(), settings: settings, numbers: numbers);
            return posted is ContentResult ? Ok(new { success = true }) : posted;
        }

        [HttpPost("jellyseerr/issue/{id}/comment")]
        [Authorize]
        public async Task<IActionResult> ReplyToJellyseerrIssue(int id, [FromBody] JsonElement commentBody)
        {
            var message = commentBody.ValueKind == JsonValueKind.Object
                && commentBody.TryGetProperty("message", out var text) && text.ValueKind == JsonValueKind.String
                ? text.GetString()?.Trim() : null;
            if (id <= 0 || string.IsNullOrEmpty(message))
            {
                return BadRequest(new { error = true, code = "invalid_issue_comment", message = "A positive issue id and a message are required." });
            }

            return await ChangeJellyseerrIssue(id, "comment", JsonSerializer.Serialize(new { message }));
        }

        [HttpPost("jellyseerr/issue/{id}/status")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        public async Task<IActionResult> SetJellyseerrIssueStatus(int id, [FromBody] JsonElement statusBody)
        {
            // Closing and reopening is for administrators, although Seerr would also let the reporter.
            if (!IsAdminUser()) return Forbid();

            var status = statusBody.ValueKind == JsonValueKind.Object
                && statusBody.TryGetProperty("status", out var text) && text.ValueKind == JsonValueKind.String
                ? text.GetString() : null;
            // The value becomes part of the Seerr path, so only the two Seerr knows are accepted.
            if (id <= 0 || (status != "open" && status != "resolved"))
            {
                return BadRequest(new { error = true, code = "invalid_issue_status", message = "A positive issue id and a status of open or resolved are required." });
            }

            return await ChangeJellyseerrIssue(id, status, null);
        }

        // The failure of a read that comes before a write, with the word that nothing was sent: the browser would take a 5xx
        // without it for a change that may have gone through (docs/rewrite/seerr-proxy-outcomes.md).
        private IActionResult NothingSent(IActionResult read)
        {
            if (read is not ObjectResult { Value: { } answer } failure) return read;
            var body = JsonSerializer.SerializeToNode(answer) as System.Text.Json.Nodes.JsonObject
                ?? new System.Text.Json.Nodes.JsonObject { ["error"] = true, ["message"] = answer.ToString() };
            body[SeerrRequestOutcomes.PropertyName] = SeerrRequestOutcome.NotSent.ToWireValue();
            return StatusCode(failure.StatusCode ?? 502, body);
        }

        // The database the number in a change is from, or the refusal when another one answers, or nobody says which.
        private async Task<(SeerrNumberSource? Numbers, IActionResult? Refused)> NumbersOfChangeAsync(Configuration.PluginConfiguration? config)
        {
            // (Without one there is no Seerr, which is said where it would be asked.)
            if (config == null || !config.JellyseerrEnabled || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey)) return default;
            var numbers = new SeerrNumberSource(_httpClientFactory, config, Request.Headers[SeerrNumberSource.Header]);
            return await numbers.IsConfirmedAsync() ? (numbers, null)
                : numbers.IsFormer ? (null, SeerrHasChanged())
                : (null, StatusCode(502, SeerrProxyErrorResponse.Create("unreachable", "Can't reach Seerr right now. Please try again in a moment.", SeerrRequestOutcome.NotSent)));
        }

        private ObjectResult SeerrHasChanged() => StatusCode(409, SeerrNumberSource.Changed(SeerrRequestOutcome.NotSent));

        private async Task<IActionResult> ChangeJellyseerrIssue(int id, string action, string? content)
        {
            // The same settings for all of it: the issue is changed in the Seerr it was read from.
            var settings = SeerrSettings();
            var (numbers, refused) = await NumbersOfChangeAsync(settings.Config);
            if (refused != null) return refused;
            // Only an issue the caller may read can be changed: this applies the viewing permission and the parental limit.
            var issue = await ProxyJellyseerrRequest($"/api/v1/issue/{id}", HttpMethod.Get, settings: settings, numbers: numbers);
            if (issue is not ContentResult) return NothingSent(issue);

            // Seerr has the last word on who may (the reporter, or anyone who manages issues). Its reply carries the
            // whole issue, which has not passed the filters a read does, so only success goes back.
            var posted = await ProxyJellyseerrRequest($"/api/v1/issue/{id}/{action}", HttpMethod.Post, content, settings: settings, numbers: numbers);
            if (posted is ContentResult) return Ok(new { success = true });
            // Seerr answers 401 to someone who may not change this issue. The read above just worked, so neither
            // the plugin's key nor the caller's sign-in is at fault.
            return posted is ObjectResult { StatusCode: 401 }
                ? StatusCode(403, Shared.Seerr.SeerrProxyErrorResponse.Create("no_issue_permission", "You do not have permission to change this issue in Seerr.", Shared.Seerr.SeerrRequestOutcome.Rejected))
                : posted;
        }
    }
}
