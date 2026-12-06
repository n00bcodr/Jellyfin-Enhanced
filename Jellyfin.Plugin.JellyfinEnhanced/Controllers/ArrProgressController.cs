using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace Jellyfin.Plugin.JellyfinEnhanced.Controllers;

/// <summary>Administrator-only, uncached download progress and item-arrival lookups.</summary>
[ApiController]
[Route("JellyfinEnhanced/arr/progress")]
[Authorize(Policy = Policies.RequiresElevation)]
[Produces("application/json")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class ArrProgressController(ArrProgressService progress, IUserManager users, ILibraryManager library)
    : RemovalControllerBase(users, library)
{
    private static readonly JsonSerializerOptions WireJson = new(JsonSerializerDefaults.Web);

    /// <summary>Reads active artwork progress for one to 200 visible item ids.</summary>
    [HttpPost]
    public IActionResult Batch([FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] JsonElement? request)
    {
        if (!IsAdmin()) return Forbid();
        var config = JellyfinEnhanced.Instance?.Configuration;
        var (ring, arrival) = ArrProgressConfiguration.Gates(config);
        if (!ring) return Disabled();
        if (request is not { ValueKind: JsonValueKind.Object } body || !body.TryGetProperty("ids", out var input)
            || input.ValueKind != JsonValueKind.Array || input.GetArrayLength() is < 1 or > 200)
            return BadRequest(new { error = "Supply 1 to 200 item ids." });

        var ids = new HashSet<Guid>();
        foreach (var element in input.EnumerateArray())
        {
            if (element.ValueKind != JsonValueKind.String || !TryId(element.GetString(), out var id))
                return BadRequest(new { error = "Invalid item id." });
            ids.Add(id);
        }

        var viewer = Viewer();
        return new JsonResult(progress.Batch(ids.Select(Find).OfType<BaseItem>().Where(item => Visible(item, viewer)), config!,
            arrival, DateTimeOffset.UtcNow), WireJson);
    }

    /// <summary>Reads the current revision without calling the library or any arr.</summary>
    [HttpGet("rev")]
    public IActionResult Revision()
    {
        if (!IsAdmin()) return Forbid();
        var config = JellyfinEnhanced.Instance?.Configuration;
        var (ring, arrival) = ArrProgressConfiguration.Gates(config);
        if (!ring && !arrival) return Disabled();
        return new JsonResult(progress.Revision(config!, arrival, DateTimeOffset.UtcNow), WireJson);
    }

    /// <summary>Reads one visible item's readiness, versions and optional progress.</summary>
    [HttpGet("item/{id}")]
    public IActionResult Item(string id)
    {
        if (!IsAdmin()) return Forbid();
        var config = JellyfinEnhanced.Instance?.Configuration;
        var (ring, arrival) = ArrProgressConfiguration.Gates(config);
        if (!ring && !arrival) return Disabled();
        var viewer = Viewer();
        if (!TryId(id, out var itemId) || Find(itemId) is not { } item || !Visible(item, viewer))
            return Gone();
        var data = progress.Item(item, config!, ring, arrival, DateTimeOffset.UtcNow, candidate => Visible(candidate, viewer));
        return data == null ? Gone() : new JsonResult(data, WireJson);
    }

    /// <summary>Resolves the visible successor of an episode or movie within its physical copy.</summary>
    [HttpGet("arrival")]
    public IActionResult Arrival([FromQuery] string? itemId, [FromQuery] string? parentId, [FromQuery] string? key)
    {
        if (!IsAdmin()) return Forbid();
        if (!ArrProgressConfiguration.Gates(JellyfinEnhanced.Instance?.Configuration).Arrival) return Disabled();
        TryId(parentId, out var parent);
        var viewer = Viewer();
        var openItemId = TryId(itemId, out var old) ? progress.Successor(old, parent, key, item => Visible(item, viewer)) : null;
        return new JsonResult(new { openItemId }, WireJson);
    }

    private User? Viewer() => UserHelper.GetCurrentUserId(User) is Guid id && id != Guid.Empty
        ? UserManager.GetUserById(id) : null;

    private static bool Visible(BaseItem item, User? viewer) => viewer != null && item.IsVisibleStandalone(viewer);

    private static bool TryId(string? input, out Guid id) =>
        (Guid.TryParseExact(input, "N", out id) || Guid.TryParseExact(input, "D", out id)) && id != Guid.Empty;

    private IActionResult Disabled() => NotFound(new { error = "Feature disabled.", code = "disabled" });
    private IActionResult Gone() => NotFound(new { error = "Item unavailable.", code = "gone" });
}
