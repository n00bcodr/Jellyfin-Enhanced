using System;
using System.Buffers;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services
{
    /// <summary>
    /// The body of a GET tag-cache response (see GetTagCache in the controller),
    /// assembled from segments — the small leading properties, the serialized
    /// <c>items</c> object and the trailing <c>reviewRatings</c>, plus, for a
    /// delta with facet patches, the serialized <c>facets</c> map and the
    /// <c>count</c> after it — so that a shared <c>items</c> copy
    /// (TagCacheService.TryGetSerializedItems) and a library-wide patch map are
    /// written straight to the response without being copied into a per-request
    /// buffer, and so that the ETag hashes the bytes actually sent.
    /// Byte-for-byte what MVC's JSON formatter produced for the equivalent
    /// anonymous object: the leading properties are written by a Utf8JsonWriter
    /// with the same encoder, the two embedded objects by the serializer with
    /// the same options, and a null <c>reviewRatings</c> is omitted (or written)
    /// exactly as the options' null handling did.
    /// </summary>
    public sealed class TagCacheResponseBody
    {
        private const string ContentType = "application/json; charset=utf-8";
        private static readonly byte[] ReviewRatingsProperty = Encoding.UTF8.GetBytes(",\"reviewRatings\":");
        private static readonly byte[] ClosingBrace = { (byte)'}' };
        private static readonly byte[] NullReviewRatingsSuffix = Encoding.UTF8.GetBytes(",\"reviewRatings\":null}");

        private readonly byte[] _prefix;
        // A delta's facet patches (empty without them) and what follows them up to `items` (`,"count":N,"items":`).
        private readonly byte[] _facets;
        private readonly byte[] _beforeItems;
        private readonly byte[] _items;
        private readonly byte[] _suffix;

        private TagCacheResponseBody(byte[] prefix, byte[] facets, byte[] beforeItems, byte[] items, byte[] suffix, string etag)
        {
            _prefix = prefix;
            _facets = facets;
            _beforeItems = beforeItems;
            _items = items;
            _suffix = suffix;
            ETag = etag;
        }

        /// <summary>
        /// Quoted SHA-256 of the body with its <c>servedAt</c> property removed,
        /// i.e. of the same JSON as the body minus the one property that changes
        /// on every request and would otherwise defeat revalidation of an
        /// unchanged body (a 304 hands back the stored body with its own,
        /// earlier servedAt — the same data, captured then). Two users at the
        /// same cache version can legitimately receive different stripped or
        /// filtered bodies, so it is a hash of the final bytes, never of the
        /// version alone. A route variant's scope (see Compose) is hashed after the body.
        /// </summary>
        public string ETag { get; }

        public long Length => (long)_prefix.Length + _facets.Length + _beforeItems.Length + _items.Length + _suffix.Length;

        /// <summary>
        /// Assemble the body <c>{"version":…,"timestamp":…,"servedAt":…,"filterRevision":"…","removed":[…],"facetFloor":…,"facets":…,"count":…,"items":…,"reviewRatings":…}</c>
        /// from the already serialized <paramref name="itemsJson"/> and
        /// <paramref name="reviewRatingsJson"/> (null when the chips are off,
        /// which omits the property) and compute its ETag in the same pass.
        /// <c>removed</c> (the ids a delta removes) is written only when there are any.
        /// <paramref name="etagScope"/> names a variant of the route (the lean form) whose validator must
        /// differ from the default form's even where both write the same bytes (an empty delta); null for the
        /// default form, whose ETag stays the hash of the body alone.
        /// <c>facetFloor</c> and <c>facets</c> (a delta's facet patches, already serialized, see
        /// Model/TagCacheFacetPatch.cs) are written only when <paramref name="facetsJson"/> is given, as their own
        /// segment; they are hashed like every other property, so the ETag covers them.
        /// </summary>
        public static TagCacheResponseBody Compose(
            JsonSerializerOptions options,
            long version,
            long timestamp,
            long servedAt,
            string filterRevision,
            int count,
            byte[] itemsJson,
            byte[]? reviewRatingsJson,
            IReadOnlyList<string>? removed = null,
            string? filterBase = null,
            IReadOnlyList<string>? visible = null,
            string? next = null,
            string? etagScope = null,
            byte[]? facetsJson = null,
            long facetFloor = 0)
        {
            var prefix = new ArrayBufferWriter<byte>(256);
            int servedAtStart;
            int servedAtEnd;
            // The serializer writes with the options' encoder and no indentation
            // (and skips validation, as it does internally); mirror that so the
            // numbers and the one string come out identical.
            using (var writer = new Utf8JsonWriter(prefix, new JsonWriterOptions { Encoder = options.Encoder, Indented = false, SkipValidation = true }))
            {
                writer.WriteStartObject();
                writer.WriteNumber("version", version);
                writer.WriteNumber("timestamp", timestamp);
                writer.Flush();
                servedAtStart = prefix.WrittenCount;
                // Written as its own segment [servedAtStart, servedAtEnd), which
                // holds exactly `,"servedAt":N`, so the hash can skip it.
                writer.WriteNumber("servedAt", servedAt);
                writer.Flush();
                servedAtEnd = prefix.WrittenCount;
                writer.WriteString("filterRevision", filterRevision);
                if (filterBase != null) writer.WriteString("filterBase", filterBase);
                if (removed is { Count: > 0 })
                {
                    writer.WriteStartArray("removed");
                    foreach (var id in removed) writer.WriteStringValue(id);
                    writer.WriteEndArray();
                }
                if (visible != null)
                {
                    writer.WriteStartArray("visible");
                    foreach (var id in visible) writer.WriteStringValue(id);
                    writer.WriteEndArray();
                }
                // A page of a paged full load: the cursor of the following page (absent on the last one).
                if (next != null) writer.WriteString("next", next);
                if (facetsJson != null)
                {
                    // The prefix ends with `"facets":`; the map follows as its own segment.
                    writer.WriteNumber("facetFloor", facetFloor);
                    writer.WritePropertyName("facets");
                }
                else
                {
                    writer.WriteNumber("count", count);
                    writer.WritePropertyName("items");
                }
                writer.Flush();
            }

            // After the patch map: what the writer would have written next (ASCII names, an invariant integer).
            var beforeItems = facetsJson == null ? Array.Empty<byte>()
                : Encoding.UTF8.GetBytes(",\"count\":" + count.ToString(System.Globalization.CultureInfo.InvariantCulture) + ",\"items\":");
            var facets = facetsJson ?? Array.Empty<byte>();

            byte[] suffix;
            if (reviewRatingsJson == null)
            {
                // A null property is omitted or written exactly as the serializer
                // would under these options (Jellyfin's omit it).
                var omitNull = options.DefaultIgnoreCondition is System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull
                    or System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault;
                suffix = omitNull ? ClosingBrace : NullReviewRatingsSuffix;
            }
            else
            {
                suffix = new byte[ReviewRatingsProperty.Length + reviewRatingsJson.Length + ClosingBrace.Length];
                ReviewRatingsProperty.CopyTo(suffix, 0);
                reviewRatingsJson.CopyTo(suffix, ReviewRatingsProperty.Length);
                ClosingBrace.CopyTo(suffix, ReviewRatingsProperty.Length + reviewRatingsJson.Length);
            }

            var prefixBytes = prefix.WrittenSpan;
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            hash.AppendData(prefixBytes[..servedAtStart]);
            hash.AppendData(prefixBytes[servedAtEnd..]);
            hash.AppendData(facets);
            hash.AppendData(beforeItems);
            hash.AppendData(itemsJson);
            hash.AppendData(suffix);
            // After the closing brace, where no default body has bytes, so no default ETag can equal it.
            if (etagScope != null) hash.AppendData(Encoding.UTF8.GetBytes("#" + etagScope));
            var etag = "\"" + Convert.ToHexString(hash.GetHashAndReset()) + "\"";

            return new TagCacheResponseBody(prefixBytes.ToArray(), facets, beforeItems, itemsJson, suffix, etag);
        }

        /// <summary>
        /// Copy of the complete body (tests and diagnostics; the response writes
        /// the segments directly).
        /// </summary>
        public byte[] ToArray()
        {
            var body = new byte[Length];
            var at = 0;
            foreach (var segment in new[] { _prefix, _facets, _beforeItems, _items, _suffix })
            {
                segment.CopyTo(body, at);
                at += segment.Length;
            }

            return body;
        }

        /// <summary>A 200 result that writes the segments to the response.</summary>
        public IActionResult ToActionResult() => new SegmentedResult(this);

        private sealed class SegmentedResult : IActionResult
        {
            private readonly TagCacheResponseBody _body;

            public SegmentedResult(TagCacheResponseBody body) => _body = body;

            public async Task ExecuteResultAsync(ActionContext context)
            {
                var response = context.HttpContext.Response;
                var aborted = context.HttpContext.RequestAborted;
                response.StatusCode = 200;
                response.ContentType = ContentType;
                response.ContentLength = _body.Length;
                // Every segment, as Length and ToArray count them (the two patch segments are empty without patches).
                await response.Body.WriteAsync(_body._prefix, aborted).ConfigureAwait(false);
                await response.Body.WriteAsync(_body._facets, aborted).ConfigureAwait(false);
                await response.Body.WriteAsync(_body._beforeItems, aborted).ConfigureAwait(false);
                await response.Body.WriteAsync(_body._items, aborted).ConfigureAwait(false);
                await response.Body.WriteAsync(_body._suffix, aborted).ConfigureAwait(false);
            }
        }
    }
}
