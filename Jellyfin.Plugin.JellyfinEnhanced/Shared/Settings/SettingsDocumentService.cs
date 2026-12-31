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
        UserConfigurationDocument snapshot;
        try { snapshot = store.ReadUserConfigurationDocument(userId, "settings.json"); }
        catch (InvalidDataException)
        {
            // The store has put the damaged file aside, and its owner gets settings at once. If it could not, this read fails too.
            snapshot = store.ReadUserConfigurationDocument(userId, "settings.json");
        }

        if (!snapshot.Exists)
        {
            try
            {
                store.TryUpdateUserConfigurationDocument(userId, "settings.json", snapshot.Revision,
                    _ => JObject.Parse(JsonSerializer.Serialize(defaults())), out snapshot);
            }
            catch (SettingsNotReadException)
            {
                // To look at only: their own begin with the administrator's, once those can be read again.
                var text = JsonSerializer.Serialize(defaults());
                snapshot = new UserConfigurationDocument(JObject.Parse(text), snapshot.Revision, text);
            }
        }

        return Project(snapshot, isAdmin);
    }

    public bool TrySave(string userId, RevisionedSettingsRequest request, bool isAdmin, out RevisionedSettingsResponse? response)
    {
        var saved = store.TryUpdateUserConfigurationDocument(userId, "settings.json", request.Revision, snapshot =>
        {
            if (!snapshot.Exists) throw new InvalidDataException("Settings must be there to be changed.");
            // A stored value that does not fit is replaced here. Reading it tells the store to keep the file first.
            Project(snapshot, isAdmin);
            var document = snapshot.Document as JObject ?? new JObject();
            var merged = SettingsDocumentPatch.Apply(document, request.Settings);
            foreach (var field in merged.Properties().Where(p => string.Equals(p.Name, "IsAdmin", StringComparison.OrdinalIgnoreCase)).ToArray()) field.Remove();
            return merged;
        }, out var result);
        response = saved ? Project(result, isAdmin) : null;
        return saved;
    }

    private static RevisionedSettingsResponse Project(UserConfigurationDocument snapshot, bool isAdmin)
    {
        var settings = snapshot.Read<BootstrapSettings>();
        settings.IsAdmin = isAdmin;
        // Expose stable repaired rule IDs before clients reorder/edit them. The raw snapshot
        // and revision remain unchanged until an explicit CAS save.
        settings.TagLookRules = TagLookValidation.NormalizeRules(settings.TagLookRules);
        return new RevisionedSettingsResponse { Revision = snapshot.Revision, Settings = settings };
    }
}
