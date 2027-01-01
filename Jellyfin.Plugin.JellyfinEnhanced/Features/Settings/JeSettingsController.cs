using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Settings;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Settings
{
    [Route("JellyfinEnhanced")]
    [ApiController]
    public class JeSettingsController : JeControllerBase
    {
        private readonly UserDisplayResolver _userDisplayResolver;

        public JeSettingsController(
            Logger logger,
            IUserManager userManager,
            UserConfigurationManager userConfigurationManager)
            : base(userManager, logger, userConfigurationManager)
        {
            _userDisplayResolver = new UserDisplayResolver(_requestUsers);
        }

        [HttpGet("user-settings/{userId}/settings.json")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public IActionResult GetUserSettingsSettings(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            return Ok(LoadUserSettingsDocument(authorizedUserId));
        }

        /// <summary>
        /// Loads (seeding defaults on first access) the user's settings.json document
        /// with the caller's IsAdmin flag applied. Shared by the settings.json
        /// endpoint and /bootstrap so both return exactly the same shape.
        /// </summary>
        private object LoadUserSettingsDocument(string authorizedUserId)
        {
            return LoadRevisionedSettings(authorizedUserId).Settings;
        }

        [HttpGet("user-settings/{userId}/settings-document")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public IActionResult GetRevisionedSettings(string userId)
        {
            var denied = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (denied != null) return denied;
            try { return TransportJson.Create(LoadRevisionedSettings(authorizedUserId)); }
            catch (Exception ex) when (ex is System.IO.IOException || ex is System.IO.InvalidDataException || ex is Newtonsoft.Json.JsonException || ex is System.Text.Json.JsonException)
            { return StatusCode(500, new { message = "Settings could not be read. The stored document has been preserved." }); }
        }

        [HttpPost("user-settings/{userId}/settings-document")]
        [Authorize]
        [RequestSizeLimit(BodyLimits.List)]
        public IActionResult SaveRevisionedSettings(string userId, [FromBody] RevisionedSettingsRequest request)
        {
            var denied = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (denied != null) return denied;
            if (request == null || string.IsNullOrEmpty(request.Revision) || request.Settings == null)
                return BadRequest(new { message = "Settings and their loaded revision are required." });
            var sent = Text(request.Settings);
            if (!MediaTagsPortable.TryNormalizeUser(request.Settings, out var invalid))
                return BadRequest(new { message = invalid });
            try
            {
                var service = new Shared.Settings.SettingsDocumentService(_userConfigurationManager);
                if (!service.TrySave(authorizedUserId, request, IsAdminUser(), out var result))
                    return Conflict(new { message = "Settings changed in another tab or on the server. Read them again, then save." });
                MediaTagsApi.TagCache.OnLogoSettingsChanged();
                MediaTagsApi.TagCache.OnRatingSourceSettingsChanged();
                // The page shows what it sent and asks for nothing after its own save (docs/rewrite/live.md). Something that
                // was put right here is one more change for it, so that it does.
                if (Text(result!.Settings) != sent) LiveState.Current.UserFileSaved(authorizedUserId, "settings.json");
                return TransportJson.Create(new SettingsSaveReceipt { Revision = result.Revision });
            }
            catch (Exception ex) when (ex is not UserDocumentTooLargeException && (ex is System.IO.IOException || ex is System.IO.InvalidDataException || ex is Newtonsoft.Json.JsonException || ex is System.Text.Json.JsonException))
            { return StatusCode(500, new { message = "Settings could not be saved. The stored document has been preserved." }); }
        }

        /// <summary>
        /// The user's own settings as text to compare: of an answer without what only the answer has. The page writes the
        /// first letter of a title's id as a capital and has its kept looks in another order: that puts nothing right.
        /// </summary>
        private static string Text(JellyfinEnhancedUserSettings settings)
        {
            var text = System.Text.Json.JsonSerializer.SerializeToNode(settings)!;
            text[nameof(settings.TagLayoutLocks)] = System.Text.Json.JsonSerializer.SerializeToNode(settings.TagLayoutLocks?
                .Select(look => KeyValuePair.Create(TagLookValidation.NormalizeItemId(look.Key) ?? look.Key, look.Value))
                .OrderBy(look => look.Key, StringComparer.Ordinal));
            return text.ToJsonString();
        }

        [HttpGet("user-settings/{userId}/shortcuts.json")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public IActionResult GetUserSettingsShortcuts(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            SayStampBeforeRead(authorizedUserId);
            // The client saves the whole list: an unreadable one is reported, never answered as empty. A read error
            // leaves the file as it is; content that does not parse is moved aside, so the next read gets the defaults.
            try
            {
                return Ok(_userConfigurationManager.GetUserConfigurationStrict<UserShortcuts>(authorizedUserId, "shortcuts.json"));
            }
            catch (Exception)
            {
                // The strict read has logged why.
                return StatusCode(500, new { success = false, message = "Shortcuts could not be read. Please retry." });
            }
        }

        [HttpPost("user-settings/{userId}/settings.json")]
        [Authorize]
        [Produces("application/json")]
        [RequestSizeLimit(BodyLimits.List)]
        public IActionResult SaveUserSettingsSettings(string userId, [FromBody] JellyfinEnhancedUserSettings userConfiguration)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            if (userConfiguration == null)
            {
                return BadRequest(new { success = false, message = "Missing settings document." });
            }

            // The same normalisation a settings import is checked with (MediaTagsPortable.PreviewUser).
            if (!MediaTagsPortable.TryNormalizeUser(userConfiguration, out var invalid))
            {
                return BadRequest(new { success = false, message = invalid });
            }

            try
            {
                // Diff against the existing config so the log shows what actually changed
                // (a first save is compared with a default document).
                static string Json(JellyfinEnhancedUserSettings settings) => System.Text.Json.JsonSerializer.Serialize(settings);
                var newJson = Json(userConfiguration);
                var existing = _userConfigurationManager.ReplaceUserConfiguration(authorizedUserId, "settings.json", userConfiguration, stored => Json(stored) == newJson);
                var existingJson = Json(existing);
                if (existingJson != newJson)
                {
                    var changes = new System.Collections.Generic.List<string>();
                    var existingDoc = System.Text.Json.JsonDocument.Parse(existingJson).RootElement;
                    var newDoc      = System.Text.Json.JsonDocument.Parse(newJson).RootElement;
                    foreach (var prop in newDoc.EnumerateObject())
                    {
                        if (!existingDoc.TryGetProperty(prop.Name, out var oldVal) ||
                            oldVal.ToString() != prop.Value.ToString())
                        {
                            changes.Add($"{prop.Name}: {(existingDoc.TryGetProperty(prop.Name, out var ov) ? ov.ToString() : "—")} → {prop.Value}");
                        }
                    }

                    // Turning the Logos group on (or the last user off) changes whether cache entries carry logos.
                    if (existing.LogoTagsEnabled != userConfiguration.LogoTagsEnabled)
                        MediaTagsApi.TagCache.OnLogoSettingsChanged();
                    // The first user naming an MDBList source starts enrichment at once (and the last stops it).
                    if (existing.RatingTagsEnabled != userConfiguration.RatingTagsEnabled
                        || !(existing.RatingTagsSources ?? Array.Empty<string>()).SequenceEqual(userConfiguration.RatingTagsSources ?? Array.Empty<string>()))
                        MediaTagsApi.TagCache.OnRatingSourceSettingsChanged();

                    if (changes.Count > 0)
                        _logger.Info($"[Settings] Saved user settings for {_userDisplayResolver.ResolveUserDisplay(authorizedUserId)}: {string.Join(", ", changes)}");
                }

                return Ok(new { success = true, file = "settings.json" });
            }
            catch (Exception ex) when (ex is not UserDocumentTooLargeException)
            {
                _logger.Error($"[Settings] Failed to save user settings for user {_userDisplayResolver.ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save user settings." });
            }
        }

        [HttpPost("user-settings/{userId}/shortcuts.json")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult SaveUserSettingsShortcuts(string userId, [FromBody] UserShortcuts userConfiguration)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            try
            {
                lock (_userConfigurationManager.GetUserFileLock(authorizedUserId, "shortcuts.json"))
                {
                    if (RefuseOlder(authorizedUserId) is { } refused) return refused;
                    _userConfigurationManager.ReplaceUserConfiguration(authorizedUserId, "shortcuts.json", userConfiguration);
                }
                _logger.Info($"[Settings] Saved user shortcuts for {_userDisplayResolver.ResolveUserDisplay(authorizedUserId)} to shortcuts.json");
                return Ok(new { success = true, file = "shortcuts.json" });
            }
            catch (Exception ex) when (ex is not UserDocumentTooLargeException)
            {
                _logger.Error($"[Settings] Failed to save user shortcuts for {_userDisplayResolver.ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save user shortcuts." });
            }
        }

        [HttpPost("reset-all-users-settings")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        public IActionResult ResetAllUsersSettings()
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            var defaultConfig = JellyfinEnhanced.Instance?.Configuration;

            if (defaultConfig == null)
            {
                return StatusCode(500, new { success = false, message = "Default plugin configuration not found." });
            }

            if (SettingsUnknown() is { } unknown) return unknown;

            // The same settings a new user starts with.
            var defaultUserSettings = SettingsDefaults.Create();

            var userCount = 0;
            var skippedSettings = new System.Collections.Generic.List<string>();
            var skippedHc = new System.Collections.Generic.List<string>();
            var skippedSpoilerGuard = new System.Collections.Generic.List<string>();
            if (!_userConfigurationManager.TryGetAllUserIds(out var userIds))
            {
                return UsersNotListed();
            }
            // A user deleted from Jellyfin is left out
            userIds = UserConfigurationManager.WithoutDeletedUsers(_userManager, userIds);

            foreach (var userId in userIds)
            {
                try
                {
                    _userConfigurationManager.SaveUserConfiguration(userId, "settings.json", defaultUserSettings);
                    userCount++;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[Settings] Skipping settings.json reset for {_userDisplayResolver.ResolveUserDisplay(userId)}: {ex.Message}");
                    skippedSettings.Add(userId);
                }

                // Push HC Settings only — user's Items dict is data, not a default. Per-user errors are skipped, not fatal.
                // A user without a list gets the current defaults on every read, and their first hide turns filtering on;
                // a file made here would look like their own choice.
                try
                {
                    if (_userConfigurationManager.UserConfigurationExists(userId, "hidden-content.json"))
                    {
                        _userConfigurationManager.RmwUserConfiguration<UserHiddenContent>(
                            userId, "hidden-content.json", hc =>
                            {
                                hc.Settings = HiddenContentDefaults.BuildHcDefaultSettings(defaultConfig);
                                return 1;
                            }, quarantineCorrupt: false);
                        HiddenContentResponseFilter.InvalidateUser(userId);
                    }
                }
                catch (Exception ex) when (ex is InvalidDataException
                                        || ex is Newtonsoft.Json.JsonException
                                        || ex is IOException
                                        || ex is UnauthorizedAccessException)
                {
                    _logger.Warning($"[Settings] Skipping HC settings reset for {_userDisplayResolver.ResolveUserDisplay(userId)}: {ex.Message}");
                    skippedHc.Add(userId);
                }

                // Spoiler Guard: reset only the settings-like override Prefs to
                // "inherit admin policy". The Series/Movies/Collections/PendingTmdb lists
                // are user DATA (like HC Items) and are deliberately preserved. Only touch
                // existing files — creating spoilerblur.json here would seed empty state everywhere.
                try
                {
                    if (_userConfigurationManager.UserConfigurationExists(
                            userId, Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services.SpoilerBlurImageFilter.SpoilerBlurFileName))
                    {
                        _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                            userId, Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services.SpoilerBlurImageFilter.SpoilerBlurFileName, sb =>
                            {
                                sb.Prefs = new SpoilerBlurUserPrefs();
                                return 1;
                            }, quarantineCorrupt: false);
                    }
                }
                catch (Exception ex) when (ex is InvalidDataException
                                        || ex is Newtonsoft.Json.JsonException
                                        || ex is IOException
                                        || ex is UnauthorizedAccessException)
                {
                    _logger.Warning($"[Settings] Skipping Spoiler Guard prefs reset for {_userDisplayResolver.ResolveUserDisplay(userId)}: {ex.Message}");
                    skippedSpoilerGuard.Add(userId);
                }
            }

            // Every user took the admin's Logos switch and rating sources: re-check who shows them.
            MediaTagsApi.TagCache.OnLogoSettingsChanged();
            MediaTagsApi.TagCache.OnRatingSourceSettingsChanged();
            _logger.Info($"[Settings] Reset settings for {userCount}/{userIds.Length} users to plugin defaults. Skipped settings: {skippedSettings.Count}, skipped HC: {skippedHc.Count}, skipped Spoiler Guard: {skippedSpoilerGuard.Count}.");
            return Ok(new
            {
                success = true,
                userCount,
                totalUsers = userIds.Length,
                skippedSettingsUserIds = skippedSettings,
                skippedHcUserIds = skippedHc,
                skippedSpoilerGuardUserIds = skippedSpoilerGuard,
            });
        }

        /// <summary>The folder with the users' files could not be listed, which is not the same as there being no users.</summary>
        private ObjectResult UsersNotListed()
            => StatusCode(500, new { success = false, message = "The users' settings folder could not be read. Nothing was changed." });

        // What stands in for the administrator's settings is given to nobody.
        private ObjectResult? SettingsUnknown()
            => JellyfinEnhanced.Instance?.WhySettingsAreUnknown is { } why ? StatusCode(503, new { success = false, message = why }) : null;

        /// <summary>Body of <see cref="ApplyUserSettings"/>: plugin configuration property names to push to every user.</summary>
        public class ApplyUserSettingsRequest
        {
            public List<string> Properties { get; set; } = new();
        }

        // Plugin setting name -> the differently named property on the user's settings, where the two are not identical.
        private static readonly Dictionary<string, string> UserSettingAliases = new(StringComparer.Ordinal)
        {
            ["DefaultSubtitleStyle"] = "SelectedStylePresetIndex",
            ["DefaultSubtitleSize"] = "SelectedFontSizePresetIndex",
            ["DefaultSubtitleFont"] = "SelectedFontFamilyPresetIndex",
            ["DefaultSubtitleTextEffect"] = "SelectedTextEffectPresetIndex",
            ["DefaultLanguage"] = "DisplayLanguage",
            ["WatchProgressDefaultMode"] = "WatchProgressMode",
        };

        /// <summary>
        /// Copies only the named plugin settings into each user's existing personal settings, leaving every other personal
        /// preference alone (unlike reset-all-users-settings, which replaces the whole file). Users with no saved settings are
        /// skipped: they already follow the plugin defaults. Names that have no per-user counterpart, and Media Tags settings
        /// (<see cref="MediaTagsPageFields"/>, applied from the Media Tags tab), are returned as unsupported.
        /// </summary>
        [HttpPost("apply-user-settings")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        public IActionResult ApplyUserSettings([FromBody] ApplyUserSettingsRequest request)
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return StatusCode(500, new { success = false, message = "Plugin configuration not found." });
            }

            if (SettingsUnknown() is { } unknown) return unknown;

            var requested = (request?.Properties ?? new List<string>()).Where(p => !string.IsNullOrWhiteSpace(p)).Distinct(StringComparer.Ordinal).ToList();
            if (requested.Count == 0)
            {
                return BadRequest(new { success = false, message = "No settings given." });
            }

            const string hcPrefix = "HiddenContentDefault";
            var cfgProps = typeof(PluginConfiguration).GetProperties().ToDictionary(p => p.Name, StringComparer.Ordinal);
            var userProps = typeof(JellyfinEnhancedUserSettings).GetProperties().Where(p => p.CanWrite).ToDictionary(p => p.Name, StringComparer.Ordinal);
            var hcProps = typeof(HiddenContentSettings).GetProperties().Where(p => p.CanWrite).ToDictionary(p => p.Name, StringComparer.Ordinal);

            static bool SameType(PropertyInfo a, PropertyInfo b) =>
                (Nullable.GetUnderlyingType(a.PropertyType) ?? a.PropertyType) == (Nullable.GetUnderlyingType(b.PropertyType) ?? b.PropertyType);

            var settingsMap = new List<(PropertyInfo From, PropertyInfo To)>();
            var hcMap = new List<(PropertyInfo From, PropertyInfo To)>();
            var unsupported = new List<string>();
            foreach (var name in requested)
            {
                // Media Tags settings are owned by the Media Tags tab, which applies them to users through
                // reset-all-users-settings (normalized there); this page never sends them, so refuse them here too.
                if (!cfgProps.TryGetValue(name, out var from) || MediaTagsPageFields.Allowed.Contains(name))
                {
                    unsupported.Add(name);
                    continue;
                }

                if (name.StartsWith(hcPrefix, StringComparison.Ordinal) && hcProps.TryGetValue(name.Substring(hcPrefix.Length), out var hcTo) && SameType(from, hcTo))
                {
                    hcMap.Add((from, hcTo));
                    continue;
                }

                var userName = UserSettingAliases.TryGetValue(name, out var alias) ? alias : name;
                if (userProps.TryGetValue(userName, out var to) && SameType(from, to))
                {
                    settingsMap.Add((from, to));
                }
                else
                {
                    unsupported.Add(name);
                }
            }

            if (!_userConfigurationManager.TryGetAllUserIds(out var userIds))
            {
                return UsersNotListed();
            }
            // A user deleted from Jellyfin is left out
            userIds = UserConfigurationManager.WithoutDeletedUsers(_userManager, userIds);

            var updated = 0;
            var skipped = new List<string>();
            var factory = new JellyfinEnhancedUserSettings();
            foreach (var userId in userIds)
            {
                try
                {
                    var touched = false;
                    if (settingsMap.Count > 0 && _userConfigurationManager.UserConfigurationExists(userId, "settings.json"))
                    {
                        _userConfigurationManager.RmwUserConfiguration<JellyfinEnhancedUserSettings>(userId, "settings.json", s =>
                        {
                            foreach (var (from, to) in settingsMap)
                            {
                                to.SetValue(s, from.GetValue(config));
                                if (to.Name == nameof(JellyfinEnhancedUserSettings.SelectedStylePresetIndex))
                                {
                                    // The player draws the colours, so those of the style before go with it (the client fills in the new style's).
                                    s.CustomSubtitleTextColor = factory.CustomSubtitleTextColor;
                                    s.CustomSubtitleBgColor = factory.CustomSubtitleBgColor;
                                    s.UsingCustomColors = factory.UsingCustomColors;
                                }
                            }

                            return 1;
                        }, quarantineCorrupt: false);
                        touched = true;
                    }

                    if (hcMap.Count > 0 && _userConfigurationManager.UserConfigurationExists(userId, "hidden-content.json"))
                    {
                        _userConfigurationManager.RmwUserConfiguration<UserHiddenContent>(userId, "hidden-content.json", hc =>
                        {
                            hc.Settings ??= new HiddenContentSettings();
                            foreach (var (from, to) in hcMap)
                            {
                                to.SetValue(hc.Settings, from.GetValue(config));
                            }

                            return 1;
                        }, quarantineCorrupt: false);
                        HiddenContentResponseFilter.InvalidateUser(userId);
                        touched = true;
                    }

                    if (touched)
                    {
                        updated++;
                    }
                }
                catch (Exception ex) when (ex is InvalidDataException
                                        || ex is Newtonsoft.Json.JsonException
                                        || ex is IOException
                                        || ex is UnauthorizedAccessException)
                {
                    _logger.Warning($"[Settings] Skipping selected settings apply for {_userDisplayResolver.ResolveUserDisplay(userId)}: {ex.Message}");
                    skipped.Add(userId);
                }
            }

            _logger.Info($"[Settings] Applied {settingsMap.Count + hcMap.Count} setting(s) to {updated} user(s). Unsupported: {unsupported.Count}, skipped users: {skipped.Count}");
            return Ok(new
            {
                success = true,
                userCount = updated,
                applied = settingsMap.Count + hcMap.Count,
                unsupported,
                skippedUserIds = skipped,
            });
        }
    }
}
