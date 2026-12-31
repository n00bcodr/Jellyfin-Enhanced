using System;
using System.IO;
using System.Text;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence
{
    /// <summary>
    /// Changes a file that is not JE's own, Jellyfin's start page, Plugin Pages' list or the plugin's settings, so that whoever reads it gets all
    /// of the old or all of the new one, also when the server stops in the middle or the drive is full.
    /// </summary>
    internal static class WholeFile
    {
        // The new text is written beside the file first, under its name and this.
        private const string Beside = ".je-new";

        /// <summary>Puts the text in the place of the file's own; its rights stay, and so does a link to it. A file that is not there is made in the same way.</summary>
        /// <param name="path">The file.</param>
        /// <param name="content">Its new text.</param>
        /// <param name="madeByJellyfin">Its owner is Jellyfin's account, so a new file has the same one.</param>
        internal static void Replace(string path, string content, bool madeByJellyfin = false)
            => Replace(path, Encoding.UTF8.GetBytes(content), madeByJellyfin, withKeys: false);

        /// <summary>
        /// The same for a file with keys in it. It keeps its owner as well, and at no moment can more accounts read it, or the
        /// one beside it, than before; a new one is for Jellyfin's account alone.
        /// </summary>
        /// <param name="path">The file.</param>
        /// <param name="content">Its new text.</param>
        internal static void ReplaceWithKeys(string path, byte[] content) => Replace(path, content, madeByJellyfin: true, withKeys: true);

        /// <summary>
        /// What a write that was cut off has left beside the file; null when there is nothing. It counts only when the file itself is
        /// damaged or gone, and may be cut off too. One that is there and cannot be read is an error: it may be the only whole text.
        /// </summary>
        /// <param name="path">The file.</param>
        internal static byte[]? Leftover(string path)
        {
            try
            {
                return File.ReadAllBytes(Target(path) + Beside);
            }
            catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
            {
                return null;
            }
        }

        /// <summary>Ends such a write to a file with keys in it. What is beside the file stays when that fails.</summary>
        /// <param name="path">The file.</param>
        /// <param name="content">What <see cref="Leftover"/> has found, whole.</param>
        internal static void PutLeftover(string path, byte[] content)
        {
            var target = Target(path);
            TakePlace(target, target + Beside, content, withKeys: true);
        }

        /// <summary>Removes what a write that was cut off has left beside the file.</summary>
        /// <param name="path">The file, which was read and is whole.</param>
        internal static void RemoveLeftover(string path) => Remove(Target(path) + Beside);

        // A program that looks at every new file may hold it. What is in the file itself counts all the same, and the next write takes its
        // place, or goes without one.
        private static void Remove(string beside)
        {
            try
            {
                File.Delete(beside);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
            }
        }

        // The one beside the file goes only when the file was read again and has all of a text: until then it is the way back.
        private static void RemoveOnceWhole(string beside, string target, byte[]? text)
        {
            if (text != null && Read(target).AsSpan().SequenceEqual(text)) Remove(beside);
        }

        private static byte[]? Read(string target)
        {
            try
            {
                return File.ReadAllBytes(target);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                return null;
            }
        }

        private static void Replace(string path, byte[] content, bool madeByJellyfin, bool withKeys)
        {
            var target = Target(path);
            var isNew = !File.Exists(target); // A link counts as there without its file.
            if (!isNew && !madeByJellyfin && !OperatingSystem.IsWindows() && !File.GetUnixFileMode(target).HasFlag(UnixFileMode.OtherRead))
            {
                // Somebody in particular may read it, a web server through its group perhaps. A new file would belong to Jellyfin's.
                WriteInPlace(target, content, withKeys);
                return;
            }

            if (!isNew && withKeys)
            {
                // Who made it read-only wants it to stay as it is. Another file in its place would not ask.
                using var allowed = new FileStream(target, FileMode.Open, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
            }

            var temporary = target + Beside;
            FileStream? file = null;
            try
            {
                file = withKeys ? OwnerOnlyFile.Open(temporary, FileMode.Create) : new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None);
            }
            catch (Exception ex) when (ex is UnauthorizedAccessException || (ex is IOException && !IsNoRoom(ex)))
            {
                // Jellyfin may write the page but not add a file beside it. Without room, writing the page itself would empty it.
            }

            // It is empty still. With its folder's list, more accounts could read the keys in it than in the old one.
            if (file != null && withKeys && !isNew && OperatingSystem.IsWindows() && !AccessList.CarryOnWindows(target, temporary))
            {
                file.Dispose();
                Remove(temporary);
                file = null;
            }

            if (file == null)
            {
                WriteInPlace(target, content, withKeys);
                return;
            }

            try
            {
                using (file)
                {
                    file.Write(content);
                    file.Flush(flushToDisk: true); // On the drive before it takes the place, or a power cut leaves neither.
                }
            }
            catch
            {
                // No room for the new page: the old one stays as it is.
                Remove(temporary);
                throw;
            }

            var before = isNew ? null : Read(target);
            try
            {
                TakePlace(target, temporary, content, withKeys);
            }
            catch
            {
                RemoveOnceWhole(temporary, target, before);
                throw;
            }
        }

        // The new text is whole beside the file. Where it cannot take the place, it is written over the old one, and stays when that
        // fails.
        private static void TakePlace(string target, string temporary, byte[] content, bool withKeys)
        {
            var isNew = !File.Exists(target);
            try
            {
                if (!isNew) KeepRights(target, temporary, withKeys);
                // Windows then gives it the old one's list of who may read it, and whatever else that had.
                if (!isNew && OperatingSystem.IsWindows()) File.Replace(temporary, target, null);
                else File.Move(temporary, target, overwrite: true);
                return;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // A page mounted into a container by itself cannot change places with another.
                if (!isNew && !File.Exists(target))
                {
                    File.Move(temporary, target); // Windows had taken the old one away already.
                    return;
                }

                if (IsNoRoom(ex)) throw;
            }

            WriteInPlace(target, content, withKeys);
            RemoveOnceWhole(temporary, target, content);
        }

        // Where a link leads, also when that file is away at the moment: the link itself is never replaced.
        private static string Target(string path)
            => new FileInfo(path).LinkTarget == null ? path : File.ResolveLinkTarget(path, returnFinalTarget: true)?.FullName ?? path;

        // Not whole when the power goes. When there is no room for the new text, the old one is put back into the room it had.
        private static void WriteInPlace(string target, byte[] content, bool withKeys)
        {
            using var file = withKeys
                ? OwnerOnlyFile.Open(target, FileMode.OpenOrCreate, FileShare.Read)
                : new FileStream(target, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.Read);
            var before = new byte[file.Length];
            file.ReadExactly(before);

            void Put(byte[] text)
            {
                RandomAccess.Write(file.SafeFileHandle, text, 0);
                RandomAccess.SetLength(file.SafeFileHandle, text.Length);
                RandomAccess.FlushToDisk(file.SafeFileHandle);
            }

            try
            {
                Put(content);
            }
            catch (IOException)
            {
                try { Put(before); }
                catch (IOException) { } // What went wrong first is told.
                throw;
            }
        }

        private static void KeepRights(string from, string to, bool withOwner)
        {
            if (OperatingSystem.IsWindows()) return;
            var rights = File.GetUnixFileMode(from);
            if (withOwner)
            {
                var (was, now) = (FileOwner.Of(from), FileOwner.Of(to));
                if (!FileOwner.IsKnown(was, now, Environment.IsPrivilegedProcess)) throw new UnauthorizedAccessException("The system does not say whose the file is.");
                if (was is not { } owner || (was != now && !FileOwner.Give(to, owner)))
                {
                    if (was?.User != now?.User) throw new UnauthorizedAccessException("The file belongs to another account.");
                    rights &= ~(UnixFileMode.GroupRead | UnixFileMode.GroupWrite | UnixFileMode.GroupExecute); // They were another group's, or may have been.
                }
            }

            // Before the rights: with a list, those of the group are the most anybody on it has.
            if (!AccessList.Carry(from, to)) throw new UnauthorizedAccessException("The file has a list of accounts that the new one cannot have.");
            try
            {
                File.SetUnixFileMode(to, rights);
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
