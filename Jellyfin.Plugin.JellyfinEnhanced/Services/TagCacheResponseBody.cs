using System;
using System.Buffers;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Model;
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
        /// <c>removed</c> (the ids a delta removes) is written only when there are any;
        /// <c>stripState</c> (a delta's rider digest, <see cref="SerializeDeltaItems"/>) only when given.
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
            long facetFloor = 0,
            string? stripState = null)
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
                if (stripState != null) writer.WriteString("stripState", stripState);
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
        /// Prefix of <see cref="SerializeDeltaItems"/>'s rider digest. A change to what the digest covers changes
        /// it, so a client's older value never matches (it gets every rider once).
        /// </summary>
        public const string StripStatePrefix = "s1:";

        /// <summary>
        /// The <c>items</c> object of a delta under a Spoiler Guard strip, and its rider digest, from one
        /// serialization of each entry. Every guarded entry rides along with such a delta (its stripped bytes
        /// follow the user's played state, not <see cref="TagCacheEntry.LastUpdated"/>), and
        /// <paramref name="stripState"/> is a digest of what is sent for them: each guarded key
        /// (<paramref name="guardedKeys"/>, ordinally sorted, as the strip found them in
        /// <paramref name="items"/>) with the exact bytes of its entry. A client that applied a delta stating that
        /// digest holds those bytes. When it names the current digest as <paramref name="knownStrip"/> and
        /// <paramref name="omitRidersSince"/> is the delta's cursor (the plain delta path; null on a reconcile),
        /// the guarded entries not updated since the cursor are left out: the client already holds each of them
        /// byte for byte. Entries updated since the cursor and unguarded entries are always written. Otherwise
        /// the result is byte for byte <c>JsonSerializer.SerializeToUtf8Bytes(items, options)</c> (the entries in
        /// the dictionary's order, keys through the options' dictionary key policy and encoder).
        /// </summary>
        /// <param name="options">The response's serializer options.</param>
        /// <param name="items">The delta's final (stripped) entries.</param>
        /// <param name="guardedKeys">The guarded keys of <paramref name="items"/>, ordinally sorted.</param>
        /// <param name="knownStrip">The digest the client holds the riders under, or null.</param>
        /// <param name="omitRidersSince">The delta's cursor when unchanged riders may be left out, else null.</param>
        /// <param name="stripState">The digest of the guarded entries as sent.</param>
        /// <param name="count">How many entries the result holds.</param>
        /// <returns>The serialized <c>items</c> object.</returns>
        public static byte[] SerializeDeltaItems(
            JsonSerializerOptions options,
            Dictionary<string, TagCacheEntry> items,
            IReadOnlyList<string> guardedKeys,
            string? knownStrip,
            long? omitRidersSince,
            out string stripState,
            out int count)
        {
            var writerOptions = new JsonWriterOptions
            {
                Encoder = options.Encoder,
                Indented = options.WriteIndented,
                IndentCharacter = options.IndentCharacter,
                IndentSize = options.IndentSize,
                NewLine = options.NewLine,
                SkipValidation = true,
            };
            // SHA-256 of each guarded entry's bytes, filled in as it is written.
            var entryHashes = new Dictionary<string, byte[]?>(guardedKeys.Count, StringComparer.Ordinal);
            foreach (var key in guardedKeys) entryHashes[key] = null;

            // Where each entry's value sits in `all`, and whether it is a rider that may be left out. `all` is
            // pooled, as the serializer's own buffer is: the riders are written to it on every such delta, even
            // when they are then left out.
            var spans = new (string Name, int Start, int End, bool Rider)[items.Count];
            using var all = new PooledBufferWriter(Math.Min(items.Count, 1 << 14) * 1024);
            var n = 0;
            using (var writer = new Utf8JsonWriter(all, writerOptions))
            {
                writer.WriteStartObject();
                foreach (var (key, entry) in items)
                {
                    // As the serializer writes a string dictionary key.
                    var name = options.DictionaryKeyPolicy?.ConvertName(key) ?? key;
                    writer.WritePropertyName(name);
                    writer.Flush();
                    var start = all.WrittenCount;
                    JsonSerializer.Serialize(writer, entry, options);
                    writer.Flush();
                    var end = all.WrittenCount;
                    var guarded = entryHashes.ContainsKey(key);
                    if (guarded) entryHashes[key] = SHA256.HashData(all.WrittenSpan[start..end]);
                    spans[n++] = (name, start, end, guarded && omitRidersSince.HasValue && entry.LastUpdated <= omitRidersSince.Value);
                }

                writer.WriteEndObject();
            }

            using (var digest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256))
            {
                Span<byte> length = stackalloc byte[4];
                foreach (var key in guardedKeys)
                {
                    if (!entryHashes.TryGetValue(key, out var entryHash) || entryHash == null) continue;
                    var keyBytes = Encoding.UTF8.GetBytes(key);
                    BinaryPrimitives.WriteInt32LittleEndian(length, keyBytes.Length);
                    digest.AppendData(length);
                    digest.AppendData(keyBytes);
                    digest.AppendData(entryHash);
                }

                stripState = StripStatePrefix + Convert.ToHexString(digest.GetHashAndReset(), 0, 16).ToLowerInvariant();
            }

            count = items.Count;
            if (knownStrip == null || !string.Equals(knownStrip, stripState, StringComparison.Ordinal) || !Array.Exists(spans, span => span.Rider))
            {
                return all.WrittenSpan.ToArray();
            }

            // The client holds every rider as sent: write the rest again from the bytes above.
            var kept = new ArrayBufferWriter<byte>(256);
            count = 0;
            using (var writer = new Utf8JsonWriter(kept, writerOptions))
            {
                writer.WriteStartObject();
                foreach (var span in spans)
                {
                    if (span.Rider) continue;
                    writer.WritePropertyName(span.Name);
                    writer.WriteRawValue(all.WrittenSpan[span.Start..span.End], skipInputValidation: true);
                    count++;
                }

                writer.WriteEndObject();
            }

            return kept.WrittenSpan.ToArray();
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

        /// <summary>
        /// A growable <see cref="IBufferWriter{T}"/> over <see cref="ArrayPool{T}.Shared"/> arrays, returned on
        /// dispose (<see cref="SerializeDeltaItems"/>'s scratch copy of a delta's entries). As the serializer's own
        /// pooled buffer does, it clears what it wrote before returning an array: one user's entries never sit in
        /// the shared pool.
        /// </summary>
        private sealed class PooledBufferWriter : IBufferWriter<byte>, IDisposable
        {
            private byte[] _buffer;
            private int _written;

            public PooledBufferWriter(int initialCapacity) => _buffer = ArrayPool<byte>.Shared.Rent(Math.Clamp(initialCapacity, 256, 1 << 24));

            public int WrittenCount => _written;

            public ReadOnlySpan<byte> WrittenSpan => _buffer.AsSpan(0, _written);

            public void Advance(int count)
            {
                if (count < 0 || _written + count > _buffer.Length) throw new ArgumentOutOfRangeException(nameof(count));
                _written += count;
            }

            public Memory<byte> GetMemory(int sizeHint = 0)
            {
                Ensure(sizeHint);
                return _buffer.AsMemory(_written);
            }

            public Span<byte> GetSpan(int sizeHint = 0)
            {
                Ensure(sizeHint);
                return _buffer.AsSpan(_written);
            }

            public void Dispose()
            {
                var buffer = _buffer;
                var written = _written;
                _buffer = Array.Empty<byte>();
                _written = 0;
                if (buffer.Length == 0) return;
                buffer.AsSpan(0, written).Clear();
                ArrayPool<byte>.Shared.Return(buffer);
            }

            private void Ensure(int sizeHint)
            {
                var needed = checked(_written + Math.Max(sizeHint, 1));
                if (needed <= _buffer.Length) return;
                var grown = ArrayPool<byte>.Shared.Rent(Math.Max(needed, _buffer.Length <= int.MaxValue / 2 ? _buffer.Length * 2 : needed));
                _buffer.AsSpan(0, _written).CopyTo(grown);
                _buffer.AsSpan(0, _written).Clear();
                ArrayPool<byte>.Shared.Return(_buffer);
                _buffer = grown;
            }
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
