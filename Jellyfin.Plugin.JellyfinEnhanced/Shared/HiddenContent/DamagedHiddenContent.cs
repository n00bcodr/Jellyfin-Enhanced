using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent
{
    /// <summary>What a damaged hidden-content.json still hides. Where something of it cannot be read, more is hidden and not less.</summary>
    internal static class DamagedHiddenContent
    {
        /// <param name="file">The damaged file.</param>
        /// <param name="everything">Whether it still says of every entry which title it hides.</param>
        /// <returns>The list as far as it can be read.</returns>
        internal static UserHiddenContent Read(DamagedDocument file, out bool everything)
        {
            var list = new UserHiddenContent { Settings = file.Part<HiddenContentSettings>("Settings") };
            // The only switch that filters less when nobody has set it.
            list.Settings.FilterSearch = !bool.TryParse(file.Stated("Settings", nameof(HiddenContentSettings.FilterSearch))?.ToString(), out var search) || search;
            everything = file.Fill("Items", list.Items);
            foreach (var (key, item) in list.Items)
            {
                // The key names the title as well (HiddenContentTitles.Key).
                var byTmdb = key.StartsWith("tmdb-", StringComparison.OrdinalIgnoreCase);
                if (byTmdb && string.IsNullOrWhiteSpace(item.TmdbId)) item.TmdbId = key[(key.LastIndexOf('-') + 1)..];
                if (string.IsNullOrWhiteSpace(item.ItemId) && Guid.TryParse(key, out _)) item.ItemId = key;
                everything &= byTmdb || !string.IsNullOrWhiteSpace(item.ItemId);
            }

            return list;
        }
    }
}
