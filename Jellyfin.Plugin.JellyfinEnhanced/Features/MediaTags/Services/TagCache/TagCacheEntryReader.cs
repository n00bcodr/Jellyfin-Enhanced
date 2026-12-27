using System.Buffers;
using System.Buffers.Text;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Entries from the places of their values in the bytes of a snapshot. Two titles rarely differ in more than their ids and
    /// dates: of 82,000 lists of subtitle languages 213 are different. So a value is read once and given again to every entry
    /// that has the same text, as <see cref="TagCacheStringCanonicalizer"/> would share it afterwards: strings, arrays, records
    /// and summaries, which nothing writes into. The fields and how to read them are the serializer's, so an entry with a new
    /// field needs nothing here. One instance serves the threads of one load and goes with it.
    /// </summary>
    internal sealed class TagCacheEntryReader
    {
        /// <summary>A value in the bytes: which field it is for, and from where to where.</summary>
        internal readonly record struct Piece(int Field, int From, int To);

        private sealed record Field(byte[] Name, byte[] Begin, Type Type, bool IsTracks, Action<object, object?>? Set);

        // Read before: forgotten when others have fallen on its places. Never changed, so threads need no lock.
        private sealed record Known(Type Type, byte[] Text, object? Value);

        // Places side by side for the texts that fall together, the newest first. With one place, two texts that many titles share would push
        // each other out at every title, and each title would get values of its own; which texts meet is different at every start.
        // The hash saves a look at the text of another; whether it is the same text, the text says.
        private const int Together = 4;
        private readonly (int Hash, Known? Known)[] _known = new (int, Known?)[1 << 14];
        private readonly JsonSerializerOptions _options;
        private readonly Field[] _fields;

        public TagCacheEntryReader(JsonSerializerOptions options)
        {
            _options = options;
            _fields = options.GetTypeInfo(typeof(TagCacheEntry)).Properties.Select(field => new Field(
                Encoding.UTF8.GetBytes(field.Name), Encoding.UTF8.GetBytes($"\"{field.Name}\":"), field.PropertyType, field.PropertyType == typeof(SavedStreamData), field.Set)).ToArray();
        }

        // Where a reader goes on behind the tracks, which it did not read: in the entry's object, after a value that is an object.
        private static readonly JsonReaderState AfterTracks = StateAfter("{\"\":{}"u8);

        /// <summary>The state of a reader that has read these bytes, the beginning of some JSON.</summary>
        internal static JsonReaderState StateAfter(ReadOnlySpan<byte> begun)
        {
            var reader = new Utf8JsonReader(begun, isFinalBlock: false, default);
            while (reader.Read()) { }
            return reader.CurrentState;
        }

        /// <summary>Notes the values of an entry. Nothing is noted when its end is not in the bytes yet.</summary>
        /// <param name="bytes">What is there, from the start of the entry's object.</param>
        /// <param name="ended">Nothing comes after these bytes.</param>
        /// <param name="offset">Where the bytes begin, for the places.</param>
        /// <param name="pieces">The values are added here.</param>
        /// <returns>How long the entry is, or 0 when its end is not in the bytes yet.</returns>
        public int Find(ReadOnlySpan<byte> bytes, bool ended, int offset, List<Piece> pieces)
        {
            if (FindAsWritten(bytes, offset, pieces) is > 0 and var written) return written;
            var (before, skipped, next) = (pieces.Count, 0, 0);
            var reader = new Utf8JsonReader(bytes, ended, default);
            reader.Read();
            while (reader.Read())
            {
                if (reader.TokenType == JsonTokenType.EndObject) return skipped + (int)reader.BytesConsumed;
                var field = FieldOf(ref reader, next);
                if (!reader.Read()) break;
                var from = skipped + (int)reader.TokenStartIndex;
                if (field >= 0 && _fields[field].IsTracks && TracksLength(bytes[from..], field) is > 0 and var length)
                {
                    skipped = from + length;
                    reader = new Utf8JsonReader(bytes[skipped..], ended, AfterTracks);
                }
                else if (!reader.TrySkip())
                {
                    break;
                }

                if (field < 0) continue;
                next = field + 1;
                pieces.Add(new(field, offset + from, offset + skipped + (int)reader.BytesConsumed));
            }

            CollectionsMarshal.SetCount(pieces, before);
            return 0;
        }

        /// <summary>
        /// The same for an entry as a save writes it, which is every one of a file nobody changed by hand: the fields in their order
        /// and nothing between them. The quotes and brackets alone tell where a value ends, so no character is looked at one by one;
        /// whether it is a right value says <see cref="Read"/>, which reads each.
        /// </summary>
        /// <returns>0 when it is written in another way, or not all there: the JSON reader decides then.</returns>
        internal int FindAsWritten(ReadOnlySpan<byte> bytes, int offset, List<Piece> pieces)
        {
            var before = pieces.Count;
            if (bytes[0] == (byte)'{')
            {
                for (int at = 1, field = 0; field < _fields.Length; field++)
                {
                    // Most fields of an entry are not there: the first letter tells nearly all of them apart.
                    var begin = _fields[field].Begin;
                    if (at + begin.Length >= bytes.Length) break;
                    if (bytes[at + 1] != begin[1] || !bytes[at..].StartsWith(begin)) continue;
                    at += begin.Length;
                    var length = _fields[field].IsTracks ? TracksLength(bytes[at..], field) : ValueLength(bytes[at..]);
                    if (length == 0 || at + length >= bytes.Length || _fields[field].Set == null) break;
                    pieces.Add(new(field, offset + at, offset + at + length));
                    at += length;
                    if (bytes[at] == (byte)'}') return at + 1;
                    if (bytes[at++] != (byte)',') break;
                }
            }

            CollectionsMarshal.SetCount(pieces, before);
            return 0;
        }

        private static readonly SearchValues<byte> Structure = SearchValues.Create("\"[]{}"u8);

        /// <summary>How long the value at the start of these bytes is, or 0 when its end is not there.</summary>
        private static int ValueLength(ReadOnlySpan<byte> bytes)
        {
            if (bytes.IsEmpty || !Structure.Contains(bytes[0])) return Math.Max(bytes.IndexOfAny((byte)',', (byte)'}'), 0);
            for (int at = 0, depth = 0, step; (step = bytes[at..].IndexOfAny(Structure)) >= 0;)
            {
                at += step + 1;
                if (bytes[at - 1] is (byte)'[' or (byte)'{') depth++;
                else if (bytes[at - 1] is (byte)']' or (byte)'}') depth--;
                else if ((step = TextLength(bytes[at..])) > 0) at += step;
                else break;
                if (depth <= 0) return at;
            }

            return 0;
        }

        // Up to and with the closing quote; 0 when it is not there.
        private static int TextLength(ReadOnlySpan<byte> bytes)
        {
            for (int at = 0, step; at < bytes.Length && (step = bytes[at..].IndexOfAny((byte)'"', (byte)'\\')) >= 0; at++)
            {
                at += step + 1;
                if (bytes[at - 1] == (byte)'"') return at;
            }

            return 0;
        }

        /// <summary>
        /// Three quarters of a snapshot are tracks, which a load only puts aside: their end is searched for instead of looking
        /// at every character. It is the first brace with a field of the entry behind it: JSON has no bare quote inside a text,
        /// so <c>},"Name":</c> is an object that is a property's value, and one more property. The tracks have no such object in
        /// them, only lists of objects; a brace inside a text, as in the usual <c>Film {tmdb-603}.mkv</c>, is none. What a drive
        /// leaves of a file when the power goes out, such as a block of zeros, is no text at all and makes the snapshot a damaged
        /// one, as anywhere else in it.
        /// </summary>
        /// <returns>0 when it is not found like this: then the tracks are read, as anything written by hand is.</returns>
        private int TracksLength(ReadOnlySpan<byte> bytes, int field)
        {
            var length = bytes.IndexOf("},\""u8) + 1;
            if (length == 0 || bytes[0] != (byte)'{' || bytes[..length].IndexOfAnyInRange((byte)0, (byte)0x1F) >= 0) return 0;
            for (int at = 0, step; (step = bytes[(at + 1)..length].IndexOf((byte)'{')) >= 0;)
            {
                at += step + 1;
                if (bytes[at - 1] is (byte)'[' or (byte)',') continue;
                // Blanks may stand around the colon in a file written by hand; other white space is ruled out above.
                var before = bytes[..at].TrimEnd((byte)' ');
                if (before[^1] == (byte)':' && before[..^1].TrimEnd((byte)' ')[^1] == (byte)'"') return 0;
            }

            foreach (var later in _fields.AsSpan(field + 1))
            {
                if (bytes[(length + 2)..].StartsWith(later.Name) && bytes[(length + 2 + later.Name.Length)..].StartsWith("\":"u8)) return length;
            }

            return 0;
        }

        // The fields are written in their order, so the next one is nearly always close behind the last.
        private int FieldOf(ref Utf8JsonReader reader, int next)
        {
            for (var tried = 0; tried < _fields.Length; tried++, next++)
            {
                if (next >= _fields.Length) next = 0;
                if (reader.ValueTextEquals(_fields[next].Name)) return _fields[next].Set == null ? -1 : next;
            }

            return -1;
        }

        /// <summary>The entry with these values. Its tracks stay text, at their place in <paramref name="bytes"/>.</summary>
        public TagCacheEntry Read(byte[] bytes, ReadOnlySpan<Piece> pieces)
        {
            var entry = new TagCacheEntry();
            foreach (var (index, from, to) in pieces)
            {
                var field = _fields[index];
                field.Set!(entry, Value(field.Type, bytes.AsSpan(from..to), from));
            }

            return entry;
        }

        private object? Value(Type type, ReadOnlySpan<byte> text, int from)
        {
            if (type == typeof(SavedStreamData)) return text.SequenceEqual("null"u8) ? null : SavedStreamData.Unread(from, text.Length);
            // Dates: hardly two the same.
            if ((type == typeof(long) || type == typeof(long?)) && Utf8Parser.TryParse(text, out long number, out var used) && used == text.Length) return number;
            var hash = string.GetHashCode(MemoryMarshal.Cast<byte, char>(text)) ^ (text[^1] * Together);
            var places = _known.AsSpan(hash & (_known.Length - Together), Together);
            foreach (ref var place in places)
            {
                if (place.Hash == hash && place.Known is { } known && known.Type == type && text.SequenceEqual(known.Text)) return known.Value;
            }

            var value = JsonSerializer.Deserialize(text, _options.GetTypeInfo(type));
            // Two threads at the same places may forget one more text or keep one twice: it is read again then, never mixed up.
            places[..^1].CopyTo(places[1..]);
            places[0] = (hash, new(type, text.ToArray(), value));
            return value;
        }
    }
}
