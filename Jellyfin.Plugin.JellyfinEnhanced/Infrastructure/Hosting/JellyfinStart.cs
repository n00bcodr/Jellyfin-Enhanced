using MediaBrowser.Controller;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Hosting
{
    /// <summary>
    /// The web server and the scheduled tasks run before Jellyfin is done with its own start, which has the processor to
    /// itself: on a small server work of JE would make everybody wait longer for Jellyfin.
    /// </summary>
    internal static class JellyfinStart
    {
        private static readonly TimeSpan LookAgain = TimeSpan.FromMilliseconds(50);

        /// <summary>Ends once Jellyfin answers. No thread is held until then.</summary>
        public static async Task DoneAsync(IServerApplicationHost? jellyfin, CancellationToken stopping)
        {
            while (jellyfin is { CoreStartupHasCompleted: false }) await Task.Delay(LookAgain, stopping).ConfigureAwait(false);
        }
    }
}
