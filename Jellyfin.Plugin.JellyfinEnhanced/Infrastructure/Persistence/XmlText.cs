using System.Text;
using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence
{
    /// <summary>What .NET writes into an XML file and does not read again.</summary>
    internal static partial class XmlText
    {
        /// <summary>
        /// Leaves out the characters nobody sees that XML cannot hold, 0 to 1F without tab and line ends, FFFE and FFFF: .NET writes
        /// them as numbers, and refuses the whole file for one of them. An "&amp;" somebody typed is written as "&amp;amp;", so
        /// typed text that looks like such a number stays.
        /// </summary>
        /// <param name="xml">The file's bytes.</param>
        /// <returns>The same ones when there is nothing to leave out.</returns>
        internal static byte[] Readable(byte[] xml)
        {
            // One byte is one character here and back, whatever the file is written in.
            var text = Encoding.Latin1.GetString(xml);
            return Unreadable().IsMatch(text) ? Encoding.Latin1.GetBytes(Unreadable().Replace(text, string.Empty)) : xml;
        }

        [GeneratedRegex("&#x(?:[0-8BCEF]|1[0-9A-F]|FFF[EF]);")]
        private static partial Regex Unreadable();
    }
}
