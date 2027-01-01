using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using MediaBrowser.Common.Api;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags
{
    // Quality tag images (#958, upstream QualityTagImagesController): the administrator uploads an image per quality
    // tag (4K, ATMOS, HEVC ...), shown instead of that tag's text on the web and in native posters. Uploads and
    // removals are administrator-only; the images themselves are served to any <img> (an image tag cannot send
    // Jellyfin's auth header, and they are the server's own badge artwork, like the stock branding images). Files are
    // named by the server's allowlist of quality labels (QualityTagImageStore), never by the request.
    public partial class JeMediaTagsController
    {
        /// <summary>Every quality tag that can take an image, with its current image if it has one.</summary>
        /// <returns>The labels and limits.</returns>
        [HttpGet("quality-tag-images")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public IActionResult ListQualityTagImages()
        {
            if (!IsAdminUser()) return Forbid();
            var current = QualityTagImageStore.Current;
            return new JsonResult(new
            {
                Labels = QualityTagImageStore.Labels.Select(l => DescribeQualityTagImage(l.Label, l.Slug, current.Of(l.Label))).ToList(),
                QualityTagImageStore.MaxFileBytes,
                QualityTagImageStore.MaxWidth,
                QualityTagImageStore.MaxHeight,
                QualityTagImageStore.MinSide,
            });
        }

        /// <summary>Stores the uploaded image (form field "file") for a quality tag, replacing any it had.</summary>
        /// <param name="slug">The tag's slug, from <see cref="ListQualityTagImages"/>.</param>
        /// <param name="expected">The version an Undo replaces ("none" for no image); left out, whatever is there is replaced.</param>
        /// <returns>The stored image, why it was refused, or 409 with the image that is there instead of the expected one.</returns>
        [HttpPost("quality-tag-images/{slug}")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        [RequestSizeLimit(QualityTagImageStore.MaxFileBytes + (64 * 1024))]
        [RequestFormLimits(MultipartBodyLengthLimit = QualityTagImageStore.MaxFileBytes + (64 * 1024))]
        public async Task<IActionResult> UploadQualityTagImage([FromRoute] string slug, [FromQuery] string? expected = null)
        {
            if (!IsAdminUser()) return Forbid();
            var label = QualityTagImageStore.LabelOf(slug);
            if (label is null) return NotFound(new { Error = "Unknown quality tag." });
            if (!Request.HasFormContentType) return BadRequest(new { Error = "Send the image as a form upload." });
            IFormFile? file;
            try
            {
                var form = await Request.ReadFormAsync(HttpContext.RequestAborted).ConfigureAwait(false);
                file = form.Files.GetFile("file") ?? form.Files.FirstOrDefault();
            }
            catch (Exception ex) when (ex is InvalidDataException or IOException or BadHttpRequestException)
            {
                return BadRequest(new { Error = $"The file is larger than {QualityTagImageStore.MaxFileBytes / 1024} KB." });
            }

            if (file is null || file.Length == 0) return BadRequest(new { Error = "No file was sent." });
            if (file.Length > QualityTagImageStore.MaxFileBytes) return BadRequest(new { Error = $"The file is larger than {QualityTagImageStore.MaxFileBytes / 1024} KB." });

            byte[] data;
            using (var buffer = new MemoryStream((int)file.Length))
            {
                await file.CopyToAsync(buffer, HttpContext.RequestAborted).ConfigureAwait(false);
                data = buffer.ToArray();
            }

            try
            {
                var stored = QualityTagImageStore.Store(label, data, out var error, expected);
                if (stored is null && error is null && expected is not null) return Conflict(DescribeQualityTagImage(label, slug, QualityTagImageStore.Current.Of(label)));
                if (stored is null) return BadRequest(new { Error = error ?? "The image was refused." });
                _logger.Info($"[MediaTags] Quality tag image for {label} stored ({stored.Width}x{stored.Height})");
                LiveState.Current.EverybodyChanged();
                return new JsonResult(DescribeQualityTagImage(label, stored.Slug, stored));
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                _logger.Error($"[MediaTags] Could not store the quality tag image for {label}: {ex.Message}");
                return StatusCode(500, new { Error = "The image could not be saved. Check the server log." });
            }
        }

        /// <summary>Removes a quality tag's image; the tag shows its text again.</summary>
        /// <param name="slug">The tag's slug.</param>
        /// <param name="expected">The version an Undo removes; left out, whatever is there is removed.</param>
        /// <returns>204, 404 for an unknown tag, or 409 with the image that is there instead of the expected one.</returns>
        [HttpDelete("quality-tag-images/{slug}")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        public IActionResult RemoveQualityTagImage([FromRoute] string slug, [FromQuery] string? expected = null)
        {
            if (!IsAdminUser()) return Forbid();
            var label = QualityTagImageStore.LabelOf(slug);
            if (label is null) return NotFound(new { Error = "Unknown quality tag." });
            try
            {
                if (QualityTagImageStore.Remove(label, expected) is not { } removed) return Conflict(DescribeQualityTagImage(label, slug, QualityTagImageStore.Current.Of(label)));
                if (removed)
                {
                    _logger.Info($"[MediaTags] Quality tag image for {label} removed");
                    LiveState.Current.EverybodyChanged();
                }
                return NoContent();
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                _logger.Error($"[MediaTags] Could not remove the quality tag image for {label}: {ex.Message}");
                return StatusCode(500, new { Error = "The image could not be removed. Check the server log." });
            }
        }

        /// <summary>
        /// A quality tag image for the web's <c>&lt;img&gt;</c>. Clients add <c>?v=</c> the image's version, so a
        /// replaced image gets a new address and the current one can be cached for long.
        /// </summary>
        /// <param name="slug">The tag's slug.</param>
        /// <param name="v">The version the client expects.</param>
        /// <returns>The PNG, or 404.</returns>
        [HttpGet("quality-tag-image/{slug}")]
        [AllowAnonymous]
        public IActionResult GetQualityTagImage([FromRoute] string slug, [FromQuery] string? v)
        {
            var label = QualityTagImageStore.LabelOf(slug);
            var image = label is null ? null : QualityTagImageStore.Current.Of(label);
            var path = image is null ? null : QualityTagImageStore.PathOf(image.Slug);
            if (image is null || path is null) return NotFound();
            Response.Headers["X-Content-Type-Options"] = "nosniff";
            Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
            Response.Headers["Cache-Control"] = string.Equals(v, image.Version, StringComparison.Ordinal)
                ? "public, max-age=31536000, immutable"
                : "no-cache";
            return PhysicalFile(path, "image/png");
        }

        private static object DescribeQualityTagImage(string label, string slug, QualityTagImage? image) => new
        {
            Label = label,
            Slug = slug,
            Category = QualityTagImageStore.CategoryOf(label),
            Rank = QualityTagImageStore.RankOf(label),
            Version = image?.Version,
            Width = image?.Width,
            Height = image?.Height,
        };
    }
}
