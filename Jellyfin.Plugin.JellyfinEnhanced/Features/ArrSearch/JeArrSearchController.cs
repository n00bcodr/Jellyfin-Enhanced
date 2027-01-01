using System.Globalization;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch;

/// <summary>
/// Administrators' Sonarr/Radarr actions for one Jellyfin item (Search, Interactive Search, Manage) and, in
/// JeArrSearchController.Progress.cs, the artwork progress and import arrival reads. Every route requires elevation
/// through the class policy and checks the administrator again itself, so a policy change in the host cannot open one.
/// </summary>
[ApiController]
[Route("JellyfinEnhanced")]
[Authorize, Authorize(Policy = Policies.RequiresElevation)]
[Produces("application/json")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed partial class JeArrSearchController : JeControllerBase
{
    private readonly ArrActionService _actions;
    private readonly ArrProgressService _progress;
    private readonly ILibraryManager _libraryManager;
    private readonly SpoilerSeerrRedactor _redactor;

    public JeArrSearchController(
        ArrActionService actions,
        ArrProgressService progress,
        IUserManager userManager,
        ILibraryManager libraryManager,
        SpoilerSeerrRedactor redactor,
        Logger logger,
        UserConfigurationManager userConfigurationManager)
        : base(userManager, logger, userConfigurationManager)
    {
        _actions = actions;
        _progress = progress;
        _libraryManager = libraryManager;
        _redactor = redactor;
    }

    [HttpGet("arr/search/context")]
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

    [HttpPost("arr/search/auto")]
    public Task<IActionResult> AutoSearch([FromBody] ArrAutoSearchRequest request) => UnlessCallerLeftAsync(async aborted =>
    {
        var (config, item, error) = Resolve(request.ItemId, supported: true);
        if (error != null)
            return error;
        var result = await _actions.DispatchAutoSearchAsync(item!, config!, request.InstanceName, aborted).ConfigureAwait(false);
        AuditDispatch(item!, "searched for", result, logFailures: false);
        return Ok(result);
    });

    [HttpGet("arr/search/releases")]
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

    [HttpPost("arr/search/grab")]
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

        var item = ArrItemResolver.Resolve(found, _libraryManager);
        var (reason, status, instance) = await _actions.GrabAsync(item, config!, request.Key, caller, aborted).ConfigureAwait(false);
        Audit(item, "grabbed a release for", instance, reason, status == 504);
        if (status is 502 or 504)
            return StatusCode(status, new { error = reason, outcomeUnknown = status == 504 });
        return reason == null ? Ok(new { ok = true }) : StatusCode(status, new { error = reason });
    });

    [HttpPost("arr/search/monitor")]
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

    [HttpGet("arr/search/add-options")]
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

    [HttpPost("arr/search/add")]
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

    [HttpGet("arr/search/status")]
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
        if (!IsAdminUser())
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
        var item = ArrItemResolver.Resolve(found, _libraryManager);
        if (supported && item.Kind == ArrMediaKind.Unknown)
            return (null, null, BadRequest(new { error = "Item is not a movie, series, season or episode." }));
        return (config, item, null);
    }

    private BaseItem? Find(Guid itemId) => _libraryManager.FindItem(itemId);

    /// <summary>
    /// Who the audit lines name: the signed-in administrator, by id when the name cannot be read, or the API key.
    /// Never throws: the write is already sent, so a failed lookup must not turn its answer into a server error.
    /// </summary>
    private string AuditActor()
    {
        if (UserHelper.GetCurrentUserId(User) is not { } id || id == Guid.Empty)
            return "API key";
        try
        {
            if (_userManager.GetUserById(id)?.Username is { } name)
                return name;
        }
        catch (Exception ex)
        {
            _logger.Warning($"[Arr Search] Could not read the name of user {id:N} for an audit line: {ex.Message}");
        }

        return $"user {id:N}";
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
        _logger.Info($"[Arr Search] {AuditActor()} {verb} \"{item.Name}\" on {instance ?? "all instances"} ({item.Service}){outcome}");
    }
}
