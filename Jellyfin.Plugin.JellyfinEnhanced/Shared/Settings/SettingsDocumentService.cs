using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Settings;

/// <summary>Revision and content always come from the same locked store snapshot.</summary>
public sealed class SettingsDocumentService(UserConfigurationManager store)
{
    public RevisionedSettingsResponse Read(string userId, Func<JellyfinEnhancedUserSettings> defaults, bool isAdmin)
    {
        var snapshot = store.ReadUserConfigurationDocument(userId, "settings.json");
        if (!snapshot.Exists)
            store.TryUpdateUserConfigurationDocument(userId, "settings.json", snapshot.Revision,
                _ => JObject.Parse(JsonSerializer.Serialize(defaults())), out snapshot);
        return Project(snapshot, isAdmin);
    }

    public bool TrySave(string userId, RevisionedSettingsRequest request, bool isAdmin, out RevisionedSettingsResponse? response)
    {
        var saved = store.TryUpdateUserConfigurationDocument(userId, "settings.json", request.Revision, snapshot =>
        {
            if (snapshot.Document is not JObject document) throw new InvalidDataException("Settings must be an object.");
            // Validate existing known fields before touching the document; corruption is not a reset.
            Project(snapshot, isAdmin);
            var merged = SettingsDocumentPatch.Apply(document, request.Settings);
            foreach (var field in merged.Properties().Where(p => string.Equals(p.Name, "IsAdmin", StringComparison.OrdinalIgnoreCase)).ToArray()) field.Remove();
            return merged;
        }, out var result);
        response = saved ? Project(result, isAdmin) : null;
        return saved;
    }

    private static RevisionedSettingsResponse Project(UserConfigurationDocument snapshot, bool isAdmin)
    {
        if (snapshot.Document is not JObject) throw new InvalidDataException("Settings must be an object.");
        var settings = snapshot.Read<BootstrapSettings>();
        // "NaN" is a number for the reader, and no answer can carry it: the whole page load would fail.
        if (!double.IsFinite(settings.RatingTagsMinScore)) throw new InvalidDataException("Invalid settings document.");
        settings.IsAdmin = isAdmin;
        // Expose stable repaired rule IDs before clients reorder/edit them. The raw snapshot
        // and revision remain unchanged until an explicit CAS save.
        settings.TagLookRules = TagLookValidation.NormalizeRules(settings.TagLookRules);
        return new RevisionedSettingsResponse { Revision = snapshot.Revision, Settings = settings };
    }
}
