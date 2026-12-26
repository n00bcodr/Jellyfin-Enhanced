using System;
using System.IO;

namespace Jellyfin.Plugin.JellyfinEnhanced.Configuration
{
    /// <summary>What tells one state of a file from the next without reading it.</summary>
    /// <param name="Written">When it was last written.</param>
    /// <param name="Created">When this file came to be: a replacement is a new file.</param>
    /// <param name="Length">Its size.</param>
    internal readonly record struct FileStamp(DateTime Written, DateTime Created, long Length)
    {
        /// <summary>The stamp of the file at <paramref name="path"/>; null when there is none.</summary>
        public static FileStamp? Of(string path)
        {
            var file = new FileInfo(path);
            return file.Exists ? new(file.LastWriteTimeUtc, file.CreationTimeUtc, file.Length) : null;
        }
    }

    /// <summary>
    /// The content of one of the plugin's own files, kept until the file on disk is another, whoever wrote it. Everybody
    /// gets the same object: it must never be changed, and a writer makes a new one. Not thread-safe: the caller holds the
    /// file's lock.
    /// </summary>
    /// <typeparam name="T">The parsed content.</typeparam>
    internal sealed class RememberedFile<T>
        where T : class
    {
        /// <summary>A file this young can be written again within the same tick of the disk's clock and look the same.</summary>
        internal static readonly TimeSpan Settled = TimeSpan.FromSeconds(2);

        private FileStamp? _stamp;
        private T? _content;

        /// <summary>The content of the file, read only when it is not the one that is kept.</summary>
        /// <param name="path">The file.</param>
        /// <param name="read">Reads and parses it. What it throws is not kept.</param>
        /// <returns>The content.</returns>
        public T Read(string path, Func<T> read)
        {
            var stamp = FileStamp.Of(path);
            if (_content is { } kept && stamp == _stamp) return kept;
            Keep(null, null);
            var content = read();
            if (stamp is { } seen && DateTime.UtcNow - seen.Written > Settled && FileStamp.Of(path) == seen) Keep(seen, content);
            return content;
        }

        /// <summary>Keeps what was just written.</summary>
        /// <param name="stamp">The written file.</param>
        /// <param name="content">Its content.</param>
        public void Keep(FileStamp? stamp, T? content) => (_stamp, _content) = (stamp, stamp == null ? null : content);
    }
}
