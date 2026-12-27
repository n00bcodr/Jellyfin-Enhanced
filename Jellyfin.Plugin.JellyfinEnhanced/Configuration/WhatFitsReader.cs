using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json.Serialization;

namespace Jellyfin.Plugin.JellyfinEnhanced.Configuration
{
    /// <summary>The reader behind <see cref="KeepsWhatFitsAttribute"/>.</summary>
    internal static class WhatFitsReader
    {
        /// <summary>Reads a stored text into its type; what does not fit is looked for only when it does not read whole.</summary>
        /// <typeparam name="T">The document's type, or that of a part of it.</typeparam>
        /// <param name="json">The text.</param>
        /// <param name="settings">How it is read.</param>
        /// <param name="misfits">Whether something was left out.</param>
        /// <returns>The document; null for a literal null.</returns>
        /// <exception cref="JsonException">The text is no whole JSON.</exception>
        internal static T? Read<T>(string json, JsonSerializerSettings settings, out bool misfits)
        {
            misfits = false;
            try
            {
                return JsonConvert.DeserializeObject<T>(json, settings);
            }
            catch (JsonException)
            {
                var stored = Parse(json);
                if (stored == null) throw;
                misfits = true;
                return JsonConvert.DeserializeObject<T>(Text(WhatFits(stored, typeof(T), settings) ?? new JObject()), settings);
            }
        }

        /// <summary>A stored text as it stands there, or null when it is no whole JSON.</summary>
        internal static JToken? Parse(string json)
        {
            try
            {
                using var whole = Open(ref json, out _);
                return UserConfigurationManager.LosslessToken(whole.RootElement, stored: true);
            }
            catch (Exception ex) when (ex is System.Text.Json.JsonException or JsonException or InvalidOperationException)
            {
                return null;
            }
        }

        /// <summary>
        /// Opens a stored text with what an editor leaves behind in it: notes, and a comma after the last entry. This reader
        /// refuses a few texts more that <see cref="UserConfigurationManager.ParseStored{T}(string)"/> reads, such as a title
        /// with a real tab or line break in it. Those are written anew first, so that no file reads at one address and not at another.
        /// </summary>
        /// <param name="text">The text; the one written anew, where it had to be.</param>
        /// <param name="anew">Whether it had to be.</param>
        /// <returns>The document.</returns>
        internal static System.Text.Json.JsonDocument Open(ref string text, out bool anew)
        {
            var options = new System.Text.Json.JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = System.Text.Json.JsonCommentHandling.Skip };
            anew = false;
            try
            {
                return System.Text.Json.JsonDocument.Parse(text, options);
            }
            catch (System.Text.Json.JsonException)
            {
                text = Anew(text);
                anew = true;
                return System.Text.Json.JsonDocument.Parse(text, options);
            }
        }

        // Throws where the text is not whole, or has a number in it that is too large for a decimal: it would be a word afterwards.
        private static string Anew(string text)
        {
            using var reader = new JsonTextReader(new System.IO.StringReader(text)) { DateParseHandling = DateParseHandling.None, FloatParseHandling = FloatParseHandling.Decimal };
            var written = new System.IO.StringWriter(CultureInfo.InvariantCulture);
            using (var writer = new JsonTextWriter(written))
            {
                reader.Read();
                writer.WriteToken(reader);
                // The writer closes by itself what a text that breaks off has left open.
                if (reader.Depth > 0) throw new JsonReaderException("The text breaks off.");
                // Only a note may stand behind it.
                while (reader.Read()) { }
            }

            return written.ToString();
        }

        // The value without the parts that do not fit, or null when nothing of it does.
        private static JToken? WhatFits(JToken value, Type type, JsonSerializerSettings settings)
        {
            switch (value, settings.ContractResolver!.ResolveContract(type))
            {
                case (JObject entries, JsonDictionaryContract contract):
                    foreach (var entry in entries.Properties().ToArray())
                        if (WhatFits(entry.Value, contract.DictionaryValueType!, settings) == null) entry.Remove();
                    return entries;
                case (JArray list, JsonArrayContract contract):
                    foreach (var item in list.ToArray())
                        if (WhatFits(item, contract.CollectionItemType!, settings) == null) item.Remove();
                    return list;
                case (JObject record, JsonObjectContract contract):
                    var known = record.Properties().Select(field => (Stored: field, Known: contract.Properties.GetClosestMatchProperty(field.Name))).Where(field => field.Known != null).ToArray();
                    foreach (var field in known)
                        if (CannotFit(field.Stored.Value, field.Known!.PropertyType!)) field.Stored.Remove();
                    if (Fits(record, type, settings)) return record;
                    foreach (var field in known.Where(field => field.Stored.Parent != null))
                    {
                        // A list or a record is looked through. The rest is asked as a field of its owner, which has its own way to read some.
                        var fits = field.Stored.Value is JContainer && field.Known!.Converter == null
                            ? WhatFits(field.Stored.Value, field.Known.PropertyType!, settings) != null
                            : Fits(new JObject { [field.Stored.Name] = field.Stored.Value }, type, settings);
                        if (!fits) field.Stored.Remove();
                    }

                    break;
            }

            return Fits(value, type, settings) ? value : null;
        }

        // The usual cases, told without an exception: a person can store thousands of them, and every page load reads the file.
        private static bool CannotFit(JToken value, Type type)
        {
            type = Nullable.GetUnderlyingType(type) ?? type;
            if (!type.IsPrimitive && type != typeof(string)) return false;
            if (value is JContainer) return true;
            return type != typeof(string) && value.Type == JTokenType.String && (string?)value is { Length: > 0 } text
                && !(type == typeof(bool) ? bool.TryParse(text, out _) : double.TryParse(text, NumberStyles.Any, CultureInfo.InvariantCulture, out _));
        }

        private static bool Fits(JToken value, Type type, JsonSerializerSettings settings)
        {
            try
            {
                JsonConvert.DeserializeObject(Text(value), type, settings);
                return true;
            }
            catch (JsonException)
            {
                return false;
            }
        }

        private static string Text(JToken value) => value.ToString(Formatting.None);
    }
}
