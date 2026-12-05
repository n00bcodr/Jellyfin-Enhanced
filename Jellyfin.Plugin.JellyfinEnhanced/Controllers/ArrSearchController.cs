using System.Globalization;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyfinEnhanced.Controllers;

[ApiController]
[Route("JellyfinEnhanced/arr/search")]
[Authorize(Policy = Policies.RequiresElevation)]
[Produces("application/json")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class ArrSearchController : RemovalControllerBase
{
    private readonly ArrActionService _actions;
    private readonly SpoilerSeerrRedactor _redactor;
    private readonly Logger _logger;

    public ArrSearchController(ArrActionService actions, IUserManager userManager, ILibraryManager libraryManager,
        SpoilerSeerrRedactor redactor, Logger logger) : base(userManager, libraryManager)
    {
        _actions = actions;
        _redactor = redactor;
        _logger = logger;
    }

    [HttpGet("context")]
    public async Task<IActionResult> GetContext([FromQuery] Guid? itemId)
    {
        var (config, item, error) = Resolve(itemId);
        if (error != null)
            return error;
        var context = await _actions.BuildContextAsync(item!, config!, HttpContext.RequestAborted).ConfigureAwait(false);
        if (item!.Kind == ArrMediaKind.Episode && HidesEpisodeTitle(item))
            context.Name = item.SeriesName;
        return Ok(context);
    }

    [HttpPost("auto")]
    public async Task<IActionResult> AutoSearch([FromBody] ArrAutoSearchRequest request)
    {
        var (config, item, error) = Resolve(request.ItemId, supported: true);
        if (error != null)
            return error;
        var result = await _actions.DispatchAutoSearchAsync(item!, config!, request.InstanceName, HttpContext.RequestAborted).ConfigureAwait(false);
        AuditDispatch(item!, "searched for", result, logFailures: false);
        return Ok(result);
    }

    [HttpGet("releases")]
    public async Task<IActionResult> ListReleases([FromQuery] Guid? itemId, [FromQuery] string? instanceName)
    {
        var (config, item, error) = Resolve(itemId, supported: true);
        if (error != null)
            return error;
        if (string.IsNullOrWhiteSpace(instanceName))
            return BadRequest(new { error = "instanceName is required." });
        if (!item!.SupportsInteractive)
            return BadRequest(new { error = "Interactive search isn't available for a whole series." });

        if (UserHelper.GetCurrentUserId(User) is not { } caller || caller == Guid.Empty)
            return Forbid();

        return Ok(await _actions.ListReleasesAsync(item, config!, instanceName, caller, HttpContext.RequestAborted).ConfigureAwait(false));
    }

    [HttpPost("grab")]
    public async Task<IActionResult> Grab([FromBody] ArrGrabRequest request)
    {
        var (config, gateError) = Gate(manage: false);
        if (gateError != null)
            return gateError;
        if (!request.ItemId.HasValue || string.IsNullOrWhiteSpace(request.Key))
            return BadRequest(new { error = "itemId and key are required." });
        if (Find(request.ItemId.Value) is not { } found)
            return BadRequest(new { error = "Unknown item." });

        if (UserHelper.GetCurrentUserId(User) is not { } caller || caller == Guid.Empty)
            return StatusCode(410, new { error = ArrActionService.Expired });

        var item = ArrItemResolver.Resolve(found, LibraryManager);
        var (reason, status, instance) = await _actions.GrabAsync(item, config!, request.Key, caller, HttpContext.RequestAborted).ConfigureAwait(false);
        Audit(item, "grabbed a release for", instance, reason, status == 504);
        if (status == 504)
            return StatusCode(status, new { error = reason, outcomeUnknown = true });
        return reason == null ? Ok(new { ok = true }) : StatusCode(status, new { error = reason });
    }

    [HttpPost("monitor")]
    public async Task<IActionResult> Monitor([FromBody] ArrMonitorRequest request)
    {
        var (config, item, error) = Resolve(request.ItemId, manage: true, supported: true);
        if (error != null)
            return error;
        if (!request.Monitored.HasValue)
            return BadRequest(new { error = "monitored is required." });
        if (string.IsNullOrWhiteSpace(request.InstanceName))
            return BadRequest(new { error = "instanceName is required." });

        var result = await _actions.SetMonitoredAsync(item!, config!, request.Monitored.Value, request.InstanceName,
            HttpContext.RequestAborted).ConfigureAwait(false);
        AuditDispatch(item!, request.Monitored.Value ? "monitored" : "unmonitored", result, logFailures: true);
        return Ok(result);
    }

    [HttpGet("add-options")]
    public async Task<IActionResult> GetAddOptions([FromQuery] Guid? itemId, [FromQuery] string? instanceName)
    {
        var (config, item, error) = Resolve(itemId, manage: true);
        if (error != null)
            return error;
        if (string.IsNullOrWhiteSpace(instanceName))
            return BadRequest(new { error = "instanceName is required." });
        if (!item!.CanAdd)
            return BadRequest(new { error = "Only a movie or series can be added." });

        return Ok(await _actions.GetAddOptionsAsync(item, config!, instanceName, HttpContext.RequestAborted).ConfigureAwait(false));
    }

    [HttpPost("add")]
    public async Task<IActionResult> Add([FromBody] ArrAddRequest request)
    {
        var (config, item, error) = Resolve(request.ItemId, manage: true);
        if (error != null)
            return error;
        if (string.IsNullOrWhiteSpace(request.InstanceName))
            return BadRequest(new { error = "instanceName is required." });

        var (reason, arrId, refusal, outcomeUnknown) = await _actions.AddAsync(item!, config!, request, HttpContext.RequestAborted).ConfigureAwait(false);
        Audit(item!, "added", request.InstanceName, reason, outcomeUnknown);
        if (outcomeUnknown)
            return StatusCode(504, new { error = reason, outcomeUnknown = true });
        if (reason == null)
            return Ok(new { ok = true, arrId });
        return refusal ? BadRequest(new { error = reason }) : StatusCode(502, new { error = $"Add failed: {reason}" });
    }

    [HttpGet("status")]
    public async Task<IActionResult> GetStatus([FromQuery] Guid? itemId)
    {
        var (config, item, error) = Resolve(itemId);
        if (error != null)
            return error;
        return Ok(await _actions.GetStatusAsync(item!, config!, HttpContext.RequestAborted).ConfigureAwait(false));
    }

    private (ArrSearchConfiguration? Config, IActionResult? Error) Gate(bool manage)
    {
        if (!IsAdmin())
            return (null, Forbid());
        var config = JellyfinEnhanced.Instance?.CaptureArrSearchConfiguration();
        if (config == null)
            return (null, StatusCode(503, new { error = "Plugin configuration unavailable." }));
        if (!config.Enabled || (manage && !config.ManageEnabled))
            return (null, NotFound());
        return (config, null);
    }

    private (ArrSearchConfiguration? Config, ArrResolvedItem? Item, IActionResult? Error) Resolve(Guid? itemId, bool manage = false, bool supported = false)
    {
        var (config, error) = Gate(manage);
        if (error != null)
            return (null, null, error);
        if (itemId is not { } id || Find(id) is not { } found)
            return (null, null, BadRequest(new { error = "Unknown item." }));
        var item = ArrItemResolver.Resolve(found, LibraryManager);
        if (supported && item.Kind == ArrMediaKind.Unknown)
            return (null, null, BadRequest(new { error = "Item is not a movie, series, season or episode." }));
        return (config, item, null);
    }

    private bool HidesEpisodeTitle(ArrResolvedItem item)
    {
        var userId = UserHelper.GetCurrentUserId(User)?.ToString();
        var guarded = _redactor.LoadRows(userId, HttpContext);
        return guarded?.HidesEpisodeTitle(item.SeriesTmdbId?.ToString(CultureInfo.InvariantCulture),
            item.SeriesTvdbId?.ToString(CultureInfo.InvariantCulture), null, item.ItemId,
            item.EpisodeTvdbId?.ToString(CultureInfo.InvariantCulture), item.SeriesItemId) == true;
    }

    private void AuditDispatch(ArrResolvedItem item, string verb, ArrDispatchResultDto result, bool logFailures)
    {
        foreach (var dispatch in result.Dispatched)
            Audit(item, verb, dispatch.InstanceName, null);
        foreach (var error in result.Errors.Where(error => logFailures || error.OutcomeUnknown))
            Audit(item, verb, error.InstanceName, error.Reason, error.OutcomeUnknown);
    }

    private void Audit(ArrResolvedItem item, string verb, string? instance, string? reason, bool outcomeUnknown = false)
    {
        var outcome = reason == null ? string.Empty : outcomeUnknown ? " (outcome unknown)" : $" (failed: {reason})";
        _logger.Info($"[Arr Search] {CurrentUserName() ?? "API key"} {verb} \"{item.Name}\" on {instance ?? "all instances"} ({item.Service}){outcome}");
    }
}
