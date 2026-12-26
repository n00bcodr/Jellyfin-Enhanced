using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using Microsoft.Extensions.DependencyInjection;
using Xunit.Abstractions;

namespace JE.Tests.Architecture;

// Gate A (artifacts/restructure-plan/backend.md §3): every plugin route as ASP.NET routing sees it, with its verb,
// template, effective auth, action method name, [ApiController] behaviour and parameter binding sources. The
// controller type is left out on purpose, so moving an action between controllers leaves the snapshot unchanged;
// the action (method) name stays in, so method names must be kept.
public class RouteAuthSnapshotTests(ITestOutputHelper output)
{
    public const string SnapshotFile = "route-auth.snapshot.json";
    public const int ExpectedRoutes = 256;
    public const int ExpectedAnonymous = 15;
    public const int ExpectedElevated = 83;
    private const string Elevated = "policy=RequiresElevation,roles=,schemes=";

    // Addresses that are an administrator's by their name; RouteRulesTests finds the others by what their code asks.
    private static bool IsForAdministrators(string route)
        => route.StartsWith("JellyfinEnhanced/arr/search/", StringComparison.Ordinal)
            || route == "JellyfinEnhanced/arr/progress"
            || route.StartsWith("JellyfinEnhanced/arr/progress/", StringComparison.Ordinal)
            || route.Split('/').Contains("admin");

    public sealed record RouteEntry(string Verb, string Route, bool RequiresAuth, string Auth, string Action, bool ApiBehavior, string[] Parameters);

    private static readonly JsonSerializerOptions Options = new(Arch.Json) { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    internal static List<RouteEntry> Collect()
    {
        var endpoints = JE.Tests.ApiRoutingTests.Host.Services.GetRequiredService<EndpointDataSource>().Endpoints;
        var entries = new List<RouteEntry>();
        foreach (var endpoint in endpoints.OfType<RouteEndpoint>())
        {
            var action = endpoint.Metadata.GetMetadata<ControllerActionDescriptor>();
            if (action == null || action.ControllerTypeInfo.Assembly != Arch.Plugin) continue;
            var authorize = endpoint.Metadata.GetOrderedMetadata<IAuthorizeData>();
            var requiresAuth = authorize.Any() && endpoint.Metadata.GetMetadata<IAllowAnonymous>() == null;
            var auth = string.Join(";", authorize.Select(a => $"policy={a.Policy ?? ""},roles={a.Roles ?? ""},schemes={a.AuthenticationSchemes ?? ""}")
                .Where(a => a != "policy=,roles=,schemes=").Distinct().OrderBy(a => a, StringComparer.Ordinal));
            var verbs = endpoint.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods ?? [];
            var parameters = action.Parameters.Select(p => $"{p.Name}:{p.BindingInfo?.BindingSource?.Id ?? "none"}").ToArray();
            entries.Add(new RouteEntry(string.Join(",", verbs.OrderBy(v => v, StringComparer.Ordinal)), endpoint.RoutePattern.RawText ?? "",
                requiresAuth, auth, action.MethodInfo.Name, endpoint.Metadata.GetMetadata<Microsoft.AspNetCore.Mvc.Infrastructure.IApiBehaviorMetadata>() != null, parameters));
        }
        return entries.OrderBy(e => e.Route, StringComparer.Ordinal).ThenBy(e => e.Verb, StringComparer.Ordinal)
            .ThenBy(e => e.Action, StringComparer.Ordinal).ToList();
    }

    internal static string Render(IEnumerable<RouteEntry> entries)
    {
        var lines = entries.Select(e => "  " + JsonSerializer.Serialize(e, Options)).ToList();
        return "[\n" + string.Join(",\n", lines) + "\n]\n";
    }

    public static List<RouteEntry> LoadSnapshot()
        => JsonSerializer.Deserialize<List<RouteEntry>>(File.ReadAllText(Path.Combine(Arch.SnapshotDirectory, SnapshotFile)), Options)!;

    // A concrete request path for a route template: each parameter gets "1", a catch-all gets "x/y". Gate C asserts the
    // request routes back to the same action, so a sample that another template would capture fails loudly.
    public static string SamplePath(string template)
    {
        var pattern = RoutePatternFactory.Parse(template);
        var path = new StringBuilder();
        foreach (var segment in pattern.PathSegments)
        {
            if (path.Length > 0) path.Append('/');
            foreach (var part in segment.Parts)
            {
                path.Append(part switch
                {
                    RoutePatternLiteralPart literal => literal.Content,
                    RoutePatternSeparatorPart separator => separator.Content,
                    RoutePatternParameterPart { IsCatchAll: true } => "x/y",
                    RoutePatternParameterPart => "1",
                    _ => throw new InvalidOperationException(template),
                });
            }
        }
        return path.ToString();
    }

    [Fact]
    public void RouteVerbAuthAndBindingMatchTheSnapshot()
    {
        var entries = Collect();
        output.WriteLine($"routes: {entries.Count}, anonymous: {entries.Count(e => !e.RequiresAuth)}");
        foreach (var anonymous in entries.Where(e => !e.RequiresAuth)) output.WriteLine($"anonymous: {anonymous.Verb} {anonymous.Route} ({anonymous.Action})");
        Arch.VerifySnapshot(SnapshotFile, Render(entries));
    }

    // The snapshot itself must keep the step-1 shape (PLAN.md Definition of done; 203 routes since the upstream sync added POST jellyseerr/watchlist, 206 since it added the three GET jellyseerr/filters/* routes), 15 anonymous, no
    // policy but the administrator's and no roles, [ApiController] everywhere, and no duplicate (verb, template).
    [Fact]
    public void SnapshotHasTheStepOneShape()
    {
        var entries = LoadSnapshot();
        Assert.Equal(ExpectedRoutes, entries.Count);
        Assert.Equal(ExpectedAnonymous, entries.Count(e => !e.RequiresAuth));
        // The administrator's policy is the only one there is, and what is for administrators has to be behind it.
        Assert.All(entries, e => Assert.True(e.Auth is "" or Elevated, $"{e.Route}: {e.Auth}"));
        Assert.All(entries.Where(e => IsForAdministrators(e.Route)), e => Assert.Equal(Elevated, e.Auth));
        Assert.Equal(ExpectedElevated, entries.Count(e => e.Auth == Elevated));
        Assert.All(entries, e => Assert.True(e.ApiBehavior, e.Route));
        Assert.Empty(entries.GroupBy(e => (e.Verb, e.Route)).Where(g => g.Count() > 1).Select(g => g.Key));
    }
}
