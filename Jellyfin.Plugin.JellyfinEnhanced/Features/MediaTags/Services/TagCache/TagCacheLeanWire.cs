using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The lean wire form of tag-cache entries (GET tag-cache with <c>lean=true</c>, which the web client asks
    /// for): the same entries without the stream facts no web reader uses. Subtitle streams are left out of
    /// <see cref="TagStreamData.Streams"/> (the subtitle chips read <see cref="TagCacheEntry.SubtitleLanguages"/>
    /// and <see cref="TagCacheEntry.SdhSubtitleLanguages"/>; an array that held only subtitles stays <c>[]</c>),
    /// and inside a stream <see cref="TagMediaStream.IsHearingImpaired"/> is left out,
    /// <see cref="TagMediaStream.IsInterlaced"/> is written only when true (js/tags/qualitytags.js tests it with
    /// <c>=== true</c>), <see cref="TagMediaStream.Language"/> only on audio and
    /// <see cref="TagMediaStream.CodecTag"/> only on video. Everything else, <see cref="TagCacheEntry.LastUpdated"/>
    /// included, is written as in the default form. Only serialization changes: memory, the disk snapshot,
    /// tag-data and native poster tags keep every field. A web reader that starts reading one of the omitted
    /// facts from a cache entry must stop omitting it here (the tag entries a page asks for by id
    /// come in this form too; features-tag-cache-lean-wire.test.mjs draws both).
    /// </summary>
    public static class TagCacheLeanWire
    {
        /// <summary>
        /// Options that write the lean form: a copy of <paramref name="full"/> (the tag-cache response options)
        /// whose resolver also applies the lean projection. Write-only.
        /// </summary>
        /// <param name="full">The options of the default form.</param>
        /// <returns>The lean options.</returns>
        public static JsonSerializerOptions Options(JsonSerializerOptions full)
        {
            ArgumentNullException.ThrowIfNull(full);
            return new JsonSerializerOptions(full)
            {
                TypeInfoResolver = JsonTypeInfoResolver.WithAddedModifier(
                    full.TypeInfoResolver ?? new DefaultJsonTypeInfoResolver(),
                    Modify),
            };
        }

        private static void Modify(JsonTypeInfo typeInfo)
        {
            if (typeInfo.Type == typeof(TagStreamData))
            {
                foreach (var property in typeInfo.Properties)
                {
                    if (ClrName(property) == nameof(TagStreamData.Streams))
                    {
                        property.CustomConverter = StreamListConverter.Instance;
                    }
                }

                return;
            }

            if (typeInfo.Type != typeof(TagMediaStream)) return;
            foreach (var property in typeInfo.Properties)
            {
                // A ShouldSerialize of our own replaces the options' null handling for the property, so
                // every predicate leaves a null out itself, as the default form does.
                switch (ClrName(property))
                {
                    case nameof(TagMediaStream.IsHearingImpaired):
                        property.ShouldSerialize = static (_, _) => false;
                        break;
                    case nameof(TagMediaStream.IsInterlaced):
                        property.ShouldSerialize = static (_, value) => value is true;
                        break;
                    case nameof(TagMediaStream.Language):
                        property.ShouldSerialize = static (stream, value) => value != null && ((TagMediaStream)stream).Type == "Audio";
                        break;
                    case nameof(TagMediaStream.CodecTag):
                        property.ShouldSerialize = static (stream, value) => value != null && ((TagMediaStream)stream).Type == "Video";
                        break;
                }
            }
        }

        // By CLR name: the JSON name follows the host's naming policy.
        private static string? ClrName(JsonPropertyInfo property) =>
            (property.AttributeProvider as System.Reflection.PropertyInfo)?.Name;

        /// <summary>Writes a stream list without its subtitle streams, each other stream with the lean options.</summary>
        private sealed class StreamListConverter : JsonConverter<List<TagMediaStream>>
        {
            public static readonly StreamListConverter Instance = new();

            public override List<TagMediaStream> Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
                throw new NotSupportedException("The lean tag-cache form is write-only.");

            public override void Write(Utf8JsonWriter writer, List<TagMediaStream> value, JsonSerializerOptions options)
            {
                var info = (JsonTypeInfo<TagMediaStream>)options.GetTypeInfo(typeof(TagMediaStream));
                writer.WriteStartArray();
                foreach (var stream in value)
                {
                    if (stream == null)
                    {
                        writer.WriteNullValue();
                        continue;
                    }

                    if (stream.Type == "Subtitle") continue;
                    JsonSerializer.Serialize(writer, stream, info);
                }

                writer.WriteEndArray();
            }
        }
    }
}
