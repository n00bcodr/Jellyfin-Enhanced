using System.IO;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;

/// <summary>A detached raw JSON document and a revision derived from its exact stored bytes.</summary>
public sealed class UserConfigurationDocument
{
    /// <summary>Token for an absent file; distinct from every existing content hash.</summary>
    public const string MissingRevision = "missing";

    private readonly string _text;

    /// <param name="document">The parsed document.</param>
    /// <param name="revision">Its revision.</param>
    /// <param name="text">The text it was parsed from.</param>
    /// <param name="hasRepeatedRootProperty">Whether any top-level property name appeared more than once with the same spelling.</param>
    internal UserConfigurationDocument(JToken? document, string revision, string text, bool hasRepeatedRootProperty = false)
    {
        Document = document;
        Revision = revision;
        _text = text;
        HasRepeatedRootProperty = hasRepeatedRootProperty;
    }

    /// <summary>The full document, including unknown fields; null only when the file is absent.</summary>
    public JToken? Document { get; }
    public string Revision { get; }
    public bool Exists => Document != null;
    internal string Text => _text;
    internal bool HasRepeatedRootProperty { get; }

    /// <summary>The document as its type (<see cref="UserConfigurationManager.ParseStored"/>). Read from the text: there two equal fields are still two.</summary>
    /// <exception cref="InvalidDataException">A value that does not fit its field.</exception>
    internal T Read<T>() where T : class
    {
        try { return UserConfigurationManager.ParseStored<T>(_text) ?? throw new InvalidDataException("User configuration document is empty."); }
        catch (Newtonsoft.Json.JsonException ex) { throw new InvalidDataException("User configuration document has an invalid value.", ex); }
    }

    internal static UserConfigurationDocument Missing() => new(null, MissingRevision, string.Empty);
}
