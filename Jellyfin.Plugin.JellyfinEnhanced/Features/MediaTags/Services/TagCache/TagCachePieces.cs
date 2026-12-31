using System;
using System.Buffers;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text.Json;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Serialized JSON in arrays of 64 KB, written once and then only read. The tags of a large library are 150 to 250 MB:
    /// as one array .NET keeps that beside its ordinary heap, where it is given back late and leaves holes, and a buffer that
    /// grows to it leaves arrays of 128 and 256 MB in the shared pool. Small arrays are freed like any other object.
    /// </summary>
    public sealed class TagCachePieces : IBufferWriter<byte>
    {
        /// <summary>The size of one array, below the 85,000 bytes from which .NET keeps an array apart.</summary>
        public const int PieceSize = 64 * 1024;

        private readonly List<ReadOnlyMemory<byte>> _full = [];
        private byte[] _piece = [];
        private int _used;

        /// <summary>Gets the number of bytes written.</summary>
        public long Length { get; private set; }

        /// <summary>What <c>JsonSerializer.SerializeToUtf8Bytes(value, options)</c> gives, in pieces.</summary>
        /// <typeparam name="T">The type to serialize as.</typeparam>
        /// <param name="value">What to serialize.</param>
        /// <param name="options">The options of the answer.</param>
        /// <returns>The serialized value.</returns>
        public static TagCachePieces Of<T>(T value, JsonSerializerOptions options)
        {
            var pieces = new TagCachePieces();
            using (var writer = new Utf8JsonWriter(pieces, WriterOptions(options))) JsonSerializer.Serialize(writer, value, options);
            return pieces;
        }

        /// <summary>The writer the serializer itself would use for these options.</summary>
        /// <param name="options">The options of the answer.</param>
        /// <returns>The options of the writer.</returns>
        public static JsonWriterOptions WriterOptions(JsonSerializerOptions options) => new()
        {
            Encoder = options.Encoder,
            Indented = options.WriteIndented,
            IndentCharacter = options.IndentCharacter,
            IndentSize = options.IndentSize,
            NewLine = options.NewLine,
            SkipValidation = true,
        };

        /// <inheritdoc />
        public void Advance(int count)
        {
            if (count < 0 || count > _piece.Length - _used) throw new ArgumentOutOfRangeException(nameof(count));
            _used += count;
            Length += count;
        }

        /// <inheritdoc />
        public Memory<byte> GetMemory(int sizeHint = 0)
        {
            if (_piece.Length - _used < Math.Max(sizeHint, 1))
            {
                if (_used > 0) _full.Add(_piece.AsMemory(0, _used));
                _piece = new byte[Math.Max(PieceSize, sizeHint)];
                _used = 0;
            }

            return _piece.AsMemory(_used);
        }

        /// <inheritdoc />
        public Span<byte> GetSpan(int sizeHint = 0) => GetMemory(sizeHint).Span;

        /// <summary>Every piece, in order.</summary>
        /// <returns>The pieces.</returns>
        public IEnumerable<ReadOnlyMemory<byte>> Pieces()
        {
            foreach (var piece in _full) yield return piece;
            if (_used > 0) yield return _piece.AsMemory(0, _used);
        }

        /// <summary>Copy of all of it (tests and diagnostics).</summary>
        /// <returns>The bytes.</returns>
        public byte[] ToArray()
        {
            var all = new byte[Length];
            var at = 0;
            foreach (var piece in Pieces())
            {
                piece.CopyTo(all.AsMemory(at));
                at += piece.Length;
            }

            return all;
        }

        internal void HashInto(IncrementalHash hash)
        {
            foreach (var piece in Pieces()) hash.AppendData(piece.Span);
        }
    }
}
