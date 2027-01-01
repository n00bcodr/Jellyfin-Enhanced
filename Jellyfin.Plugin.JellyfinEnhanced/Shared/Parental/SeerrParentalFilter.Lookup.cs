using System;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental
{
    // A title's rating and tags: from the cache, else from TMDB or Seerr.
    public sealed partial class SeerrParentalFilter
    {
        // ── Score resolution (cache -> in-flight -> fetch) ───────────────────

        /// <summary>
        /// Answers from the cache when it can: a fresh positive entry that satisfies
        /// the caller (tag data present when tag rules are active), or a fresh
        /// negative entry (null = still unverified). False = a fetch is needed.
        /// </summary>
        private bool TryGetFreshSignature(string key, bool needTags, out Signature? signature)
        {
            signature = null;
            if (_certCache.TryGetValue(key, out var cached))
            {
                var age = DateTime.UtcNow - cached.CachedAt;
                if (cached.Unresolved)
                {
                    if (age < NegativeCacheTtl)
                    {
                        return true; // recently failed to verify -> still hidden, no refetch
                    }
                }
                else if (age < CacheTtl() && (!needTags || cached.Sig?.Keywords != null))
                {
                    // A rating-only entry can't satisfy a tag-rule caller; fall through to fetch. Nor can one of a series
                    // seen in Seerr only, while TMDB can say if it is adult: FetchAndCacheAsync asks for that alone.
                    signature = cached.Sig;
                    return cached.Sig?.Adult != null || !MarkIsDue(key);
                }
            }

            if (needTags && _tagFetchFailedAt.TryGetValue(key, out var failedAt))
            {
                if (DateTime.UtcNow - failedAt < NegativeCacheTtl)
                {
                    return true; // tag data recently unavailable -> hidden for tag-rule users, no refetch
                }

                _tagFetchFailedAt.TryRemove(key, out _);
            }

            return false;
        }

        private async Task<Signature?> GetSignatureAsync(string mediaType, int tmdbId, string region, bool needTags, CancellationToken ct)
        {
            var key = CacheKey(mediaType, tmdbId, region);
            if (TryGetFreshSignature(key, needTags, out var fresh))
            {
                return fresh;
            }

            // Coalesce concurrent fetches. The shared task carries its own timeout;
            // each caller bounds only its own wait, so one request's budget can't
            // cancel a fetch another request depends on.
            var inFlightKey = needTags ? key + "|tags" : key;
            var lazy = _inFlight.GetOrAdd(inFlightKey, _ => new Lazy<Task<Signature?>>(
                () => FetchAndCacheAsync(inFlightKey, key, mediaType, tmdbId, region, needTags),
                LazyThreadSafetyMode.ExecutionAndPublication));

            try
            {
                return await lazy.Value.WaitAsync(ct).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                // Over budget or fetch faulted -> cannot verify -> fail closed.
                if (ex is not OperationCanceledException)
                {
                    _logger.Debug($"[SeerrParentalFilter] Lookup for {mediaType}/{tmdbId} failed: {ex.Message}");
                }

                return null;
            }
        }

        private async Task<Signature?> FetchAndCacheAsync(string inFlightKey, string key, string mediaType, int tmdbId, string region, bool needTags)
        {
            try
            {
                if (TryGetFreshSignature(key, needTags, out var known)) return known;
                if (known != null) return await AddAdultMarkAsync(key, tmdbId, known, CancellationToken.None).ConfigureAwait(false);

                // The key TMDB is asked with here, if it is: one can be saved, and a pause can end, while this runs.
                var askedWith = needTags || !MarkIsDue(key) ? null : TmdbKey;
                JsonElement? detail = null;
                var hasTagData = false;
                try
                {
                    using var cts = new CancellationTokenSource(PerFetchTimeout, Clock);
                    var deadline = Clock.GetUtcNow() + PerFetchTimeout;
                    (detail, hasTagData) = await FetchDetailAsync(mediaType, tmdbId, needTags, deadline, cts.Token).ConfigureAwait(false);
                }
                catch (Exception ex)
                {
                    // Timeouts and transport faults count as "could not verify" too.
                    _logger.Debug($"[SeerrParentalFilter] Lookup failed for {mediaType}/{tmdbId}: {ex.Message}");
                }

                var now = DateTime.UtcNow;
                var ttl = CacheTtl();
                if (detail == null)
                {
                    if (needTags)
                    {
                        _tagFetchFailedAt[key] = now;
                    }

                    // Negative entry (retried after NegativeCacheTtl) — unless a fresh
                    // positive entry exists, which a failed *tag* upgrade must not erase:
                    // rating-only users would otherwise lose a title Seerr merely
                    // failed to answer for a moment.
                    _certCache.AddOrUpdate(
                        key,
                        _ => (null, true, now),
                        (_, current) => !current.Unresolved && current.Sig != null && now - current.CachedAt < ttl
                            ? current
                            : (null, true, now));
                    TrimCache();
                    return null;
                }

                var resolved = SignatureFromDetail(detail.Value, mediaType, region, includeTags: hasTagData);
                if (hasTagData)
                {
                    _tagFetchFailedAt.TryRemove(key, out _);
                }

                resolved = StoreSignature(key, resolved, now, ttl);
                if (resolved.Adult != null || !MarkIsDue(key)) return resolved;
                if (askedWith != TmdbKey) return await AddAdultMarkAsync(key, tmdbId, resolved, CancellationToken.None).ConfigureAwait(false);
                // TMDB was asked already, and Seerr answered in its place.
                _markMissing[key] = (DateTime.UtcNow, askedWith);
                return resolved;
            }
            finally
            {
                _inFlight.TryRemove(inFlightKey, out _);
            }
        }

        /// <summary>
        /// Whether TMDB can be asked now if a series is adult. Seerr leaves that out of every series, so which one a child
        /// may open would otherwise depend on who was asked about it first.
        /// </summary>
        private bool MarkIsDue(string key)
            => key.StartsWith("tv:", StringComparison.Ordinal)
                && TmdbKey is { Length: > 0 } tmdbKey
                && Clock.GetUtcNow().UtcTicks >= Interlocked.Read(ref _tmdbPausedUntilTicks)
                && !(_markMissing.TryGetValue(key, out var missing) && missing.TmdbKey == tmdbKey && DateTime.UtcNow - missing.At < NegativeCacheTtl);

        private static string TmdbKey => JellyfinEnhanced.Instance?.Configuration.TMDB_API_KEY ?? string.Empty;

        /// <summary>
        /// Asks TMDB for the adult mark alone and keeps it beside what is known of the series, for as long as that is kept.
        /// </summary>
        /// <returns><paramref name="known"/> with the mark: TMDB's, or what another request has learnt meanwhile. Without one
        /// when TMDB does not say, or not within its head start; the series is then treated as without a TMDB key.</returns>
        private async Task<Signature> AddAdultMarkAsync(string key, int tmdbId, Signature known, CancellationToken ct)
        {
            var tmdbKey = TmdbKey;
            using var headStart = new CancellationTokenSource(HeadStart, Clock);
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct, headStart.Token);
            bool? mark = null;
            try
            {
                var title = await FetchCertFromTmdbAsync("tv", tmdbId, tmdbKey, limit.Token).ConfigureAwait(false);
                mark = title == null ? null : AdultMark(title.Value);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                PauseTmdb();
            }

            if (mark == null) _markMissing[key] = (DateTime.UtcNow, tmdbKey);
            while (_certCache.TryGetValue(key, out var kept) && kept.Sig is { } stored)
            {
                if (mark == null || stored.Adult != null) return known with { Adult = mark ?? stored.Adult };
                if (_certCache.TryUpdate(key, (stored with { Adult = mark }, kept.Unresolved, kept.CachedAt), kept)) break;
            }

            return known with { Adult = mark };
        }

        private void PauseTmdb() => Interlocked.Exchange(ref _tmdbPausedUntilTicks, (Clock.GetUtcNow() + TmdbPause).UtcTicks);

        private int _trimCounter;

        /// <summary>
        /// Caches a resolved signature. A rating-only refresh must not erase tags a
        /// concurrent full fetch just cached — but must not resurrect EXPIRED tags
        /// either (that would extend them another TTL and let an upstream keyword
        /// change bypass a tag-restricted user), so existing tags are kept only
        /// while the existing entry is itself still fresh. The same holds for the adult
        /// mark of a series, which TMDB states and Seerr does not pass on.
        /// </summary>
        /// <returns><paramref name="resolved"/>, with the adult mark that was kept.</returns>
        private Signature StoreSignature(string key, Signature resolved, DateTime now, TimeSpan ttl)
        {
            var stored = _certCache.AddOrUpdate(
                key,
                _ => (resolved, false, now),
                (_, current) =>
                {
                    if (current.Sig == null || current.Unresolved || now - current.CachedAt >= ttl)
                    {
                        return (resolved, false, now);
                    }

                    var merged = resolved with { Adult = resolved.Adult ?? current.Sig.Adult };
                    return (resolved.Keywords == null ? merged with { Keywords = current.Sig.Keywords, Genres = current.Sig.Genres } : merged, false, now);
                });
            TrimCache();
            return resolved with { Adult = stored.Sig!.Adult };
        }

        private void TrimCache()
        {
            // Cheap amortised maintenance: every 500 inserts drop expired entries,
            // and if the cache is still over its hard cap evict the oldest quarter.
            // (Gated on the counter alone: ConcurrentDictionary.Count takes every
            // bucket lock, far too much for a check on the fetch hot path.)
            if (Interlocked.Increment(ref _trimCounter) % 500 != 0)
            {
                return;
            }

            var now = DateTime.UtcNow;
            var ttl = CacheTtl();
            foreach (var kv in _certCache)
            {
                var limit = kv.Value.Unresolved ? NegativeCacheTtl : ttl;
                if (now - kv.Value.CachedAt > limit)
                {
                    _certCache.TryRemove(kv.Key, out _);
                }
            }

            foreach (var kv in _tagFetchFailedAt)
            {
                if (now - kv.Value > NegativeCacheTtl)
                {
                    _tagFetchFailedAt.TryRemove(kv.Key, out _);
                }
            }

            foreach (var kv in _markMissing)
            {
                if (now - kv.Value.At > NegativeCacheTtl)
                {
                    _markMissing.TryRemove(kv.Key, out _);
                }
            }

            if (_certCache.Count >= MaxCacheEntries)
            {
                foreach (var kv in _certCache.OrderBy(kv => kv.Value.CachedAt).Take(MaxCacheEntries / 4).ToList())
                {
                    _certCache.TryRemove(kv.Key, out _);
                }
            }
        }

        // TMDB's adult mark on a title body; null when the body does not carry it.
        private static bool? AdultMark(JsonElement detail)
            => detail.ValueKind == JsonValueKind.Object && detail.TryGetProperty("adult", out var adult)
                ? adult.ValueKind switch { JsonValueKind.True => true, JsonValueKind.False => false, _ => null }
                : null;

        /// <summary>
        /// Whether a title body answers if the title is adult. Every movie body of TMDB and Seerr does, so one that
        /// does not is no usable answer and the title stays unverified. Seerr leaves the mark out of every series:
        /// a series body is usable without it.
        /// </summary>
        private static bool StatesAdult(JsonElement detail, string mediaType) => mediaType != "movie" || AdultMark(detail) != null;

        private Signature SignatureFromDetail(JsonElement detail, string mediaType, string region, bool includeTags)
        {
            string[]? keywords = null;
            string[]? genres = null;
            if (includeTags)
            {
                var extracted = SeerrTagSignatureExtractor.Extract(detail);
                keywords = extracted.Keywords.ToArray();
                genres = extracted.Genres.ToArray();
            }

            var unrated = new Signature(null, null, AdultMark(detail), keywords, genres);
            var cert = SeerrCertificationExtractor.Extract(detail, mediaType, region);
            if (string.IsNullOrWhiteSpace(cert.Certification))
            {
                return unrated;
            }

            try
            {
                // Scored in the server's country first, as Jellyfin scores the rating it
                // stores (a US or first-listed fallback is stored without a country prefix).
                var score = _localization.GetRatingScore(cert.Certification, region);
                return score == null ? unrated : unrated with { Score = score.Score, SubScore = score.SubScore };
            }
            catch (Exception ex)
            {
                _logger.Debug($"[SeerrParentalFilter] Could not score certification '{cert.Certification}' ({cert.Iso}): {ex.Message}");
                return unrated;
            }
        }

        // Rating-only lookups prefer TMDB's own title (small, with its certifications
        // appended) when a TMDB key is set and fall back to Seerr's full detail. When tag
        // rules are active the Seerr full detail is required: it is the one body
        // carrying certifications AND keywords/genres. Certification and keyword
        // data don't vary per user, so X-Api-User is deliberately omitted — that
        // is what keeps the cache shareable. Returns whether the body carries tags.
        private async Task<(JsonElement? Detail, bool HasTagData)> FetchDetailAsync(string mediaType, int tmdbId, bool needTags, DateTimeOffset deadline, CancellationToken ct)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return (null, false);
            }

            var seerrUrls = SeerrUrls(config);
            var useTmdb = !needTags && !string.IsNullOrEmpty(config.TMDB_API_KEY);
            if (useTmdb && seerrUrls.Length > 0)
            {
                return await FetchFromBothAsync(mediaType, tmdbId, config, seerrUrls, deadline, ct).ConfigureAwait(false);
            }

            return useTmdb
                ? (await FetchCertFromTmdbAsync(mediaType, tmdbId, config.TMDB_API_KEY, ct).ConfigureAwait(false), false)
                : await FetchDetailFromSeerrAsync(mediaType, tmdbId, config, seerrUrls, deadline, ct).ConfigureAwait(false);
        }

        // The first usable answer of TMDB and Seerr. The second source is asked when the first has none, or has not
        // answered within the head start; the first may still answer meanwhile, because Seerr asks TMDB itself and is
        // slow or fails when TMDB is slow. After TMDB used its head start up, Seerr goes first for a while.
        private async Task<(JsonElement? Detail, bool HasTagData)> FetchFromBothAsync(
            string mediaType, int tmdbId, Configuration.PluginConfiguration config, string[] seerrUrls, DateTimeOffset deadline, CancellationToken ct)
        {
            using var done = CancellationTokenSource.CreateLinkedTokenSource(ct);
            async Task<(JsonElement? Detail, bool HasTagData)> Tmdb()
                => (await FetchCertFromTmdbAsync(mediaType, tmdbId, config.TMDB_API_KEY, done.Token).ConfigureAwait(false), false);
            Task<(JsonElement? Detail, bool HasTagData)> Seerr()
                => FetchDetailFromSeerrAsync(mediaType, tmdbId, config, seerrUrls, deadline, done.Token);

            var tmdbFirst = Clock.GetUtcNow().UtcTicks >= Interlocked.Read(ref _tmdbPausedUntilTicks);
            try
            {
                var first = tmdbFirst ? Tmdb() : Seerr();
                await Task.WhenAny(first, Task.Delay(HeadStart, Clock, done.Token)).ConfigureAwait(false);
                if (first.IsCompleted && (await first.ConfigureAwait(false)).Detail != null)
                {
                    return await first.ConfigureAwait(false);
                }

                if (tmdbFirst && !first.IsCompleted)
                {
                    PauseTmdb();
                    _logger.Debug($"[SeerrParentalFilter] TMDB is slow to answer for {mediaType}/{tmdbId}; asking Seerr too");
                }

                var second = tmdbFirst ? Seerr() : Tmdb();
                var sooner = await Task.WhenAny(first, second).ConfigureAwait(false);
                var answer = await sooner.ConfigureAwait(false);
                return answer.Detail != null ? answer : await (sooner == first ? second : first).ConfigureAwait(false);
            }
            finally
            {
                await done.CancelAsync().ConfigureAwait(false);
            }
        }

        private async Task<JsonElement?> FetchCertFromTmdbAsync(string mediaType, int tmdbId, string apiKey, CancellationToken ct)
        {
            // The title itself rather than its certifications alone: only the title carries the adult mark. A person has nothing else.
            var certifications = mediaType switch { "person" => string.Empty, "tv" => "append_to_response=content_ratings&", _ => "append_to_response=release_dates&" };
            var requestUri = $"https://api.themoviedb.org/3/{mediaType}/{tmdbId.ToString(CultureInfo.InvariantCulture)}?{certifications}api_key={Uri.EscapeDataString(apiKey.Trim())}";
            try
            {
                using var httpClient = Arr.PublicServiceHttp.CreateClient(_httpClientFactory, PerFetchTimeout);
                using var response = await httpClient.GetAsync(requestUri, ct).ConfigureAwait(false);
                if (!response.IsSuccessStatusCode)
                {
                    return null;
                }

                var body = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
                if (string.IsNullOrEmpty(body))
                {
                    return null;
                }

                using var parsed = JsonDocument.Parse(body);
                return StatesAdult(parsed.RootElement, mediaType) ? parsed.RootElement.Clone() : null;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.Debug($"[SeerrParentalFilter] TMDB certification fetch failed for {mediaType}/{tmdbId}: {ex.Message}");
                return null;
            }
        }

        private static string[] SeerrUrls(Configuration.PluginConfiguration config)
            => !config.JellyseerrEnabled || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey)
                ? []
                : SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.Lines);

        private async Task<(JsonElement? Detail, bool HasTagData)> FetchDetailFromSeerrAsync(
            string mediaType, int tmdbId, Configuration.PluginConfiguration config, string[] urls, DateTimeOffset deadline, CancellationToken ct)
        {
            var relative = $"/api/v1/{mediaType}/{tmdbId.ToString(CultureInfo.InvariantCulture)}";
            var httpClient = SeerrHttpHelper.CreateClient(_httpClientFactory);
            httpClient.Timeout = PerFetchTimeout;

            for (var i = 0; i < urls.Length; i++)
            {
                var url = urls[i];
                var requestUri = $"{url}{relative}";

                // Each address gets an equal part of the time that is left, so one that hangs leaves some to the next.
                var left = deadline - Clock.GetUtcNow();
                using var share = new CancellationTokenSource(left > TimeSpan.Zero ? left / (urls.Length - i) : TimeSpan.Zero, Clock);
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct, share.Token);
                try
                {
                    using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, config.JellyseerrApiKey);
                    using var response = await httpClient.SendAsync(request, limit.Token).ConfigureAwait(false);
                    var (body, error) = await SeerrHttpHelper.ReadResponseAsync(response, requestUri, limit.Token).ConfigureAwait(false);
                    if (error != null || string.IsNullOrEmpty(body))
                    {
                        continue;
                    }

                    using var parsed = JsonDocument.Parse(body);
                    if (!StatesAdult(parsed.RootElement, mediaType))
                    {
                        continue;
                    }

                    // "Has tag data" means the body carries a keyword container, not merely
                    // that the call succeeded: an empty set from a body without one would
                    // let a blocked-tag rule pass instead of failing closed.
                    var detail = parsed.RootElement.Clone();
                    return (detail, SeerrTagSignatureExtractor.HasKeywordData(detail));
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.Debug($"[SeerrParentalFilter] Seerr detail fetch failed for {mediaType}/{tmdbId} at {url}: {ex.Message}");
                }
            }

            return (null, false);
        }

        private static string CacheKey(string mediaType, int tmdbId, string region)
            => $"{mediaType}:{tmdbId.ToString(CultureInfo.InvariantCulture)}:{region}";
    }
}
