using System;
using System.Runtime.InteropServices;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence
{
    /// <summary>
    /// Whose a file is, which .NET neither tells nor changes. In a container Jellyfin is often root, and its folder belongs to
    /// somebody of the machine: a new file would be root's, and that person's backup could not read it any more.
    /// </summary>
    internal static class FileOwner
    {
        /// <summary>The numbers of the account and the group; null when the system does not say (only Linux is asked).</summary>
        /// <param name="path">The file.</param>
        internal static (uint User, uint Group)? Of(string path)
        {
            if (!OperatingSystem.IsLinux()) return null;
            // struct statx is laid out the same on every processor, unlike struct stat: the account at 20, the group at 24.
            var answer = new byte[256];
            const int FromHere = -100; // AT_FDCWD
            const uint UserAndGroup = 0x18; // STATX_UID | STATX_GID
            try
            {
                return Statx(FromHere, path, 0, UserAndGroup, answer) == 0 ? (BitConverter.ToUInt32(answer, 20), BitConverter.ToUInt32(answer, 24)) : null;
            }
            catch (EntryPointNotFoundException)
            {
                return null; // A C library from before 2018.
            }
        }

        /// <summary>Whether a new file can take the place of the old one without being somebody else's from then on.</summary>
        /// <param name="old">Whose the old file is, as <see cref="Of"/> says.</param>
        /// <param name="made">Whose the new one is.</param>
        /// <param name="isRoot">Whether Jellyfin may write everybody's files, so that writing it says nothing about its owner.</param>
        internal static bool IsKnown((uint User, uint Group)? old, (uint User, uint Group)? made, bool isRoot)
            => old is { } was ? IsNamed(was.User, made?.User) && IsNamed(was.Group, made?.Group) : !isRoot;

        // A container says this number for everybody of the machine it has no number for. It can be Jellyfin's own too.
        private static bool IsNamed(uint number, uint? own) => number != 65534 || own == number;

        /// <summary>Gives the file to an account and a group.</summary>
        /// <param name="path">The file.</param>
        /// <param name="owner">Their numbers.</param>
        /// <returns>False when Jellyfin's account may not do that.</returns>
        internal static bool Give(string path, (uint User, uint Group) owner) => Chown(path, owner.User, owner.Group) == 0;

        [DllImport("libc", EntryPoint = "statx")]
        private static extern int Statx(int directory, [MarshalAs(UnmanagedType.LPUTF8Str)] string path, int flags, uint mask, [Out] byte[] answer);

        [DllImport("libc", EntryPoint = "chown")]
        private static extern int Chown([MarshalAs(UnmanagedType.LPUTF8Str)] string path, uint user, uint group);
    }
}
