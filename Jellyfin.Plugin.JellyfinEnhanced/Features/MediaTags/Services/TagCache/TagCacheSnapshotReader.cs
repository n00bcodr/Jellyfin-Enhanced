using System.Buffers;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Reading the snapshot back: nearly all of its hundreds of megabytes on a large library are entries, which are
    /// told apart by one pass over the file and read by several threads, a few megabytes at a time.
    /// </summary>
    public partial class TagCacheService
    {
        private static readonly int LoadParallelism = Math.Clamp(Environment.ProcessorCount / 2, 1, 8);

        // As the default options read it, with one instance for a text just read before, and the tracks left as text.
        private static readonly JsonSerializerOptions LoadJsonOptions = new()
        {
            Converters = { new RepeatedStringConverter() },
            TypeInfoResolver = new DefaultJsonTypeInfoResolver { Modifiers = { SavedStreamData.KeepAsText } },
        };

        /// <summary>Read a snapshot. Throws what a damaged file makes the JSON reader throw.</summary>
        /// <param name="path">The snapshot.</param>
        /// <param name="damaged">Called later, when the tracks of a title turn out to be unreadable (<see cref="SavedStreamData.KeepText"/>).</param>
        /// <returns>Its contents; null, or without <c>Items</c>, when the file says so.</returns>
        private static TagCacheDiskFormat? ReadSnapshot(string path, Action damaged)
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, bufferSize: 0, FileOptions.SequentialScan);
            var reader = new TagCacheEntryReader(LoadJsonOptions);
            var scan = new SnapshotScan(stream, reader);
            var read = new ConcurrentDictionary<int, KeyValuePair<string, TagCacheEntry>[]>();
            try
            {
                Parallel.ForEach(
                    Partitioner.Create(scan.Batches(), EnumerablePartitionerOptions.NoBuffering),
                    new ParallelOptions { MaxDegreeOfParallelism = LoadParallelism },
                    batch =>
                    {
                        var entries = batch.Read(reader);
                        SavedStreamData.KeepText(batch.Bytes, entries.Select(entry => (entry.Value, 0)), damaged);
                        read[batch.Index] = entries;
                        scan.Return(batch);
                    });
            }
            catch (AggregateException ex)
            {
                throw ex.GetBaseException();
            }

            var data = JsonSerializer.Deserialize<TagCacheDiskFormat>(scan.Others(), LoadJsonOptions);
            if (data == null || !scan.HasItems) return data;
            data.Items = new Dictionary<string, TagCacheEntry>(read.Values.Sum(entries => entries.Length));
            // In the order of the file, where the last of two entries with one key counts.
            for (var i = 0; i < read.Count; i++)
            {
                foreach (var (key, entry) in read[i]) data.Items[key] = entry;
            }

            return data;
        }

        /// <summary>An entry: where its JSON is in the bytes, and how many of the batch's values it has. Null when it is no object.</summary>
        private readonly record struct EntryPlace(string Key, int From, int To, int? Pieces);

        /// <summary>Entries of the file still to be read: their places in <paramref name="Bytes"/>, a rented array, and those of their values, one entry's after the other's.</summary>
        private sealed record EntryBatch(int Index, byte[] Bytes, List<EntryPlace> Entries, List<TagCacheEntryReader.Piece> Pieces)
        {
            public KeyValuePair<string, TagCacheEntry>[] Read(TagCacheEntryReader reader)
            {
                var entries = new KeyValuePair<string, TagCacheEntry>[Entries.Count];
                var pieces = CollectionsMarshal.AsSpan(Pieces);
                for (var i = 0; i < entries.Length; i++)
                {
                    var (key, from, to, count) = Entries[i];
                    var entry = count is { } own ? reader.Read(Bytes, pieces[..own]) : JsonSerializer.Deserialize<TagCacheEntry>(Bytes.AsSpan(from..to), LoadJsonOptions)!;
                    entries[i] = KeyValuePair.Create(key, entry);
                    pieces = pieces[(count ?? 0)..];
                }

                return entries;
            }
        }

        /// <summary>One pass over the file's top object: <c>Items</c> cut into entries, everything else kept as it is written.</summary>
        private sealed class SnapshotScan(Stream stream, TagCacheEntryReader entryReader)
        {
            private const int BatchBytes = 1 << 20;
            // In the items' object, after an entry.
            private static readonly JsonReaderState AfterEntry = TagCacheEntryReader.StateAfter("{\"\":{\"\":{}"u8);
            private readonly ArrayBufferWriter<byte> _others = new();
            private byte[] _bytes = ArrayPool<byte>.Shared.Rent(BatchBytes);
            private int _from;
            private int _to;
            private bool _ended;
            private JsonReaderState _state;
            private List<EntryPlace> _entries = new();
            private List<TagCacheEntryReader.Piece> _pieces = new();
            private EntryBatch? _full;
            private int _batches;
            // What a batch was found in, once it is read: each is large, and the next batch needs the same.
            private readonly ConcurrentBag<EntryBatch> _spare = new();

            public bool HasItems { get; private set; }

            /// <summary>The top object without <c>Items</c>. Known once <see cref="Batches"/> has ended.</summary>
            public ReadOnlySpan<byte> Others() => _others.WrittenSpan;

            public IEnumerable<EntryBatch> Batches()
            {
                var top = Next(whole: false);
                if (top.Type == JsonTokenType.Null)
                {
                    _others.Write("null"u8);
                    yield break;
                }

                if (top.Type != JsonTokenType.StartObject) throw new JsonException("The snapshot is not an object.");
                var separator = (byte)'{';
                for (var property = Next(whole: false); property.Type != JsonTokenType.EndObject; property = Next(whole: false))
                {
                    if (property.Name == nameof(TagCacheDiskFormat.Items))
                    {
                        HasItems = Next(whole: false).Type switch
                        {
                            JsonTokenType.StartObject => true,
                            JsonTokenType.Null => false,
                            _ => throw new JsonException("The snapshot's items are not an object."),
                        };
                        while (HasItems)
                        {
                            var key = Next(whole: false);
                            if (key.Type == JsonTokenType.EndObject) break;
                            // First the place: reading on hands the entries before it over and begins a new list.
                            var place = NextEntry(key.Name!);
                            _entries.Add(place);
                            if (_full is not { } full) continue;
                            _full = null;
                            yield return full;
                        }

                        // The last entries: handed over by the read that found the end of the object, or now.
                        if (_entries.Count > 0) HandOver();
                        if (_full is { } last) yield return last;
                        _full = null;
                        continue;
                    }

                    _others.Write([separator]);
                    separator = (byte)',';
                    _others.Write(JsonSerializer.SerializeToUtf8Bytes(property.Name));
                    _others.Write(":"u8);
                    var other = Next(whole: true);
                    _others.Write(_bytes.AsSpan(other.From, other.To - other.From));
                }

                _others.Write(separator == (byte)'{' ? "{}"u8 : "}"u8);
                ArrayPool<byte>.Shared.Return(_bytes);
            }

            /// <summary>The next token, or the whole value it starts, and its place in <see cref="_bytes"/>.</summary>
            private (JsonTokenType Type, string? Name, int From, int To) Next(bool whole)
            {
                while (true)
                {
                    var reader = new Utf8JsonReader(_bytes.AsSpan(_from, _to - _from), _ended, _state);
                    if (reader.Read())
                    {
                        var type = reader.TokenType;
                        var from = _from + (int)reader.TokenStartIndex;
                        if (!whole || reader.TrySkip())
                        {
                            var name = type == JsonTokenType.PropertyName ? reader.GetString() : null;
                            _from += (int)reader.BytesConsumed;
                            _state = reader.CurrentState;
                            return (type, name, from, _from);
                        }
                    }

                    ReadOn();
                }
            }

            private EntryPlace NextEntry(string key)
            {
                while (true)
                {
                    var reader = new Utf8JsonReader(_bytes.AsSpan(_from, _to - _from), _ended, _state);
                    if (reader.Read())
                    {
                        var from = _from + (int)reader.TokenStartIndex;
                        if (reader.TokenType != JsonTokenType.StartObject)
                        {
                            if (reader.TrySkip())
                            {
                                (_from, _state) = (_from + (int)reader.BytesConsumed, reader.CurrentState);
                                return new(key, from, _from, null);
                            }
                        }
                        else
                        {
                            var before = _pieces.Count;
                            var length = entryReader.Find(_bytes.AsSpan(from, _to - from), _ended, from, _pieces);
                            if (length > 0)
                            {
                                (_from, _state) = (from + length, AfterEntry);
                                return new(key, from, _from, _pieces.Count - before);
                            }
                        }
                    }

                    // Not all of it is there: the next turn begins it again.
                    ReadOn();
                }
            }

            /// <summary>More of the file behind what is left to scan. Entries already found keep their array, and the rest moves to a new one.</summary>
            private void ReadOn()
            {
                if (_ended) throw new JsonException("The snapshot ends too early.");
                var left = _to - _from;
                if (_entries.Count > 0) HandOver();
                else if (_from > 0) MoveRest(_bytes);
                else if (_to == _bytes.Length) MoveRest(ArrayPool<byte>.Shared.Rent(checked(left * 2)));
                var count = stream.Read(_bytes, _to, _bytes.Length - _to);
                _to += count;
                _ended = count == 0;
            }

            /// <summary>The batch was read.</summary>
            public void Return(EntryBatch batch)
            {
                ArrayPool<byte>.Shared.Return(batch.Bytes);
                batch.Entries.Clear();
                batch.Pieces.Clear();
                _spare.Add(batch);
            }

            private void HandOver()
            {
                _full = new EntryBatch(_batches++, _bytes, _entries, _pieces);
                (_entries, _pieces) = _spare.TryTake(out var spare) ? (spare.Entries, spare.Pieces) : (new(_entries.Count), new(_pieces.Count));
                MoveRest(ArrayPool<byte>.Shared.Rent(Math.Max(BatchBytes, checked((_to - _from) * 2))));
            }

            private void MoveRest(byte[] to)
            {
                _bytes.AsSpan(_from, _to - _from).CopyTo(to);
                _to -= _from;
                _from = 0;
                if (!ReferenceEquals(_bytes, to) && _full?.Bytes != _bytes) ArrayPool<byte>.Shared.Return(_bytes);
                _bytes = to;
            }
        }
    }
}
