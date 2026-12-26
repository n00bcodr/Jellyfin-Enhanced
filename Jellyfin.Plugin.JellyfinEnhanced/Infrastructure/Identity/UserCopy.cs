using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using Jellyfin.Database.Implementations.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity
{
    /// <summary>
    /// A user of its own for each caller. Jellyfin and other plugins change the user they were given and hand it back to be
    /// saved, so one that is kept is never given out itself.
    /// </summary>
    internal static class UserCopy
    {
        /// <summary>
        /// Gets a value indicating whether a copy is whole: the parts of a user that need a copy of their own are the ones
        /// copied here, and copying them works. Another Jellyfin that gives its users another part, or no longer lets one be
        /// set, reads them itself (<see cref="RememberedUsers"/>).
        /// </summary>
        public static bool IsWhole { get; } =
            Parts(typeof(JUser)).SequenceEqual([nameof(JUser.AccessSchedules), nameof(JUser.DisplayPreferences), nameof(JUser.ItemDisplayPreferences), nameof(JUser.Permissions), nameof(JUser.Preferences), nameof(JUser.ProfileImage)])
            && !Parts(typeof(Permission)).Concat(Parts(typeof(Preference))).Concat(Parts(typeof(AccessSchedule))).Concat(Parts(typeof(ImageInfo))).Any()
            && Works(static () => Of(new JUser("name", "authentication", "password reset")));

        /// <summary>The same user, sharing nothing that can be changed.</summary>
        /// <param name="user">A user as <c>IUserManager.GetUserById</c> reads it: without display preferences.</param>
        /// <returns>The copy.</returns>
        public static JUser Of(JUser user)
        {
            var copy = Copied(user);
            SetPermissions(copy, Each(user.Permissions));
            SetPreferences(copy, Each(user.Preferences));
            SetAccessSchedules(copy, Each(user.AccessSchedules));
            SetDisplayPreferences(copy, new HashSet<DisplayPreferences>());
            SetItemDisplayPreferences(copy, new HashSet<ItemDisplayPreferences>());
            copy.ProfileImage = user.ProfileImage == null ? null : Copied(user.ProfileImage);
            return copy;
        }

        /// <summary>Whether a copy can be made at all: a setter this uses is private to Jellyfin and may be gone.</summary>
        /// <param name="copy">Makes one.</param>
        /// <returns>False when it throws.</returns>
        internal static bool Works(Func<JUser> copy)
        {
            try
            {
                return copy() != null;
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static HashSet<T> Each<T>(ICollection<T> parts)
            where T : class
        {
            var copies = new HashSet<T>(parts.Count);
            foreach (var part in parts) copies.Add(Copied(part));
            return copies;
        }

        private static T Copied<T>(T part)
            where T : class
            => Unsafe.As<T>(MemberwiseClone(part));

        // Numbers, dates and texts are copied with the object. Anything else would be shared.
        private static IEnumerable<string> Parts(Type type)
            => type.GetProperties(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)
                .Where(property => !property.PropertyType.IsValueType && property.PropertyType != typeof(string))
                .Select(property => property.Name).Order(StringComparer.Ordinal);

        [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "MemberwiseClone")]
        private static extern object MemberwiseClone(object part);

        [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "set_Permissions")]
        private static extern void SetPermissions(JUser user, ICollection<Permission> value);

        [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "set_Preferences")]
        private static extern void SetPreferences(JUser user, ICollection<Preference> value);

        [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "set_AccessSchedules")]
        private static extern void SetAccessSchedules(JUser user, ICollection<AccessSchedule> value);

        [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "set_DisplayPreferences")]
        private static extern void SetDisplayPreferences(JUser user, ICollection<DisplayPreferences> value);

        [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "set_ItemDisplayPreferences")]
        private static extern void SetItemDisplayPreferences(JUser user, ICollection<ItemDisplayPreferences> value);
    }
}
