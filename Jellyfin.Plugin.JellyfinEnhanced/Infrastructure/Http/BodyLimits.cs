namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http
{
    /// <summary>
    /// How many bytes a request body may have. They are against a flood: nobody with a large library or years of bookmarks
    /// comes near one. <see cref="JeControllerBase"/> sets <see cref="Default"/> for every route;
    /// a route that has to take more says so with its own <c>[RequestSizeLimit]</c>. Over the limit the answer is 413
    /// (<see cref="TooLargeBodyAttribute"/>), before the body is parsed.
    /// </summary>
    public static class BodyLimits
    {
        /// <summary>Any route that says nothing else.</summary>
        public const long Default = 1024 * 1024;

        /// <summary>An event or a click: a few ids and words.</summary>
        public const long Event = 64 * 1024;

        /// <summary>A list with one short line for each user or title, or a user's settings.</summary>
        public const long List = 16 * 1024 * 1024;

        /// <summary>The events of a whole calendar view.</summary>
        public const long CalendarView = 16 * 1024 * 1024;

        /// <summary>A user's whole bookmarks or hidden titles. It is what Jellyfin's web server takes by itself; no route takes more than that.</summary>
        public const long UserDocument = 30_000_000;

        /// <summary>A branding image of 10 MB and the form around it.</summary>
        public const long BrandingUpload = (10 * 1024 * 1024) + (64 * 1024);
    }
}
