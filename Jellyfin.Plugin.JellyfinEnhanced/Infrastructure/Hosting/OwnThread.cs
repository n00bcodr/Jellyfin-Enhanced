namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Hosting
{
    /// <summary>
    /// For long work while the server starts. .NET's shared pool begins with one thread for each processor and adds another
    /// about every half second, and Jellyfin's own start runs on one of them. On two processors, work of JE that keeps the
    /// other for a second leaves nobody to read what ffmpeg answers, and Jellyfin's start stands still.
    /// </summary>
    internal static class OwnThread
    {
        public static Task Run(Action work, CancellationToken cancellationToken = default) => Task.Factory.StartNew(work, cancellationToken, TaskCreationOptions.LongRunning, TaskScheduler.Default);

        public static Task<T> Run<T>(Func<T> work) => Task.Factory.StartNew(work, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
    }
}
