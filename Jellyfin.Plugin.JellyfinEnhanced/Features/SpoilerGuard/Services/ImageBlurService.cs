using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Threading;
using SkiaSharp;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services
{
    // Produces a "spoiler-style" blurred version of an input image, using
    // SkiaSharp's CreateBlur ImageFilter (a separable Gaussian implemented
    // in native code, with proper edge handling).
    //
    // Why SkiaSharp:
    //   - Jellyfin loads SkiaSharp.dll as its own thumbnail engine, so we
    //     reference it without shipping a copy.
    //   - Native, ~130 ms on 1280x720; pure-managed alternatives were 2 s+.
    //   - No banding artefacts at any sigma (ImageSharp's GaussianBlur
    //     produced visible vertical-stripe artefacts at sigma >= 25 on
    //     cartoon-style sources).
    //
    // Cache results by (originalEtag, sigma) keyed by the caller. The cache
    // is bounded by entry count and total bytes; overflow evicts oldest.
    public sealed class ImageBlurService
    {
        // Entries are 1-100 KB (stock cards, card-sized blurs and parent art),
        // so the byte cap is what bounds memory; the entry cap only stops a
        // flood of tiny entries. 256 filled at ~7 MB, before a single library
        // page of protected posters fit.
        private const int MaxCacheEntries = 1024;
        private const long MaxCacheBytes = 64L * 1024 * 1024; // 64 MiB

        // Decoded source pixel ceiling (long edge). Episode thumbnails are at
        // most ~1280x720; constraining bounds runtime in case Jellyfin serves
        // a 4K backdrop here.
        private const int MaxDecodeEdgePx = 1920;

        // Limits on one source image, checked before any of it is decoded. A source over them gets
        // a placeholder, never its own bytes. 6000x6000 covers the largest artwork providers hand
        // out (4000x6000 posters, 3840x2160 backdrops); one such decode is ~144 MB.
        internal const long MaxSourceBytes = 50L * 1024 * 1024;
        internal const long MaxSourcePixels = 6000L * 6000;
        // Protected images read, decoded and re-encoded at once (SpoilerBlurImageFilter).
        internal const int MaxConcurrentDecodes = 2;

        // Sigma range exposed to admins. 1 = barely blurred, 100 = solid
        // blob. Default 40 hides scene content while keeping silhouettes
        // and dominant colours visible for cartoon-style children's shows.
        private const float MinSigma = 1f;
        private const float MaxSigma = 100f;

        private readonly Logger _logger;
        private readonly ConcurrentDictionary<string, CacheEntry> _cache = new();
        private long _cacheBytes;
        private readonly object _evictionLock = new();

        // Parent-art renders in progress, by cache key. Requests that miss
        // together (a season page loads its episode cards at once) wait for
        // one read and render instead of each reading the full-size parent
        // image. An entry lives only while its render runs.
        private readonly ConcurrentDictionary<string, Lazy<byte[]?>> _resizing = new(StringComparer.Ordinal);

        // Hardcoded last-resort fallback served when both the parent-art path
        // AND the SkiaSharp StockCard render fail. A flat-fill 16x16 #101010
        // JPEG, pre-encoded so it has no runtime decode/encode dependency —
        // if Skia is broken in-process, the Spoiler Guard threat model still
        // requires that we DO NOT serve the original spoiler bytes through
        // the hide-mode path. 285 bytes; lifetime of the process.
        private static readonly byte[] _hardcodedFallbackJpeg = Convert.FromBase64String(
            "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEi" +
            "MEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7" +
            "Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEA" +
            "AAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhED" +
            "EQA/AJKAD//Z");

        // Public accessor for the structural-fallback bytes. Callers in
        // SpoilerBlurImageFilter use this when StockCard returns null so the
        // hide-mode fail-closed invariant doesn't depend on Skia liveness.
        public byte[] HardcodedFallbackJpeg => _hardcodedFallbackJpeg;

        public ImageBlurService(Logger logger)
        {
            _logger = logger;
        }

        // Returns a tiny solid-#101010 JPEG sized to the input (or default
        // 600x900 poster ratio if input bytes can't be decoded). Used by
        // SpoilerBlurMode == "hide" — instead of blurring the actual
        // image, we return a generic placeholder so the user sees a
        // blank card. Cheap (~1 KB output), no per-image variation.
        // Output matches Jellyfin's default dark-theme --card-bg-color so
        // the placeholder blends with the card chrome the way an empty
        // "missing episode" card does rather than reading as a distinct
        // grey block. Only reads the input's header for its size — never decodes it.
        public byte[]? StockCard(byte[] input, string? cacheKey)
        {
            if (!string.IsNullOrEmpty(cacheKey)
                && _cache.TryGetValue(cacheKey, out var cached))
            {
                Interlocked.Exchange(ref cached.LastAccessTicks, DateTime.UtcNow.Ticks);
                return cached.Bytes;
            }

            int width = 600;
            int height = 900;
            try
            {
                if (input != null && input.Length > 0 && TryReadSize(input, out var probeW, out var probeH))
                {
                    width = probeW;
                    height = probeH;
                    var longEdge = Math.Max(width, height);
                    if (longEdge > MaxDecodeEdgePx)
                    {
                        var ratio = (float)MaxDecodeEdgePx / longEdge;
                        width = Math.Max(1, (int)(width * ratio));
                        height = Math.Max(1, (int)(height * ratio));
                    }
                }
            }
            catch (Exception ex)
            {
                // Debug-level (suppressed in normal operation) so a malformed-image
                // flood — a corrupt poster somewhere in the library — can't fill the log.
                _logger.Debug($"[SpoilerGuard] Stock-card probe failed for input ({input?.Length ?? 0} bytes): {ex.GetType().Name}: {ex.Message}. Using default dims 600x900.");
            }

            byte[]? output;
            try
            {
                using var surface = SKSurface.Create(new SKImageInfo(width, height));
                if (surface == null) return null;
                surface.Canvas.Clear(new SKColor(0x10, 0x10, 0x10));
                using var image = surface.Snapshot();
                using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, 70);
                if (encoded == null) return null;
                output = encoded.ToArray();
            }
            catch (Exception ex)
            {
                _logger.Error($"[SpoilerGuard] Stock-card render failed: {ex.Message}");
                return null;
            }

            if (!string.IsNullOrEmpty(cacheKey))
            {
                StoreInCache(cacheKey, output);
            }
            return output;
        }

        // Re-encode `source` JPEG bytes resized to match the
        // dimensions of `referenceBytes` (or, if the source is much
        // larger than the reference, scale it down). Used by the
        // hide-mode parent-art fallback (Series Backdrop for
        // episodes, Series Primary for seasons, Collection Primary
        // for collection-opted movies) so the placeholder card
        // doesn't shift the client's grid layout. Cached in the same
        // LRU as Blur/StockCard, under cacheKey plus the target size.
        public byte[]? ResizeToMatch(byte[] source, byte[] referenceBytes, string? cacheKey)
        {
            if (source == null || source.Length == 0) return null;
            return ResizeSourceToMatch(() => source, referenceBytes, cacheKey);
        }

        /// <summary>
        /// Resizes the image <paramref name="readSource"/> returns to the size of
        /// <paramref name="referenceBytes"/> (see <see cref="ResizeToMatch"/>) and
        /// caches the result under <paramref name="sourceKey"/> plus that size.
        /// The output depends only on the source and the target size, so callers
        /// key the source alone and every request that needs it at the same size
        /// shares one render. <paramref name="readSource"/> runs only on a cache
        /// miss, so a hit never reads the (often full-size) source, and callers
        /// that miss the same key at the same time share one read and render.
        /// Only the reference's header is read, for its size.
        /// </summary>
        /// <param name="readSource">Reads the source image; may throw, which propagates to every caller waiting on that read. Null or empty means no source: the result is null and nothing is cached.</param>
        /// <param name="referenceBytes">Encoded image whose width and height the output takes (600x900 if they can't be read).</param>
        /// <param name="sourceKey">Identity of the source image, or null/empty to skip the cache.</param>
        /// <returns>JPEG bytes, or null when the source is empty or can't be decoded or resized.</returns>
        public byte[]? ResizeSourceToMatch(Func<byte[]?> readSource, byte[] referenceBytes, string? sourceKey)
        {
            var (targetW, targetH) = ProbeTargetSize(referenceBytes);
            if (string.IsNullOrEmpty(sourceKey))
            {
                return ReadAndResize(readSource, targetW, targetH, null);
            }

            var cacheKey = $"{sourceKey}|{targetW}x{targetH}";
            if (TryGetCached(cacheKey, out var cached)) return cached;

            // The first caller's render runs once for everyone who misses this
            // key meanwhile. Failures (null or an exception) are not kept: the
            // entry goes once that render ends, so a later request tries again.
            var mine = new Lazy<byte[]?>(() => ReadAndResize(readSource, targetW, targetH, cacheKey), LazyThreadSafetyMode.ExecutionAndPublication);
            var leader = _resizing.GetOrAdd(cacheKey, mine);
            try
            {
                return leader.Value;
            }
            finally
            {
                if (ReferenceEquals(leader, mine))
                {
                    _resizing.TryRemove(new KeyValuePair<string, Lazy<byte[]?>>(cacheKey, mine));
                }
            }
        }

        // Reads the source and renders it at targetW x targetH, storing the
        // result under cacheKey (when given). Checks the cache first: a render
        // that finished between the caller's lookup and this call is reused.
        private byte[]? ReadAndResize(Func<byte[]?> readSource, int targetW, int targetH, string? cacheKey)
        {
            if (cacheKey != null && TryGetCached(cacheKey, out var cached)) return cached;

            var source = readSource();
            if (source == null || source.Length == 0) return null;

            var output = RenderResized(source, targetW, targetH);
            if (output == null) return null;

            if (cacheKey != null)
            {
                StoreInCache(cacheKey, output);
            }

            return output;
        }

        // Width and height of the reference, from its header only (it is never decoded, so a repeated
        // request for a large original costs no decode); 600x900 when they can't be read.
        private (int Width, int Height) ProbeTargetSize(byte[]? referenceBytes)
        {
            try
            {
                if (referenceBytes != null && referenceBytes.Length > 0 && TryReadSize(referenceBytes, out var width, out var height))
                {
                    return (width, height);
                }
            }
            catch (Exception ex)
            {
                // Debug-level since this fires for any malformed reference and we
                // have a sane default (600x900).
                _logger.Debug($"[SpoilerGuard] Parent-art reference probe failed: {ex.GetType().Name}: {ex.Message}. Using default dims 600x900.");
            }

            return (600, 900);
        }

        // Decodes `source` and scales it to targetW x targetH (long edge capped
        // at MaxDecodeEdgePx), re-encoded as JPEG 85. Null on any failure.
        private byte[]? RenderResized(byte[] source, int targetW, int targetH)
        {
            try
            {
                if (!WithinDecodeBudget(source)) return null;
                using var srcBitmap = SKBitmap.Decode(source);
                if (srcBitmap == null) return null;

                int srcW = srcBitmap.Width;
                int srcH = srcBitmap.Height;
                if (srcW <= 0 || srcH <= 0) return null;

                // Cap target at MaxDecodeEdgePx so we don't blow memory
                // on a huge poster fed through a small thumbnail request.
                var longEdge = Math.Max(targetW, targetH);
                if (longEdge > MaxDecodeEdgePx)
                {
                    var ratio = (float)MaxDecodeEdgePx / longEdge;
                    targetW = Math.Max(1, (int)(targetW * ratio));
                    targetH = Math.Max(1, (int)(targetH * ratio));
                }

                var info = new SKImageInfo(targetW, targetH);
                using var dst = new SKBitmap(info);
                if (!srcBitmap.ScalePixels(dst, new SKSamplingOptions(SKCubicResampler.Mitchell)))
                {
                    return null;
                }
                using var image = SKImage.FromBitmap(dst);
                using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, 85);
                if (encoded == null) return null;
                return encoded.ToArray();
            }
            catch (Exception ex)
            {
                _logger.Error($"[SpoilerGuard] Parent-art resize failed: {ex.Message}");
                return null;
            }
        }

        // Blurs <paramref name="input"/> with a Gaussian of <paramref name="requestedSigma"/>
        // (clamped to [MinSigma, MaxSigma]) and returns JPEG bytes.
        // <paramref name="cacheKey"/> should uniquely identify the source
        // image + sigma; pass null/empty to skip the cache. Returns null on any
        // decode/encode failure — the caller should fall back rather than serve
        // a broken image.
        public byte[]? Blur(byte[] input, float requestedSigma, string? cacheKey)
        {
            if (input == null || input.Length == 0) return null;

            var sigma = Math.Clamp(requestedSigma, MinSigma, MaxSigma);

            if (!string.IsNullOrEmpty(cacheKey)
                && _cache.TryGetValue(cacheKey, out var cached))
            {
                // Interlocked.Exchange for atomic 64-bit write — torn
                // reads on 32-bit ARM hosts could yield unstable LRU sort
                // order during eviction.
                Interlocked.Exchange(ref cached.LastAccessTicks, DateTime.UtcNow.Ticks);
                return cached.Bytes;
            }

            byte[]? output;
            try
            {
                output = BlurInternal(input, sigma);
            }
            catch (Exception ex)
            {
                _logger.Error($"[SpoilerGuard] Image blur failed: {ex.Message}");
                return null;
            }

            if (output == null) return null;

            if (!string.IsNullOrEmpty(cacheKey))
            {
                StoreInCache(cacheKey, output);
            }

            return output;
        }

        private byte[]? BlurInternal(byte[] input, float sigma)
        {
            if (!WithinDecodeBudget(input)) return null;
            using var bitmap = SKBitmap.Decode(input);
            if (bitmap == null) return null;

            int width = bitmap.Width;
            int height = bitmap.Height;
            if (width <= 0 || height <= 0) return null;

            // Constrain very large source images first; saves CPU + memory.
            SKBitmap workingBitmap = bitmap;
            SKBitmap? resized = null;
            try
            {
                int longEdge = Math.Max(width, height);
                if (longEdge > MaxDecodeEdgePx)
                {
                    var ratio = (float)MaxDecodeEdgePx / longEdge;
                    int newW = Math.Max(1, (int)(width * ratio));
                    int newH = Math.Max(1, (int)(height * ratio));
                    resized = bitmap.Resize(new SKImageInfo(newW, newH), SKSamplingOptions.Default);
                    if (resized != null)
                    {
                        workingBitmap = resized;
                        width = newW;
                        height = newH;
                    }
                }

                using var surface = SKSurface.Create(new SKImageInfo(width, height));
                if (surface == null) return null;

                using var paint = new SKPaint
                {
                    // Clamp tile mode samples the edge pixel beyond the canvas
                    // so we don't get a black halo from the kernel reading
                    // transparent pixels. The SKImageFilter is owned by the
                    // SKPaint via SkiaSharp's internal ref-counting — wrapping
                    // it in `using var` and assigning to ImageFilter caused
                    // the filter to be released early in some draw paths and
                    // silently produce unblurred output.
                    ImageFilter = SKImageFilter.CreateBlur(sigma, sigma, SKShaderTileMode.Clamp),
                    IsAntialias = true,
                };

                surface.Canvas.Clear(SKColors.Transparent);
                surface.Canvas.DrawBitmap(workingBitmap, 0, 0, paint);

                using var image = surface.Snapshot();
                // Quality 85: heavily smoothed images don't benefit from
                // higher q; 85 keeps file size small (~30-40 KB at 1280x720).
                using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, 85);
                if (encoded == null) return null;
                return encoded.ToArray();
            }
            finally
            {
                resized?.Dispose();
            }
        }

        // Reads the width and height from the image header only (nothing is decoded).
        private static bool TryReadSize(byte[] bytes, out int width, out int height)
        {
            width = height = 0;
            using var data = SKData.CreateCopy(bytes);
            using var codec = SKCodec.Create(data);
            if (codec == null) return false;
            width = codec.Info.Width;
            height = codec.Info.Height;
            return width > 0 && height > 0;
        }

        // False for bytes over MaxSourceBytes, or whose header declares more than MaxSourcePixels:
        // those are never decoded (a "tiny file, enormous picture" would otherwise take gigabytes).
        private bool WithinDecodeBudget(byte[] bytes)
        {
            if (bytes.LongLength > MaxSourceBytes || !TryReadSize(bytes, out var width, out var height)) return false;
            if ((long)width * height <= MaxSourcePixels) return true;
            _logger.Debug($"[SpoilerGuard] A {width}x{height} image is over the decode budget, so it is not decoded.");
            return false;
        }

        // A cached result, so a caller can skip reading its source.
        public bool TryGetCached(string cacheKey, out byte[] bytes)
        {
            bytes = Array.Empty<byte>();
            if (!_cache.TryGetValue(cacheKey, out var cached)) return false;
            Interlocked.Exchange(ref cached.LastAccessTicks, DateTime.UtcNow.Ticks);
            bytes = cached.Bytes;
            return true;
        }

        private void StoreInCache(string key, byte[] bytes)
        {
            var entry = new CacheEntry
            {
                Bytes = bytes,
                LastAccessTicks = DateTime.UtcNow.Ticks,
            };

            if (_cache.TryAdd(key, entry))
            {
                Interlocked.Add(ref _cacheBytes, bytes.LongLength);
            }
            else
            {
                // Race: another caller blurred the same key first. Their entry is fine; drop ours.
                return;
            }

            EvictIfOverCap();
        }

        private void EvictIfOverCap()
        {
            // Serialize eviction so two threads observing the cap
            // exceeded don't both snapshot and over-evict. The
            // blur-and-store path holds this lock only for the eviction
            // window, which is rare (cap-only) and short — not on the
            // hot path.
            if (_cache.Count <= MaxCacheEntries
                && Interlocked.Read(ref _cacheBytes) <= MaxCacheBytes)
            {
                return;
            }

            lock (_evictionLock)
            {
                // Re-check under the lock — another thread may already have evicted.
                if (_cache.Count <= MaxCacheEntries
                    && Interlocked.Read(ref _cacheBytes) <= MaxCacheBytes)
                {
                    return;
                }

                var snapshot = _cache.ToArray();
                Array.Sort(snapshot, (a, b) => a.Value.LastAccessTicks.CompareTo(b.Value.LastAccessTicks));

                foreach (var kvp in snapshot)
                {
                    if (_cache.Count <= MaxCacheEntries / 2
                        && Interlocked.Read(ref _cacheBytes) <= MaxCacheBytes / 2)
                    {
                        break;
                    }
                    if (_cache.TryRemove(kvp.Key, out var removed))
                    {
                        Interlocked.Add(ref _cacheBytes, -removed.Bytes.LongLength);
                    }
                }
            }
        }

        private sealed class CacheEntry
        {
            public required byte[] Bytes { get; init; }
            public long LastAccessTicks;
        }
    }
}
