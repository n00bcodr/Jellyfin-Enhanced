using System.Collections.Concurrent;
using System.Net;
using System.Text;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using MediaBrowser.Controller;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;

namespace JE.Tests.Shared.Arr;

/// <summary>What the clients for other servers do with a key and with an answer that is too large.</summary>
public class OutsideServiceClientTests
{
    private sealed class Lines : ILoggerProvider, ILogger
    {
        public ConcurrentQueue<string> Written { get; } = new();
        public ILogger CreateLogger(string categoryName) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull { Written.Enqueue(state.ToString() ?? string.Empty); return null; }
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) => Written.Enqueue(formatter(state, exception));
        public void Dispose() { }
    }

    private static ServiceCollection Plugin()
    {
        var services = new ServiceCollection();
        new PluginServiceRegistrator().RegisterServices(services, Mock.Of<IServerApplicationHost>());
        return services;
    }

    // A server on this machine that gives every request the same answer.
    private static async Task<string> WithServer(string body, int status, string? location, Func<string, Task> use)
    {
        var (listener, url) = Loopback.Listen();
        List<string> asked = [];
        var serving = Task.Run(async () =>
        {
            while (true)
            {
                HttpListenerContext context;
                try { context = await listener.GetContextAsync(); }
                catch (Exception ex) when (ex is HttpListenerException or ObjectDisposedException) { return; }
                asked.Add(context.Request.RawUrl!);
                context.Response.StatusCode = status;
                if (location != null) context.Response.RedirectLocation = location;
                try
                {
                    await context.Response.OutputStream.WriteAsync(Encoding.UTF8.GetBytes(body));
                    context.Response.Close();
                }
                catch (HttpListenerException) { }
            }
        });
        try { await use(url); }
        finally { listener.Stop(); listener.Close(); }
        await serving;
        return string.Join(" ", asked);
    }

    // Of every client the plugin registers, also one that comes later: its name is in its options.
    [Fact]
    public async Task NoClientWritesTheAddressOfARequestToTheLogOrFollowsARedirect()
    {
        var services = Plugin();
        var names = services.Select(service => service.ImplementationInstance).OfType<ConfigureNamedOptions<HttpClientFactoryOptions>>()
            .Select(options => options.Name).Where(name => !string.IsNullOrEmpty(name)).Distinct().ToList();
        Assert.Contains(PublicServiceHttp.ClientName, names);
        Assert.True(names.Count >= 5, string.Join(", ", names));
        var lines = new Lines();
        services.AddLogging(logging => logging.SetMinimumLevel(LogLevel.Trace).AddProvider(lines));
        await using var plugin = services.BuildServiceProvider();
        foreach (var name in names)
        {
            var asked = await WithServer("{}", 302, "/elsewhere", async url =>
            {
                using var client = plugin.GetRequiredService<IHttpClientFactory>().CreateClient(name!);
                using var answer = await client.GetAsync(url + "/lists?apikey=fixture-key");
                Assert.Equal(HttpStatusCode.Redirect, answer.StatusCode);
            });
            Assert.Equal("/lists?apikey=fixture-key", asked);
        }

        Assert.DoesNotContain(lines.Written, line => line.Contains("/lists", StringComparison.Ordinal));
    }

    [Fact]
    public async Task AnAnswerOverTheLimitIsNotRead()
    {
        await using var plugin = Plugin().BuildServiceProvider();
        var clients = plugin.GetRequiredService<IHttpClientFactory>();
        await WithServer(new string('x', 5000), 200, null, async url =>
        {
            var small = PublicServiceHttp.CreateClient(clients, TimeSpan.FromSeconds(30), 4999);
            await Assert.ThrowsAsync<HttpRequestException>(() => small.GetAsync(url));
            var enough = PublicServiceHttp.CreateClient(clients, TimeSpan.FromSeconds(30), 5000);
            Assert.Equal(5000, (await enough.GetStringAsync(url)).Length);

            Task<HttpResponseMessage> Configured(int limit) => ConfiguredAddressHttp.SendAsync(
                clients, url, target => new HttpRequestMessage(HttpMethod.Get, target), TimeSpan.FromSeconds(30), default, maxReplyBytes: limit);
            await Assert.ThrowsAsync<HttpRequestException>(() => Configured(4999));
            using var whole = await Configured(5000);
            Assert.Equal(5000, (await whole.Content.ReadAsStringAsync()).Length);
        });
    }
}
