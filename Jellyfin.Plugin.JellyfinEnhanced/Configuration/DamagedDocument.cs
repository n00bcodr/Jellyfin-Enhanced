using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Configuration
{
    /// <summary>
    /// What can still be read of a stored document that is refused whole. Of a text that breaks off or has a fault in it that
    /// is all up to there; of a value that does not fit its field, all the rest.
    /// </summary>
    internal sealed class DamagedDocument
    {
        private readonly JObject _document;

        private DamagedDocument(JObject document, bool isWhole) => (_document, IsWhole) = (document, isWhole);

        /// <summary>Gets a value indicating whether the text is all there, and only values in it do not fit.</summary>
        internal bool IsWhole { get; }

        internal static DamagedDocument Read(string text)
        {
            if (WhatFitsReader.Parse(text) is JObject whole) return new(whole, isWhole: true);
            var readable = UpToTheFault(text, out var closed);
            return WhatFitsReader.Parse(readable) is JObject some ? new(some, closed) : new([], isWhole: false);
        }

        /// <summary>Takes over the entries of one of the document's lists. Every key counts, also where nothing of its entry can be read.</summary>
        /// <typeparam name="T">What an entry is.</typeparam>
        /// <param name="list">The list's name.</param>
        /// <param name="entries">Where they go.</param>
        /// <returns>Whether these are all it had.</returns>
        internal bool Fill<T>(string list, IDictionary<string, T> entries) where T : new()
        {
            // "$ref" and its like are instructions to the reader of the file, which refuses it for them: under that name the list
            // could not be started anew either.
            foreach (var entry in Named(list).OfType<JObject>().SelectMany(map => map.Properties())) entries[entry.Name.TrimStart('$')] = Fitting<T>(entry.Value);
            return IsWhole && Named(list).Any() && Named(list).All(stored => stored is JObject);
        }

        /// <summary>A part of the document that is no list, with the default for each field that cannot be read.</summary>
        /// <typeparam name="T">What the part is.</typeparam>
        /// <param name="name">The part's name.</param>
        /// <returns>The part.</returns>
        internal T Part<T>(string name) where T : new() => Fitting<T>(Named(name).LastOrDefault());

        /// <summary>What stands in the file for one field of a part, whether it fits or not; where the part itself is none, that.</summary>
        /// <param name="part">The part's name.</param>
        /// <param name="field">The field's name.</param>
        /// <returns>What stands there; null for nothing.</returns>
        internal JToken? Stated(string part, string field)
        {
            var stored = Named(part).LastOrDefault();
            return stored is JObject fields ? fields.GetValue(field, StringComparison.OrdinalIgnoreCase) : stored;
        }

        private IEnumerable<JToken> Named(string name)
            => _document.Properties().Where(property => property.Name.Equals(name, StringComparison.OrdinalIgnoreCase)).Select(property => property.Value);

        private static T Fitting<T>(JToken? stored) where T : new()
            => (stored is JObject ? UserConfigurationManager.ParseStoredSettings<T>(stored.ToString(Formatting.None)) : default) ?? new T();

        private static string UpToTheFault(string text, out bool closed)
        {
            closed = false;
            var readable = new StringWriter(CultureInfo.InvariantCulture);
            using var reader = new JsonTextReader(new StringReader(text)) { DateParseHandling = DateParseHandling.None };
            // Closing the writer closes what is still open.
            using (var writer = new JsonTextWriter(readable) { StringEscapeHandling = StringEscapeHandling.EscapeNonAscii })
            {
                try
                {
                    while (!closed && reader.Read())
                    {
                        if (reader.TokenType != JsonToken.Comment) writer.WriteToken(reader, writeChildren: false);
                        closed = reader is { TokenType: JsonToken.EndObject, Depth: 0 };
                    }
                }
                catch (JsonException)
                {
                    // The fault: what stands behind it can belong anywhere.
                }
            }

            return readable.ToString();
        }
    }
}
