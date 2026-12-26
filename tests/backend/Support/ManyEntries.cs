using System.Text;
using System.Text.Json;

namespace JE.Tests;

/// <summary>
/// A cache file with as many entries as the cache holds. The service under test reads and writes all of them; the test
/// itself needs no object for each, which cost more than the service did.
/// </summary>
internal static class ManyEntries
{
    private const string Id = "the-entry";
    private const long Time = 1234567890123;

    /// <summary>
    /// <paramref name="document"/> gives the file's contents with one entry, under the given id and with the given time in
    /// it; the file gets a copy of that entry for each of <paramref name="entries"/>.
    /// </summary>
    internal static void Write(string path, Func<string, long, object> document, IEnumerable<(string Id, DateTimeOffset Time)> entries)
    {
        var json = JsonSerializer.Serialize(document(Id, Time));
        using var parsed = JsonDocument.Parse(json);
        var body = parsed.RootElement.GetProperty("Items").GetProperty(Id).GetRawText();
        var around = json.Split($"\"{Id}\":{body}");
        var entry = body.Split(Time.ToString());
        Assert.Equal((2, 2), (around.Length, entry.Length));
        var text = new StringBuilder(around[0]);
        foreach (var (id, time) in entries)
            text.Append(text.Length == around[0].Length ? "\"" : ",\"").Append(id).Append("\":").Append(entry[0]).Append(time.ToUnixTimeMilliseconds()).Append(entry[1]);
        File.WriteAllText(path, text.Append(around[1]).ToString());
    }

    /// <summary>The ids in the file's Items.</summary>
    internal static HashSet<string> Ids(string path)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        var reader = new Utf8JsonReader(File.ReadAllBytes(path));
        while (reader.Read())
        {
            if (reader.TokenType != JsonTokenType.PropertyName || reader.CurrentDepth != 1) continue;
            var items = reader.ValueTextEquals("Items");
            reader.Read();
            if (!items) { reader.Skip(); continue; }
            while (reader.Read() && reader.TokenType == JsonTokenType.PropertyName)
            {
                Assert.True(ids.Add(reader.GetString()!));
                reader.Read();
                reader.Skip();
            }
        }
        return ids;
    }
}
