using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using SkiaSharp;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags
{
    /// <summary>One administrator-uploaded tag image (#958).</summary>
    /// <param name="Label">The Tag Styles label it stands for ("4K", "ATMOS", "oscar").</param>
    /// <param name="Slug">The file name stem, from the server's allowlist ("4k", "atmos").</param>
    /// <param name="Version">A hash of the stored file: changes whenever the image does.</param>
    /// <param name="Width">Pixel width.</param>
    /// <param name="Height">Pixel height.</param>
    public sealed record TagImage(string Label, string Slug, string Version, int Width, int Height)
    {
        /// <summary>What the key starts with, so two groups never share one: empty for quality tags, "awards/" for awards.</summary>
        public string KeyPrefix { get; init; } = string.Empty;

        /// <summary>Identity of this exact image: its group, slug and version (renderer cache and tile keys).</summary>
        public string Key => KeyPrefix + Slug + "@" + Version;
    }

    /// <summary>The images of one tag group in use (immutable), by label.</summary>
    public sealed class TagImageSet
    {
        /// <summary>No images.</summary>
        public static readonly TagImageSet Empty = new(new Dictionary<string, TagImage>(StringComparer.Ordinal));

        private readonly Dictionary<string, TagImage> _images;

        internal TagImageSet(Dictionary<string, TagImage> images)
        {
            _images = images;
            Digest = string.Join("\u001f", images.Values.OrderBy(i => i.Slug, StringComparer.Ordinal).Select(i => i.Key));
        }

        /// <summary>Whether any label has an image.</summary>
        public bool Any => _images.Count > 0;

        /// <summary>Every image.</summary>
        public IReadOnlyCollection<TagImage> All => _images.Values;

        /// <summary>A stable text of every image and its version, for settings digests (empty when none).</summary>
        public string Digest { get; }

        /// <summary>The image of a label, or null to keep the text chip.</summary>
        /// <param name="label">A label (TagHiddenRules.QualityLabel, or an award id), or null.</param>
        /// <returns>The image, or null.</returns>
        public TagImage? Of(string? label) => label is not null && _images.TryGetValue(label, out var image) ? image : null;
    }

    /// <summary>
    /// Administrator-uploaded images that replace a tag's own chip, on the web and in native posters (#958): one store
    /// for quality tags and one for awards. Each keeps one PNG per label in its own folder of the configuration
    /// directory (kept across plugin updates), named by a slug from the server's allowlist, never by anything the
    /// client sends. An upload must decode as a PNG or WebP within the size limits; it is stored re-encoded as PNG, so
    /// nothing but pixels is ever written or served. Files are read once and kept as an immutable snapshot that every
    /// write replaces.
    /// </summary>
    public sealed class TagImageStore
    {
        /// <summary>The quality tag images, by catalog label ("4K").</summary>
        public static readonly TagImageStore Quality = new("quality tag", "quality_tag_images", string.Empty,
            () => TagStyleCatalog.Quality.Select(q => (q.Label, q.Label)),
            QualityPlace);

        private static (string Category, int? Rank) QualityPlace(string label)
        {
            var (category, rank) = Resolution.QualityTagRules.CategoryOfLabel(label);
            return (category, rank == int.MaxValue ? null : rank);
        }

        /// <summary>The Awards images, by award id ("oscar").</summary>
        public static readonly TagImageStore Awards = new("award", "awards_tag_images", "awards/",
            () => TagStyleKeys.AwardLabels,
            label => ("awards", TagStyleKeys.AwardLabels.Select(l => l.Key).ToList().IndexOf(label)));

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

        private readonly object _gate = new();
        private readonly string _noun;
        private readonly string _keyPrefix;
        private readonly Lazy<IReadOnlyList<(string Label, string Name, string Slug)>> _labels;
        private readonly Func<string, (string Category, int? Rank)> _place;
        private volatile TagImageSet? _current;

        private TagImageStore(string noun, string folder, string keyPrefix, Func<IEnumerable<(string Label, string Name)>> labels, Func<string, (string Category, int? Rank)> place)
        {
            _noun = noun;
            _keyPrefix = keyPrefix;
            _labels = new(() => BuildSlugs(labels()));
            _place = place;
            DirectoryProvider = () => DefaultDirectory(folder);
        }

        /// <summary>Where the images live; tests point it at a temporary folder. Null or empty when unknown.</summary>
        internal Func<string?> DirectoryProvider { get; set; }

        /// <summary>What a tag of this group is called in messages ("quality tag", "award").</summary>
        public string Noun => _noun;

        /// <summary>The images in use now.</summary>
        public TagImageSet Current
        {
            get
            {
                var current = _current;
                if (current is not null) return current;
                lock (_gate)
                {
                    return _current ??= Load();
                }
            }
        }

        /// <summary>Every label with its name and slug, in catalog order.</summary>
        public IReadOnlyList<(string Label, string Name, string Slug)> Labels => _labels.Value;

        /// <summary>
        /// Where the admin list puts a label: its group (a quality category such as resolution or videoCodec, or
        /// awards) and its zero-based rank there (the order chips stack in), null for editions and other labels.
        /// </summary>
        /// <param name="label">A label of this store.</param>
        /// <returns>The category key and the rank.</returns>
        public (string Category, int? Rank) PlaceOf(string label) => _place(label);

        /// <summary>The label of a slug, or null when the slug is not on the allowlist.</summary>
        /// <param name="slug">A slug from a request.</param>
        /// <returns>The label, or null.</returns>
        public string? LabelOf(string? slug) => string.IsNullOrEmpty(slug) ? null : Labels.FirstOrDefault(l => string.Equals(l.Slug, slug, StringComparison.Ordinal)).Label;

        private string? SlugOf(string label) => Labels.FirstOrDefault(l => string.Equals(l.Label, label, StringComparison.Ordinal)).Slug;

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
        public TagImage? Store(string label, byte[] data, out string? error, string? expected = null)
        {
            ArgumentNullException.ThrowIfNull(data);
            if (SlugOf(label) is not { } slug)
            {
                error = $"Unknown {_noun}.";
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

            lock (_gate)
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
        public bool? Remove(string label, string? expected = null)
        {
            if (SlugOf(label) is not { } slug) return false;
            var dir = DirectoryProvider();
            if (string.IsNullOrEmpty(dir)) return false;
            lock (_gate)
            {
                if (!Holds(label, expected)) return null;
                var path = Path.Combine(dir, slug + ".png");
                var existed = File.Exists(path);
                if (existed) File.Delete(path);
                _current = Load();
                return existed;
            }
        }

        private bool Holds(string label, string? expected) => expected is null || expected == (Current.Of(label)?.Version ?? NoImage);

        /// <summary>The stored file of an image key of any group, or null when that exact version is gone.</summary>
        /// <param name="key">An image key (<see cref="TagImage.Key"/>).</param>
        /// <returns>The PNG bytes, or null.</returns>
        public static byte[]? ReadBytes(string key) => (key.StartsWith(Awards._keyPrefix, StringComparison.Ordinal) ? Awards : Quality).Read(key);

        private byte[]? Read(string key)
        {
            var at = key.IndexOf('@', StringComparison.Ordinal);
            if (at <= _keyPrefix.Length) return null;
            var slug = key[_keyPrefix.Length..at];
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
        public string? PathOf(string slug)
        {
            var dir = DirectoryProvider();
            if (string.IsNullOrEmpty(dir) || LabelOf(slug) is null) return null;
            var path = Path.Combine(dir, slug + ".png");
            return File.Exists(path) ? path : null;
        }

        /// <summary>Reads the folder again (tests, and after files changed by hand).</summary>
        public void Reload()
        {
            lock (_gate)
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

        private TagImageSet Load()
        {
            var dir = DirectoryProvider();
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return TagImageSet.Empty;
            var images = new Dictionary<string, TagImage>(StringComparer.Ordinal);
            foreach (var (label, _, slug) in Labels)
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
                    images[label] = new TagImage(label, slug, VersionOf(bytes), w, h) { KeyPrefix = _keyPrefix };
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    // An unreadable file keeps the text chip.
                }
            }

            return images.Count == 0 ? TagImageSet.Empty : new TagImageSet(images);
        }

        private static List<(string Label, string Name, string Slug)> BuildSlugs(IEnumerable<(string Label, string Name)> labels)
        {
            var result = new List<(string Label, string Name, string Slug)>();
            var taken = new HashSet<string>(StringComparer.Ordinal);
            foreach (var (label, name) in labels)
            {
                var slug = Slugify(label);
                // Never two labels on one file: a clash (none in the shipped catalog) takes a numbered name.
                for (var n = 2; slug.Length == 0 || !taken.Add(slug); n++) slug = Slugify(label) + "-" + n;
                result.Add((label, name, slug));
            }

            return result;
        }

        private static string? DefaultDirectory(string folder)
        {
            var branding = JellyfinEnhanced.BrandingDirectory;
            if (string.IsNullOrWhiteSpace(branding)) return null;
            var parent = Path.GetDirectoryName(branding);
            return string.IsNullOrEmpty(parent) ? null : Path.Combine(parent, folder);
        }
    }
}
