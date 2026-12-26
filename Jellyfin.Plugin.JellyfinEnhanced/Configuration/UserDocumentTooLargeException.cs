using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.JellyfinEnhanced.Configuration
{
    /// <summary>
    /// A save would make one user's file larger than <see cref="UserConfigurationManager.MaxDocumentBytes"/>. Nothing was
    /// written. A route lets it through: it is answered with 413, as a request body over its limit is.
    /// </summary>
    public sealed class UserDocumentTooLargeException(string fileName)
        : BadHttpRequestException($"'{fileName}' would become too large; nothing was saved.", StatusCodes.Status413PayloadTooLarge);
}
