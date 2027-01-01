using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.StaticFiles;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Branding;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Sessions;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Chrome
{
    [Route("JellyfinEnhanced")]
    [ApiController]
    public class JeChromeController : JeControllerBase
    {
        private readonly ISessionManager _sessionManager;
        private readonly ActiveSessionsService _activeSessionsService;
        private readonly Shared.SpoilerGuard.SpoilerSeerrRedactor _spoilerSeerrRedactor;

        private static readonly HashSet<string> BrandingFileNames = new(new[]
        {
            "icon-transparent.png",
            "banner-light.png",
            "banner-dark.png",
            "favicon.ico",
            "apple-touch-icon.png",
            ElsewhereBrandingIcon.FileName
        }, StringComparer.OrdinalIgnoreCase);

        public JeChromeController(
            Logger logger,
            IUserManager userManager,
            UserConfigurationManager userConfigurationManager,
            ISessionManager sessionManager,
            Shared.SpoilerGuard.SpoilerSeerrRedactor spoilerSeerrRedactor)
            : base(userManager, logger, userConfigurationManager)
        {
            _sessionManager = sessionManager;
            _activeSessionsService = new ActiveSessionsService(sessionManager);
            _spoilerSeerrRedactor = spoilerSeerrRedactor;
        }

        private bool TryResolveBrandingFilePath(string requestedFileName, out string normalizedFileName, out string filePath)
        {
            normalizedFileName = Path.GetFileName(requestedFileName ?? string.Empty);
            filePath = string.Empty;

            if (string.IsNullOrWhiteSpace(normalizedFileName) || !BrandingFileNames.Contains(normalizedFileName))
            {
                return false;
            }

            var brandingDir = JellyfinEnhanced.BrandingDirectory;
            if (string.IsNullOrWhiteSpace(brandingDir))
            {
                return false;
            }

            // The allowlist is case-insensitive, but the middleware and status endpoint
            // use fixed lowercase names. Normalize accepted aliases on case-sensitive hosts.
            normalizedFileName = normalizedFileName.ToLowerInvariant();
            var fullBrandingDir = Path.GetFullPath(brandingDir);
            var candidateFilePath = Path.GetFullPath(Path.Combine(fullBrandingDir, normalizedFileName));
            var candidateDirectory = Path.GetDirectoryName(candidateFilePath);

            if (!string.Equals(candidateDirectory, fullBrandingDir, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            filePath = candidateFilePath;
            return true;
        }

        [HttpPost("UploadBrandingImage")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        [RequestSizeLimit(BodyLimits.BrandingUpload)]
        [RequestFormLimits(MultipartBodyLengthLimit = BodyLimits.BrandingUpload)]
        public async Task<IActionResult> UploadBrandingImage()
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            try
            {
                var form = await Request.ReadFormAsync(HttpContext.RequestAborted);
                if (form.Files.Count == 0)
                    return BadRequest("No file uploaded");

                var uploadedFile = form.Files[0];

                // Get fileName from form data
                string? fileName = form["fileName"].FirstOrDefault();
                if (string.IsNullOrWhiteSpace(fileName))
                {
                    return BadRequest("fileName parameter is required in form data");
                }

                if (!TryResolveBrandingFilePath(fileName, out var normalizedFileName, out var filePath))
                {
                    return BadRequest($"fileName must be one of: {string.Join(", ", BrandingFileNames)}");
                }

                // Validate file type - accept only image files
                if (!uploadedFile.ContentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
                    return BadRequest("Only image files are allowed");

                if (ElsewhereBrandingIcon.IsSlot(normalizedFileName))
                {
                    if (!ElsewhereBrandingIcon.ContentTypes.Contains(uploadedFile.ContentType))
                        return BadRequest("The Elsewhere icon must be a PNG, JPEG, GIF, WebP or SVG image");

                    // The Elsewhere icon is served by its content, so only store bytes that are recognisably one of
                    // those formats; anything else would be served with the wrong type and never display.
                    string? sniffed;
                    using (var head = uploadedFile.OpenReadStream())
                    {
                        sniffed = ElsewhereBrandingIcon.Sniff(head);
                    }

                    if (sniffed == null)
                        return BadRequest("The Elsewhere icon file isn't a readable PNG, JPEG, GIF, WebP or SVG image (an SVG must be UTF-8 and have its <svg> tag in the first 64 KB)");
                }
                else
                {
                    // These slots are sent as a PNG or an icon. A drawing or a page would be stored and never show.
                    using var head = uploadedFile.OpenReadStream();
                    if (ElsewhereBrandingIcon.IsMarkup(head) || uploadedFile.ContentType.StartsWith("image/svg", StringComparison.OrdinalIgnoreCase))
                        return BadRequest("This file is an SVG or a web page, which cannot be shown here. Choose a picture such as a PNG or JPEG image.");
                }

                if (uploadedFile.Length > UploadedImage.MaxBytes)
                    return BadRequest($"File too large (max 10MB)");

                using (var content = uploadedFile.OpenReadStream())
                {
                    if (!UploadedImage.IsImage(content))
                        return BadRequest("The file isn't an image a browser can show");
                }

                // Get branding directory from central location
                var brandingDir = JellyfinEnhanced.BrandingDirectory;
                if (string.IsNullOrWhiteSpace(brandingDir))
                    return StatusCode(500, "Could not determine branding directory");

                Directory.CreateDirectory(brandingDir);

                // Written beside the image and moved over it once complete, so a full disk or a stop half way
                // leaves the image that was there.
                var temporaryPath = filePath + ".tmp." + Guid.NewGuid().ToString("N");
                try
                {
                    using (var stream = new FileStream(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        await uploadedFile.CopyToAsync(stream);
                        stream.Flush(flushToDisk: true);
                    }

                    System.IO.File.Move(temporaryPath, filePath, overwrite: true);
                }
                finally
                {
                    // Gone already after a move; a failed cleanup must not hide the original error.
                    try { System.IO.File.Delete(temporaryPath); }
                    catch (IOException) { }
                    catch (UnauthorizedAccessException) { }
                }

                _logger.Info($"[Branding] Successfully uploaded branding image: {normalizedFileName} ({uploadedFile.Length} bytes) to {brandingDir}");
                LiveState.Current.EverybodyChanged();
                return Ok("File uploaded successfully");
            }
            catch (UnauthorizedAccessException ex)
            {
                _logger.Error($"[Branding] Permission denied when uploading branding image: {ex.Message}");
                return StatusCode(403, "Permission denied when uploading branding image.");
            }
            catch (InvalidDataException)
            {
                // The form's own limit, which is noticed later than the body's.
                return StatusCode(413, new { error = "too-large" });
            }
            catch (Exception ex) when (ex is not Microsoft.AspNetCore.Http.BadHttpRequestException && !HttpContext.RequestAborted.IsCancellationRequested)
            {
                _logger.Error($"[Branding] Error uploading branding image: {ex.Message}");
                return StatusCode(500, "An error occurred while uploading the branding image.");
            }
        }

        /// <summary>
        /// Which of the fixed branding slots have a custom image uploaded, in one request.
        /// </summary>
        [HttpGet("BrandingStatus")]
        [Authorize]
        public IActionResult GetBrandingStatus()
        {
            var brandingDir = JellyfinEnhanced.BrandingDirectory;
            var status = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
            foreach (var name in BrandingFileNames)
            {
                status[name] = !string.IsNullOrWhiteSpace(brandingDir)
                    && System.IO.File.Exists(Path.Combine(brandingDir, name));
            }

            return Ok(status);
        }

        [HttpGet("BrandingImage")]
        [Authorize]
        public IActionResult GetBrandingImage([FromQuery] string? fileName)
        {
            if (string.IsNullOrWhiteSpace(fileName))
            {
                return BadRequest("fileName query parameter is required");
            }

            if (!TryResolveBrandingFilePath(fileName, out _, out var filePath))
            {
                return BadRequest($"fileName must be one of: {string.Join(", ", BrandingFileNames)}");
            }

            if (!System.IO.File.Exists(filePath))
                return NotFound();

            string? contentType = null;
            if (ElsewhereBrandingIcon.IsSlot(Path.GetFileName(filePath)))
            {
                if (!ElsewhereBrandingIcon.TrySniffFile(filePath, out contentType))
                {
                    return NotFound();
                }
            }

            if (contentType == null && !new FileExtensionContentTypeProvider().TryGetContentType(filePath, out contentType))
            {
                contentType = "application/octet-stream";
            }

            UploadedImage.OnlyToLookAt(Response.Headers);
            return PhysicalFile(filePath, contentType);
        }

        /// <summary>
        /// The uploaded Elsewhere custom branding icon, for every viewer's <c>&lt;img&gt;</c>. Anonymous because an
        /// image tag cannot send Jellyfin's auth header; it exposes nothing beyond what the stock branding images
        /// (served publicly by BrandingAssetStartupFilter) already do.
        /// </summary>
        [HttpGet("ElsewhereBrandingIcon")]
        [AllowAnonymous]
        public IActionResult GetElsewhereBrandingIcon()
        {
            if (!TryResolveBrandingFilePath(ElsewhereBrandingIcon.FileName, out _, out var filePath)
                || !System.IO.File.Exists(filePath)
                || !ElsewhereBrandingIcon.TrySniffFile(filePath, out var contentType))
            {
                return NotFound();
            }

            UploadedImage.OnlyToLookAt(Response.Headers);
            // Clients add ?v=<upload version>, so a re-upload gets a new URL.
            Response.Headers["Cache-Control"] = "public, max-age=86400";
            return PhysicalFile(filePath, contentType ?? "image/png");
        }

        [HttpPost("DeleteBrandingImage")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        public IActionResult DeleteBrandingImage()
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            try
            {
                string? fileName = Request.Form["fileName"].FirstOrDefault();
                if (string.IsNullOrWhiteSpace(fileName))
                {
                    return BadRequest("fileName parameter is required in form data");
                }

                if (!TryResolveBrandingFilePath(fileName, out var normalizedFileName, out var filePath))
                {
                    return BadRequest($"fileName must be one of: {string.Join(", ", BrandingFileNames)}");
                }

                var brandingDir = JellyfinEnhanced.BrandingDirectory;
                if (string.IsNullOrWhiteSpace(brandingDir))
                    return StatusCode(500, "Could not determine branding directory");

                if (!System.IO.File.Exists(filePath))
                    return NotFound("File not found");

                System.IO.File.Delete(filePath);
                _logger.Info($"[Branding] Deleted branding image: {normalizedFileName} from {brandingDir}");
                LiveState.Current.EverybodyChanged();
                return Ok("File deleted successfully");
            }
            catch (UnauthorizedAccessException ex)
            {
                _logger.Error($"[Branding] Permission denied when deleting branding image: {ex.Message}");
                return StatusCode(403, "Permission denied when deleting branding image.");
            }
            catch (Exception ex)
            {
                _logger.Error($"[Branding] Error deleting branding image: {ex.Message}");
                return StatusCode(500, "An error occurred while deleting the branding image.");
            }
        }

        // ==================== Active Streams ====================

        [HttpGet("active-streams/sessions")]
        [Authorize]
        public IActionResult GetActiveSessions()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.ActiveStreamsEnabled)
                return StatusCode(503, "Active Streams is not enabled.");

            var isAdmin = IsAdminUser();
            if (!ActiveSessionsService.MayRead(config, isAdmin, UserHelper.GetCurrentUserId(User) ?? Guid.Empty))
                return Forbid();

            try
            {
                // The caller's Spoiler Guard, as Jellyfin's own session list applies it.
                return Ok(_activeSessionsService.BuildActiveSessionList(isAdmin, _spoilerSeerrRedactor.LoadRowsForRequest(HttpContext, _requestUsers)));
            }
            catch (Exception ex)
            {
                _logger.Error($"[ActiveStreams] Failed to get active sessions: {ex.Message}");
                return StatusCode(500, "Failed to retrieve sessions.");
            }
        }

        [HttpPost("active-streams/broadcast")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        public async Task<IActionResult> BroadcastMessage([FromBody] BroadcastMessageRequest request)
        {
            if (!IsAdminUser())
                return Forbid();

            if (request == null || string.IsNullOrWhiteSpace(request.Text))
                return BadRequest("Message text is required.");

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.ActiveStreamsEnabled)
                return StatusCode(503, "Active Streams is not enabled.");

            var sent = 0;
            var skipped = 0;
            var errors = new List<string>();

            // Use the current session as the controlling session (admin's own session)
            var controllingSessionId = string.Empty;
            try
            {
                // An API key has the empty id: no session is its own, not even one that belongs to nobody.
                var adminId = UserHelper.GetCurrentUserId(User);
                var adminSession = adminId is { } own && own != Guid.Empty ? _sessionManager.Sessions.FirstOrDefault(s => s.UserId == own) : null;
                controllingSessionId = adminSession?.Id ?? string.Empty;
            }
            catch { /* non-fatal — empty string is accepted */ }

            var command = new MediaBrowser.Model.Session.MessageCommand
            {
                Header = request.Header,
                Text = request.Text,
                TimeoutMs = request.TimeoutMs
            };

            foreach (var session in _sessionManager.Sessions)
            {
                // Skip sessions with no real user
                if (string.IsNullOrWhiteSpace(session.UserName) ||
                    string.Equals(session.UserName, "Unknown", StringComparison.OrdinalIgnoreCase))
                {
                    skipped++;
                    continue;
                }

                try
                {
                    await _sessionManager.SendMessageCommand(
                        controllingSessionId,
                        session.Id,
                        command,
                        CancellationToken.None).ConfigureAwait(false);
                    sent++;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[ActiveStreams] Broadcast: failed to send to session {session.Id} ({session.UserName}): {ex.Message}");
                    errors.Add($"{session.UserName}: {ex.Message}");
                    skipped++;
                }
            }

            return Ok(new { sent, skipped, errors });
        }
    }

    public class BroadcastMessageRequest
    {
        public string? Header { get; set; }

        public string Text { get; set; } = string.Empty;

        public long? TimeoutMs { get; set; }
    }
}
