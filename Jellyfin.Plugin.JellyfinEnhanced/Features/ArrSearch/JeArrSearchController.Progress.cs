using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using MediaBrowser.Controller.Entities;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch;

/// <summary>Administrator-only, uncached download progress and item-arrival lookups. None of them calls an arr.</summary>
public sealed partial class JeArrSearchController
{
    private static readonly JsonSerializerOptions WireJson = new(JsonSerializerDefaults.Web);

    /// <summary>Reads active artwork progress for one to 200 visible item ids.</summary>
    [HttpPost("arr/progress")]
    public IActionResult GetProgress([FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] JsonElement? request)
    {
        if (!IsAdminUser()) return Forbid();
        var config = JellyfinEnhanced.Instance?.Configuration;
        var (ring, arrival) = ArrProgressConfiguration.Gates(config);
        if (!ring) return FeatureDisabled();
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
        return new JsonResult(_progress.Batch(ids, config!, arrival, DateTimeOffset.UtcNow, item => Visible(item, viewer)), WireJson);
    }

    /// <summary>Reads the current revision without calling the library or any arr.</summary>
    [HttpGet("arr/progress/rev")]
    public IActionResult GetProgressRevision()
    {
        if (!IsAdminUser()) return Forbid();
        var config = JellyfinEnhanced.Instance?.Configuration;
        var (ring, arrival) = ArrProgressConfiguration.Gates(config);
        if (!ring && !arrival) return FeatureDisabled();
        return new JsonResult(_progress.Revision(config!, arrival, DateTimeOffset.UtcNow), WireJson);
    }

    /// <summary>Reads one visible item's readiness, versions and optional progress.</summary>
    [HttpGet("arr/progress/item/{id}")]
    public IActionResult GetItemProgress(string id)
    {
        if (!IsAdminUser()) return Forbid();
        var config = JellyfinEnhanced.Instance?.Configuration;
        var (ring, arrival) = ArrProgressConfiguration.Gates(config);
        if (!ring && !arrival) return FeatureDisabled();
        var viewer = Viewer();
        if (!TryId(id, out var itemId) || Find(itemId) is not { } item || !Visible(item, viewer))
            return ItemGone();
        var data = _progress.Item(item, config!, ring, arrival, DateTimeOffset.UtcNow, candidate => Visible(candidate, viewer));
        return data == null ? ItemGone() : new JsonResult(data, WireJson);
    }

    /// <summary>Resolves the visible successor of an episode or movie within its physical copy.</summary>
    [HttpGet("arr/progress/arrival")]
    public IActionResult GetArrival([FromQuery] string? itemId, [FromQuery] string? parentId, [FromQuery] string? key)
    {
        if (!IsAdminUser()) return Forbid();
        if (!ArrProgressConfiguration.Gates(JellyfinEnhanced.Instance?.Configuration).Arrival) return FeatureDisabled();
        TryId(parentId, out var parent);
        var viewer = Viewer();
        var openItemId = TryId(itemId, out var old) ? _progress.Successor(old, parent, key, item => Visible(item, viewer)) : null;
        return new JsonResult(new { openItemId }, WireJson);
    }

    private JUser? Viewer() => UserHelper.GetCurrentUserId(User) is Guid id && id != Guid.Empty
        ? _userManager.GetUserById(id) : null;

    private static bool Visible(BaseItem item, JUser? viewer) => viewer != null && item.IsVisibleStandalone(viewer);

    private static bool TryId(string? input, out Guid id) =>
        (Guid.TryParseExact(input, "N", out id) || Guid.TryParseExact(input, "D", out id)) && id != Guid.Empty;

    private IActionResult FeatureDisabled() => NotFound(new { error = "Feature disabled.", code = "disabled" });
    private IActionResult ItemGone() => NotFound(new { error = "Item unavailable.", code = "gone" });
}
