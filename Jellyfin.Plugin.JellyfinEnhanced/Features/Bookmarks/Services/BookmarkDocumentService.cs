using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.IO;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks.Services;

public sealed class BookmarkDocumentService(UserConfigurationManager store)
{
    internal const string FileName = "bookmark.json";

    /// <summary>The most characters one bookmark may have as JSON; an ordinary one has about 400.</summary>
    internal const int MaxRecordChars = 256 * 1024;

    public BookmarkDocumentResponse Read(string userId)
    {
        var snapshot = store.ReadUserConfigurationDocument(userId, FileName);
        var document = Document(snapshot);
        return new() { Revision = snapshot.Revision, Document = document.ToString(Newtonsoft.Json.Formatting.None) };
    }
    public bool TryMutate(string userId, BookmarkMutationRequest request, [NotNullWhen(true)] out BookmarkSaveReceipt? receipt)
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

    /// <summary>
    /// Reads the bookmarks of a user, lets them be moved to other titles, and saves them if any was. A moved one names
    /// the title it came from, as after the search by hand (client/src/features/bookmarks/library-replacements.ts): the page then
    /// offers to correct its time, which stays. It is the same record, so a page that shows it can still change or remove it.
    /// </summary>
    internal void Move(string userId, Func<KeptThings<KeptBookmarks.Bookmark>.Things, bool> move)
    {
        lock (store.GetUserFileLock(userId, FileName))
        {
            if (!store.UserConfigurationExists(userId, FileName)) return;
            var stored = store.ReadUserConfigurationDocument(userId, FileName);
            var things = new KeptThings<KeptBookmarks.Bookmark>.Things();
            foreach (var one in Records(Document(stored)).Properties())
            {
                if (one.Value is JObject record && ItemOf(record) is { } item)
                    things.Add(item, $"{Text(record, "timestamp")} {Text(record, "label")}", new(one.Name, record, Text(record, "createdAt")));
            }

            if (!move(things)) return;
            store.TryUpdateUserConfigurationDocument(userId, FileName, stored.Revision, snapshot =>
            {
                var document = Document(snapshot);
                var records = Records(document);
                var changed = things.Changed.ToList();
                foreach (var (_, before, _) in changed) if (before != null) records.Remove(before.Id);
                foreach (var (item, _, now) in changed) if (now != null) Put(records, item, now);
                return document;
            }, out _);
        }
    }
    private static void Put(JObject records, Guid item, KeptBookmarks.Bookmark bookmark)
    {
        var (id, record) = (bookmark.Id, (JObject)bookmark.Record.DeepClone());
        if (ItemOf(record) != item)
        {
            Set(record, "syncedFrom", Get(record, "itemId")!.DeepClone());
            Set(record, "itemId", item.ToString("N"));
            Set(record, "updatedAt", DateTimeOffset.UtcNow.ToString("O"));
        }

        // Taken only when somebody has made another one of this name since.
        while (records.ContainsKey(id)) id = $"bm_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid().ToString("N")[..9]}";
        records[id] = record;
    }
    private static Guid? ItemOf(JObject record) => Guid.TryParse(Text(record, "itemId"), out var id) && id != Guid.Empty ? id : null;
    private static string Text(JObject record, string name) => (Get(record, name) as JValue)?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? string.Empty;
    private static JProperty? Property(JObject value, string name)
    {
        var matches = value.Properties().Where(p => string.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase)).ToArray();
        if (matches.Length > 1) throw new InvalidDataException("Ambiguous bookmark field casing.");
        return matches.SingleOrDefault();
    }
    private static JObject Document(Infrastructure.Persistence.UserConfigurationDocument snapshot)
    {
        // As up to 12.19: no list or null is an empty one, and repeated lists combine in file order. Something else in its
        // place is an empty one, too, and the store keeps the file before a save writes over it.
        snapshot.HasMisfits |= snapshot.Exists && snapshot.Document is not JObject;
        var document = snapshot.Document as JObject ?? new JObject();
        var lists = Lists(document);
        if (lists.Length == 0) document["bookmarks"] = new JObject();
        else if (snapshot.Exists) MergeStoredLists(lists, snapshot);

        foreach (var bookmark in Records(document).Properties())
            if (bookmark.Value is JObject record) snapshot.HasMisfits |= ReadAsTyped(record);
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
            snapshot.HasMisfits |= lists[0].Value.Type is not (JTokenType.Null or JTokenType.Object);
            if (lists[0].Value is not JObject) lists[0].Value = new JObject();
            return;
        }

        var merged = new JObject();
        foreach (var list in rawLists)
        {
            snapshot.HasMisfits |= list.Value.ValueKind is not (System.Text.Json.JsonValueKind.Null or System.Text.Json.JsonValueKind.Object);
            if (list.Value.ValueKind != System.Text.Json.JsonValueKind.Object) continue;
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
    /// casings is one. A field it cannot read has its default, as the other addresses answer it. Without its time a bookmark
    /// is none, so one of which that cannot be read stays as it is.
    /// </summary>
    /// <returns>Whether a field has its default because it could not be read.</returns>
    private static bool ReadAsTyped(JObject record)
    {
        var odd = record.Properties().Where(field => Fields.ContainsKey(field.Name)).GroupBy(field => field.Name, StringComparer.OrdinalIgnoreCase)
            .Select(same => same.ToArray()).Where(same => same.Length > 1 || !Fits(Fields[same[0].Name], same[0].Value.Type)).ToArray();
        if (odd.Length == 0 || odd.Any(same => IsTime(same[0].Name) && !CanBeRead(same))) return false;
        var read = JObject.FromObject(UserConfigurationManager.ParseStored<BookmarkItem>(record.ToString(), out var misfits)!);
        foreach (var same in odd)
        {
            same[0].Value = read.GetValue(same[0].Name, StringComparison.OrdinalIgnoreCase)!;
            foreach (var other in same[1..]) other.Remove();
        }
        return misfits;
    }
    private static bool IsTime(string field) => string.Equals(field, nameof(BookmarkItem.Timestamp), StringComparison.OrdinalIgnoreCase);
    private static bool CanBeRead(params JProperty[] field)
    {
        UserConfigurationManager.ParseStored<BookmarkItem>(new JObject(field.Cast<object>().ToArray()).ToString(), out var misfits);
        return !misfits;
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
            if (IsTime(field.Name)
                && (field.Value.ValueKind != System.Text.Json.JsonValueKind.Number || !field.Value.TryGetDouble(out var timestamp) || !double.IsFinite(timestamp) || timestamp < 0)) throw new ArgumentException("Invalid bookmark timestamp.");
            // Preserve JSON kinds: date-shaped text is text, and extension numbers remain exact.
            var value = UserConfigurationManager.LosslessToken(field.Value);
            // A known field has to read again: one that does not costs a copy of the whole file when something else saves it.
            if (Fields.TryGetValue(field.Name, out var known) && !(known == typeof(string) && value.Type == JTokenType.String) && !CanBeRead(new JProperty(field.Name, value)))
                throw new ArgumentException("Invalid bookmark field " + field.Name + ".");
            Set(record, field.Name, value);
        }
    }
}
