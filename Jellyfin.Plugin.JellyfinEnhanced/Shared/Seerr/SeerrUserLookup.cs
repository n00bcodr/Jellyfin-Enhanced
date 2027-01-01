using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using static Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.SeerrCaches;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// Seerr user lookup for a Jellyfin user, over the process-wide <see cref="SeerrCaches"/> user caches
    /// (restructure S2.10: moved verbatim from JellyfinEnhancedController; the Seerr routes and Downloads both use it).
    /// No <c>User</c> or <c>IsAdminUser()</c>: callers pass the Jellyfin user id.
    /// </summary>
    public sealed class SeerrUserLookup
    {
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Logger _logger;
        private readonly UserDisplayResolver _userDisplayResolver;

        public SeerrUserLookup(IHttpClientFactory httpClientFactory, Logger logger, UserDisplayResolver userDisplayResolver)
        {
            _httpClientFactory = httpClientFactory;
            _logger = logger;
            _userDisplayResolver = userDisplayResolver;
        }

        /// <summary>
        /// The Seerr user linked to a Jellyfin user, from the user cache or Seerr's user list
        /// (each configured URL in turn), importing the user when allowed, and whether a missing user is only a failure:
        /// Failed is true when no configured URL gave its user list, so nobody knows whether the user is linked. A
        /// caller that shows a list must not answer that as "not linked" or as an empty list. A list that breaks off counts as not
        /// given, and so does every list when the Seerr settings changed meanwhile. A user is imported only when a whole list does
        /// not have them.
        /// The user is that of the first address that lists them, and the result does not say which one: its id is right at another
        /// address only because all of them should lead to one Seerr (docs/seerr/seerr-settings.md). The Seerr proxy and the
        /// Requests page rely on that; automatic requests do not (AutoRequestSender).
        /// </summary>
        /// <param name="jellyfinUserId">The Jellyfin user id, with or without dashes.</param>
        /// <param name="config">
        /// The settings the caller goes on with. They are never read here: between two reads another Seerr can have been saved,
        /// and an account's number is somebody else's there.
        /// </param>
        /// <param name="bypassCache">Skip the user cache (and sharing a download with other lookups).</param>
        /// <param name="allowAutoImport">Whether a missing user may be imported into Seerr.</param>
        /// <param name="userLists">
        /// One Permission Audit run's user lists: a list read for an earlier user is matched
        /// again instead of downloading it once more. Null outside the audit.
        /// </param>
        /// <param name="use">What the user is wanted for: another database may answer there by now (<see cref="SeerrDatabases"/>).</param>
        /// <returns>The Seerr user, or null, and whether nobody knows.</returns>
        internal async Task<(JellyseerrUser? User, bool Failed)> FindJellyseerrUser(string jellyfinUserId, Configuration.PluginConfiguration? config, bool bypassCache = false, bool allowAutoImport = true, SeerrUserListDownloads.AuditLists? userLists = null, SeerrAccountUse use = SeerrAccountUse.Asked)
        {
            // Read before the present configuration is: a save replaces it first, then clears the caches.
            var generation = UserCacheGeneration;
            if (config == null || !config.JellyseerrEnabled)
            {
                return default;
            }

            if (string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning("[Seerr] Seerr configuration is missing. Cannot look up user ID.");
                return default;
            }

            // Skip blocked users entirely — no lookup, no import, no API calls
            if (IsJellyseerrImportBlocked(jellyfinUserId, config))
            {
                return default;
            }

            var key = UserCacheKey(jellyfinUserId, config);
            // The caller took its settings before a save, or they are saved during this lookup.
            var former = key != UserCacheKey(jellyfinUserId, JellyfinEnhanced.Instance?.Configuration);
            bool SettingsChanged() => former || UserCacheGeneration != generation;
            bool cacheEnabled = !config.JellyseerrDisableCache && !bypassCache;
            if (cacheEnabled)
            {
                if (use is SeerrAccountUse.Kept or SeerrAccountUse.Shown && TryGetKept(key, out var kept))
                {
                    // Nobody waits for that: when it is another database, the pages hear of it and ask again.
                    if (use == SeerrAccountUse.Shown) _ = SeerrDatabases.IsStillAsync(_httpClientFactory, config.JellyseerrUrls, config.JellyseerrApiKey, forWrite: false);
                    return (kept, false);
                }

                // Also with nothing kept: what is read below is kept only when it is known which database it is from.
                cacheEnabled = await SeerrDatabases.IsStillAsync(_httpClientFactory, config.JellyseerrUrls, config.JellyseerrApiKey, use == SeerrAccountUse.Changed);
                // (Nothing is kept any more when it is another one.)
                if (cacheEnabled && TryGetKept(key, out kept)) return (kept, false);
                generation = UserCacheGeneration;
                former = key != UserCacheKey(jellyfinUserId, JellyfinEnhanced.Instance?.Configuration);
            }

            // Taken together before the first wait: the key belongs to these addresses, whatever is saved meanwhile.
            var apiKey = config.JellyseerrApiKey;
            var urls = SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.LinesAndCommas);
            var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            httpClient.Timeout = TimeSpan.FromSeconds(15);

            // The addresses that gave their list to its end.
            var listed = new HashSet<string>();
            foreach (var url in urls)
            {
                try
                {
                    // Every caller logs and matches on its own, whether it downloaded the
                    // list itself or shares another lookup's download.
                    var (user, read, error) = await FindInListAsync(httpClient, url, apiKey, jellyfinUserId, generation, cacheEnabled, userLists);
                    if (error != null)
                    {
                        // Distinct error logging by class lets admins triage
                        // (HTML response = reverse proxy, 401 = key wrong, etc.)
                        if (OutageLog.IsNews("Seerr users " + url, $"{error.Code} {error.HttpStatus}"))
                            _logger.Warning($"[Seerr] Failed to fetch users from Seerr at {url}: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                        continue;
                    }

                    if (user != null)
                    {
                        if (cacheEnabled)
                        {
                            CacheJellyseerrUser(key, user, generation);
                        }
                        return (user, false);
                    }

                    listed.Add(url);
                    _logger.Info($"[Seerr] No matching Jellyfin User ID found in the {read} users from {url}");
                }
                catch (Exception ex)
                {
                    if (OutageLog.IsNews("Seerr users " + url, ex.Message))
                        _logger.Error($"[Seerr] Exception while trying to get Seerr user ID from {url}: {ex.Message}");
                }
            }

            // User not found — attempt just-in-time import into Jellyseerr.
            // `allowAutoImport=false` is passed by read-only callers (e.g. the
            // Permission Audit endpoint, which advertises itself as a non-
            // mutating check). Without this guard, clicking "Run Audit" with
            // auto-import enabled would silently create Seerr users as a side
            // effect — including users an admin may have deliberately kept out
            // of Seerr (but not yet added to the blocklist).
            var importDefinite = false;
            var importUnanswered = false;
            if (allowAutoImport && config.JellyseerrAutoImportUsers && listed.Count > 0 && !SettingsChanged())
            {
                _logger.Info($"[Seerr] User not found in Seerr. Attempting just-in-time import for Jellyfin User ID {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)}...");
                (var importedUser, importDefinite, importUnanswered) = await TryAutoImportJellyseerrUser(jellyfinUserId, urls, listed, apiKey, generation, httpClient);
                if (importedUser != null)
                {
                    if (cacheEnabled)
                    {
                        CacheJellyseerrUser(key, importedUser, generation);
                    }

                    return (importedUser, false);
                }
            }

            // Only negative-cache when the import gave a definite "not importable" answer.
            // Transient failures (network errors, exceptions) should not be cached so the
            // next request can retry immediately.
            if (cacheEnabled && importDefinite)
            {
                CacheJellyseerrUser(key, null, generation);
            }

            // Without a list nobody knows whether there is such a user, and the reason is in the log already.
            if (listed.Count > 0)
                _logger.Warning($"[Seerr] Could not find or import a matching Seerr user for Jellyfin User ID {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)} after checking all URLs.");
            // An answer about the Seerr of earlier settings says nothing about the present one, and an import that Seerr is
            // still at, or never got, may end with an account.
            return (null, listed.Count == 0 || importUnanswered || SettingsChanged());
        }

        private static bool TryGetKept(string key, out JellyseerrUser? user)
        {
            lock (_userCacheLock)
            {
                // Negative entries use a much shorter TTL so transient
                // failures don't poison discovery for 30 min after recovery.
                var kept = _userCache.TryGetValue(key, out var cached)
                    && DateTime.UtcNow - cached.CachedAt < (cached.User == null ? TimeSpan.FromSeconds(60) : GetUserIdCacheTtl());
                user = kept ? cached.User : null;
                return kept;
            }
        }

        /// <summary>The user in the list of one address, which is read page by page only as far as it takes.</summary>
        /// <returns>The user or null, how many users were read, and why the list could not be read to its end. Transport and parse failures throw.</returns>
        private static async Task<(JellyseerrUser? User, int Read, SeerrError? Error)> FindInListAsync(
            HttpClient httpClient, string url, string apiKey, string jellyfinUserId, long generation, bool shareInFlight, SeerrUserListDownloads.AuditLists? userLists)
        {
            var normalizedJellyfinUserId = jellyfinUserId.Replace("-", "");
            JellyseerrUser? user = null;
            var read = 0;
            var error = await SeerrUserPages.ReadAsync(url, async requestUri =>
            {
                var list = await SeerrUserListDownloads.GetAsync(httpClient, requestUri, apiKey, generation, shareInFlight, userLists);
                read += list.Users.Count;
                user = list.Users.FirstOrDefault(u => string.Equals(u.JellyfinUserId, normalizedJellyfinUserId, StringComparison.OrdinalIgnoreCase));
                return new SeerrUserPages.Page(list.Users.Count, list.Total, Found: user != null, list.Error);
            });
            return (user, read, error);
        }

        /// <summary>Has Seerr make an account for the user.</summary>
        /// <param name="listed">The addresses that gave their user list just before. One that did not is asked too, but its silence
        /// says nothing: a dead second address must not hide what Seerr answers at the first.</param>
        /// <returns>The user or null, whether that is final, and whether Seerr may have made the account without saying so (an error of its own stays "no account": it can give that each time).</returns>
        private async Task<(JellyseerrUser? User, bool Definite, bool Unanswered)> TryAutoImportJellyseerrUser(string jellyfinUserId, string[] urls, HashSet<string> listed, string apiKey, long generation, HttpClient httpClient)
        {
            // Jellyseerr requires dashless UUIDs — dashed format causes empty email and UNIQUE constraint errors
            var normalizedUserId = jellyfinUserId.Replace("-", "");

            // Track whether we got any HTTP response from Jellyseerr (vs network failures).
            // This determines whether a null result should be negative-cached or retried.
            var reachedJellyseerr = false;
            // Whether an URL gave no complete answer: it may know the user, so the result is not definite.
            var unanswered = false;
            // Whether Seerr may have made the account without saying so.
            var silent = false;

            foreach (var url in urls)
            {
                // The settings changed since the lookup started: nothing is written to what may be the old Seerr.
                if (UserCacheGeneration != generation)
                {
                    return (null, false, false);
                }

                try
                {
                    var importUri = $"{url}/api/v1/user/import-from-jellyfin";
                    var requestBody = JsonSerializer.Serialize(new { jellyfinUserIds = new[] { normalizedUserId } });

                    using var importRequest = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Post, importUri, apiKey, bodyJson: requestBody);
                    using var importResponse = await httpClient.SendAsync(importRequest);
                    reachedJellyseerr = true;
                    var (importJson, importError) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(importResponse, importUri);

                    // The email is taken: by this user's own account, which an import that JE waited for in vain has made
                    // meanwhile, or by an orphaned one of a renamed or deleted Jellyfin user. The list tells which.
                    // SQLite: "UNIQUE constraint failed: user.email"; PostgreSQL: "... violates unique constraint ...".
                    var emailTaken = importError?.Message?.Contains("unique constraint", StringComparison.OrdinalIgnoreCase) == true;
                    if (importError != null && !emailTaken)
                    {
                        _logger.Warning($"[Seerr] Failed to auto-import user to Seerr at {url}: code={importError.Code} status={importError.HttpStatus} cf-ray={importError.CfRay} — {importError.Message}");
                        // Only Seerr's own refusal says something about the user; a 5xx or a proxy's page does not.
                        unanswered |= Shared.Seerr.SeerrRequestOutcomes.ForUpstreamError(importError) != Shared.Seerr.SeerrRequestOutcome.Rejected;
                        // Behind a gateway's error or a proxy's page Seerr may still be at it.
                        silent |= listed.Contains(url) && !JellyseerrUserImportHelper.IsOver(importError);
                        continue;
                    }

                    if (importError == null)
                    {
                        // The import endpoint returns an array of newly created users.
                        // Parse it directly to avoid a second API call.
                        var importedUsers = JsonSerializer.Deserialize<List<JellyseerrUser>>(importJson!);
                        var user = importedUsers?.FirstOrDefault(u => string.Equals(u.JellyfinUserId, normalizedUserId, StringComparison.OrdinalIgnoreCase));
                        if (user != null)
                        {
                            _logger.Info($"[Seerr] Auto-imported Seerr user ID {user.Id} for Jellyfin User {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)}");
                            return (user, true, false);
                        }

                        // Some Jellyseerr versions return an empty array even on success (user already existed
                        // but wasn't in the import response). Fall back to a full user list query to find them.
                        _logger.Info($"[Seerr] Import succeeded at {url} but user not in response. Doing fresh lookup...");
                    }

                    var (found, _, lookupError) = await FindInListAsync(httpClient, url, apiKey, jellyfinUserId, generation, shareInFlight: false, userLists: null);
                    if (found != null)
                    {
                        _logger.Info($"[Seerr] Found Seerr user ID {found.Id} for Jellyfin User {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)} via fresh lookup");
                        return (found, true, false);
                    }

                    if (lookupError != null)
                    {
                        // The import went through but the list could not be read, so nothing is known about the user yet.
                        unanswered = true;
                        silent |= listed.Contains(url);
                        _logger.Debug($"[Seerr] Fresh lookup at {url} failed: code={lookupError.Code} status={lookupError.HttpStatus} cf-ray={lookupError.CfRay}");
                        continue;
                    }

                    if (emailTaken)
                    {
                        // Won't resolve on retry, at no address.
                        _logger.Warning($"[Seerr] Could not auto-import Jellyfin User ID {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)}: an existing Seerr account has a conflicting email (possibly from a previous user that was renamed or deleted). Remove the conflicting user in Seerr to resolve this.");
                        return (null, true, false);
                    }

                    // Import succeeded and fresh lookup found nothing — user is genuinely not importable, unless an address
                    // before this one is still at it.
                    return (null, !silent, silent);
                }
                catch (HttpRequestException ex)
                {
                    // Network errors are transient — try the next URL
                    unanswered = true;
                    silent |= listed.Contains(url);
                    _logger.Debug($"[Seerr] Connection error during auto-import for Jellyfin User {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)} at {url}: {ex.Message}");
                }
                catch (Exception ex) when (ex is JsonException or InvalidOperationException)
                {
                    // Invalid Jellyseerr response (no JSON, or JSON of another shape) — log warning but try next URL.
                    // It says nothing about the user.
                    unanswered = true;
                    silent |= listed.Contains(url);
                    _logger.Warning($"[Seerr] Invalid response from Seerr during auto-import for Jellyfin User {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)} at {url}: {ex.Message}");
                }
                catch (Exception ex)
                {
                    // Mostly HttpClient's timeout, a TaskCanceledException: no caller can cancel this. Try the next URL.
                    unanswered = true;
                    silent |= listed.Contains(url);
                    _logger.Warning($"[Seerr] No answer from Seerr during auto-import for Jellyfin User {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)} at {url}: {ex.Message}");
                }
            }

            // Definite only if at least one URL answered and none failed on the way: a network
            // error or a timeout is transient and should not be cached.
            return (null, reachedJellyseerr && !unanswered, silent);
        }

        public static bool IsJellyseerrImportBlocked(string jellyfinUserId, Configuration.PluginConfiguration config)
        {
            var blockedIds = JellyseerrUserImportHelper.GetBlockedUserIds(config.JellyseerrImportBlockedUsers);
            if (blockedIds.Count == 0)
            {
                return false;
            }

            var normalizedId = jellyfinUserId.Replace("-", "");
            return blockedIds.Contains(normalizedId);
        }

        /// <summary>
        /// The Seerr user id for a Jellyfin user when it is in the user-id cache
        /// (unexpired, cache not disabled), without contacting Seerr; null otherwise.
        /// </summary>
        /// <param name="jellyfinUserId">The Jellyfin user.</param>
        /// <param name="config">The settings the caller goes on with.</param>
        public static string? TryGetCachedJellyseerrUserId(string jellyfinUserId, Configuration.PluginConfiguration? config)
        {
            if (config != null && config.JellyseerrDisableCache)
            {
                return null;
            }

            lock (_userIdCacheLock)
            {
                if (_userIdCache.TryGetValue(UserCacheKey(jellyfinUserId, config), out var cached) &&
                    DateTime.UtcNow - cached.CachedAt < GetUserIdCacheTtl())
                {
                    return cached.JellyseerrUserId;
                }
            }

            return null;
        }

        /// <summary>The number of the user <see cref="FindJellyseerrUser"/> finds, kept for a while.</summary>
        internal async Task<(string? Id, bool Failed)> FindJellyseerrUserId(string jellyfinUserId, Configuration.PluginConfiguration? config, SeerrAccountUse use = SeerrAccountUse.Asked)
        {
            var generation = UserCacheGeneration;
            bool cacheEnabled = config == null || !config.JellyseerrDisableCache;

            var key = UserCacheKey(jellyfinUserId, config);
            if (use == SeerrAccountUse.Kept && TryGetCachedJellyseerrUserId(jellyfinUserId, config) is { } kept) return (kept, false);

            var (user, failed) = await FindJellyseerrUser(jellyfinUserId, config, use: use);
            if (failed && use == SeerrAccountUse.Shown && TryGetCachedJellyseerrUserId(jellyfinUserId, config) is { } last) return (last, false);
            var jellyseerrUserId = user?.Id.ToString();

            if (!string.IsNullOrEmpty(jellyseerrUserId) && cacheEnabled)
            {
                lock (_userIdCacheLock)
                {
                    // Not after a clear since this lookup started: the id may be the old Seerr's.
                    if (UserCacheGeneration == generation)
                    {
                        _userIdCache[key] = (jellyseerrUserId, DateTime.UtcNow);
                    }
                }
            }

            return (jellyseerrUserId, failed);
        }
    }
}
