using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    public static class JellyseerrUserImportHelper
    {
        public static HashSet<string> GetBlockedUserIds(string? blockedUsersConfig)
            => Infrastructure.Identity.UserIdList.Parse(blockedUsersConfig);

        public class BulkImportResult
        {
            public int Imported { get; set; }

            /// <summary>Seerr answered an import with its list of new users, an empty one included.</summary>
            public bool Completed { get; set; }

            /// <summary>An import was sent and got no clear answer: it may still be running, so the count is not known.</summary>
            public bool Unanswered { get; set; }
            public List<string> Errors { get; set; } = new();
        }

        /// <summary>
        /// Imports Jellyfin users into Seerr. The addresses usually lead to one Seerr, so the next one gets the import only when it
        /// provably was not sent, or when Seerr answered with an error of its own; anything else is <see cref="BulkImportResult.Unanswered"/>.
        /// </summary>
        public static async Task<BulkImportResult> BulkImportAsync(
            List<string> userIds,
            string[] urls,
            string apiKey,
            IHttpClientFactory httpClientFactory,
            Logger logger,
            CancellationToken cancellationToken = default)
        {
            var result = new BulkImportResult();
            var httpClient = SeerrHttpHelper.CreateClient(httpClientFactory);
            httpClient.Timeout = TimeSpan.FromSeconds(30);

            var requestBody = JsonSerializer.Serialize(new { jellyfinUserIds = userIds });

            foreach (var url in urls)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var requestUri = $"{url}/api/v1/user/import-from-jellyfin";

                try
                {
                    using var request = SeerrHttpHelper.BuildRequest(
                        HttpMethod.Post, requestUri, apiKey, bodyJson: requestBody);
                    using var response = await httpClient.SendAsync(request, cancellationToken);

                    var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, requestUri, cancellationToken);
                    if (error != null)
                    {
                        var msg = $"Import failed at {url}: {error.Code} {error.HttpStatus} — {error.Message}";
                        logger.Warning($"[Seerr] {msg}");
                        if (!IsOver(error))
                        {
                            result.Errors.Add($"{msg} The import may still be running there.");
                            result.Unanswered = true;
                            return result;
                        }

                        result.Errors.Add(msg);
                        continue;
                    }

                    var importedUsers = JsonSerializer.Deserialize<JsonElement>(json!);
                    if (importedUsers.ValueKind != JsonValueKind.Array)
                    {
                        throw new JsonException("The answer is not a list of users.");
                    }

                    result.Imported = importedUsers.GetArrayLength();
                    result.Completed = true;
                    return result;
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex) when (SeerrRequestOutcomes.IsProvablyUnsent(ex))
                {
                    logger.Debug($"[Seerr] Connection error during bulk import at {url}: {ex.Message}");
                    result.Errors.Add($"Connection error at {url}: {ex.Message}");
                }
                catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or JsonException)
                {
                    // Also HttpClient's own timeout, which it reports as a cancellation, and an answer that is not whole.
                    logger.Warning($"[Seerr] No usable answer to the bulk import at {url}; it may still be running there: {ex.Message}");
                    result.Errors.Add($"No usable answer from {url}; the import may still be running there: {ex.Message}");
                    result.Unanswered = true;
                    return result;
                }
            }

            if (result.Errors.Count == 0)
            {
                result.Errors.Add("Could not reach any configured Jellyseerr URL.");
            }
            return result;
        }

        // Seerr refused the import, or its own 500 or 503 says that this run has ended. A second run is then harmless, because an
        // import skips the users Seerr already has. (A request is not: for those only a refusal is an end.) A gateway's 502 or 504
        // and every page or redirect of a proxy say nothing about the run behind them.
        internal static bool IsOver(SeerrError error)
            => SeerrRequestOutcomes.ForUpstreamError(error) == SeerrRequestOutcome.Rejected
                || error is { Code: SeerrErrorCode.UpstreamError, HttpStatus: 500 or 503 };
    }
}
