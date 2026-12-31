using System;
using System.IO;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using MediaBrowser.Controller;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Host
{
    /// <summary>
    /// Says whether the running server is one this DLL supports, and whether the plugin file on disk
    /// is still the one Jellyfin loaded.
    ///
    /// The plugin targets Jellyfin 12 only. Jellyfin's plugin loader enforces only a LOWER ABI bound
    /// (targetAbi &lt;= server version), so a Jellyfin 13 host would load this build without complaint
    /// and fail later on a changed server API. Nothing in Jellyfin tells the admin why; this service does.
    ///
    /// Depends only on IServerApplicationHost, which Jellyfin registers before any plugin service,
    /// so this check itself can never be the first thing to throw on an unsupported host.
    /// </summary>
    public class HostCompatibilityService
    {
        /// <summary>Build target reported by analytics and build attestation ("jf10" came from releases that also built for 10.11).</summary>
        public const string BuiltFor = "jf12";

        /// <summary>Public releases page, where a release that supports a newer Jellyfin line will be listed.</summary>
        public const string ReleasesUrl = "https://github.com/n00bcodr/Jellyfin-Enhanced/releases";

        private readonly IServerApplicationHost _appHost;

        public HostCompatibilityService(IServerApplicationHost appHost)
        {
            _appHost = appHost;
        }

        /// <summary>Assembly version of the running server (12.0.0-rc1 reports 12.0.0.0).</summary>
        public Version HostVersion => _appHost.ApplicationVersion;

        /// <summary>Human-readable server version, e.g. "12.0.0".</summary>
        public string HostVersionString => _appHost.ApplicationVersionString;

        /// <summary>True when the host is newer than the Jellyfin line this build supports (13 and newer).</summary>
        public bool IsHostUnsupported => HostVersion.Major >= 13;

        /// <summary>
        /// True when the plugin file on disk differs from the module running in memory.
        /// Rechecked on every access; unreadable or unavailable metadata is treated as not stale.
        /// </summary>
        public bool IsStale
        {
            get
            {
                try
                {
                    var assembly = typeof(HostCompatibilityService).Assembly;
                    return IsAssemblyStale(assembly.Location, assembly.ManifestModule.ModuleVersionId);
                }
                catch
                {
                    return false;
                }
            }
        }

        internal static bool IsAssemblyStale(string? location, Guid loadedMvid)
        {
            try
            {
                if (string.IsNullOrEmpty(location)) return false;

                // Jellyfin can replace the same path while the old image stays mapped.
                // Read only metadata, without blocking replacement or loading another assembly.
                using var stream = File.Open(location, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                using var peReader = new PEReader(stream, PEStreamOptions.PrefetchMetadata);
                if (!peReader.HasMetadata) return false;
                var metadata = peReader.GetMetadataReader();
                var mvid = metadata.GetModuleDefinition().Mvid;
                return !mvid.IsNil && metadata.GetGuid(mvid) != loadedMvid;
            }
            catch
            {
                return false;
            }
        }

        /// <summary>
        /// One-line diagnosis for the log and administrator diagnostics endpoint, using an
        /// already computed stale state so the condition and the message agree.
        /// </summary>
        /// <param name="isStale">Whether the plugin file on disk differs from the running module.</param>
        /// <param name="includeReleasesLink">Name the releases page (the log); the config page shows its own link.</param>
        /// <returns>The diagnosis, or null when the host is supported and the file is not stale.</returns>
        public string? GetCompatibilityMessage(bool isStale, bool includeReleasesLink = false)
        {
            if (IsHostUnsupported)
            {
                var unsupported = $"This release of Jellyfin Enhanced does not support Jellyfin {HostVersion.Major}.x yet " +
                    $"(the server is Jellyfin {HostVersionString}; this copy was built for Jellyfin 12.x). " +
                    "Features may fail unpredictably. Stay on Jellyfin 12.x" +
                    // The config page shows its own releases link under the message.
                    (includeReleasesLink
                        ? $" until a Jellyfin Enhanced release lists Jellyfin {HostVersion.Major} support; see {ReleasesUrl}."
                        : ".");
                return isStale
                    ? unsupported + " The plugin file on disk was also replaced after Jellyfin loaded it; stop and start " +
                      "the Jellyfin service or container (e.g. systemctl restart jellyfin, docker restart <container>) to load it."
                    : unsupported;
            }

            // A reinstall can write the same path (same version folder, same file name), and Jellyfin's
            // in-process dashboard restart then keeps running the image it already has mapped (issue #948).
            return isStale
                ? "The plugin file on disk was replaced after Jellyfin loaded it, but Jellyfin is still " +
                  "running the old copy from memory and a dashboard restart keeps it loaded. Stop and start the " +
                  "Jellyfin service or container (e.g. systemctl restart jellyfin, docker restart <container>) to load it."
                : null;
        }
    }
}
