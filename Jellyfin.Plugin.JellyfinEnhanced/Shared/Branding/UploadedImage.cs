using System;
using System.IO;
using System.Text;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Branding
{
    /// <summary>
    /// A picture an administrator uploaded, which everybody's browser gets from Jellyfin's own address: it is stored only
    /// when its content is a picture, whatever it is called, and served so that it can do nothing but be looked at.
    /// </summary>
    internal static class UploadedImage
    {
        /// <summary>The largest one, in bytes.</summary>
        internal const long MaxBytes = 10 * 1024 * 1024;

        /// <summary>Whether the content is a picture a browser may show: PNG, JPEG, GIF, WebP, SVG, or an icon, BMP or AVIF file.</summary>
        /// <param name="content">The content, from its start.</param>
        internal static bool IsImage(Stream content)
        {
            var head = new byte[12];
            var read = content.ReadAtLeast(head, head.Length, throwOnEndOfStream: false);
            content.Position = 0;
            if (read == head.Length)
            {
                // An icon file names how many pictures it has.
                if (head[0] == 0 && head[1] == 0 && head[2] == 1 && head[3] == 0 && (head[4] | head[5]) != 0) return true;
                if (head[0] == (byte)'B' && head[1] == (byte)'M') return true;
                if (Encoding.ASCII.GetString(head, 4, 8) is "ftypavif" or "ftypavis") return true;
            }

            return ElsewhereBrandingIcon.Sniff(content) != null;
        }

        /// <summary>Opened by its own address, the picture runs no script and loads nothing, and no browser takes it for anything else.</summary>
        /// <param name="headers">The answer's headers.</param>
        internal static void OnlyToLookAt(IHeaderDictionary headers)
        {
            headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
            headers["X-Content-Type-Options"] = "nosniff";
        }
    }
}
