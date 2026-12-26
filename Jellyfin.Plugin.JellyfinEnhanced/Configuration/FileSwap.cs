using System;
using System.IO;
using System.Linq;
using System.Threading;

namespace Jellyfin.Plugin.JellyfinEnhanced.Configuration
{
    /// <summary>
    /// Windows neither replaces nor moves a file that is being read: a save would fail. There it waits for the reads of its file.
    /// Elsewhere a file can be replaced while somebody reads it, and nobody waits.
    /// </summary>
    /// <param name="readsHoldAFile">Whether the system is one like Windows.</param>
    /// <param name="longestWait">How long a save waits for the reads of its file; ten seconds unless a test says otherwise.</param>
    internal sealed class FileSwap(bool readsHoldAFile, TimeSpan? longestWait = null)
    {
        private readonly TimeSpan _longestWait = longestWait ?? TimeSpan.FromSeconds(10);

        // As many as there are, picked by the file's path: a slow drive or network folder holds up the saves of the file that is
        // read and of the few that share its lock, not everybody's.
        private readonly ReaderWriterLockSlim[] _locks = readsHoldAFile ? [.. Enumerable.Range(0, 64).Select(_ => new ReaderWriterLockSlim())] : [];

        /// <summary>The lock of a file, or null where none is needed.</summary>
        internal ReaderWriterLockSlim? LockOf(string path)
            => _locks.Length == 0 ? null : _locks[(uint)StringComparer.OrdinalIgnoreCase.GetHashCode(path) % (uint)_locks.Length];

        /// <summary>Reads a file. Nobody who does so waits for a listener of a save: the lock is held for the bytes alone.</summary>
        public string ReadText(string path)
        {
            var held = LockOf(path);
            held?.EnterReadLock();
            try { return File.ReadAllText(path); }
            finally { held?.ExitReadLock(); }
        }

        /// <summary>
        /// Puts a file in the place of <paramref name="path"/>, or moves that one away. A <see cref="ReadText"/> that never
        /// ends (a network folder that is gone) does not hold it up for ever: after the longest wait the system is asked all the
        /// same, and what it answers is the save's error.
        /// </summary>
        /// <param name="path">The file others may be reading.</param>
        /// <param name="move">The move.</param>
        public void Replace(string path, Action move)
        {
            var held = LockOf(path);
            var alone = held?.TryEnterWriteLock(_longestWait) == true;
            try { move(); }
            finally { if (alone) held!.ExitWriteLock(); }
        }
    }
}
