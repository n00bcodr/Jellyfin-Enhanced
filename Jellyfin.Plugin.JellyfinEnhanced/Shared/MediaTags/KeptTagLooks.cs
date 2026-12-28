using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Newtonsoft.Json;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

/// <summary>
/// The look a user or the administrator fixed for the tags of one title, which goes with it when its file is replaced: every new
/// copy has it, as each shows a poster of its own.
/// </summary>
internal abstract class KeptTagLooks(string name, bool isEverybodys, int most)
    : KeptThings<TagLayoutLock>(name, isEverybodys, onEveryCopy: true, (_, _) => TitleIs.Open, most)
{
    protected override string? MadeAt(TagLayoutLock thing)
        => thing.LockedAt > 0 && thing.LockedAt <= DateTimeOffset.MaxValue.ToUnixTimeMilliseconds() ? DateTimeOffset.FromUnixTimeMilliseconds(thing.LockedAt).ToString("O", CultureInfo.InvariantCulture) : null;

    protected override bool IsSame(TagLayoutLock now, TagLayoutLock then) => JsonConvert.SerializeObject(For(Guid.Empty, now)) == JsonConvert.SerializeObject(For(Guid.Empty, then));

    // Of two that went, the look that was fixed last.
    protected override TagLayoutLock Join(TagLayoutLock there, TagLayoutLock coming, bool isOwn) => !isOwn && coming.LockedAt > there.LockedAt ? coming : there;

    private static TagLookItemOverride For(Guid item, TagLayoutLock look)
    {
        var copy = JsonConvert.DeserializeObject<TagLookItemOverride>(JsonConvert.SerializeObject(look))!;
        copy.ItemId = item.ToString("N");
        return copy;
    }

    private static Guid? ItemOf(string? id) => TagLookValidation.NormalizeItemId(id) is { } known ? Guid.Parse(known) : null;

    /// <summary>Those of each user, in their settings.</summary>
    internal sealed class OfUsers(UserConfigurationManager store) : KeptTagLooks("tag looks", isEverybodys: false, TagLookValidation.MaxLocks)
    {
        private const string FileName = "settings.json";

        protected override void Change(Guid owner, Func<Things, bool> change)
        {
            var user = owner.ToString("N");
            if (!store.UserConfigurationExists(user, FileName)) return;
            store.RmwUserConfiguration<JellyfinEnhancedUserSettings>(user, FileName, settings =>
            {
                var looks = settings.TagLayoutLocks ?? [];
                var things = new Things();
                foreach (var (id, look) in looks) if (ItemOf(id) is { } item) things.Add(item, string.Empty, look);
                if (!change(things)) return 0;
                foreach (var (item, _, now) in things.Changed.ToList())
                {
                    foreach (var id in looks.Keys.Where(id => ItemOf(id) == item).ToList()) looks.Remove(id);
                    if (now != null) looks[item.ToString("N")] = now;
                }

                settings.TagLayoutLocks = looks;
                return 1;
            }, quarantineCorrupt: false);
        }
    }

    /// <summary>Those the administrator gave titles for everybody, in the plugin's settings.</summary>
    internal sealed class ForEverybody() : KeptTagLooks("the administrator's tag looks", isEverybodys: true, TagLookValidation.MaxItemOverrides)
    {
        protected override void Change(Guid owner, Func<Things, bool> change)
        {
            if (JellyfinEnhanced.Instance is not { } plugin) return;
            PluginConfigurationPatch.ChangeItemLooks(plugin, looks =>
            {
                var things = new Things();
                foreach (var look in looks) if (ItemOf(look.ItemId) is { } item) things.Add(item, string.Empty, look);
                if (!change(things)) return null;
                var changed = things.Changed.ToDictionary(one => one.Item, one => one.Now);
                return [.. looks.Where(look => ItemOf(look.ItemId) is not { } item || !changed.ContainsKey(item)), .. changed.Where(one => one.Value != null).Select(one => For(one.Key, one.Value!))];
            });
        }
    }
}
