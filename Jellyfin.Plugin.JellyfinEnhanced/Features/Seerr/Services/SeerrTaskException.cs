using System;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services
{
    /// <summary>
    /// A Seerr task could not do its work, or not for everybody. Jellyfin then shows the run as failed in Scheduled Tasks, and
    /// this text in its Activity list: a Seerr that stays down is noticed there, not only in the log.
    /// </summary>
    internal sealed class SeerrTaskException(string what)
        : InvalidOperationException($"{what} It is tried again at the next run; the Jellyfin Enhanced log says why.")
    {
        internal static void ThrowIfUsersFailed(int users)
        {
            if (users > 0) throw new SeerrTaskException($"{users} user(s) could not be synced.");
        }
    }
}
