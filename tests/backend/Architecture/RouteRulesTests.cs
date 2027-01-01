using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using MediaBrowser.Common.Api;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Xunit.Abstractions;

namespace JE.Tests.Architecture;

/// <summary>
/// What every route of the plugin keeps to, so that a new one does too: it is one of the shared base's, a body has a
/// limit before it is read, and what only an administrator may do is refused before anything of the request is.
/// </summary>
public class RouteRulesTests(ITestOutputHelper output)
{
    /// <summary>Routes that take more than <see cref="BodyLimits.Default"/>, with the reason.</summary>
    private static readonly Dictionary<string, (long Limit, string Why)> TakesMore = new(StringComparer.Ordinal)
    {
        ["PatchConfiguration"] = (8 * 1024 * 1024, "a configuration can hold thousands of tag looks"),
        ["PatchSettings"] = (8 * 1024 * 1024, "as PatchConfiguration"),
        ["PreviewAdminMediaTags"] = (8 * 1024 * 1024, "as PatchConfiguration"),
        ["MutateBookmarkDocument"] = (BodyLimits.UserDocument, "every bookmark at once"),
        ["SaveUserBookmark"] = (BodyLimits.UserDocument, "the whole file"),
        ["SaveUserHiddenContent"] = (BodyLimits.UserDocument, "the whole file"),
        ["SaveUserSpoilerBlur"] = (2 * 1024 * 1024, "the whole file, at most 1,000 titles of each kind"),
        ["AdminHideForUser"] = (BodyLimits.List, "up to 200 titles"),
        ["AdminUnhideForUser"] = (BodyLimits.List, "every hidden title of a user"),
        ["SaveRevisionedSettings"] = (BodyLimits.List, "every setting of a user"),
        ["SaveUserSettingsSettings"] = (BodyLimits.List, "every setting of a user"),
        ["EnableMaintenanceMode"] = (BodyLimits.List, "one line for each user"),
        ["ImportReclaimerrUsers"] = (BodyLimits.List, "one line for each user"),
        ["GetCalendarUserDataForEvents"] = (BodyLimits.CalendarView, "every event of a view"),
        ["UploadBrandingImage"] = (BodyLimits.BrandingUpload, "an image of 10 MB"),
        ["UploadQualityTagImage"] = (2 * 1024 * 1024 + (64 * 1024), "an image"),
        ["UploadAwardsTagImage"] = (2 * 1024 * 1024 + (64 * 1024), "an image"),
    };

    /// <summary>Routes that ask whether the caller is an administrator and answer everybody, with the difference.</summary>
    private static readonly Dictionary<string, string> AnswersEverybody = new(StringComparer.Ordinal)
    {
        ["GetActivityFeed"] = "an administrator sees everybody's activity",
        ["GetItemIdByProviders"] = "others get titles of their own libraries only",
        ["GetActiveSessions"] = "an administrator sees addresses and names; who else may read is a setting",
        ["GetPendingRequestCount"] = "who may see the count is a setting and a Seerr right",
        ["GetRequests"] = "an administrator sees everybody's requests",
        ["ActOnRequest"] = "whoever may manage requests in Seerr",
        ["RemoveRequest"] = "whoever may manage requests in Seerr, and the requester",
        ["GetDownloadQueue"] = "others see the titles of their own libraries",
        ["GetDownloadHistory"] = "others see the titles of their own libraries",
        ["GetLeavingSoonList"] = "others see the titles of their own libraries",
        ["GetReclaimerrItemState"] = "an administrator sees the details",
        ["GetPrivateConfig"] = "others get an empty answer, which older clients expect",
        ["GetPublicConfig"] = "an administrator who is shut out of Seerr gets its address all the same",
        ["GetBootstrap"] = "an administrator's answer has the private settings too",
        ["GetJellyseerrUserStatus"] = "an administrator is told why there is no link",
        ["SaveRevisionedSettings"] = "an administrator may also change what is kept from others",
        ["GetSpoilerBlurHealth"] = "others see their own file only",
        ["AckSpoilerBlurCorruption"] = "others confirm their own file only",
    };

    private static IEnumerable<(Type Controller, MethodInfo Action)> Actions()
        => Arch.Controllers().SelectMany(controller => Arch.Actions(controller).Select(action => (controller, action)));

    /// <summary>The nearest of a kind: the action's own, else its controller's or that one's base.</summary>
    private static T? Nearest<T>(Type controller, MethodInfo action)
        where T : class
        => action.GetCustomAttributes(true).OfType<T>().FirstOrDefault() ?? controller.GetCustomAttributes(true).OfType<T>().FirstOrDefault();

    /// <summary>Helpers that refuse somebody and let administrators through, with what they refuse the others for.</summary>
    private static readonly Dictionary<string, string> RefusesForMore = new(StringComparer.Ordinal)
    {
        ["ProxyJellyseerrRequest"] = "rights in Seerr and age limits, which administrators do not have to pass",
    };

    /// <summary>
    /// Jellyfin's rule for administrators asks for the role only. The one for everybody asks whether the account may connect
    /// from where it is, and .NET leaves it out where another is named, so both stand on an administrator's route.
    /// </summary>
    private static bool Elevated(Type controller, MethodInfo action)
    {
        var rules = action.GetCustomAttributes<AuthorizeAttribute>(true).Concat(controller.GetCustomAttributes<AuthorizeAttribute>(true)).ToList();
        return rules.Exists(rule => rule.Policy == Policies.RequiresElevation) && rules.Exists(rule => rule.Policy == null && rule.Roles == null);
    }

    private static HashSet<string> Calls(MethodInfo method) => Arch.BodyOf(method).SelectMany(Arch.IlReferences).Select(member => member.Name).ToHashSet(StringComparer.Ordinal);

    /// <summary>The controller's own method that an action leaves the question to, and that refuses everybody but administrators.</summary>
    private static string? AskingHelper(Type controller, MethodInfo action)
        => Arch.BodyOf(action).SelectMany(Arch.IlReferences).OfType<MethodInfo>()
            .Where(method => method.DeclaringType == controller && method != action && !RefusesForMore.ContainsKey(method.Name)).Distinct()
            .FirstOrDefault(method => Calls(method) is var calls && calls.Contains("IsAdminUser") && calls.Contains(nameof(ControllerBase.Forbid)))?.Name;

    [Fact]
    public void EveryControllerIsOneOfTheSharedBase()
        => Assert.All(Arch.Controllers(), controller => Assert.True(typeof(JeControllerBase).IsAssignableFrom(controller), $"{controller.Name}: derive from JeControllerBase; it has the body limit, the 413 answer and the administrator check"));

    [Fact]
    public void EveryRouteHasABodyLimitAndALargeOneSaysWhy()
    {
        List<string> wrong = [];
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (controller, action) in Actions())
        {
            var limit = Nearest<IRequestSizeLimitMetadata>(controller, action)?.MaxRequestBodySize;
            if (limit is null)
            {
                wrong.Add($"{controller.Name}.{action.Name}: no limit");
            }
            else if (limit > new KestrelServerLimits().MaxRequestBodySize)
            {
                wrong.Add($"{controller.Name}.{action.Name}: {limit} bytes; that is more than Jellyfin's web server takes by itself, so the limit would open what is closed without it");
            }
            else if (limit > BodyLimits.Default)
            {
                seen.Add(action.Name);
                if (!TakesMore.TryGetValue(action.Name, out var allowed) || allowed.Limit < limit) wrong.Add($"{controller.Name}.{action.Name}: {limit} bytes; say here why it takes so much");
            }
        }

        output.WriteLine($"routes with a larger limit: {seen.Count}");
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
        Assert.Empty(TakesMore.Keys.Except(seen));
    }

    [Fact]
    public void AnAdministratorsRouteIsClosedBeforeTheRequestIsRead()
    {
        List<string> wrong = [];
        var mixed = new HashSet<string>(StringComparer.Ordinal);
        var elevated = 0;
        foreach (var (controller, action) in Actions())
        {
            if (Elevated(controller, action))
            {
                elevated++;
                continue;
            }

            var templates = action.GetCustomAttributes<HttpMethodAttribute>(true).Select(verb => verb.Template ?? string.Empty);
            if (templates.Any(template => template.Split('/').Contains("admin"))) wrong.Add($"{controller.Name}.{action.Name}: its address says admin");
            if (AskingHelper(controller, action) is { } helper) wrong.Add($"{controller.Name}.{action.Name}: {helper} asks for an administrator");
            if (!Calls(action).Contains("IsAdminUser")) continue;
            mixed.Add(action.Name);
            if (!AnswersEverybody.ContainsKey(action.Name)) wrong.Add($"{controller.Name}.{action.Name}: asks for an administrator");
        }

        output.WriteLine($"for administrators only: {elevated}; for everybody, with a difference: {mixed.Count}");
        Assert.True(wrong.Count == 0, $"Add [Authorize, Authorize(Policy = Policies.RequiresElevation)], or name the route in {nameof(AnswersEverybody)} with what others get:\n" + string.Join("\n", wrong));
        Assert.Empty(AnswersEverybody.Keys.Except(Actions().Select(route => route.Action.Name)));
    }
}
