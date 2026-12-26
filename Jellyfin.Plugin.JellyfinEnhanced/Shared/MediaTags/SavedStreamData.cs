using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags
{
    /// <summary>
    /// The tracks of a title as the saved index holds them: their JSON text, read into objects when somebody first asks.
    /// Tracks are three quarters of a saved index (225 of 299 MB for 82,000 titles), and a server start needs none of
    /// them, only later the posters a page shows do. Reading them all took most of the processor time of a start and
    /// stopped the server for its garbage collections. An entry and its copies (<see cref="TagCacheEntry.Clone"/>) hold
    /// one instance, so a title's text is read once.
    /// </summary>
    internal sealed class SavedStreamData
    {
        // A block of text is let go once every title in it was read: about 40 titles each, large enough for the garbage
        // collector to leave it where it is.
        private const int BlockSize = 100_000;

        /// <summary>The text of about 40 titles, and whom to tell when one of them cannot be read after all.</summary>
        private sealed record Block(byte[] Text, Action Damaged);

        private static readonly JsonSerializerOptions ReadOptions = new() { Converters = { new RepeatedStringConverter() } };

        // The tracks once somebody asked for them; until then where their text is: in the bytes being read, and after
        // KeepText, which every reader of the saved index calls, in the block that stays.
        private TagStreamData? _parsed;
        private Block? _text;
        private int _from;
        private readonly int _length;

        public SavedStreamData(TagStreamData parsed) => _parsed = parsed;

        private SavedStreamData(int from, int length) => (_from, _length) = (from, length);

        /// <summary>Tracks whose text is at a place in the JSON of their entry. The reader hands the text over next (<see cref="KeepText"/>).</summary>
        public static SavedStreamData Unread(int from, int length) => new(from, length);

        /// <summary>
        /// The tracks. A load looks no closer than for their end, so a damaged file can fail here: such a title has no tracks
        /// until the index is built again, which its reader is told to do, and the others on the page keep theirs.
        /// </summary>
        public TagStreamData Value
        {
            get
            {
                if (Volatile.Read(ref _parsed) is { } known) return known;
                var parsed = Peek();
                // Two readers at once: both get the objects that stay. The text goes after them, never before.
                parsed = Interlocked.CompareExchange(ref _parsed, parsed, null) ?? parsed;
                Volatile.Write(ref _text, null);
                return parsed;
            }
        }

        /// <summary>
        /// The tracks for one look, such as whether a title that was scanned again is still the same: unread tracks stay
        /// text, so a scan of the whole library does not fill the memory with objects nobody shows.
        /// </summary>
        public TagStreamData Peek()
        {
            if (!TryText(out var text, out var damaged)) return _parsed!;
            try { return JsonSerializer.Deserialize<TagStreamData>(text, ReadOptions) ?? new(); }
            catch (JsonException)
            {
                damaged!();
                return new();
            }
        }

        /// <summary>Whether the tracks are still text (tests count what was read).</summary>
        internal bool IsText => Volatile.Read(ref _text) != null;

        // False once they were read: then the objects are there.
        private bool TryText(out ReadOnlySpan<byte> text, out Action? damaged)
        {
            var block = Volatile.Read(ref _text);
            if (block == null && _parsed == null) throw new InvalidOperationException("The reader of these tracks did not keep their text (KeepText).");
            text = block == null ? default : block.Text.AsSpan(_from, _length);
            damaged = block?.Damaged;
            return block != null;
        }

        /// <summary>
        /// Entries just read from <paramref name="bytes"/> take their text out of it into blocks of their own: the bytes are
        /// the reader's again, and the garbage collector has a few large blocks that it never moves instead of tens of
        /// thousands of small ones it moves several times while the server starts.
        /// </summary>
        /// <param name="bytes">What was read.</param>
        /// <param name="entries">The entries, and where in the bytes the JSON text began that each was read from.</param>
        /// <param name="damaged">Called, by any thread and under any lock, when a text turns out to be unreadable.</param>
        public static void KeepText(byte[] bytes, IEnumerable<(TagCacheEntry Entry, int From)> entries, Action damaged)
        {
            var saved = entries.Where(e => e.Entry?.SavedStreams is { _parsed: null }).Select(e => (Streams: e.Entry!.SavedStreams!, e.From)).ToList();
            for (int first = 0, next = 0; first < saved.Count; first = next)
            {
                var size = 0;
                while (next < saved.Count && size < BlockSize) size += saved[next++].Streams._length;
                var block = new Block(GC.AllocateUninitializedArray<byte>(size), damaged);
                var at = 0;
                foreach (var (streams, from) in saved[first..next])
                {
                    bytes.AsSpan(from + streams._from, streams._length).CopyTo(block.Text.AsSpan(at));
                    (streams._text, streams._from) = (block, at);
                    at += streams._length;
                }
            }
        }

        /// <summary>For the options that read and write the saved index: <see cref="TagCacheEntry.StreamData"/> as text.</summary>
        public static void KeepAsText(JsonTypeInfo typeInfo)
        {
            if (typeInfo.Type != typeof(TagCacheEntry)) return;
            var place = typeInfo.Properties.TakeWhile(property => property.Name != nameof(TagCacheEntry.StreamData)).Count();
            var text = typeInfo.CreateJsonPropertyInfo(typeof(SavedStreamData), nameof(TagCacheEntry.StreamData));
            text.Get = static entry => ((TagCacheEntry)entry).SavedStreams;
            text.Set = static (entry, value) => ((TagCacheEntry)entry).SavedStreams = (SavedStreamData?)value;
            text.ShouldSerialize = static (_, value) => value != null;
            text.CustomConverter = new TextConverter();
            typeInfo.Properties[place] = text;
        }

        private sealed class TextConverter : JsonConverter<SavedStreamData>
        {
            public override SavedStreamData Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
            {
                var from = (int)reader.TokenStartIndex;
                reader.Skip();
                return new SavedStreamData(from, (int)reader.BytesConsumed - from);
            }

            public override void Write(Utf8JsonWriter writer, SavedStreamData value, JsonSerializerOptions options)
            {
                if (!value.TryText(out var text, out _))
                {
                    JsonSerializer.Serialize(writer, value._parsed, options);
                    return;
                }

                // As it was read, damage too, for the next start to find. Only later changes are saved one to a line: the line
                // breaks somebody may have given the file stand between the values, where blanks do as well.
                if (text.Contains((byte)'\n'))
                {
                    var line = new byte[text.Length];
                    text.Replace(line, (byte)'\n', (byte)' ');
                    text = line;
                }

                writer.WriteRawValue(text, skipInputValidation: true);
            }
        }
    }

    /// <summary>
    /// Codecs, languages, titles and ids repeat all over the saved index: each thread keeps the last text it saw in each
    /// of a few thousand places, and a text that is there again is not made a second time.
    /// </summary>
    internal sealed class RepeatedStringConverter : JsonConverter<string>
    {
        private const int Places = 1 << 13;
        [ThreadStatic]
        private static string?[]? _seen;

        public override string? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.HasValueSequence || reader.ValueSpan.Length > 128) return reader.GetString();
            var hash = default(HashCode);
            hash.AddBytes(reader.ValueSpan);
            ref var place = ref (_seen ??= new string?[Places])[hash.ToHashCode() & (Places - 1)];
            return place != null && reader.ValueTextEquals(place) ? place : place = reader.GetString();
        }

        public override void Write(Utf8JsonWriter writer, string value, JsonSerializerOptions options) => writer.WriteStringValue(value);
    }
}
