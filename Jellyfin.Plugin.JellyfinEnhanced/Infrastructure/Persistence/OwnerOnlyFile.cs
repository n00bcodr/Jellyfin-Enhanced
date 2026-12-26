using System;
using System.IO;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence
{
    /// <summary>
    /// Files that hold keys or what somebody did: only the account Jellyfin runs as may read and write them, not every
    /// account of the machine as a new file mostly allows. Windows keeps the rights of the folder, which are already so.
    /// </summary>
    internal static class OwnerOnlyFile
    {
        private const UnixFileMode Mode = UnixFileMode.UserRead | UnixFileMode.UserWrite;

        /// <summary>Opens a file that is made with these rights when it does not exist; one that exists keeps its own.</summary>
        /// <param name="path">The file.</param>
        /// <param name="mode">How it is opened; it is written to and shared with readers.</param>
        /// <param name="share">Who else may have it open.</param>
        internal static FileStream Open(string path, FileMode mode, FileShare share = FileShare.None)
        {
            var options = new FileStreamOptions { Mode = mode, Access = mode == FileMode.OpenOrCreate ? FileAccess.ReadWrite : FileAccess.Write, Share = share };
            if (!OperatingSystem.IsWindows()) options.UnixCreateMode = Mode;
            return new FileStream(path, options);
        }

        /// <summary>
        /// Takes the other accounts' rights away from a file that exists. A drive that knows no rights, and a file of
        /// another account, stay as they are.
        /// </summary>
        /// <param name="path">The file.</param>
        /// <param name="failed">Told why it was not possible.</param>
        internal static void Tighten(string path, Action<string>? failed = null)
        {
            if (OperatingSystem.IsWindows()) return;
            try
            {
                if ((File.GetUnixFileMode(path) & ~Mode) != 0) File.SetUnixFileMode(path, Mode);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                failed?.Invoke(ex.Message);
            }
        }

        /// <summary><see cref="Tighten"/> for each file of a folder whose name matches, for what an earlier version wrote.</summary>
        /// <param name="folder">The folder.</param>
        /// <param name="pattern">The names, as for <see cref="Directory.EnumerateFiles(string, string)"/>.</param>
        /// <param name="failed">Told why a file could not be changed.</param>
        internal static void TightenAll(string folder, string pattern, Action<string>? failed = null)
        {
            if (OperatingSystem.IsWindows() || !Directory.Exists(folder)) return;
            var options = new EnumerationOptions { AttributesToSkip = FileAttributes.ReparsePoint };
            foreach (var path in Directory.EnumerateFiles(folder, pattern, options)) Tighten(path, failed);
        }
    }
}
