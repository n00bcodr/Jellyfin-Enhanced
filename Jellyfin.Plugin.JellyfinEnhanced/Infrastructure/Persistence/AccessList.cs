using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.AccessControl;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence
{
    /// <summary>
    /// The accounts and groups that may use a file besides those its simple rights name (setfacl, Properties - Security). A new
    /// file has its folder's list, not that of the file whose place it takes.
    /// </summary>
    internal static class AccessList
    {
        private const string Name = "system.posix_acl_access";
        private const int LongestOnLinux = 65536; // XATTR_SIZE_MAX
        private const int NoList = 61; // ENODATA
        private const int NoLists = 95; // EOPNOTSUPP, the drive has none

        /// <summary>Gives one file the list of another on Linux: none when that has none.</summary>
        /// <param name="from">The file whose list counts.</param>
        /// <param name="to">The file that gets it.</param>
        /// <returns>False when it could not be read or given.</returns>
        internal static bool Carry(string from, string to)
        {
            if (!OperatingSystem.IsLinux()) return true; // Nothing here asks macOS: a new file has at most its folder's.
            static bool None() => Marshal.GetLastPInvokeError() is NoList or NoLists;
            try
            {
                var list = new byte[LongestOnLinux];
                var length = Get(from, Name, list, list.Length);
                if (length >= 0) return Set(to, Name, list, length, 0) == 0;
                return None() && (Remove(to, Name) == 0 || None());
            }
            catch (EntryPointNotFoundException)
            {
                return false;
            }
        }

        /// <summary>The same on Windows, before anything is in the new file. What the file has from its folder it has by itself then.</summary>
        /// <param name="from">The file whose list counts.</param>
        /// <param name="to">The file that gets it.</param>
        /// <returns>False when it could not be read or given.</returns>
        [SupportedOSPlatform("windows")]
        internal static bool CarryOnWindows(string from, string to)
        {
            try
            {
                var list = new FileSecurity(from, AccessControlSections.Access);
                list.SetAccessRuleProtection(isProtected: true, preserveInheritance: true);
                new FileInfo(to).SetAccessControl(list);
                return true;
            }
            catch (Exception)
            {
                return false; // Whatever it was, the file is written in its place then.
            }
        }

        [DllImport("libc", EntryPoint = "getxattr", SetLastError = true)]
        private static extern nint Get([MarshalAs(UnmanagedType.LPUTF8Str)] string path, [MarshalAs(UnmanagedType.LPUTF8Str)] string name, [Out] byte[] value, nint size);

        [DllImport("libc", EntryPoint = "setxattr", SetLastError = true)]
        private static extern int Set([MarshalAs(UnmanagedType.LPUTF8Str)] string path, [MarshalAs(UnmanagedType.LPUTF8Str)] string name, byte[] value, nint size, int flags);

        [DllImport("libc", EntryPoint = "removexattr", SetLastError = true)]
        private static extern int Remove([MarshalAs(UnmanagedType.LPUTF8Str)] string path, [MarshalAs(UnmanagedType.LPUTF8Str)] string name);
    }
}
