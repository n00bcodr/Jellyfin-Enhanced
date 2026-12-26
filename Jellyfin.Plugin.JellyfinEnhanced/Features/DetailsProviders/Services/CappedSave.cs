using System;
using System.Threading;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services
{
    /// <summary>
    /// Saves a provider's cache a little after its last change, so a batch of lookups is one write, but never later
    /// than the cap after the first unsaved change, so steady lookups cannot put the write off for ever.
    /// </summary>
    /// <param name="write">Writes the file and tells whether it succeeded; it must not throw. A failed write stays
    /// due for the next change or the shutdown. Never runs twice at once.</param>
    internal sealed class CappedSave(Func<bool> write) : IDisposable
    {
        private static readonly TimeSpan Debounce = TimeSpan.FromSeconds(10);
        private static readonly TimeSpan MaxWait = TimeSpan.FromMinutes(2);

        private readonly object _writeLock = new();
        private volatile bool _dirty;
        private volatile bool _disposed;
        private long _firstDirtyTicks;
        private Timer? _timer;

        /// <summary>Notes a change to the cache. After <see cref="Dispose"/> it is written at once.</summary>
        internal void Schedule()
        {
            _dirty = true;
            Interlocked.CompareExchange(ref _firstDirtyTicks, DateTime.UtcNow.Ticks, 0);

            if (_disposed)
            {
                Save();
                return;
            }

            var due = Delay(Interlocked.Read(ref _firstDirtyTicks));
            var existing = _timer;
            if (existing != null)
            {
                try
                {
                    existing.Change(due, Timeout.InfiniteTimeSpan);
                    return;
                }
                catch (ObjectDisposedException) { }
            }

            var timer = new Timer(_ =>
            {
                if (_dirty) Save();
            }, null, due, Timeout.InfiniteTimeSpan);
            var old = Interlocked.Exchange(ref _timer, timer);
            if (old != null && !ReferenceEquals(old, timer)) old.Dispose();

            if (_disposed)
            {
                Interlocked.Exchange(ref _timer, null)?.Dispose();
                Save();
            }
        }

        /// <summary>Stops the timer and writes what is unsaved.</summary>
        public void Dispose()
        {
            _disposed = true;
            Interlocked.Exchange(ref _timer, null)?.Dispose();
            if (_dirty) Save();
        }

        private void Save()
        {
            lock (_writeLock)
            {
                _dirty = false;
                Interlocked.Exchange(ref _firstDirtyTicks, 0);
                if (!write()) _dirty = true;
            }
        }

        private static TimeSpan Delay(long firstDirtyTicks)
        {
            if (firstDirtyTicks == 0) return Debounce;
            var left = MaxWait - (DateTime.UtcNow - new DateTime(firstDirtyTicks, DateTimeKind.Utc));
            if (left < TimeSpan.Zero) return TimeSpan.Zero;
            return left < Debounce ? left : Debounce;
        }
    }
}
