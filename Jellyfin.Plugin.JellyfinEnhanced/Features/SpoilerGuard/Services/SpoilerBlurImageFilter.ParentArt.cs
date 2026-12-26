using System;
using System.IO;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities.TV;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services
{
    // Hide mode's stand-in art: the series' or collection's own image, sized like the hidden one.
    public sealed partial class SpoilerBlurImageFilter
    {
        // Returns the bytes of a "safe parent" art image scaled to roughly
        // match the original-image dimensions. Picks the parent image type
        // by the source's aspect so ResizeToMatch's non-uniform scale stays
        // proportional:
        //
        //   Episode, extra (16:9 thumb) → Series Backdrop
        //   Season (2:3 poster)         → Series Primary
        //   Movie via Collection (2:3)  → Collection Primary
        //
        // Returns null when no safe parent exists (movie directly opted in,
        // or the picked image type is missing on the parent) — caller then
        // falls back to blurring the original (then a flat dark stock card,
        // then the hardcoded fallback JPEG). JPEG-encoded, suitable for
        // FileContentResult.
        private byte[]? TryGetParentArtBytes(
            MediaBrowser.Controller.Entities.BaseItem item,
            bool isExtra,
            UserSpoilerBlur userState,
            byte[] originalBytes)
        {
            try
            {
                Guid parentId = Guid.Empty;
                var parentImageType = MediaBrowser.Model.Entities.ImageType.Primary;

                if (item is Episode ep)
                {
                    // Episode Primary is the episode thumbnail (16:9). Series
                    // Backdrop is also 16:9, so ResizeToMatch's non-uniform
                    // scale stays proportional.
                    parentId = _resolver.SeriesOf(ep);
                    parentImageType = MediaBrowser.Model.Entities.ImageType.Backdrop;
                }
                else if (isExtra && item is Season or Series)
                {
                    // A frame of a video, as an episode's thumbnail is.
                    parentId = item is Season ? _resolver.SeriesOf(item) : item.Id;
                    parentImageType = MediaBrowser.Model.Entities.ImageType.Backdrop;
                }
                else if (item is Season s)
                {
                    // Season Primary is the season poster (2:3). Keep Primary
                    // here so we feed a 2:3 source into a 2:3 target slot — a
                    // Series Backdrop would squash 16:9 → 2:3, which is what
                    // we just fixed in the inverse direction for episodes.
                    parentId = _resolver.SeriesOf(s);
                    parentImageType = MediaBrowser.Model.Entities.ImageType.Primary;
                }
                else if (item is MediaBrowser.Controller.Entities.Movies.Movie movie && !isExtra)
                {
                    // Movie directly opted-in has no safe parent (its own
                    // Primary IS the spoiler). For collection-opted movies,
                    // fall back to the collection's Primary art (2:3, same
                    // aspect as the movie's own poster).
                    if (_resolver.TryGetDirectMovieScope(userState, movie.Id, out var direct) && !direct)
                    {
                        parentId = _resolver.FindOptedInCollectionForMovie(userState, movie.Id) ?? Guid.Empty;
                    }
                }

                if (parentId == Guid.Empty) return null;
                var parent = _libraryManager.GetItemById(parentId);
                if (parent == null) return null;

                var imgInfo = parent.GetImageInfo(parentImageType, 0);
                if (imgInfo == null || string.IsNullOrEmpty(imgInfo.Path)) return null;
                var path = imgInfo.Path;
                if (!File.Exists(path)) return null;

                // Open the parent file on every request, as reading it did
                // before there was a cache to check first: a file the server
                // can't open (unreadable, or locked while Jellyfin saves a new
                // image) still falls back to blur even when a render of it is
                // cached. Its length and modification time come from the open
                // handle, which is closed straight away; a miss reads the file
                // again (ReadParentFile).
                var version = OpenParentFileVersion(path);

                // Resize to roughly match the original dimensions so the
                // card layout doesn't shift. Use the original's probe
                // dimensions; cap at MaxDecodeEdgePx via ImageBlurService.
                //
                // The output depends only on the parent file and the target
                // size (the service appends it), so the key names the parent
                // art alone, not the requested item, user, tag or route: every
                // episode of a series, every user and every trickplay sheet at
                // the same size shares one render, and the cache is checked
                // before the full-size parent file is read. Path, length and
                // mtime identify the file, so a replaced parent image is picked
                // up on the next request.
                //
                // The key MUST include the chosen parent id + image type: for a
                // collection-opted movie the parent is picked from the
                // requesting user's Collections, so the same movie can resolve
                // to DIFFERENT collection art for two users. Without this, user
                // B (movie in Collection B) could be served user A's Collection
                // A art from the cache.
                //
                // A miss reads only the version the key names, so an image
                // update that replaces the file between the check above and
                // the read can't leave the new image cached under the old
                // version. Such a read gives null; the request then looks once
                // more under the file's current version and shows that, as a
                // plain read of the file would have.
                for (var attempt = 0; ; attempt++)
                {
                    // Nothing to read, or too large to read: no parent art.
                    if (version.Length == 0 || version.Length > ImageBlurService.MaxSourceBytes) return null;
                    var parentArtKey = "pa|" + parentId.ToString("N") + "|" + parentImageType
                        + "|" + path + "|" + version.Length + "|" + version.Modified.Ticks;
                    var expected = version;
                    var art = _blurService.ResizeSourceToMatch(() => ReadParentFile(path, expected), originalBytes, parentArtKey);
                    if (art != null || attempt > 0) return art;

                    var current = OpenParentFileVersion(path);
                    if (current == version) return null;
                    version = current;
                }
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited(
                    "parent-art:" + ex.GetType().FullName,
                    $"Spoiler Guard: parent-art fallback failed for item {item?.Id}: {ex.Message}");
                return null;
            }
        }

        // Tests only: runs on a parent-art miss just before the parent file
        // is opened for reading, to replace the file between the version
        // check and the read.
        internal Action<string>? BeforeParentReadForTest { get; set; }

        // Length and modification time of the parent image at path, from a
        // handle opened as File.ReadAllBytes opens it and closed straight
        // away. Throws when the file can't be opened.
        private static (long Length, DateTime Modified) OpenParentFileVersion(string path)
        {
            using var handle = File.OpenHandle(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            return FileVersion(handle);
        }

        private static (long Length, DateTime Modified) FileVersion(Microsoft.Win32.SafeHandles.SafeFileHandle handle)
            => (RandomAccess.GetLength(handle), File.GetLastWriteTimeUtc(handle));

        // Reads the parent image at path if it is still the version (length
        // and modification time) its cache key names, checked before and
        // after the read on the handle the bytes come through. Null when it
        // was replaced or changed meanwhile, so the bytes of another version
        // are never cached under this one's key. The handle is open only for
        // the read, as File.ReadAllBytes's was.
        private byte[]? ReadParentFile(string path, (long Length, DateTime Modified) expected)
        {
            BeforeParentReadForTest?.Invoke(path);
            using var handle = File.OpenHandle(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (FileVersion(handle) != expected) return null;

            var bytes = new byte[expected.Length];
            var read = 0;
            while (read < bytes.Length)
            {
                var n = RandomAccess.Read(handle, bytes.AsSpan(read), read);
                if (n == 0) return null;
                read += n;
            }

            return FileVersion(handle) == expected ? bytes : null;
        }
    }
}
