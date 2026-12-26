using System;
using System.IO;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence
{
    /// <summary>
    /// Changes a file that is not JE's own, Jellyfin's start page or Plugin Pages' list, so that whoever reads it gets all of the old or all of
    /// the new one, also when the server stops in the middle or the drive is full.
    /// </summary>
    internal static class WholeFile
    {
        /// <summary>Puts the text in the place of the file's own; its rights stay, and so does a link to it. A file that is not there is made in the same way.</summary>
        /// <param name="path">The file.</param>
        /// <param name="content">Its new text.</param>
        /// <param name="madeByJellyfin">Its owner is Jellyfin's account, so a new file has the same one.</param>
        internal static void Replace(string path, string content, bool madeByJellyfin = false)
        {
            var isNew = !File.Exists(path);
            var target = isNew ? path : File.ResolveLinkTarget(path, returnFinalTarget: true)?.FullName ?? path;
            if (!isNew && !madeByJellyfin && !OperatingSystem.IsWindows() && !File.GetUnixFileMode(target).HasFlag(UnixFileMode.OtherRead))
            {
                // Somebody in particular may read it, a web server through its group perhaps. A new file would belong to Jellyfin's.
                File.WriteAllText(target, content);
                return;
            }

            var temporary = target + ".je-new";
            FileStream? file = null;
            try
            {
                file = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None);
            }
            catch (Exception ex) when (ex is UnauthorizedAccessException || (ex is IOException && !IsNoRoom(ex)))
            {
                // Jellyfin may write the page but not add a file beside it. Without room, writing the page itself would empty it.
            }

            if (file != null)
            {
                try
                {
                    using (var writer = new StreamWriter(file))
                    {
                        writer.Write(content);
                        writer.Flush();
                        file.Flush(flushToDisk: true); // On the drive before it takes the place, or a power cut leaves neither.
                    }

                    if (!isNew) KeepRights(target, temporary);
                }
                catch
                {
                    // No room for the new page: the old one stays as it is.
                    File.Delete(temporary);
                    throw;
                }

                try
                {
                    File.Move(temporary, target, overwrite: true);
                    return;
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    // A page mounted into a container by itself cannot change places with another.
                    File.Delete(temporary);
                    if (IsNoRoom(ex)) throw;
                }
            }

            File.WriteAllText(target, content);
        }

        private static void KeepRights(string from, string to)
        {
            if (OperatingSystem.IsWindows()) return;
            try
            {
                File.SetUnixFileMode(to, File.GetUnixFileMode(from));
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // A drive without rights of its own: every file on it has the same.
            }
        }

        /// <summary>Whether the drive is full or the account has used up its share of it.</summary>
        /// <param name="ex">What the system said; .NET hands its number on.</param>
        internal static bool IsNoRoom(Exception ex) => OperatingSystem.IsWindows()
            ? (ex.HResult & 0xFFFF) is 39 or 112 or 1295 // ERROR_HANDLE_DISK_FULL, ERROR_DISK_FULL, ERROR_DISK_QUOTA_EXCEEDED
            : ex.HResult is 28 or 69 or 122; // ENOSPC, EDQUOT on macOS and on Linux
    }
}
