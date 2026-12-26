using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent
{
    /// <summary>
    /// Reads a user's hidden-content.json, and gives a list that was never saved the plugin's default settings. GET
    /// hidden-content.json (HiddenContent) and /bootstrap (Platform) both use it.
    /// It never reads the request's user: callers pass the id they authorized.
    /// </summary>
    public class HiddenContentDocumentService
    {
        private const string FileName = "hidden-content.json";
        private readonly UserConfigurationManager _userConfigurationManager;

        public HiddenContentDocumentService(UserConfigurationManager userConfigurationManager)
        {
            _userConfigurationManager = userConfigurationManager;
        }

        /// <summary>
        /// Loads the user's hidden-content.json document; the administrator's defaults, not stored, when there is none.
        /// Throws when the stored list cannot be read or parsed: the client saves the whole list, so an empty
        /// stand-in would replace it. A read error leaves the file as it is; content that does not parse is moved
        /// aside to <c>.corrupt-{ts}</c> under the file's lock, as the save path does, so the next read starts from
        /// the defaults instead of failing on every page load.
        /// <paramref name="spoilerGuards"/> loads the caller's Spoiler Guard: a title it hides is not named (<see cref="HiddenContentNames"/>).
        /// </summary>
        public UserHiddenContent LoadUserHiddenContentDocument(string authorizedUserId, Func<SpoilerSeerrRedactor.GuardedRows?> spoilerGuards)
        {
            UserHiddenContent document;
            lock (_userConfigurationManager.GetUserFileLock(authorizedUserId, FileName))
            {
                document = _userConfigurationManager.GetUserConfigurationStrict<UserHiddenContent>(authorizedUserId, FileName);
                StartFromDefaults(authorizedUserId, document);
            }
            HiddenContentNames.HideGuarded(document.Items.Values, spoilerGuards);
            return document;
        }

        /// <summary>
        /// Gives <paramref name="document"/> the administrator's default settings when the user has no stored list yet.
        /// Call it under the file's lock (inside a read-modify-write).
        /// </summary>
        /// <returns>Whether the user had no stored list.</returns>
        public bool StartFromDefaults(string authorizedUserId, UserHiddenContent document)
        {
            var defaults = JellyfinEnhanced.Instance?.Configuration;
            if (defaults == null || document.Items.Count > 0 || _userConfigurationManager.UserConfigurationExists(authorizedUserId, FileName)) return false;
            document.Settings = HiddenContentDefaults.BuildHcDefaultSettings(defaults);
            return true;
        }
    }
}
