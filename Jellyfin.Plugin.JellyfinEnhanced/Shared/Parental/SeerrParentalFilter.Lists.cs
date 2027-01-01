using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental
{
    // Lists: takes the rows out that the caller may not see.
    public sealed partial class SeerrParentalFilter
    {
        // ── List filtering ───────────────────────────────────────────────────

        private async Task<(string Body, bool RetryLater)> FilterListAsync(string json, EndpointPlan plan, Policy policy, CancellationToken requestAborted)
        {
            if (JsonNode.Parse(json) is not JsonObject root)
            {
                return (json, false);
            }

            var arrays = CollectArrays(root, plan).ToList();
            if (arrays.Count == 0)
            {
                return (json, false);
            }

            var region = Region();
            var (scores, pending) = await ResolveScoresAsync(arrays, plan, region, policy.HasTagRules, requestAborted).ConfigureAwait(false);
            // A discover/search page whose titles could not all be verified in time
            // is not an empty page: the lookups keep running, so tell the caller to
            // have the client come back for it rather than rendering the gaps as
            // "nothing here" (the request list keeps its partial-page behaviour).
            // Person filmographies and collection parts are fetched whole and cached
            // by the client, so a partially-resolved one would stick as a complete
            // list. They get the same retry answer as a paged feed.
            var retryLater = pending > 0 && !plan.NestedMedia
                && plan.Container is Container.Results or Container.CombinedCredits or Container.Parts;

            var removed = 0;
            foreach (var array in arrays)
            {
                for (var i = array.Count - 1; i >= 0; i--)
                {
                    if (array[i] is not JsonObject row)
                    {
                        continue;
                    }

                    var item = ResolveItemObject(row, plan);
                    if (item == null)
                    {
                        continue; // nothing to evaluate (e.g. a request row without media) -> nothing to leak
                    }

                    if (!ShouldKeep(item, plan, policy, region, scores))
                    {
                        array.RemoveAt(i);
                        removed++;
                        continue;
                    }

                    // Person rows embed a `knownFor` list of titles that must be filtered too.
                    removed += FilterKnownFor(row, policy, region, scores);
                }
            }

            if (!WithholdTotal(root, removed, arrays) && removed == 0)
            {
                return (json, retryLater); // nothing changed: hand back the upstream bytes untouched
            }

            if (removed > 0) _logger.Debug($"[SeerrParentalFilter] Parental filter removed {removed} item(s) from {plan.Container} response.");
            return (root.ToJsonString(RelaxedJson), retryLater);
        }

        /// <summary>
        /// Takes out how many titles there are in all, which counts the ones left out here and on the pages after: next to
        /// the rows it tells how much is kept from the caller. A total of exactly the rows shown says nothing and stays, and
        /// so does the number of pages, which the lists go by.
        /// </summary>
        /// <returns>Whether there was one to take out.</returns>
        private static bool WithholdTotal(JsonObject root, int removed, List<JsonArray> shown)
        {
            var withheld = false;
            foreach (var (holder, field) in new[] { (root, "totalResults"), (root, "total_results"), (root["pageInfo"] as JsonObject, "results") })
            {
                if (holder?[field] is not JsonValue total || (removed == 0 && total.TryGetValue(out int count) && count == shown.Sum(rows => rows.Count))) continue;
                holder.Remove(field);
                withheld = true;
            }

            return withheld;
        }

        private async Task<(Dictionary<string, Signature?> Scores, int Pending)> ResolveScoresAsync(
            IReadOnlyList<JsonArray> arrays,
            EndpointPlan plan,
            string region,
            bool needTags,
            CancellationToken requestAborted)
        {
            var keys = new Dictionary<string, (string MediaType, int TmdbId)>(StringComparer.Ordinal);
            foreach (var array in arrays)
            {
                foreach (var node in array)
                {
                    if (node is not JsonObject row)
                    {
                        continue;
                    }

                    var item = ResolveItemObject(row, plan);
                    if (item != null && !IsAdult(item))
                    {
                        var mediaType = ResolveMediaType(item, plan);
                        if (mediaType != null && TryGetTmdbId(item, plan.IdField, out var tmdbId))
                        {
                            keys[CacheKey(mediaType, tmdbId, region)] = (mediaType, tmdbId);
                        }
                    }

                    if (row["knownFor"] is JsonArray knownFor)
                    {
                        foreach (var kf in knownFor)
                        {
                            if (kf is not JsonObject entry || IsAdult(entry))
                            {
                                continue;
                            }

                            var kfType = NormalizeMediaType(ReadString(entry, "mediaType"));
                            if (kfType != null && TryGetTmdbId(entry, "id", out var kfId))
                            {
                                keys[CacheKey(kfType, kfId, region)] = (kfType, kfId);
                            }
                        }
                    }
                }
            }

            var scores = new Dictionary<string, Signature?>(StringComparer.Ordinal);
            if (keys.Count == 0)
            {
                return (scores, 0);
            }

            // Budget for this response; also stops waiting when the browser aborts
            // the request (superseded typeahead search). Fetches already holding a
            // slot are NOT cancelled by the budget: they finish and warm the cache.
            // Rows still QUEUED for a slot when the caller gives up are dropped:
            // the pool is shared by every request, and letting each abandoned page
            // keep its 20-100 queued lookups meant a user browsing several pages
            // pushed the page they are looking at behind everything they had left,
            // until nothing resolved within the budget at all.
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(requestAborted);
            cts.CancelAfter(OverallBudget);
            var throttle = _throttle;
            var droppedFromQueue = 0;

            var tasks = keys.Select(async kvp =>
            {
                // Cache hits never occupy a slot.
                if (TryGetFreshSignature(kvp.Key, needTags, out var hit))
                {
                    return (kvp.Key, hit);
                }

                // A superseded request (typeahead) doesn't need cache warming.
                if (requestAborted.IsCancellationRequested)
                {
                    return (kvp.Key, (Signature?)null);
                }

                try
                {
                    await throttle.WaitAsync(cts.Token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    Interlocked.Increment(ref droppedFromQueue);
                    return (kvp.Key, (Signature?)null); // never got a slot: unverified, not cached as anything
                }

                try
                {
                    var score = await GetSignatureAsync(kvp.Value.MediaType, kvp.Value.TmdbId, region, needTags, CancellationToken.None).ConfigureAwait(false);
                    return (kvp.Key, score);
                }
                finally
                {
                    throttle.Release();
                }
            }).ToList();

            var whenAll = Task.WhenAll(tasks);
            // The element tasks never throw today; observe a fault anyway so an
            // abandoned WhenAll can never surface as an unobserved task exception.
            _ = whenAll.ContinueWith(t => _ = t.Exception, TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously);
            try
            {
                await whenAll.WaitAsync(cts.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (!requestAborted.IsCancellationRequested)
            {
                // Over budget: keep what finished, hide the rest (fail closed); the
                // in-flight tasks continue and populate the cache, the queued ones
                // have been dropped.
            }

            // Counted after the wait rather than only in the catch: when the budget
            // fires, the queued waiters complete (as dropped) before WhenAll sees the
            // cancellation, so WhenAll can finish normally with rows never looked up.
            var pending = tasks.Count(t => !t.IsCompletedSuccessfully) + droppedFromQueue;
            if (pending > 0)
            {
                _logger.Debug($"[SeerrParentalFilter] {pending} of {tasks.Count} title lookups unresolved after {OverallBudget.TotalSeconds:0}s ({droppedFromQueue} never started); hiding them for this response.");
            }

            foreach (var task in tasks)
            {
                if (task.IsCompletedSuccessfully)
                {
                    var (key, score) = task.Result;
                    scores[key] = score;
                }
            }

            requestAborted.ThrowIfCancellationRequested();
            return (scores, pending);
        }

        private bool ShouldKeep(
            JsonObject item,
            EndpointPlan plan,
            Policy policy,
            string region,
            IReadOnlyDictionary<string, Signature?> scores)
        {
            // Films, series and the people TMDB marks as from adult films: their own pages are refused too.
            if (IsAdult(item))
            {
                return false;
            }

            var mediaType = ResolveMediaType(item, plan);
            if (mediaType == null)
            {
                // Persons and collections carry no rating of their own (a person's
                // knownFor titles are filtered below, a collection's parts when it is
                // opened). Anything else without a recognised media type cannot be
                // verified and fails closed like every other unverifiable row.
                var raw = ReadString(item, "mediaType")?.ToLowerInvariant();
                return raw is "person" or "collection";
            }

            if (!TryGetTmdbId(item, plan.IdField, out var tmdbId))
            {
                return false; // unidentifiable movie/tv row cannot be verified
            }

            scores.TryGetValue(CacheKey(mediaType, tmdbId, region), out var score);
            return IsAllowed(score, mediaType, policy);
        }

        private int FilterKnownFor(
            JsonObject row,
            Policy policy,
            string region,
            IReadOnlyDictionary<string, Signature?> scores)
        {
            if (row["knownFor"] is not JsonArray knownFor)
            {
                return 0;
            }

            var removed = 0;
            for (var j = knownFor.Count - 1; j >= 0; j--)
            {
                if (knownFor[j] is not JsonObject entry)
                {
                    continue;
                }

                // knownFor holds titles only; one without a recognised media type
                // cannot be verified and is dropped like any other unverifiable row.
                var mediaType = NormalizeMediaType(ReadString(entry, "mediaType"));
                if (mediaType == null || IsAdult(entry) || !TryGetTmdbId(entry, "id", out var tmdbId))
                {
                    knownFor.RemoveAt(j);
                    removed++;
                    continue;
                }

                scores.TryGetValue(CacheKey(mediaType, tmdbId, region), out var score);
                if (!IsAllowed(score, mediaType, policy))
                {
                    knownFor.RemoveAt(j);
                    removed++;
                }
            }

            return removed;
        }

        private static IEnumerable<JsonArray> CollectArrays(JsonObject root, EndpointPlan plan)
        {
            switch (plan.Container)
            {
                case Container.Results:
                    if (root["results"] is JsonArray results)
                    {
                        yield return results;
                    }

                    break;
                case Container.Parts:
                    if (root["parts"] is JsonArray parts)
                    {
                        yield return parts;
                    }

                    break;
                case Container.CombinedCredits:
                    if (root["cast"] is JsonArray cast)
                    {
                        yield return cast;
                    }

                    if (root["crew"] is JsonArray crew)
                    {
                        yield return crew;
                    }

                    break;
            }
        }

        // ── Item readers ─────────────────────────────────────────────────────

        private static JsonObject? ResolveItemObject(JsonObject row, EndpointPlan plan)
            => plan.NestedMedia ? row["media"] as JsonObject : row;

        private static string? ResolveMediaType(JsonObject item, EndpointPlan plan)
            => NormalizeMediaType(ReadString(item, "mediaType") ?? plan.MediaTypeHint);

        private static string? NormalizeMediaType(string? raw)
        {
            if (string.Equals(raw, "movie", StringComparison.OrdinalIgnoreCase))
            {
                return "movie";
            }

            if (string.Equals(raw, "tv", StringComparison.OrdinalIgnoreCase))
            {
                return "tv";
            }

            return null;
        }

        private static string? ReadString(JsonObject item, string property)
        {
            var node = item[property];
            return node?.GetValueKind() == JsonValueKind.String ? node.GetValue<string>() : null;
        }

        private static bool IsAdult(JsonObject item)
        {
            try
            {
                return item["adult"]?.GetValueKind() == JsonValueKind.True;
            }
            catch (Exception)
            {
                return true; // unreadable flag: treat as adult (fail closed)
            }
        }

        private static bool TryGetTmdbId(JsonObject item, string idField, out int tmdbId)
        {
            tmdbId = 0;
            var node = item[idField];
            if (node == null)
            {
                return false;
            }

            try
            {
                switch (node.GetValueKind())
                {
                    case JsonValueKind.Number:
                        tmdbId = node.GetValue<int>();
                        return true;
                    case JsonValueKind.String:
                        return int.TryParse(node.GetValue<string>(), NumberStyles.Integer, CultureInfo.InvariantCulture, out tmdbId);
                    default:
                        return false;
                }
            }
            catch (Exception)
            {
                return false;
            }
        }
    }
}
