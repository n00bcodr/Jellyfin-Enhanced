using System.Net;
using System.Net.Sockets;
using System.Text;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests;

/// <summary>
/// The address a request really connects to is checked, not only the one its host name led to a moment before
/// (DNS rebinding). Every named client of the plugin that sends to an address the administrator entered is used as the
/// plugin registers it. ::ffff:0.0.0.0 is a blocked address that Linux connects to this machine: nothing outside is contacted.
/// </summary>
public class ConfiguredAddressConnectTests
{
    public static TheoryData<string> ClientNames => new(
        SeerrHttpHelper.NamedClient, ConfiguredAddressHttp.ClientName, LeavingSoonService.ClientName, ArrHttp.ClientName);

    private static ServiceProvider Plugin()
    {
        var services = new ServiceCollection();
        new PluginServiceRegistrator().RegisterServices(services, Mock.Of<IServerApplicationHost>());
        return services.BuildServiceProvider();
    }

    // Answers one connection with an empty JSON object and gives the request's first line.
    private static async Task<string> AnswerOne(TcpListener listener)
    {
        using var client = await listener.AcceptTcpClientAsync();
        var stream = client.GetStream();
        using var reader = new StreamReader(stream, Encoding.ASCII, leaveOpen: true);
        var first = await reader.ReadLineAsync() ?? string.Empty;
        while (await reader.ReadLineAsync() is { Length: > 0 }) { }
        await stream.WriteAsync(Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"));
        return first;
    }

    private static TcpListener Listen(out int port)
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        port = ((IPEndPoint)listener.LocalEndpoint).Port;
        return listener;
    }

    [Theory]
    [MemberData(nameof(ClientNames))]
    public async Task ABlockedAddressIsNotConnectedTo(string name)
    {
        using var plugin = Plugin();
        using var listener = Listen(out var port);
        var answer = AnswerOne(listener);
        using var client = plugin.GetRequiredService<IHttpClientFactory>().CreateClient(name);

        var refused = await Assert.ThrowsAsync<HttpRequestException>(() => client.GetAsync($"http://[::ffff:0.0.0.0]:{port}/"));

        Assert.IsType<RefusedAddressException>(refused.InnerException);
        Assert.True(SeerrRequestOutcomes.IsProvablyUnsent(refused));
        Assert.False(answer.IsCompleted);
    }

    [Theory]
    [MemberData(nameof(ClientNames))]
    public async Task ThisMachineIsStillAnswered(string name)
    {
        using var plugin = Plugin();
        using var listener = Listen(out var port);
        var answer = AnswerOne(listener);
        using var client = plugin.GetRequiredService<IHttpClientFactory>().CreateClient(name);

        // "localhost" can lead to ::1 first, where nobody listens: the next address is tried.
        using var response = await client.GetAsync($"http://localhost:{port}/");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("GET / HTTP/1.1", await answer);
    }

    [Theory]
    [MemberData(nameof(ClientNames))]
    public async Task ANameThatIsNotFoundIsAFailedConnectionNotARefusedAddress(string name)
    {
        using var plugin = Plugin();
        using var client = plugin.GetRequiredService<IHttpClientFactory>().CreateClient(name);

        var failed = await Assert.ThrowsAsync<HttpRequestException>(() => client.GetAsync("http://je-tests.invalid/"));

        Assert.IsNotType<RefusedAddressException>(failed.InnerException);
        Assert.True(SeerrRequestOutcomes.IsProvablyUnsent(failed));
    }

    // With a system proxy the plugin connects to the proxy, which looks the name up itself.
    [Theory]
    [InlineData(SeerrHttpHelper.NamedClient)]
    [InlineData(ConfiguredAddressHttp.ClientName)]
    [InlineData(LeavingSoonService.ClientName)]
    public async Task AProxyIsStillUsed(string name)
    {
        using var plugin = Plugin();
        using var listener = Listen(out var port);
        var answer = AnswerOne(listener);
        var handler = plugin.GetRequiredService<IHttpMessageHandlerFactory>().CreateHandler(name);
        while (handler is DelegatingHandler outer) handler = outer.InnerHandler!;
        var proxy = new WebProxy("127.0.0.1", port);
        if (handler is HttpClientHandler { UseProxy: true } simple) simple.Proxy = proxy;
        else if (handler is SocketsHttpHandler { UseProxy: true } sockets) sockets.Proxy = proxy;
        else Assert.Fail($"{name} uses no proxy");
        using var client = plugin.GetRequiredService<IHttpClientFactory>().CreateClient(name);

        using var response = await client.GetAsync("http://je-tests.invalid/status");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("GET http://je-tests.invalid/status HTTP/1.1", await answer);
    }
}
