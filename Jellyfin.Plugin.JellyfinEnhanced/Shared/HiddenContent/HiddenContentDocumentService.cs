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
        /// stand-in would replace it. The file stays as it is either way, also when its content does not parse: without it
        /// nothing would be hidden from the next page load on. Its owner can start it anew (<see cref="StartAnew"/>).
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
        /// What can still be read of a list that <see cref="LoadUserHiddenContentDocument"/> has just refused as damaged: to
        /// hide by, never to save. Null when it cannot be opened now.
        /// </summary>
        internal UserHiddenContent? LoadReadable(string authorizedUserId, Func<SpoilerSeerrRedactor.GuardedRows?> spoilerGuards)
        {
            if (_userConfigurationManager.ReadDamaged(authorizedUserId, FileName) is not { } file) return null;
            var readable = DamagedHiddenContent.Read(file, out _);
            HiddenContentNames.HideGuarded(readable.Items.Values, spoilerGuards);
            return readable;
        }

        /// <summary>Goes on with what can still be read of a damaged list, a copy of the file beside it; a list that reads is left alone.</summary>
        /// <returns>Whether there was any damage.</returns>
        internal bool StartAnew(string authorizedUserId)
            => _userConfigurationManager.StartAnew(authorizedUserId, FileName, file => DamagedHiddenContent.Read(file, out _)) != null;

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
