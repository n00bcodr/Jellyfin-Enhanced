using System.Reflection;
using System.Text.RegularExpressions;

namespace JE.Tests.Architecture;

/// <summary>
/// Every request to another server goes through one of a few clients that follow no redirect with a key, check each
/// connection, have a time and a size limit and log no address. The default client of .NET does none of that.
/// </summary>
public class OutsideServicesTests
{
    // Where a client may be taken from the factory, and with what care.
    private static readonly Dictionary<string, string> Careful = new(StringComparer.Ordinal)
    {
        ["Shared/Arr/PublicServiceHttp.cs"] = "services with a fixed address (TMDB, MDBList, AniList …)",
        ["Shared/Arr/ConfiguredAddressHttp.cs"] = "Sonarr, Radarr and LibreTranslate reads: redirects within the entered host only",
        ["Shared/Seerr/SeerrHttpHelper.cs"] = "Seerr",
        ["Features/ArrSearch/Services/ArrHttp.cs"] = "Sonarr and Radarr writes; counts the answer itself",
        ["Features/MediaTags/Services/MaintainerrHttp.cs"] = "Maintainerr and Reclaimerr; counts the answer itself",
        ["Features/MediaTags/Services/MaintainerrActions.cs"] = "a server Maintainerr names, read with MaintainerrHttp.ReadAsync",
        ["Features/MediaTags/Services/TagLogoService.cs"] = "logo files: its own redirect rules, counts the answer itself",
        ["Features/Platform/Services/CdnAssetService.cs"] = "files of the CDN: its own list of hosts, counts the answer itself",
    };

    // Where a handler or a connection is made.
    private static readonly string[] Handlers = ["Features/ArrSearch/Services/ArrHttp.cs", "PluginServiceRegistrator.cs", "Shared/Arr/GuardedConnect.cs"];

    private static readonly Regex FromFactory = new(@"\.CreateClient\((?<name>(?:[^()]|\([^()]*\))*)\)");

    // The types that open a connection of their own; read in the compiled plugin, so the spelling of the code does not matter.
    private static readonly Type[] Connections =
    [
        typeof(HttpMessageInvoker), typeof(HttpMessageHandler), typeof(System.Net.Sockets.Socket), typeof(System.Net.Sockets.TcpClient),
        typeof(System.Net.Sockets.UdpClient), typeof(System.Net.Mail.SmtpClient), typeof(System.Net.WebSockets.ClientWebSocket), typeof(System.Net.WebRequest),
    ];

    // A DelegatingHandler stands in front of another one and opens none itself.
    private static IEnumerable<string> OwnConnections(Type type)
        => Arch.AllMethods(type).SelectMany(Arch.IlReferences).OfType<MethodBase>()
            .Where(called => (called.IsConstructor || called.IsStatic) && Connections.Any(kind => kind.IsAssignableFrom(called.DeclaringType)) && called.DeclaringType!.Assembly != Arch.Plugin && called.DeclaringType != typeof(DelegatingHandler))
            .Select(called => called.DeclaringType!.Name).Distinct();

    private sealed class Spellings
    {
        private readonly HttpClient _http;
        private readonly Lazy<HttpClient> _later = new(() => new HttpClient());
        private static HttpClient Shared { get; } = new();

        public Spellings() => _http = new();

        public object All => (_http, _later, Shared);
    }

    [Fact]
    public void AConnectionOfItsOwnIsSeenHoweverItIsWritten()
    {
        Assert.Equal(["HttpClient"], OwnConnections(typeof(Spellings)));
        // The constructor, the static one and the closure each hold one of them.
        Assert.Equal(3, Arch.AllMethods(typeof(Spellings)).Count(method => Arch.IlReferences(method).Contains(typeof(HttpClient).GetConstructor(Type.EmptyTypes)!)));
    }

    [Fact]
    public void ARequestToAnotherServerGoesThroughACarefulClient()
    {
        List<string> found = [];
        foreach (var (file, text) in Sources())
        {
            foreach (Match match in FromFactory.Matches(text))
            {
                // The helpers' own CreateClient takes the factory.
                var name = match.Groups["name"].Value;
                if (Regex.IsMatch(name, @"^_?(http)?clientFactory\b|^factory\b", RegexOptions.IgnoreCase)) continue;
                if (name.Length == 0 || !Careful.ContainsKey(file)) found.Add($"{file}: {match.Value}");
            }

        }

        foreach (var type in Arch.Plugin.GetTypes().Where(type => !type.IsNested))
        {
            var file = SourceFolders.FileOf(type);
            if (Handlers.Contains(file)) continue;
            found.AddRange(OwnConnections(type).Select(own => $"{file ?? type.FullName}: {own}"));
        }

        Assert.True(found.Count == 0, "Use PublicServiceHttp, ConfiguredAddressHttp or SeerrHttpHelper for these:\n" + string.Join("\n", found));
        Assert.All(Careful.Keys, file => Assert.True(Sources().Any(source => source.File == file && FromFactory.IsMatch(source.Text)), $"{file} takes no client any more; remove it from the list"));
    }

    private static IEnumerable<(string File, string Text)> Sources()
        => FileSizeTests.SourceFiles().Select(file => (file.Item1, SourceFolders.Code(File.ReadAllText(Path.Combine(Arch.PluginSource, file.Item1)))));
}
