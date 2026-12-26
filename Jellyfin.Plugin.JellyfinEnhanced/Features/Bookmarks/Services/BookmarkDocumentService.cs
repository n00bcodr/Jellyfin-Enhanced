using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks.Services;

public sealed class BookmarkDocumentService(UserConfigurationManager store)
{
    private const string FileName = "bookmark.json";

    /// <summary>The most characters one bookmark may have as JSON; an ordinary one has about 400.</summary>
    internal const int MaxRecordChars = 256 * 1024;

    public BookmarkDocumentResponse Read(string userId)
    {
        var snapshot = store.ReadUserConfigurationDocument(userId, FileName);
        var document = Document(snapshot);
        return new() { Revision = snapshot.Revision, Document = document.ToString(Newtonsoft.Json.Formatting.None) };
    }
    public bool TryMutate(string userId, BookmarkMutationRequest request, out BookmarkSaveReceipt? receipt)
    {
        if (request.Operations == null || request.Operations.Count == 0 || request.Operations.Count > 10000)
            throw new ArgumentException("A bounded, nonempty operation batch is required.");
        var success = store.TryUpdateUserConfigurationDocument(userId, FileName, request.Revision, snapshot =>
        {
            var document = Document(snapshot);
            var records = Records(document);
            // A short request can copy one bookmark many times, so what a batch adds is counted while it runs.
            long added = 0;
            foreach (var operation in request.Operations)
            {
                added += Apply(records, operation);
                if (added > store.DocumentLimit) throw new UserDocumentTooLargeException(FileName);
            }

            return document;
        }, out var saved);
        receipt = success ? new() { Revision = saved.Revision } : null;
        return success;
    }
    private static JProperty? Property(JObject value, string name)
    {
        var matches = value.Properties().Where(p => string.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase)).ToArray();
        if (matches.Length > 1) throw new InvalidDataException("Ambiguous bookmark field casing.");
        return matches.SingleOrDefault();
    }
    private static JObject Document(Infrastructure.Persistence.UserConfigurationDocument snapshot)
    {
        var raw = snapshot.Document;
        var document = raw == null ? new JObject { ["bookmarks"] = new JObject() } : raw as JObject
            ?? throw new InvalidDataException("Bookmark document must be an object.");
        // As up to 12.19: no list or null is an empty one, and repeated lists combine in file order.
        var lists = Lists(document);
        if (lists.Length == 0) document["bookmarks"] = new JObject();
        else if (snapshot.Exists) MergeStoredLists(lists, snapshot);

        foreach (var bookmark in Records(document).Properties())
            if (bookmark.Value is JObject record) ReadAsTyped(record);
        return document;
    }
    private static void MergeStoredLists(JProperty[] lists, Infrastructure.Persistence.UserConfigurationDocument snapshot)
    {
        // Only a second casing (lists.Length > 1) or a repeated exact root key can hold more than one "bookmarks" list.
        using var parsed = lists.Length > 1 || snapshot.HasRepeatedRootProperty
            ? System.Text.Json.JsonDocument.Parse(snapshot.Text, new System.Text.Json.JsonDocumentOptions
            {
                AllowTrailingCommas = true,
                CommentHandling = System.Text.Json.JsonCommentHandling.Skip,
            })
            : null;
        var rawLists = parsed?.RootElement.EnumerateObject()
            .Where(p => string.Equals(p.Name, "bookmarks", StringComparison.OrdinalIgnoreCase))
            .ToArray();
        if (rawLists is not { Length: > 1 })
        {
            if (lists[0].Value.Type == JTokenType.Null) lists[0].Value = new JObject();
            if (lists[0].Value is not JObject) throw new InvalidDataException("Bookmarks must be an object.");
            return;
        }

        var merged = new JObject();
        foreach (var list in rawLists)
        {
            if (list.Value.ValueKind == System.Text.Json.JsonValueKind.Null) continue;
            if (list.Value.ValueKind != System.Text.Json.JsonValueKind.Object)
                throw new InvalidDataException("Bookmarks must be an object.");
            foreach (var bookmark in list.Value.EnumerateObject())
                merged[bookmark.Name] = UserConfigurationManager.LosslessToken(bookmark.Value, stored: true, inside: true);
        }

        lists[0].Value = merged;
        foreach (var extra in lists[1..]) extra.Remove();
    }
    private static JProperty[] Lists(JObject document)
        => document.Properties().Where(p => string.Equals(p.Name, "bookmarks", StringComparison.OrdinalIgnoreCase)).ToArray();
    private static JObject Records(JObject document) => (JObject)Lists(document)[0].Value;
    private static readonly Dictionary<string, Type> Fields = typeof(BookmarkItem).GetProperties().ToDictionary(p => p.Name, p => p.PropertyType, StringComparer.OrdinalIgnoreCase);
    private static bool Fits(Type field, JTokenType value) => value switch
    {
        JTokenType.Null => field != typeof(double),
        JTokenType.String => field == typeof(string),
        JTokenType.Integer or JTokenType.Float or JTokenType.Raw => field != typeof(string),
        _ => false,
    };
    /// <summary>
    /// The page gets the document as it is stored, and leaves out a bookmark whose time is no number. Up to 12.19 it got the
    /// typed one, so a value of another kind (a time as text) is what that reader makes of it, and a field there in two
    /// casings is one. A bookmark which that reader cannot read stays as it is.
    /// </summary>
    private static void ReadAsTyped(JObject record)
    {
        var odd = record.Properties().Where(field => Fields.ContainsKey(field.Name)).GroupBy(field => field.Name, StringComparer.OrdinalIgnoreCase)
            .Select(same => same.ToArray()).Where(same => same.Length > 1 || !Fits(Fields[same[0].Name], same[0].Value.Type)).ToArray();
        if (odd.Length == 0) return;
        BookmarkItem? typed;
        try { typed = UserConfigurationManager.ParseStored<BookmarkItem>(record.ToString()); }
        catch (Newtonsoft.Json.JsonException) { return; }
        if (typed == null || !double.IsFinite(typed.Timestamp)) return;
        var read = JObject.FromObject(typed);
        foreach (var same in odd)
        {
            same[0].Value = read.GetValue(same[0].Name, StringComparison.OrdinalIgnoreCase)!;
            foreach (var other in same[1..]) other.Remove();
        }
    }
    private static void Set(JObject record, string name, JToken value)
    {
        var property = Property(record, name);
        if (property == null) record[name] = value; else property.Value = value;
    }
    private static JToken? Get(JObject record, string name) => Property(record, name)?.Value;
    private static JObject Existing(JObject records, string? id, string? expectedItemId)
    {
        if (string.IsNullOrWhiteSpace(id) || records[id] is not JObject record) throw new ArgumentException("This bookmark is not there any more.");
        if (expectedItemId != null && (string?)Get(record, "itemId") != expectedItemId)
            throw new ArgumentException("This bookmark belongs to another item now.");
        return record;
    }
    /// <summary>Applies one operation and returns how many characters it wrote.</summary>
    private static int Apply(JObject records, BookmarkOperation op)
    {
        if (op == null) throw new ArgumentException("Invalid operation.");
        if (op.Kind == "delete-all") { records.RemoveAll(); return 0; }
        JObject record;
        if (op.Kind is "create" or "copy" or "replace")
        {
            if (string.IsNullOrWhiteSpace(op.Id) || records.Property(op.Id) != null) throw new ArgumentException("New bookmark ID must be unique.");
            record = op.Kind == "create" ? new JObject() : (JObject)Existing(records, op.SourceId, op.ExpectedItemId).DeepClone();
            if (op.Kind != "create")
            {
                Set(record, "syncedFrom", Get(record, "itemId")?.DeepClone() ?? JValue.CreateNull());
                Offset(record, op.Offset ?? 0);
            }
            Patch(record, op.Fields);
            if (Get(record, "createdAt") == null) Set(record, "createdAt", DateTimeOffset.UtcNow.ToString("O"));
            if (op.Kind == "replace") records.Remove(op.SourceId!);
            records[op.Id!] = record;
        }
        else
        {
            record = Existing(records, op.Id, op.ExpectedItemId);
            switch (op.Kind)
            {
                case "delete": records.Remove(op.Id!); return 0;
                case "edit": Patch(record, op.Fields); break;
                case "backfill":
                    if (Get(record, "episodeNumber") is { Type: not JTokenType.Null }) return 0;
                    Patch(record, op.Fields); return Measure(record);
                case "offset": Offset(record, op.Offset ?? throw new ArgumentException("Offset required.")); Set(record, "syncedFrom", ""); break;
                default: throw new ArgumentException("Unknown bookmark operation.");
            }
        }
        Set(record, "updatedAt", DateTimeOffset.UtcNow.ToString("O"));
        return Measure(record);
    }
    private static int Measure(JObject record)
    {
        var length = record.ToString(Newtonsoft.Json.Formatting.None).Length;
        return length <= MaxRecordChars ? length : throw new ArgumentException("This bookmark is too large.");
    }
    private static void Offset(JObject record, double offset)
    {
        // Jellyfin runs a request in the language of the browser, where 61.5 may be "61,5": no number to the line below.
        var value = (Get(record, "timestamp") as JValue)?.ToString(System.Globalization.CultureInfo.InvariantCulture);
        if (value == null || !double.TryParse(value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var timestamp)
            || !double.IsFinite(timestamp + offset)) throw new ArgumentException("Invalid bookmark timestamp or offset.");
        Set(record, "timestamp", Math.Max(0, timestamp + offset));
    }
    private static void Patch(JObject record, System.Text.Json.JsonElement? fields)
    {
        if (fields == null) return;
        if (fields.Value.ValueKind != System.Text.Json.JsonValueKind.Object) throw new ArgumentException("Fields must be an object.");
        foreach (var field in fields.Value.EnumerateObject())
        {
            if (field.Name is "id" or "exactMatch") throw new ArgumentException("Record identity is not a field.");
            if (string.Equals(field.Name, "timestamp", StringComparison.OrdinalIgnoreCase)
                && (field.Value.ValueKind != System.Text.Json.JsonValueKind.Number || !field.Value.TryGetDouble(out var timestamp) || !double.IsFinite(timestamp) || timestamp < 0)) throw new ArgumentException("Invalid bookmark timestamp.");
            // Preserve JSON kinds: date-shaped text is text, and extension numbers remain exact.
            Set(record, field.Name, UserConfigurationManager.LosslessToken(field.Value));
        }
    }
}
