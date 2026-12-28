using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using SkiaSharp;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags
{
    /// <summary>One administrator-uploaded quality tag image (#958).</summary>
    /// <param name="Label">The quality catalog label it stands for ("4K", "ATMOS").</param>
    /// <param name="Slug">The file name stem, from the server's allowlist ("4k", "atmos").</param>
    /// <param name="Version">A hash of the stored file: changes whenever the image does.</param>
    /// <param name="Width">Pixel width.</param>
    /// <param name="Height">Pixel height.</param>
    public sealed record QualityTagImage(string Label, string Slug, string Version, int Width, int Height)
    {
        /// <summary>Identity of this exact image: slug and version (renderer cache and tile keys).</summary>
        public string Key => Slug + "@" + Version;
    }

    /// <summary>The quality tag images in use (immutable), by catalog label.</summary>
    public sealed class QualityTagImageSet
    {
        /// <summary>No images.</summary>
        public static readonly QualityTagImageSet Empty = new(new Dictionary<string, QualityTagImage>(StringComparer.Ordinal));

        private readonly Dictionary<string, QualityTagImage> _images;

        internal QualityTagImageSet(Dictionary<string, QualityTagImage> images)
        {
            _images = images;
            Digest = string.Join("\u001f", images.Values.OrderBy(i => i.Slug, StringComparer.Ordinal).Select(i => i.Key));
        }

        /// <summary>Whether any label has an image.</summary>
        public bool Any => _images.Count > 0;

        /// <summary>Every image.</summary>
        public IReadOnlyCollection<QualityTagImage> All => _images.Values;

        /// <summary>A stable text of every image and its version, for settings digests (empty when none).</summary>
        public string Digest { get; }

        /// <summary>The image of a quality catalog label, or null to keep the text chip.</summary>
        /// <param name="label">A catalog label (TagHiddenRules.QualityLabel), or null.</param>
        /// <returns>The image, or null.</returns>
        public QualityTagImage? Of(string? label) => label is not null && _images.TryGetValue(label, out var image) ? image : null;
    }

    /// <summary>
    /// Administrator-uploaded images that replace a quality tag's text, on the web and in native posters (#958).
    /// One PNG per quality catalog label in the plugin's own folder of the configuration directory (kept across
    /// plugin updates), named by a slug from the server's allowlist, never by anything the client sends. An upload
    /// must decode as a PNG or WebP within the size limits; it is stored re-encoded as PNG, so nothing but pixels
    /// is ever written or served. Files are read once and kept as an immutable snapshot that every write replaces.
    /// </summary>
    public static class QualityTagImageStore
    {
        /// <summary>Largest upload accepted.</summary>
        public const long MaxFileBytes = 1024 * 1024;

        /// <summary>Largest image width, in pixels.</summary>
        public const int MaxWidth = 1024;

        /// <summary>Largest image height, in pixels.</summary>
        public const int MaxHeight = 512;

        /// <summary>Smallest side, in pixels.</summary>
        public const int MinSide = 8;

        /// <summary>
        /// The widest a drawn image gets, as a multiple of its height: a wider file is drawn smaller (contained) so a
        /// strip-shaped image never covers the poster. The web's .je-quality-image uses the same limit.
        /// </summary>
        public const float MaxAspect = 5f;

        /// <summary>The version a request names for a tag without an image.</summary>
        public const string NoImage = "none";

        private const string FolderName = "quality_tag_images";

        private static readonly object Gate = new();
        private static readonly Lazy<Dictionary<string, string>> SlugByLabel = new(BuildSlugs);
        private static volatile QualityTagImageSet? _current;

        /// <summary>Where the images live; tests point it at a temporary folder. Null or empty when unknown.</summary>
        internal static Func<string?> DirectoryProvider { get; set; } = DefaultDirectory;

        /// <summary>The images in use now.</summary>
        public static QualityTagImageSet Current
        {
            get
            {
                var current = _current;
                if (current is not null) return current;
                lock (Gate)
                {
                    return _current ??= Load();
                }
            }
        }

        /// <summary>Every quality catalog label with its slug, in catalog order.</summary>
        public static IReadOnlyList<(string Label, string Slug)> Labels => TagStyleCatalog.Quality.Select(q => (q.Label, SlugByLabel.Value[q.Label])).ToList();

        /// <summary>
        /// The quality category of a catalog label (resolution, dynamicRange, videoCodec, audioInfo, source,
        /// specialFormat, edition or other), which the admin list groups by.
        /// </summary>
        /// <param name="label">A catalog label.</param>
        /// <returns>The category key.</returns>
        public static string CategoryOf(string label) => Resolution.QualityTagRules.CategoryOfLabel(label).Category;

        /// <summary>Where a label sits in its category's order (the order chips stack in), or null for editions and other labels.</summary>
        /// <param name="label">A catalog label.</param>
        /// <returns>The zero-based rank, or null.</returns>
        public static int? RankOf(string label) => Resolution.QualityTagRules.CategoryOfLabel(label).Rank is var rank && rank != int.MaxValue ? rank : null;

        /// <summary>The catalog label of a slug, or null when the slug is not on the allowlist.</summary>
        /// <param name="slug">A slug from a request.</param>
        /// <returns>The label, or null.</returns>
        public static string? LabelOf(string? slug)
        {
            if (string.IsNullOrEmpty(slug)) return null;
            foreach (var (label, s) in SlugByLabel.Value)
            {
                if (string.Equals(s, slug, StringComparison.Ordinal)) return label;
            }

            return null;
        }

        /// <summary>The file name stem of a label: lower case, letters and digits, "+" as "plus", the rest as hyphens.</summary>
        /// <param name="label">A catalog label.</param>
        /// <returns>The slug.</returns>
        internal static string Slugify(string label)
        {
            var sb = new StringBuilder(label.Length + 8);
            foreach (var c in label.ToLowerInvariant())
            {
                if (c is >= 'a' and <= 'z' or >= '0' and <= '9') sb.Append(c);
                else if (c == '+') sb.Append(sb.Length > 0 && sb[^1] != '-' ? "-plus" : "plus");
                else if (sb.Length > 0 && sb[^1] != '-') sb.Append('-');
            }

            return sb.ToString().Trim('-');
        }

        /// <summary>Checks and stores an upload for a label, replacing any image it had.</summary>
        /// <param name="label">A catalog label.</param>
        /// <param name="data">The uploaded bytes.</param>
        /// <param name="error">Why it was refused; null when the tag holds another image than expected.</param>
        /// <param name="expected">The version it replaces (<see cref="NoImage"/> for none), or null for whatever is there.</param>
        /// <returns>The stored image, or null when refused.</returns>
        public static QualityTagImage? Store(string label, byte[] data, out string? error, string? expected = null)
        {
            ArgumentNullException.ThrowIfNull(data);
            if (!SlugByLabel.Value.TryGetValue(label, out var slug))
            {
                error = "Unknown quality tag.";
                return null;
            }

            var png = Normalize(data, out error);
            if (png is null) return null;
            var dir = DirectoryProvider();
            if (string.IsNullOrEmpty(dir))
            {
                error = "The plugin's configuration folder is not known.";
                return null;
            }

            lock (Gate)
            {
                if (!Holds(label, expected)) return null;
                Directory.CreateDirectory(dir);
                var path = Path.Combine(dir, slug + ".png");
                var temp = path + ".tmp";
                File.WriteAllBytes(temp, png);
                File.Move(temp, path, overwrite: true);
                _current = Load();
            }

            return _current.Of(label);
        }

        /// <summary>Removes a label's image; its tags show their text again.</summary>
        /// <param name="label">A catalog label.</param>
        /// <param name="expected">The version to remove, or null for whatever is there.</param>
        /// <returns>True when there was one; null when the tag holds another image than expected.</returns>
        public static bool? Remove(string label, string? expected = null)
        {
            if (!SlugByLabel.Value.TryGetValue(label, out var slug)) return false;
            var dir = DirectoryProvider();
            if (string.IsNullOrEmpty(dir)) return false;
            lock (Gate)
            {
                if (!Holds(label, expected)) return null;
                var path = Path.Combine(dir, slug + ".png");
                var existed = File.Exists(path);
                if (existed) File.Delete(path);
                _current = Load();
                return existed;
            }
        }

        private static bool Holds(string label, string? expected) => expected is null || expected == (Current.Of(label)?.Version ?? NoImage);

        /// <summary>The stored file of an image key (slug@version), or null when that exact version is gone.</summary>
        /// <param name="key">An image key.</param>
        /// <returns>The PNG bytes, or null.</returns>
        public static byte[]? ReadBytes(string key)
        {
            var at = key.IndexOf('@', StringComparison.Ordinal);
            if (at <= 0) return null;
            var slug = key[..at];
            if (LabelOf(slug) is null) return null;
            var path = PathOf(slug);
            if (path is null) return null;
            try
            {
                var bytes = File.ReadAllBytes(path);
                // A replaced file answers only for its new key.
                return VersionOf(bytes) == key[(at + 1)..] ? bytes : null;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                return null;
            }
        }

        /// <summary>The path of a slug's file, or null when the folder is unknown or the file is missing.</summary>
        /// <param name="slug">An allowlisted slug.</param>
        /// <returns>The path, or null.</returns>
        public static string? PathOf(string slug)
        {
            var dir = DirectoryProvider();
            if (string.IsNullOrEmpty(dir) || LabelOf(slug) is null) return null;
            var path = Path.Combine(dir, slug + ".png");
            return File.Exists(path) ? path : null;
        }

        /// <summary>Reads the folder again (tests, and after files changed by hand).</summary>
        public static void Reload()
        {
            lock (Gate)
            {
                _current = Load();
            }
        }

        /// <summary>
        /// Decodes an upload and re-encodes it as PNG: only a PNG or WebP within the limits is accepted, and only
        /// its pixels are kept (no metadata, no trailing data).
        /// </summary>
        /// <param name="data">The uploaded bytes.</param>
        /// <param name="error">Why it was refused.</param>
        /// <returns>The PNG, or null.</returns>
        internal static byte[]? Normalize(byte[] data, out string? error)
        {
            error = null;
            if (data.Length == 0)
            {
                error = "The file is empty.";
                return null;
            }

            if (data.Length > MaxFileBytes)
            {
                error = $"The file is larger than {MaxFileBytes / 1024} KB.";
                return null;
            }

            using var encoded = SKData.CreateCopy(data);
            using var codec = SKCodec.Create(encoded);
            if (codec is null || codec.EncodedFormat is not (SKEncodedImageFormat.Png or SKEncodedImageFormat.Webp))
            {
                error = "Only PNG or WebP images are accepted.";
                return null;
            }

            // The header's size is checked before anything is decoded.
            var (width, height) = (codec.Info.Width, codec.Info.Height);
            if (width < MinSide || height < MinSide || width > MaxWidth || height > MaxHeight)
            {
                error = $"The image must be between {MinSide}x{MinSide} and {MaxWidth}x{MaxHeight} pixels.";
                return null;
            }

            var info = new SKImageInfo(width, height, SKColorType.Rgba8888, SKAlphaType.Unpremul);
            using var bitmap = new SKBitmap(info);
            if (codec.GetPixels(info, bitmap.GetPixels()) != SKCodecResult.Success)
            {
                error = "The image could not be read.";
                return null;
            }

            using var image = SKImage.FromBitmap(bitmap);
            using var png = image?.Encode(SKEncodedImageFormat.Png, 100);
            if (png is null)
            {
                error = "The image could not be read.";
                return null;
            }

            // What is stored must itself be uploadable: the admin page's Undo sends the stored file back.
            if (png.Size > MaxFileBytes)
            {
                error = $"The image is larger than {MaxFileBytes / 1024} KB once saved as PNG. Use a smaller one.";
                return null;
            }

            return png.ToArray();
        }

        private static string VersionOf(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes).AsSpan(0, 8));

        private static QualityTagImageSet Load()
        {
            var dir = DirectoryProvider();
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return QualityTagImageSet.Empty;
            var images = new Dictionary<string, QualityTagImage>(StringComparer.Ordinal);
            foreach (var (label, slug) in SlugByLabel.Value)
            {
                var path = Path.Combine(dir, slug + ".png");
                if (!File.Exists(path)) continue;
                try
                {
                    var bytes = File.ReadAllBytes(path);
                    if (bytes.Length == 0 || bytes.Length > MaxFileBytes * 4) continue;
                    using var data = SKData.CreateCopy(bytes);
                    using var codec = SKCodec.Create(data);
                    // A file put there by hand still has to be a PNG within the limits.
                    if (codec is null || codec.EncodedFormat != SKEncodedImageFormat.Png) continue;
                    var (w, h) = (codec.Info.Width, codec.Info.Height);
                    if (w < MinSide || h < MinSide || w > MaxWidth || h > MaxHeight) continue;
                    images[label] = new QualityTagImage(label, slug, VersionOf(bytes), w, h);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    // An unreadable file keeps the text chip.
                }
            }

            return images.Count == 0 ? QualityTagImageSet.Empty : new QualityTagImageSet(images);
        }

        private static Dictionary<string, string> BuildSlugs()
        {
            var result = new Dictionary<string, string>(StringComparer.Ordinal);
            var taken = new HashSet<string>(StringComparer.Ordinal);
            foreach (var (label, _, _) in TagStyleCatalog.Quality)
            {
                var slug = Slugify(label);
                // Never two labels on one file: a clash (none in the shipped catalog) takes a numbered name.
                for (var n = 2; slug.Length == 0 || !taken.Add(slug); n++) slug = Slugify(label) + "-" + n;
                result[label] = slug;
            }

            return result;
        }

        private static string? DefaultDirectory()
        {
            var branding = JellyfinEnhanced.BrandingDirectory;
            if (string.IsNullOrWhiteSpace(branding)) return null;
            var parent = Path.GetDirectoryName(branding);
            return string.IsNullOrEmpty(parent) ? null : Path.Combine(parent, FolderName);
        }
    }
}
