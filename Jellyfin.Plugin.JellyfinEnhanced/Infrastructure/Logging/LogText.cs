using System;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Logging
{
    /// <summary>
    /// What a message may look like in a log. People post their logs when they ask for help, so no key and no password is
    /// in it, whatever the message was made of; and it is one line of a sensible length, whatever a name in it holds.
    /// </summary>
    internal static partial class LogText
    {
        /// <summary>The longest message; what an error of a server's answer may quote is far shorter.</summary>
        internal const int MostCharacters = 16_000;

        private const string Hidden = "***";

        private const int MostSignIns = 64;
        private static readonly object Adding = new();
        private static (string Text, string Shown)[] _newest = [];
        private static volatile (string Text, string Shown)[] _signIns = [];

        /// <summary>The message as it is written.</summary>
        /// <param name="message">What is to be logged.</param>
        internal static string Safe(string? message)
        {
            if (string.IsNullOrEmpty(message)) return string.Empty;

            var signIns = _signIns;
            foreach (var (text, shown) in signIns) if (shown != Hidden) message = message.Replace(text, shown, StringComparison.Ordinal);

            var cut = message.Length - MostCharacters;
            if (cut > 0) message = message[..MostCharacters];

            // Most messages have none of these, and there are many messages.
            if (message.Contains("://", StringComparison.Ordinal)) message = SignInOfAddress().Replace(message, "://" + Hidden + "@");
            if (message.Contains('=', StringComparison.Ordinal)) message = NamedInAddress().Replace(message, "$1" + Hidden);
            if (message.Contains("\":", StringComparison.Ordinal) || message.Contains("\" :", StringComparison.Ordinal)) message = NamedInJson().Replace(message, "$1\"" + Hidden + "\"");

            // Beginnings last: without its beginning the rest of a sign-in is not recognised any more.
            foreach (var (text, shown) in signIns) if (shown == Hidden) message = message.Replace(text, shown, StringComparison.Ordinal);

            message = OnOneLine(message);
            return cut > 0 ? string.Create(CultureInfo.InvariantCulture, $"{message}… ({cut} more characters)") : message;
        }

        /// <summary>
        /// Keeps the sign-in of an address out of every message from now on. A finished message does not say where a password
        /// with a space, a slash or a comma in it ends; whoever has the address by itself knows. An address that JE is about to
        /// ask comes by here, whoever writes about it later (<c>ArrUrlGuard</c>, <c>SeerrAddresses</c>).
        /// </summary>
        /// <param name="address">The address as somebody typed it; it may lack its "http://".</param>
        internal static void KeepSignInOut(string? address)
        {
            if (address == null || address.LastIndexOf('@') is not (> 0 and var end)) return;
            var scheme = address.IndexOf("://", StringComparison.Ordinal);
            var signIn = address[(scheme >= 0 && scheme < end ? scheme + 3 : 0)..(end + 1)].TrimStart();
            if (signIn.Length < 2) return;
            Keep((signIn, Hidden + "@"));

            // For .NET the computer's name and port end at the first "/", "?" or "#", also inside a password. Its own messages
            // name them without the rest: "Connection refused (anna:2024)".
            if (signIn.AsSpan().IndexOfAny("/?#\\") > 0 && Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.IdnHost.Length > 0)
            {
                Keep((string.Create(CultureInfo.InvariantCulture, $"{uri.IdnHost}:{uri.Port}"), Hidden));
                Keep((string.Create(CultureInfo.InvariantCulture, $"{uri.Host}:{uri.Port}"), Hidden)); // the same but for a name like "jürgen"
            }
        }

        private static void Keep((string Text, string Shown) part)
        {
            if (Array.IndexOf(_signIns, part) >= 0) return;
            lock (Adding)
            {
                // The newest ones, the longest first, because one can be in another. One that had to go comes back with its next use.
                if (Array.IndexOf(_signIns, part) < 0) _newest = [part, .. _newest.Take(MostSignIns - 1)];
                _signIns = [.. _newest.OrderByDescending(known => known.Text.Length)];
            }
        }

        // A line break would begin a line that looks like one of JE's own, and other control characters do things
        // to the terminal the log is read in.
        private static string OnOneLine(string message)
        {
            StringBuilder? text = null;
            for (var i = 0; i < message.Length; i++)
            {
                var c = message[i];
                var shown = c switch
                {
                    '\t' => null,
                    '\r' => "\\r",
                    '\n' => "\\n",
                    '\u2028' or '\u2029' => string.Create(CultureInfo.InvariantCulture, $"\\u{(int)c:x4}"),
                    _ when char.IsControl(c) => string.Create(CultureInfo.InvariantCulture, $"\\x{(int)c:x2}"),
                    _ => null,
                };
                if (shown == null)
                {
                    text?.Append(c);
                    continue;
                }

                text ??= new StringBuilder(message, 0, i, message.Length + 16);
                text.Append(shown);
            }

            return text?.ToString() ?? message;
        }

        // A password is whatever stands between the colon and the last "@" before a space, or the next "@" when it has a space
        // itself. Digits are a port when the address ends there or a path with a second "/" follows. A quote that ends a text
        // in JSON ends the address too. What is hidden already stays as it is, and so does what a port and a folder are followed by.
        [GeneratedRegex(@"://(?!\*\*\*@)(?:(?!\[)(?:(?!""\s*[,:}\]])[^\s/?#:]){0,200}:(?!\d{1,5}(?:[,;:.)\]""'>]*(?:\s|$)|[/?][^\s@]*/))(?:(?:(?!""\s*[,:}\]])\S){0,300}@|(?!\d{1,5}[/?])(?:(?!""\s*[,:}\]])[^@\r\n]){0,100}@)|[^\s/?#:""'<>@]{1,200}@)", RegexOptions.CultureInvariant, 1000)]
        private static partial Regex SignInOfAddress();

        [GeneratedRegex(@"\b((?:x[_-]?)?(?:[a-z]{1,20}[_-]?)?(?:api[_-]?key|token|password|passwd|secret)=)[^\s&#""'<>;,)]+", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 1000)]
        private static partial Regex NamedInAddress();

        [GeneratedRegex(@"(""[a-z_-]{0,30}(?:api[_-]?key|token|password|passwd|secret)""\s*:\s*)""(?:[^""\\]|\\.)*""", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 1000)]
        private static partial Regex NamedInJson();
    }
}
