// Global aliases
global using JUser = Jellyfin.Database.Implementations.Entities.User;
global using JSortOrder = Jellyfin.Database.Implementations.Enums.SortOrder;

using System.Globalization;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using System;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Logging;
using MediaBrowser.Controller.Configuration;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json;
using MediaBrowser.Common.Net;
using System.Reflection;
using System.Runtime.Loader;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced
{
    public class JellyfinEnhanced : BasePlugin<PluginConfiguration>, IHasWebPages
    {
        private readonly IApplicationPaths _applicationPaths;
        private readonly IServerConfigurationManager _serverConfigurationManager;
        private readonly Logger _logger;
        private readonly Features.Platform.Services.AnalyticsReportingService _analyticsReportingService;
        private const string PluginName = "Jellyfin Enhanced";

        public JellyfinEnhanced(
            IApplicationPaths applicationPaths,
            IServerConfigurationManager serverConfigurationManager,
            IXmlSerializer xmlSerializer,
            Logger logger,
            Features.Platform.Services.AnalyticsReportingService analyticsReportingService,
            Shared.Host.HostCompatibilityService hostCompatibility) : base(applicationPaths, xmlSerializer)
        {
            Instance = this;
            _applicationPaths = applicationPaths;
            _serverConfigurationManager = serverConfigurationManager;
            _logger = logger;
            _analyticsReportingService = analyticsReportingService;
            _logger.Info($"{PluginName} v{Version} initialized. Plugin logs will be written to: {_logger.CurrentLogFilePath}");
            LoadStoredConfiguration();
            Shared.Library.LargeReadLog.Start(_logger);
            ConfigurationChanged += DropServiceAnswers;

            var isStale = hostCompatibility.IsStale;
            if (hostCompatibility.IsHostUnsupported)
            {
                // Logged here, the earliest point at which a plugin service can be
                // resolved (the service itself needs only the app host), so the line
                // lands before any scheduled task runs. StartupService repeats it so
                // the verdict also shows up in the startup-task log on every boot.
                _logger.Error($"UNSUPPORTED JELLYFIN VERSION: {hostCompatibility.GetCompatibilityMessage(isStale, includeReleasesLink: true)}");
            }
            else if (isStale)
            {
                _logger.Warning($"STALE PLUGIN BUILD: {hostCompatibility.GetCompatibilityMessage(isStale)}");
            }

            // Set the User-Agent used by every outbound HTTP call to Seerr and to the icon and style sheet hosts.
            // Cloudflare's Browser Integrity Check / Bot Fight Mode flags
            // empty UA as bot traffic.
            Shared.Seerr.SeerrHttpHelper.UserAgent = $"JellyfinEnhanced/{Version}";
            CleanupOldScript();
            CheckPluginPages(applicationPaths, serverConfigurationManager, 1);
            BackfillMissingDefaultShortcuts();
            BackfillCustomTagRuleKey();
        }

        /// <summary>
        /// Reads the stored configuration before anything asks for it. Jellyfin answers a file it cannot read (a slip in
        /// an edit by hand, a write cut off by a power loss) by writing the defaults over it without a word, so such a
        /// file is copied to <c>.corrupt-{ts}</c> beside it first.
        /// </summary>
        private void LoadStoredConfiguration()
        {
            var path = ConfigurationFilePath;
            if (!File.Exists(path)) return;
            KeepKeysFromOtherAccounts();
            try
            {
                var stored = (PluginConfiguration)XmlSerializer.DeserializeFromFile(typeof(PluginConfiguration), path)!;
                DropPreparedShortcuts(stored);
                Configuration = stored;
                // A choice of an earlier release, which did not note it, counts as made in the Seerr it is stored with.
                new Shared.Seerr.AutoMovieChoice(stored).Keep(stored);
            }
            catch (Exception ex)
            {
                var aside = path + ".corrupt-" + DateTime.UtcNow.ToString("yyyyMMddHHmmss", System.Globalization.CultureInfo.InvariantCulture);
                var reason = ex.InnerException?.Message ?? ex.Message;
                try
                {
                    File.Copy(path, aside);
                    OwnerOnlyFile.Tighten(aside);
                    _logger.Error($"The settings in {path} could not be read ({reason}), so the default settings are used. The file was kept as {aside}: correct it, put it back under its own name while Jellyfin is stopped, and start Jellyfin.");
                }
                catch (Exception copyError)
                {
                    _logger.Error($"The settings in {path} could not be read ({reason}), so the default settings are used. The file could not be kept either: {copyError.Message}");
                }
            }
        }

        /// <summary>
        /// The settings file has the keys of every service in it, and Jellyfin makes it for all accounts of the machine to
        /// read. So have the copies kept of a damaged one.
        /// </summary>
        private void KeepKeysFromOtherAccounts()
        {
            void Failed(string problem) => _logger.Warning($"The settings with the keys of your services ({ConfigurationFilePath}) can be read by other accounts of this machine, and that could not be changed: {problem}");
            OwnerOnlyFile.Tighten(ConfigurationFilePath, Failed);
            OwnerOnlyFile.TightenAll(Path.GetDirectoryName(ConfigurationFilePath)!, Path.GetFileName(ConfigurationFilePath) + ".corrupt-*", Failed);
        }

        /// <inheritdoc />
        public override void SaveConfiguration(PluginConfiguration config)
        {
            var isNew = !File.Exists(ConfigurationFilePath);
            base.SaveConfiguration(config);

            // Written in place: a file that exists keeps its rights.
            if (isNew) KeepKeysFromOtherAccounts();
        }

        /// <summary>
        /// The XML reader adds the file's shortcuts to the list a new configuration starts with. With the file's own behind
        /// them, those are no duplicates that somebody stored, and no reason to write the file again at every start.
        /// </summary>
        private static void DropPreparedShortcuts(PluginConfiguration? stored)
        {
            var prepared = new PluginConfiguration().Shortcuts;
            if (stored?.Shortcuts is not { } read || read.Count <= prepared.Count) return;
            for (var i = 0; i < prepared.Count; i++)
            {
                if (read[i] is not { } first || first.Name != prepared[i].Name || first.Key != prepared[i].Key) return;
            }

            read.RemoveRange(0, prepared.Count);
        }

        /// <summary>
        /// The Custom tag rule id key to store: the current one, else a posted one, else a new
        /// one once there are rules (see <see cref="PluginConfiguration.CustomTagRuleKey"/>).
        /// </summary>
        private static string EnsureCustomTagRuleKey(PluginConfiguration incoming, PluginConfiguration? current)
        {
            if (!string.IsNullOrEmpty(current?.CustomTagRuleKey)) return current.CustomTagRuleKey;
            if (!string.IsNullOrEmpty(incoming.CustomTagRuleKey)) return incoming.CustomTagRuleKey;
            return incoming.CustomTagRules.Count > 0 ? CustomTagRuleSet.NewKey() : string.Empty;
        }

        // Rules saved before the key existed get one, so their ids stop naming the source.
        private void BackfillCustomTagRuleKey()
        {
            try
            {
                var config = Configuration;
                if (config == null || config.CustomTagRules.Count == 0 || !string.IsNullOrEmpty(config.CustomTagRuleKey)) return;
                UpdateConfiguration(stored =>
                {
                    if (!string.IsNullOrWhiteSpace(stored.CustomTagRuleKey)) return null;
                    stored.CustomTagRuleKey = CustomTagRuleSet.NewKey();
                    return stored;
                }, fullSave: false);
            }
            catch (Exception ex)
            {
                _logger.Warning($"Jellyfin Enhanced: could not store the Custom tag rule key: {ex.Message}");
            }
        }

        // Dedupes Shortcuts (XmlSerializer appends to constructor-initialized lists, doubling on each restart)
        // and backfills missing defaults. Reverse iteration so persisted XML rows win over constructor defaults.
        private void BackfillMissingDefaultShortcuts()
        {
            List<Shortcut>? originalShortcuts = null;
            try
            {
                int duplicatesDropped = 0;
                List<string> malformed = new();
                List<Shortcut> missing = new();
                // Read, rewritten and saved inside the configuration write lock, like every configuration write.
                var saved = UpdateConfiguration(
                    config =>
                    {
                        config.Shortcuts ??= new List<Shortcut>();
                        originalShortcuts = config.Shortcuts;

                        var seen = new HashSet<string>(StringComparer.Ordinal);
                        var dedupedReversed = new List<Shortcut>(originalShortcuts.Count);
                        var emptyKeyNames = new HashSet<string>(StringComparer.Ordinal);
                        var defaults = new PluginConfiguration().Shortcuts ?? new List<Shortcut>();
                        for (int i = originalShortcuts.Count - 1; i >= 0; i--)
                        {
                            var s = originalShortcuts[i];
                            var name = s?.Name ?? string.Empty;
                            if (string.IsNullOrEmpty(name)) continue;
                            // (An empty key is no damage: the shortcut is off for everybody. A row without a key reads as one with an empty key.)
                            if (s?.Key == null)
                            {
                                emptyKeyNames.Add(name);
                                continue;
                            }
                            if (seen.Add(name)) dedupedReversed.Add(s);
                        }
                        var deduped = new List<Shortcut>(dedupedReversed.Count);
                        for (int i = dedupedReversed.Count - 1; i >= 0; i--) deduped.Add(dedupedReversed[i]);
                        malformed = emptyKeyNames.Where(n => !seen.Contains(n)).ToList();
                        duplicatesDropped = originalShortcuts.Count - deduped.Count - malformed.Count;

                        missing = defaults.Where(d => !seen.Contains(d.Name ?? string.Empty)).ToList();
                        deduped.AddRange(missing);

                        if (duplicatesDropped == 0 && missing.Count == 0 && malformed.Count == 0) return null;

                        config.Shortcuts = deduped;
                        // Only the defaults the reader put in front were dropped: the file holds this very list already.
                        if (originalShortcuts.Take(defaults.Count).Select(s => (s?.Name, s?.Key)).SequenceEqual(defaults.Select(d => ((string?)d.Name, (string?)d.Key)))
                            && originalShortcuts.Skip(defaults.Count).SequenceEqual(deduped)) return null;
                        return config;
                    },
                    fullSave: false);
                if (!saved) return;
                _logger.Info(
                    $"Normalized shortcut list: dropped {duplicatesDropped} duplicate(s), " +
                    $"{malformed.Count} malformed entry/entries" +
                    (malformed.Count > 0 ? $" [{string.Join(", ", malformed)}]" : "") +
                    $", added {missing.Count} missing default(s)" +
                    (missing.Count > 0 ? $" [{string.Join(", ", missing.Select(s => s.Name))}]" : ""));
            }
            catch (IOException ex)
            {
                RollbackShortcuts(originalShortcuts);
                _logger.Error($"Failed to save normalized shortcut list to disk (check permissions and free space): {ex}");
            }
            catch (UnauthorizedAccessException ex)
            {
                RollbackShortcuts(originalShortcuts);
                _logger.Error($"Permission denied saving normalized shortcut list: {ex}");
            }
            catch (Exception ex)
            {
                RollbackShortcuts(originalShortcuts);
                _logger.Error($"Unexpected error normalizing shortcut list: {ex}");
            }
        }

        private void RollbackShortcuts(List<Shortcut>? original)
        {
            if (original == null) return;
            try
            {
                lock (AnalyticsCredentialLock)
                {
                    var config = Configuration;
                    if (config != null) config.Shortcuts = original;
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to roll back shortcut list after save failure: {ex}");
            }
        }

        public override string Name => PluginName;
        public override Guid Id => Guid.Parse("f69e946a-4b3c-4e9a-8f0a-8d7c1b2c4d9b");
        public static JellyfinEnhanced? Instance { get; private set; }

        private string IndexHtmlPath => Path.Combine(_applicationPaths.WebPath, "index.html");

        /// <summary>The folder of the web client Jellyfin hosts.</summary>
        internal string? WebPath => _applicationPaths.WebPath;

        public static string BrandingDirectory
        {
            get
            {
                if (Instance == null)
                    return string.Empty;

                var configPath = Instance.ConfigurationFilePath;
                if (string.IsNullOrWhiteSpace(configPath))
                    return string.Empty;

                var configDir = Path.GetDirectoryName(configPath);
                if (string.IsNullOrWhiteSpace(configDir))
                    return string.Empty;

                var pluginFolderName = Path.GetFileNameWithoutExtension(configPath) ?? "Jellyfin.Plugin.JellyfinEnhanced";
                return Path.Combine(configDir, pluginFolderName, "custom_branding");
            }
        }

        // Cache-busting key: plugin version plus the DLL's last-write timestamp, so
        // every build yields a distinct value even when the version is unchanged
        // (local dev/testing). Falls back to the bare version if the assembly
        // location can't be read (e.g. single-file hosting).
        // Read once, as the server starts (LivePushService): somebody can put a new DLL in place and restart later. The
        // build that still runs would hand out its scripts under the new one's key, and browsers keep those for good.
        internal string ScriptCacheKey => _scriptCacheKey ??= ReadScriptCacheKey();
        private string? _scriptCacheKey;

        private string ReadScriptCacheKey()
        {
            var version = Version?.ToString() ?? "unknown";
            try
            {
                var location = typeof(JellyfinEnhanced).Assembly.Location;
                if (!string.IsNullOrEmpty(location) && File.Exists(location))
                {
                    var ticks = new FileInfo(location).LastWriteTimeUtc.Ticks;
                    return $"{version}-{ticks}";
                }
            }
            catch (Exception ex)
            {
                // Fall through to the bare version below.
                _logger.Debug($"ScriptCacheKey: couldn't read assembly file metadata, using bare version: {ex.Message}");
            }

            return version;
        }

        // A page can be opened while Jellyfin is still starting: it answers with 503 for the script then, and the page would
        // stay without the plugin. The tag puts itself in anew after 1, 2, 4... up to 30 seconds, for some eight minutes, as
        // the first script of the page nothing else can. Without > and quotation marks, for the tag is found again by a
        // pattern (UpdateIndexHtml), and in the JavaScript of old televisions.
        // The browser may have kept what came in the script's place, so the address is asked past that copy first. Once the script
        // comes, its load is not looked at again (AskAgainForPage). It is known by how it begins, which no web page, text or JSON
        // does: "(() =" when it is built, "(function" in OtherBuildScript. Its type says less, as proxies change that.
        private const string AskAgain =
            "var t=this,n=+t.getAttribute('data-try')||0;if(n<20)setTimeout(function(){var s=document.createElement('script');"
            + "[].forEach.call(t.attributes,function(a){s.setAttribute(a.name,a.value)});s.setAttribute('data-try',n+1);"
            + "function put(){if(t.parentNode)t.parentNode.replaceChild(s,t)}"
            + "fetch(t.src,{cache:'reload'}).then(function(r){return r.text().then(function(x){if(r.ok&&/^[(]([(]|function)/.test(x.trim()))s.removeAttribute('onload')})}).then(put,put)"
            + "},Math.min(30000,1000*Math.pow(2,n)))";

        // A proxy can answer for a Jellyfin that is down with a page or a text of its own, as a success. To the browser that is a script
        // that has loaded, and nothing of the plugin is there then. (Nor is it in a browser too old for the script, which is
        // therefore asked for once more and not for eight minutes.)
        private const string AskAgainForPage = "window.JellyfinEnhanced||this.onerror()";

        // The single source of truth for the client-script tag. Consumed both by the
        // request-time injection middleware (ScriptInjectionStartupFilter) and by the
        // legacy on-disk index.html rewrite, so the two never drift. plugin.js reads
        // the plugin/version/dev/splash attributes off this tag. splash="off" spares every page the splash screen's script;
        // an index.html rewritten on disk keeps saying it after the setting is changed, so the page looks at the setting too.
        internal string BuildScriptTag()
        {
            var cacheKey = ScriptCacheKey;
            var devMode = Configuration?.DevMode == true;
            // The readable script, which is not to be mistaken for the one a browser keeps for a year.
            var address = devMode ? cacheKey + "-dev" : cacheKey;
            var splash = Configuration?.EnableCustomSplashScreen == false ? " splash=\"off\"" : string.Empty;
            return $"<script plugin=\"{Name}\" version=\"{cacheKey}\" dev=\"{(devMode ? "true" : "false")}\"{splash} src=\"../JellyfinEnhanced/script?v={address}\" onload=\"{AskAgainForPage}\" onerror=\"{AskAgain}\" defer></script>";
        }

        public void InjectScript()
        {
            UpdateIndexHtml(true);
        }

        public override void OnUninstalling()
        {
            UpdateIndexHtml(false);
            base.OnUninstalling();
        }

        // Config-save side effects: flush every Seerr-related cache when a setting its
        // answers came from changed (fixing a bad URL/key/blocklist must not take 10-30
        // minutes of cache TTL to appear fixed; any other save leaves them, since the next
        // page of every user would wait for Seerr again), and hand Server-Side Tag Cache OFF<->ON flips to the tag-cache
        // transition queue — turning it off must actually release the cache
        // memory, and turning it on must catch up on the off window right away
        // rather than serving a stale snapshot until the daily 3 AM refresh.
        public override void UpdateConfiguration(BasePluginConfiguration configuration)
        {
            ArgumentNullException.ThrowIfNull(configuration);
            UpdateConfiguration(_ => configuration);
        }

        /// <summary>
        /// Captures the Arr Search switches, the Sonarr and Radarr instances and their configuration generation as
        /// one snapshot. It runs inside the configuration write lock, so a save cannot land between reading the
        /// configuration and stamping it with a generation.
        /// </summary>
        internal Features.ArrSearch.Services.ArrSearchConfiguration CaptureArrSearchConfiguration()
        {
            lock (AnalyticsCredentialLock)
                return Features.ArrSearch.Services.ArrInstanceConfiguration.Capture(Configuration);
        }

        // What the services' kept answers came from. Written inside the configuration write lock.
        private string? _answersFrom;

        /// <summary>
        /// What Seerr, TMDB, Sonarr, Radarr and Shoko answered stays unless a setting they answered from changed. Subscribed
        /// before anything else hears of a save: a page that is told of it asks at once, and must not get an answer of before.
        /// </summary>
        private void DropServiceAnswers(object? sender, BasePluginConfiguration saved)
        {
            // Inside the save: nothing here may make it fail.
            try
            {
                if (saved is PluginConfiguration answering && _answersFrom == Shared.Seerr.ServiceAnswerSource.Of(answering)) return;
                Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.StatusTagsTrendingService.Invalidate();
                Shared.Seerr.SeerrCaches.ClearAllSeerrCachesOnConfigChange();
                _logger.Info("Jellyfin Enhanced: Seerr, TMDB, Sonarr, Radarr or Shoko settings changed — Seerr caches cleared.");
            }
            catch (Exception ex)
            {
                _logger.Warning($"Jellyfin Enhanced: failed to clear Seerr caches on config update: {ex.Message}");
            }
        }

        /// <summary>
        /// Saves the configuration <paramref name="build"/> makes from the stored one. <paramref name="build"/> runs
        /// inside the configuration write lock, the critical section every configuration write in the plugin goes
        /// through (a full save from the configuration page, the Media Tags tab's field patch, and the server's own
        /// bookkeeping writes: the maintenance toggle clear, the translation refresh signal, analytics state, the
        /// shortcut backfill), so a writer that builds on the stored configuration can never put back fields another
        /// write changed while it was building.
        /// </summary>
        /// <param name="build">Makes the configuration to save from the stored one (a new object, or the stored one
        /// changed in place); null saves nothing.</param>
        /// <param name="saved">Reads the configuration as stored (normalised), still inside the critical section.</param>
        /// <param name="fullSave">False for a server bookkeeping write that changes a field of the stored configuration
        /// in place: it is saved in the same critical section, without a full save's normalisation of posted values
        /// and without its after-effects (page checks, cache flushes, transitions), as before it took the lock.</param>
        /// <returns>Whether a configuration was saved.</returns>
        internal bool UpdateConfiguration(Func<PluginConfiguration, BasePluginConfiguration?> build, Action<PluginConfiguration>? saved = null, bool fullSave = true)
        {
            bool tagCacheWasEnabled;
            (string? Key, bool Named) scoresBefore;
            string librariesBefore;
            string scenesBefore;
            bool analyticsWasEnabled;
            string awardsBefore;
            string leavingBefore;

            // The Analytics* identity/bookkeeping fields are server-minted and
            // never editable on the config page, but a save replaces the whole
            // Configuration object with whatever the client posted. A snapshot
            // fetched before a background registration/report finished would
            // post them back empty, silently discarding this install's minted
            // credentials — the backend row could then never be opted out, and
            // the next send would register a duplicate install. Treat
            // "incomplete incoming (either half missing — e.g. a restored
            // backup with the secret redacted), complete current" as
            // "preserve current". Runs under AnalyticsCredentialLock so the
            // object swap can't interleave with AnalyticsReportingService
            // writing freshly minted credentials to the live object — without
            // it, registration could write to an already-replaced object and
            // SaveConfiguration would persist empty credentials while the
            // backend row exists.
            lock (AnalyticsCredentialLock)
            {
                // Capture the outgoing value BEFORE build (which may change the stored
                // object in place) and base.UpdateConfiguration replace Configuration,
                // so an actual OFF<->ON transition is distinguishable from an
                // unrelated config save (this method fires on every save).
                var stored = Configuration;
                tagCacheWasEnabled = stored.TagCacheServerMode;
                scoresBefore = Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.RatingSourceDemand(stored);
                librariesBefore = Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.ExcludedLibraries(stored);
                scenesBefore = Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.ScenesIdentity(stored);
                analyticsWasEnabled = stored.AnalyticsEnabled;
                awardsBefore = Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.AwardTagsService.ConfigurationIdentity(stored);
                leavingBefore = Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.LeavingSoonService.ConfigurationIdentity(stored);
                _answersFrom = Shared.Seerr.ServiceAnswerSource.Of(stored);
                var autoMovieChoice = new Shared.Seerr.AutoMovieChoice(stored);

                var configuration = build(stored);
                if (configuration == null) return false;

                if (!fullSave)
                {
                    Features.ArrSearch.Services.ArrInstanceConfiguration.Saving(configuration);
                    base.UpdateConfiguration(configuration);
                    FollowAnalyticsSwitch(analyticsWasEnabled, onDisk: true);
                    if (Configuration is PluginConfiguration written) saved?.Invoke(written);
                    return true;
                }

                if (configuration is PluginConfiguration incoming && Configuration is PluginConfiguration current)
                {
                    var incomingIncomplete = string.IsNullOrEmpty(incoming.AnalyticsInstallId) || string.IsNullOrEmpty(incoming.AnalyticsInstallSecret);
                    var currentComplete = !string.IsNullOrEmpty(current.AnalyticsInstallId) && !string.IsNullOrEmpty(current.AnalyticsInstallSecret);
                    if (incomingIncomplete && currentComplete)
                    {
                        incoming.AnalyticsInstallId = current.AnalyticsInstallId;
                        incoming.AnalyticsInstallSecret = current.AnalyticsInstallSecret;
                    }
                    if (incoming.AnalyticsLastReportedAt == 0 && current.AnalyticsLastReportedAt != 0)
                    {
                        incoming.AnalyticsLastReportedAt = current.AnalyticsLastReportedAt;
                        incoming.AnalyticsLastPayloadJson = current.AnalyticsLastPayloadJson;
                        incoming.AnalyticsLastReportedPluginVersion = current.AnalyticsLastReportedPluginVersion;
                        incoming.AnalyticsLastReportedJellyfinTarget = current.AnalyticsLastReportedJellyfinTarget;
                        incoming.AnalyticsLastReportedJellyfinVersion = current.AnalyticsLastReportedJellyfinVersion;
                    }
                }

                // Status Tags day windows: the config page clamps them too, but a
                // save can come from anywhere (API, restored backup).
                if (configuration is PluginConfiguration statusTagsConfig)
                {
                    statusTagsConfig.StatusTagsJustAddedDays = Math.Clamp(statusTagsConfig.StatusTagsJustAddedDays, 1, 365);
                    statusTagsConfig.StatusTagsNewReleaseDays = Math.Clamp(statusTagsConfig.StatusTagsNewReleaseDays, 1, 365);
                }

                // Leaving soon source (Services tab, Maintainerr): a value the field's contract refuses keeps the
                // stored one, since a save can come from anywhere (API, restored backup).
                if (configuration is PluginConfiguration leavingConfig)
                {
                    var leavingProblems = Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.LeavingSoonSources.NormalizeSource(leavingConfig, Configuration);
                    foreach (var problem in leavingProblems)
                        _logger.Warning($"Jellyfin Enhanced: Leaving soon setting not saved ({problem}); keeping the current value.");
                }

                // Logos tag group: unknown modes, regions and maximums fall back to the defaults.
                if (configuration is PluginConfiguration logosConfig) LogoTagRules.Normalize(logosConfig);
                // Custom tag rules: unknown match types dropped, values and labels trimmed,
                // repeated rules collapsed, at most 20 (a save can come from anywhere).
                // The rule id key is the server's: the stored one wins over a posted one.
                if (configuration is PluginConfiguration customTagsConfig)
                {
                    customTagsConfig.CustomTagRules = CustomTagRuleSet.Normalize(customTagsConfig.CustomTagRules);
                    customTagsConfig.CustomTagRuleKey = EnsureCustomTagRuleKey(customTagsConfig, Configuration);
                }

                // Tag Styles: only a valid document is stored (normalised to version 2); anything
                // else keeps the current one, since a save can come from anywhere (API, restored backup).
                if (configuration is PluginConfiguration stylesConfig
                    && !Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.TagStyleSet.ApplyToSave(stylesConfig, Configuration, out var styleError))
                {
                    _logger.Warning($"Jellyfin Enhanced: Tag Styles not saved ({styleError}); keeping the current styles.");
                }

                if (configuration is PluginConfiguration choosing) autoMovieChoice.Keep(choosing);
                Features.ArrSearch.Services.ArrInstanceConfiguration.Saving(configuration);
                // Before the switch is on for all who read it: writing it can take long, or fail.
                if (!analyticsWasEnabled && configuration is PluginConfiguration { AnalyticsEnabled: true }) _analyticsReportingService.SwitchOnUnwritten = true;
                var onDisk = false;
                try
                {
                    base.UpdateConfiguration(configuration);
                    onDisk = true;
                }
                finally
                {
                    // Before everything else a save brings about, which may wait for a file, and also when the
                    // configuration could not be written: the switch has moved for all who read it.
                    FollowAnalyticsSwitch(analyticsWasEnabled, onDisk);
                }

                if (Configuration is PluginConfiguration normalised) saved?.Invoke(normalised);
            }
            CheckPluginPages(_applicationPaths, _serverConfigurationManager, 1);

            // The transitions themselves run on a serialized background queue in
            // TagCacheService (the save request must not block behind cache work).
            if (tagCacheWasEnabled != (Configuration?.TagCacheServerMode == true))
            {
                Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.Instance?.QueueServerModeTransition();
            }

            // A tag type, native poster tags or the audio language sync may have
            // been turned on (the idle cache comes back) or the last one off.
            Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.Instance?.OnAdminSettingsChanged();

            // The Logos switch, modes, region or maximum may have changed what cache entries carry.
            Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.Instance?.OnLogoSettingsChanged();
            if (scenesBefore != Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.ScenesIdentity(Configuration)) Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.Instance?.OnScenesSettingsChanged();
            // Custom tag rules that match differently re-match the cache in the background.
            Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.Instance?.QueueCustomTagRefreshIfStale();

            // Removing an MDBList key also retires the scores the entries carry; a key or a named source that is new has them looked up.
            if (Configuration != null && scoresBefore != Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.RatingSourceDemand(Configuration))
                Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.Instance?.QueueSourceRatings();

            // The entries of a library that is kept out of the tag cache from now on go; those of one that is back are built.
            if (librariesBefore != Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.ExcludedLibraries(Configuration))
                Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.Instance?.QueueLibraryChange();

            if (awardsBefore != Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.AwardTagsService.ConfigurationIdentity(Configuration))
            {
                // Turned on (or its providers changed) with nothing fetched yet: fetched now, not at the nightly run.
                Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.Instance?.OnAwardSettingsChanged();
            }

            // A new Leaving soon source (URL, key or names) is read in the background.
            if (leavingBefore != Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.LeavingSoonService.ConfigurationIdentity(Configuration))
                Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services.TagCacheService.Instance?.QueueLeavingRefresh();

            return true;
        }

        // Runs under AnalyticsCredentialLock, so it waits for no file and no network.
        private void FollowAnalyticsSwitch(bool wasEnabled, bool onDisk)
        {
            var isEnabled = Configuration?.AnalyticsEnabled == true;
            // ON->OFF: flag this install as opted out on the backend so it
            // drops out of every public view without deleting its history.
            // Queued (not bare Task.Run): a network call must never block a
            // config save, but a quick OFF-then-ON toggle must also never let
            // set_opted_out land AFTER the re-enable's report_stats — that
            // would leave the install flagged opted out on the backend until
            // the next due report, up to a full 7-30 day interval. The queue
            // runs transitions strictly in save order, and each action
            // re-checks the CURRENT enabled state when it actually runs, so a
            // stale transition degrades to a no-op instead of undoing a newer one.
            if (wasEnabled && !isEnabled)
            {
                _analyticsReportingService.SwitchOnUnwritten = false;
                // Kept until the backend has it: a failed request is sent again later, after a restart too.
                _analyticsReportingService.MarkOptOutPending();
                QueueAnalyticsTransition("flag analytics opt-out", async () =>
                {
                    var config = Configuration;
                    if (config == null || config.AnalyticsEnabled) return; // re-enabled meanwhile; opt-out is moot
                    await _analyticsReportingService.SendOptOutAsync(config, CancellationToken.None).ConfigureAwait(false);
                });
            }

            // OFF->ON: always force an immediate report rather than deferring to
            // ReportIfDueAsync's interval/version check. On a first-ever opt-in
            // that check would say "due" anyway, but on a disable-then-re-enable
            // AnalyticsLastReportedAt/AnalyticsLastReportedPluginVersion still
            // hold values from before the disable, so the check can say "not
            // due" and skip sending, which would also leave opted_out=true on
            // the backend forever, since only a real report_stats call clears it.
            if (!wasEnabled && isEnabled)
            {
                // Consent boundary: clear pre-consent counters SYNCHRONOUSLY,
                // before the enabled=true state is acted on by anything else.
                // Done here rather than inside the queued ForceSend so the
                // daily scheduled send can't slip in between enable and the
                // queued transition and ship a previous consent window's
                // counters with a months-old period start.
                _analyticsReportingService.ResetCountersForConsentBoundary();
            }

            if (isEnabled && onDisk && _analyticsReportingService.SwitchOnUnwritten)
            {
                _analyticsReportingService.SwitchOnUnwritten = false;
                _analyticsReportingService.ClearOptOutPending();
                QueueAnalyticsTransition("send initial analytics report", () =>
                    _analyticsReportingService.ForceSendAsync(CancellationToken.None));
            }
        }

        /// <summary>
        /// The configuration write lock. Every configuration write builds and
        /// saves under it through the UpdateConfiguration overload taking a
        /// builder: full saves and Media Tags field patches (which swap in a new
        /// object) and the in-place bookkeeping writes (maintenance toggle clear,
        /// translation refresh signal, AnalyticsReportingService's post-HTTP
        /// credential/report state, the startup shortcut backfill), so no write
        /// can land on an object another write is replacing. Named for its first
        /// job: guarding the Analytics install credentials across the swap.
        /// </summary>
        internal static readonly object AnalyticsCredentialLock = new object();

        private readonly object _analyticsTransitionLock = new object();
        private Task _analyticsTransitionChain = Task.CompletedTask;

        /// <summary>
        /// Chains analytics opt-in/opt-out side effects so they run strictly in
        /// the order the admin's saves produced them, off the request thread.
        /// The chain can never fault: each link swallows and logs its own
        /// errors, so one failed transition can't block every later one.
        /// </summary>
        private void QueueAnalyticsTransition(string description, Func<Task> action)
        {
            lock (_analyticsTransitionLock)
            {
                var previous = _analyticsTransitionChain;
                _analyticsTransitionChain = Task.Run(async () =>
                {
                    await previous.ConfigureAwait(false);
                    try
                    {
                        await action().ConfigureAwait(false);
                    }
                    catch (OperationCanceledException)
                    {
                        // Shutdown path, silent.
                    }
                    catch (Exception ex)
                    {
                        _logger.Warning($"Jellyfin Enhanced: failed to {description}: {ex.Message}");
                    }
                });
            }
        }
        // Read, changed and written as one: two at once would each write what the other did not know of.
        private static readonly object IndexHtmlLock = new();

        private void CleanupOldScript()
        {
            lock (IndexHtmlLock) RemoveOldScript();
        }

        private void RemoveOldScript()
        {
            try
            {
                var indexPath = IndexHtmlPath;
                if (!File.Exists(indexPath))
                {
                    _logger.Error($"Could not find index.html at path: {indexPath}");
                    return;
                }

                var content = File.ReadAllText(indexPath);
                var regex = new Regex($"<script[^>]*plugin=[\"']{Name}[\"'][^>]*>\\s*</script>\\n?");

                if (regex.IsMatch(content))
                {
                    _logger.Info("Found old Jellyfin Enhanced script tag in index.html. Removing it now.");
                    content = regex.Replace(content, string.Empty);
                    WholeFile.Replace(indexPath, content);
                    _logger.Info("Successfully removed old script tag.");
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"Error during cleanup of old script from index.html: {ex.Message}");
            }
        }

        private static readonly object PluginPagesLock = new();

        private void CheckPluginPages(IApplicationPaths applicationPaths, IServerConfigurationManager serverConfigurationManager, int pluginPageConfigVersion)
        {
            string? pluginPagesConfig = null;
            try
            {
            pluginPagesConfig = Path.Combine(applicationPaths.PluginConfigurationsPath, "Jellyfin.Plugin.PluginPages", "config.json");
            // Two saves at once must not read the same file and drop each other's page.
            lock (PluginPagesLock)
            {
            // The file as it is, or null when there is none. One that does not parse is left alone (the catch below).
            JObject? stored = File.Exists(pluginPagesConfig) ? JObject.Parse(File.ReadAllText(pluginPagesConfig)) : null;
            JObject config = (JObject?)stored?.DeepClone() ?? new JObject();

            if (!config.ContainsKey("pages"))
            {
                config.Add("pages", new JArray());
            }

            var namespaceName = typeof(JellyfinEnhanced).Namespace;

            JObject? hssPageConfig = config.Value<JArray>("pages")!.FirstOrDefault(x =>
                x.Value<string>("Id") == namespaceName) as JObject;

            if (hssPageConfig != null)
            {
                if ((hssPageConfig.Value<int?>("Version") ?? 0) < pluginPageConfigVersion)
                {
                    config.Value<JArray>("pages")!.Remove(hssPageConfig);
                }
            }

            Assembly? pluginPagesAssembly = AssemblyLoadContext.All.SelectMany(x => x.Assemblies).FirstOrDefault(x => x.FullName?.Contains("Jellyfin.Plugin.PluginPages") ?? false);

            Version earliestVersionWithSubUrls = new Version("2.4.1.0");
            bool supportsSubUrls = pluginPagesAssembly != null && pluginPagesAssembly.GetName().Version >= earliestVersionWithSubUrls;

            string rootUrl = serverConfigurationManager.GetNetworkConfiguration().BaseUrl.TrimStart('/').Trim();
            if (!string.IsNullOrEmpty(rootUrl))
            {
                rootUrl = $"/{rootUrl}";
            }

            var pluginConfig = Configuration;

            bool calendarExists = config.Value<JArray>("pages")!
                .Any(x => x.Value<string>("Id") == $"{namespaceName}.CalendarPage");

            bool downloadsExists = config.Value<JArray>("pages")!
                .Any(x => x.Value<string>("Id") == $"{namespaceName}.DownloadsPage");

            bool bookmarksExists = config.Value<JArray>("pages")!
                .Any(x => x.Value<string>("Id") == $"{namespaceName}.BookmarksPage");

            bool hiddenContentExists = config.Value<JArray>("pages")!
                .Any(x => x.Value<string>("Id") == $"{namespaceName}.HiddenContentPage");

            bool activityFeedExists = config.Value<JArray>("pages")!
                .Any(x => x.Value<string>("Id") == $"{namespaceName}.ActivityPage");

            bool catchUpExists = config.Value<JArray>("pages")!
                .Any(x => x.Value<string>("Id") == $"{namespaceName}.CatchUpPage");
            bool leavingSoonExists = config.Value<JArray>("pages")!
                .Any(x => x.Value<string>("Id") == $"{namespaceName}.LeavingSoonPage");

            bool recommendationsExists = config.Value<JArray>("pages")!
                .Any(x => x.Value<string>("Id") == $"{namespaceName}.RecommendationsPage");

            // Only add calendar page if it's enabled and using plugin pages
            if (!calendarExists && pluginConfig.CalendarPageEnabled && pluginConfig.CalendarUsePluginPages)
            {
                config.Value<JArray>("pages")!.Add(new JObject
                {
                    { "Id", $"{namespaceName}.CalendarPage" },
                    { "Url", $"{(supportsSubUrls ? "" : rootUrl)}/JellyfinEnhanced/calendarPage" },
                    { "DisplayText", "Calendar" },
                    { "Icon", "calendar_today" },
                    { "Version", pluginPageConfigVersion }
                });
            }
            // Remove calendar page if it exists but is now disabled or not using plugin pages
            else if (calendarExists && (!pluginConfig.CalendarPageEnabled || !pluginConfig.CalendarUsePluginPages))
            {
                var calendarPage = config.Value<JArray>("pages")!
                    .FirstOrDefault(x => x.Value<string>("Id") == $"{namespaceName}.CalendarPage");
                if (calendarPage != null)
                {
                    config.Value<JArray>("pages")!.Remove(calendarPage);
                }
            }

            // Only add downloads page if it's enabled and using plugin pages
            if (!downloadsExists && pluginConfig.DownloadsPageEnabled && pluginConfig.DownloadsUsePluginPages)
            {
                config.Value<JArray>("pages")!.Add(new JObject
                {
                    { "Id", $"{namespaceName}.DownloadsPage" },
                    { "Url", $"{(supportsSubUrls ? "" : rootUrl)}/JellyfinEnhanced/downloadsPage" },
                    { "DisplayText", "Requests" },
                    { "Icon", "download" },
                    { "Version", pluginPageConfigVersion }
                });
            }
            // Remove downloads page if it exists but is now disabled or not using plugin pages
            else if (downloadsExists && (!pluginConfig.DownloadsPageEnabled || !pluginConfig.DownloadsUsePluginPages))
            {
                var downloadsPage = config.Value<JArray>("pages")!
                    .FirstOrDefault(x => x.Value<string>("Id") == $"{namespaceName}.DownloadsPage");
                if (downloadsPage != null)
                {
                    config.Value<JArray>("pages")!.Remove(downloadsPage);
                }
            }

            // Only add bookmarks page if it's enabled and using plugin pages
            if (!bookmarksExists && pluginConfig.BookmarksEnabled && pluginConfig.BookmarksUsePluginPages)
            {
                config.Value<JArray>("pages")!.Add(new JObject
                {
                    { "Id", $"{namespaceName}.BookmarksPage" },
                    { "Url", $"{(supportsSubUrls ? "" : rootUrl)}/JellyfinEnhanced/bookmarksPage" },
                    { "DisplayText", "Bookmarks" },
                    { "Icon", "bookmark" },
                    { "Version", pluginPageConfigVersion }
                });
            }
            // Remove bookmarks page if it exists but is now disabled or not using plugin pages
            else if (bookmarksExists && (!pluginConfig.BookmarksEnabled || !pluginConfig.BookmarksUsePluginPages))
            {
                var bookmarksPage = config.Value<JArray>("pages")!
                    .FirstOrDefault(x => x.Value<string>("Id") == $"{namespaceName}.BookmarksPage");
                if (bookmarksPage != null)
                {
                    config.Value<JArray>("pages")!.Remove(bookmarksPage);
                }
            }

            // Only add hidden content page if it's enabled and using plugin pages
            if (!hiddenContentExists && pluginConfig.HiddenContentEnabled && pluginConfig.HiddenContentUsePluginPages)
            {
                config.Value<JArray>("pages")!.Add(new JObject
                {
                    { "Id", $"{namespaceName}.HiddenContentPage" },
                    { "Url", $"{(supportsSubUrls ? "" : rootUrl)}/JellyfinEnhanced/hiddenContentPage" },
                    { "DisplayText", "Hidden Content" },
                    { "Icon", "visibility_off" },
                    { "Version", pluginPageConfigVersion }
                });
            }
            // Remove hidden content page if it exists but is now disabled or not using plugin pages
            else if (hiddenContentExists && (!pluginConfig.HiddenContentEnabled || !pluginConfig.HiddenContentUsePluginPages))
            {
                var hiddenContentPage = config.Value<JArray>("pages")!
                    .FirstOrDefault(x => x.Value<string>("Id") == $"{namespaceName}.HiddenContentPage");
                if (hiddenContentPage != null)
                {
                    config.Value<JArray>("pages")!.Remove(hiddenContentPage);
                }
            }

            // Only add activity feed page if it's enabled and using plugin pages
            if (!activityFeedExists && pluginConfig.ActivityFeedEnabled && pluginConfig.ActivityFeedUsePluginPages)
            {
                config.Value<JArray>("pages")!.Add(new JObject
                {
                    { "Id", $"{namespaceName}.ActivityPage" },
                    { "Url", $"{(supportsSubUrls ? "" : rootUrl)}/JellyfinEnhanced/activityPage" },
                    { "DisplayText", "Activity" },
                    { "Icon", "history" },
                    { "Version", pluginPageConfigVersion }
                });
            }
            // Remove activity feed page if it exists but is now disabled or not using plugin pages
            else if (activityFeedExists && (!pluginConfig.ActivityFeedEnabled || !pluginConfig.ActivityFeedUsePluginPages))
            {
                var activityPage = config.Value<JArray>("pages")!
                    .FirstOrDefault(x => x.Value<string>("Id") == $"{namespaceName}.ActivityPage");
                if (activityPage != null)
                {
                    config.Value<JArray>("pages")!.Remove(activityPage);
                }
            }

            // Only add recommendations page if it's enabled and using plugin pages
            if (!recommendationsExists && pluginConfig.RecommendationsPageEnabled && pluginConfig.RecommendationsUsePluginPages)
            {
                config.Value<JArray>("pages")!.Add(new JObject
                {
                    { "Id", $"{namespaceName}.RecommendationsPage" },
                    { "Url", $"{(supportsSubUrls ? "" : rootUrl)}/JellyfinEnhanced/recommendationsPage" },
                    { "DisplayText", "Recommendations" },
                    { "Icon", "auto_awesome" },
                    { "Version", pluginPageConfigVersion }
                });
            }
            // Remove recommendations page if it exists but is now disabled or not using plugin pages
            else if (recommendationsExists && (!pluginConfig.RecommendationsPageEnabled || !pluginConfig.RecommendationsUsePluginPages))
            {
                var recommendationsPage = config.Value<JArray>("pages")!
                    .FirstOrDefault(x => x.Value<string>("Id") == $"{namespaceName}.RecommendationsPage");
                if (recommendationsPage != null)
                {
                    config.Value<JArray>("pages")!.Remove(recommendationsPage);
                }
            }

            // The Leaving soon page: added when enabled and using Plugin Pages, removed otherwise.
            if (!leavingSoonExists && pluginConfig.LeavingSoonPageEnabled && pluginConfig.LeavingSoonPageUsePluginPages)
            {
                config.Value<JArray>("pages")!.Add(new JObject
                {
                    { "Id", $"{namespaceName}.LeavingSoonPage" },
                    { "Url", $"{(supportsSubUrls ? "" : rootUrl)}/JellyfinEnhanced/leavingSoonPage" },
                    { "DisplayText", "Leaving Soon" },
                    { "Icon", "auto_delete" },
                    { "Version", pluginPageConfigVersion }
                });
            }
            else if (leavingSoonExists && (!pluginConfig.LeavingSoonPageEnabled || !pluginConfig.LeavingSoonPageUsePluginPages))
            {
                var leavingSoonPage = config.Value<JArray>("pages")!
                    .FirstOrDefault(x => x.Value<string>("Id") == $"{namespaceName}.LeavingSoonPage");
                if (leavingSoonPage != null)
                {
                    config.Value<JArray>("pages")!.Remove(leavingSoonPage);
                }
            }

            // Only add the catch up page if it's enabled and using plugin pages
            if (!catchUpExists && pluginConfig.CatchUpEnabled && pluginConfig.CatchUpUsePluginPages)
            {
                config.Value<JArray>("pages")!.Add(new JObject
                {
                    { "Id", $"{namespaceName}.CatchUpPage" },
                    { "Url", $"{(supportsSubUrls ? "" : rootUrl)}/JellyfinEnhanced/catchUpPage" },
                    { "DisplayText", "Catch Up" },
                    { "Icon", "style" },
                    { "Version", pluginPageConfigVersion }
                });
            }
            // Remove the catch up page if it exists but is now disabled or not using plugin pages
            else if (catchUpExists && (!pluginConfig.CatchUpEnabled || !pluginConfig.CatchUpUsePluginPages))
            {
                var catchUpPage = config.Value<JArray>("pages")!
                    .FirstOrDefault(x => x.Value<string>("Id") == $"{namespaceName}.CatchUpPage");
                if (catchUpPage != null)
                {
                    config.Value<JArray>("pages")!.Remove(catchUpPage);
                }
            }

            // Written only for a change, and not made at all for a Plugin Pages that is not there and has no page to show.
            var wanted = stored != null || pluginPagesAssembly != null || config.Value<JArray>("pages")!.Count > 0;
            if (wanted && !JToken.DeepEquals(stored, config))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(pluginPagesConfig)!);
                // Another plugin's file: it keeps the rights it has.
                WholeFile.Replace(pluginPagesConfig, config.ToString(Formatting.Indented), madeByJellyfin: true);
            }

            // Plugin Pages 3.0+ can register pages live. Older versions read config.json on restart.
            var pluginInterface = pluginPagesAssembly?.GetType("Jellyfin.Plugin.PluginPages.PluginInterface");
            var registerPage = pluginInterface?.GetMethod("RegisterPage");
            var removePage = pluginInterface?.GetMethod("RemovePage");
            // On server start Jellyfin builds plugins in name order, so this can run before Plugin Pages is
            // constructed. Its static methods then hit a null Instance; config.json above is what it reads on start.
            var pluginPagesInstance = pluginPagesAssembly?.GetType("Jellyfin.Plugin.PluginPages.PluginPagesPlugin")
                ?.GetProperty("Instance", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static);
            var pluginPagesNotConstructed = pluginPagesInstance != null && pluginPagesInstance.GetValue(null) == null;
            if (registerPage != null && removePage != null && !pluginPagesNotConstructed)
            {
                try
                {
                    foreach (var suffix in new[] { "CalendarPage", "DownloadsPage", "BookmarksPage", "HiddenContentPage", "ActivityPage", "CatchUpPage", "LeavingSoonPage", "RecommendationsPage" })
                    {
                        var id = $"{namespaceName}.{suffix}";
                        removePage.Invoke(null, new object[] { id });
                        var page = config.Value<JArray>("pages")!.FirstOrDefault(x => x.Value<string>("Id") == id);
                        if (page != null)
                        {
                            registerPage.Invoke(null, new object[] { page });
                        }
                    }
                }
                catch (Exception ex)
                {
                    _logger.Warning($"Could not update Plugin Pages live, a restart is needed: {ex.InnerException?.Message ?? ex.Message}");
                }
            }
            }
            }
            catch (Exception ex)
            {
                _logger.Error($"Could not update the Plugin Pages configuration {pluginPagesConfig}: {ex.Message}");
            }
        }
        private void UpdateIndexHtml(bool inject)
        {
            lock (IndexHtmlLock) WriteIndexHtml(inject);
        }

        private void WriteIndexHtml(bool inject)
        {
            try
            {
                var indexPath = IndexHtmlPath;
                if (!File.Exists(indexPath))
                {
                    _logger.Error($"Could not find index.html at path: {indexPath}");
                    return;
                }

                var content = File.ReadAllText(indexPath);
                var scriptTag = BuildScriptTag();
                var regex = new Regex($"<script[^>]*plugin=[\"']{Name}[\"'][^>]*>\\s*</script>\\n?");

                // Remove any old versions of the script tag first
                content = regex.Replace(content, string.Empty);

                if (inject)
                {
                    var closingBodyTag = "</body>";
                    if (content.Contains(closingBodyTag))
                    {
                        content = content.Replace(closingBodyTag, $"{scriptTag}\n{closingBodyTag}");
                        _logger.Info($"Successfully injected/updated the {PluginName} script.");
                    }
                    else
                    {
                        _logger.Warning("Could not find </body> tag in index.html. Script not injected.");
                        return; // Return early if injection point not found
                    }
                }
                else
                {
                    _logger.Info($"Successfully removed the {PluginName} script from index.html during uninstall.");
                }

                WholeFile.Replace(indexPath, content);
            }
            catch (Exception ex)
            {
                _logger.Error($"Error while trying to update index.html: {ex.Message}");
            }
        }

        public IEnumerable<PluginPageInfo> GetPages()
        {
            return new[]
            {
                new PluginPageInfo
                {
                    Name = this.Name,
                    DisplayName = "Jellyfin Enhanced",
                    EnableInMainMenu = true,
                    EmbeddedResourcePath = "Jellyfin.Plugin.JellyfinEnhanced.Configuration.configPage.html",
                    // MenuIcon was previously ignored - jellyfin-web hardcoded <Folder /> regardless of
                    // this value. Jellyfin 12 reads it https://github.com/jellyfin/jellyfin-web/commit/ca55f7998bb774b3c05af3ae410b1b24f72805a5
                    MenuIcon = "tune"
                },
                // The old address of the Media Tags settings, now the Media Tags tab of the page above:
                // a redirect only (bookmarks, older links), not in the dashboard menu.
                new PluginPageInfo
                {
                    Name = "JellyfinEnhancedMediaTags",
                    DisplayName = "Jellyfin Enhanced: Media Tags",
                    EnableInMainMenu = false,
                    EmbeddedResourcePath = "Jellyfin.Plugin.JellyfinEnhanced.Configuration.mediaTagsPage.html",
                }
            };
        }

        public IEnumerable<PluginPageInfo> GetViews()
        {
            return new[]
            {
                new PluginPageInfo {
                    Name = "calendarPage",
                    EmbeddedResourcePath = $"{GetType().Namespace}.PluginPages.CalendarPage.html"
                },
                new PluginPageInfo {
                    Name = "downloadsPage",
                    EmbeddedResourcePath = $"{GetType().Namespace}.PluginPages.DownloadsPage.html"
                },
                new PluginPageInfo {
                    Name = "bookmarksPage",
                    EmbeddedResourcePath = $"{GetType().Namespace}.PluginPages.BookmarksPage.html"
                },
                new PluginPageInfo {
                    Name = "hiddenContentPage",
                    EmbeddedResourcePath = $"{GetType().Namespace}.PluginPages.HiddenContentPage.html"
                },
                new PluginPageInfo {
                    Name = "recommendationsPage",
                    EmbeddedResourcePath = $"{GetType().Namespace}.PluginPages.RecommendationsPage.html"
                },
                new PluginPageInfo {
                    Name = "activityPage",
                    EmbeddedResourcePath = $"{GetType().Namespace}.PluginPages.ActivityPage.html"
                },
                new PluginPageInfo {
                    Name = "catchUpPage",
                    EmbeddedResourcePath = $"{GetType().Namespace}.PluginPages.CatchUpPage.html"
                },
                new PluginPageInfo {
                    Name = "leavingSoonPage",
                    EmbeddedResourcePath = $"{GetType().Namespace}.PluginPages.LeavingSoonPage.html"
                }
            };
        }
    }
}