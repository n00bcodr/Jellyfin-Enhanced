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
    public Task<IActionResult> GetContext([FromQuery] Guid? itemId) => UnlessCallerLeftAsync(async aborted =>
    {
        var (config, item, error) = Resolve(itemId);
        if (error != null)
            return error;
        var context = await _actions.BuildContextAsync(item!, config!, aborted).ConfigureAwait(false);
        if (item!.Kind == ArrMediaKind.Episode && HidesEpisodeTitle(item))
            context.Name = item.SeriesName;
        return Ok(context);
    });

    [HttpPost("auto")]
    public Task<IActionResult> AutoSearch([FromBody] ArrAutoSearchRequest request) => UnlessCallerLeftAsync(async aborted =>
    {
        var (config, item, error) = Resolve(request.ItemId, supported: true);
        if (error != null)
            return error;
        var result = await _actions.DispatchAutoSearchAsync(item!, config!, request.InstanceName, aborted).ConfigureAwait(false);
        AuditDispatch(item!, "searched for", result, logFailures: false);
        return Ok(result);
    });

    [HttpGet("releases")]
    public Task<IActionResult> ListReleases([FromQuery] Guid? itemId, [FromQuery] string? instanceName) => UnlessCallerLeftAsync(async aborted =>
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

        return Ok(await _actions.ListReleasesAsync(item, config!, instanceName, caller, aborted).ConfigureAwait(false));
    });

    [HttpPost("grab")]
    public Task<IActionResult> Grab([FromBody] ArrGrabRequest request) => UnlessCallerLeftAsync(async aborted =>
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
        var (reason, status, instance) = await _actions.GrabAsync(item, config!, request.Key, caller, aborted).ConfigureAwait(false);
        Audit(item, "grabbed a release for", instance, reason, status == 504);
        if (status is 502 or 504)
            return StatusCode(status, new { error = reason, outcomeUnknown = status == 504 });
        return reason == null ? Ok(new { ok = true }) : StatusCode(status, new { error = reason });
    });

    [HttpPost("monitor")]
    public Task<IActionResult> Monitor([FromBody] ArrMonitorRequest request) => UnlessCallerLeftAsync(async aborted =>
    {
        var (config, item, error) = Resolve(request.ItemId, manage: true, supported: true);
        if (error != null)
            return error;
        if (!request.Monitored.HasValue)
            return BadRequest(new { error = "monitored is required." });
        if (string.IsNullOrWhiteSpace(request.InstanceName))
            return BadRequest(new { error = "instanceName is required." });

        var result = await _actions.SetMonitoredAsync(item!, config!, request.Monitored.Value, request.InstanceName,
            aborted, request.Revision).ConfigureAwait(false);
        AuditDispatch(item!, request.Monitored.Value ? "monitored" : "unmonitored", result, logFailures: true);
        return Ok(result);
    });

    [HttpGet("add-options")]
    public Task<IActionResult> GetAddOptions([FromQuery] Guid? itemId, [FromQuery] string? instanceName) => UnlessCallerLeftAsync(async aborted =>
    {
        var (config, item, error) = Resolve(itemId, manage: true);
        if (error != null)
            return error;
        if (string.IsNullOrWhiteSpace(instanceName))
            return BadRequest(new { error = "instanceName is required." });
        if (!item!.CanAdd)
            return BadRequest(new { error = "Only a movie or series can be added." });

        return Ok(await _actions.GetAddOptionsAsync(item, config!, instanceName, aborted).ConfigureAwait(false));
    });

    [HttpPost("add")]
    public Task<IActionResult> Add([FromBody] ArrAddRequest request) => UnlessCallerLeftAsync(async aborted =>
    {
        var (config, item, error) = Resolve(request.ItemId, manage: true);
        if (error != null)
            return error;
        if (string.IsNullOrWhiteSpace(request.InstanceName))
            return BadRequest(new { error = "instanceName is required." });

        var (reason, arrId, refusal, outcomeUnknown) = await _actions.AddAsync(item!, config!, request, aborted).ConfigureAwait(false);
        Audit(item!, "added", request.InstanceName, reason, outcomeUnknown);
        if (outcomeUnknown)
            return StatusCode(504, new { error = reason, outcomeUnknown = true });
        if (reason == null)
            return Ok(new { ok = true, arrId });
        if (reason == ArrInstanceConfiguration.ConfigurationChanged)
            return BadRequest(new { error = reason, code = "configurationChanged" });
        return refusal ? BadRequest(new { error = reason })
            : StatusCode(502, new { error = $"Add failed: {reason}", outcomeUnknown = false });
    });

    [HttpGet("status")]
    public Task<IActionResult> GetStatus([FromQuery] Guid? itemId) => UnlessCallerLeftAsync(async aborted =>
    {
        var (config, item, error) = Resolve(itemId);
        if (error != null)
            return error;
        return Ok(await _actions.GetStatusAsync(item!, config!, aborted).ConfigureAwait(false));
    });

    /// <summary>
    /// Runs a route and ends it quietly when the caller went away: Jellyfin cancels RequestAborted then and
    /// nobody reads the answer, so it is not a server error. A cancellation from anything else (a deadline or
    /// time budget) is left as it was. A write already sent never ends here: ArrHttp answers it as outcome
    /// unknown, so it is still audited.
    /// </summary>
    /// <param name="route">The route body, given the caller's RequestAborted token.</param>
    /// <returns>The route's result, or 499 when the caller left.</returns>
    private async Task<IActionResult> UnlessCallerLeftAsync(Func<CancellationToken, Task<IActionResult>> route)
    {
        var aborted = HttpContext.RequestAborted;
        try
        {
            return await route(aborted).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (aborted.IsCancellationRequested)
        {
            return StatusCode(499); // browser went away
        }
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
