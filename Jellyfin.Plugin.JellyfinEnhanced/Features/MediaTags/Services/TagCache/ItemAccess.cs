namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Which items one user may see (ids in N format): the ones named, or, for somebody from whom nothing hides a title,
    /// everything but the ones named. The second costs nothing for a title, however many episodes it has.
    /// </summary>
    public readonly struct ItemAccess
    {
        private readonly HashSet<string> _ids;
        private readonly bool _allBut;

        private ItemAccess(HashSet<string> ids, bool allBut) => (_ids, _allBut) = (ids, allBut);

        /// <summary>Gets a value indicating whether nothing at all is hidden.</summary>
        public bool Everything => _allBut && _ids.Count == 0;

        /// <summary>Everything but <paramref name="hidden"/>.</summary>
        /// <param name="hidden">The items that are not visible.</param>
        /// <returns>The access.</returns>
        public static ItemAccess AllBut(HashSet<string> hidden) => new(hidden, allBut: true);

        /// <summary>Only the items of <paramref name="visible"/>.</summary>
        /// <param name="visible">The visible items.</param>
        public static implicit operator ItemAccess(HashSet<string> visible) => new(visible, allBut: false);

        /// <summary>Whether the item is visible.</summary>
        /// <param name="id">The item's id.</param>
        /// <returns>Whether it is.</returns>
        public bool Contains(string id) => _ids.Contains(id) != _allBut;
    }
}
