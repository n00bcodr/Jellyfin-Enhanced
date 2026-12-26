using System;
using System.Linq;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Logging;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// What separates two addresses in the Seerr URL(s) setting. The setting asks for one per line; some features have always
    /// taken a comma too. The difference is kept, because a list with commas would otherwise start to reach other addresses.
    /// </summary>
    internal enum SeerrAddressSeparators
    {
        /// <summary>One address per line: a comma is part of the address.</summary>
        Lines,

        /// <summary>One address per line, or several on a line with commas between them.</summary>
        LinesAndCommas,
    }

    /// <summary>Reads the Seerr URL(s) setting (<c>JellyseerrUrls</c>).</summary>
    internal static partial class SeerrAddresses
    {
        private static readonly char[] Lines = ['\r', '\n'];

        // A comma with an "@" still to come is part of a sign-in, as the settings page reads it too.
        [GeneratedRegex(@"[\r\n]|,(?!(?:(?!://)[^\r\n])*@)", RegexOptions.CultureInvariant, 1000)]
        private static partial Regex LinesAndCommas();

        /// <summary>The configured addresses in their order, without surrounding spaces, trailing slashes and blank entries. They are not checked.</summary>
        /// <param name="configured">The setting's text.</param>
        /// <param name="separators">What separates two addresses.</param>
        /// <returns>The addresses; empty when there is none.</returns>
        internal static string[] Parse(string? configured, SeerrAddressSeparators separators)
        {
            configured ??= string.Empty;
            var addresses = (separators == SeerrAddressSeparators.Lines ? configured.Split(Lines) : LinesAndCommas().Split(configured))
                .Select(address => address.Trim().TrimEnd('/'))
                .Where(address => address.Length > 0)
                .ToArray();
            foreach (var address in addresses) LogText.KeepSignInOut(address);
            return addresses;
        }
    }
}
