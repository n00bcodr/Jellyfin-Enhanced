using Jellyfin.Plugin.JellyfinEnhanced;
using MediaBrowser.Controller;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests;

/// <summary>
/// Clients that follow a redirect exactly when the plugin's own registration of the client does, with answers from the
/// test: a host the code under test should not contact shows up in <see cref="Asked"/>.
/// </summary>
internal sealed class PluginClients : IHttpClientFactory, IDisposable
{
    private readonly ServiceProvider _plugin;
    private readonly Func<Uri, HttpResponseMessage> _answer;
    public List<string> Asked { get; } = [];

    public PluginClients(Func<Uri, HttpResponseMessage> answer)
    {
        _answer = answer;
        var services = new ServiceCollection();
        new PluginServiceRegistrator().RegisterServices(services, Mock.Of<IServerApplicationHost>());
        _plugin = services.BuildServiceProvider();
    }

    public HttpClient CreateClient(string name)
    {
        var handler = _plugin.GetRequiredService<IHttpMessageHandlerFactory>().CreateHandler(name);
        while (handler is DelegatingHandler { InnerHandler: { } inner }) handler = inner;
        var follows = handler switch
        {
            SocketsHttpHandler sockets => sockets.AllowAutoRedirect,
            HttpClientHandler client => client.AllowAutoRedirect,
            _ => throw new InvalidOperationException("unknown handler " + handler.GetType()),
        };
        return new HttpClient(new Wire(this, follows));
    }

    public void Dispose() => _plugin.Dispose();

    private sealed class Wire(PluginClients clients, bool follows) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            for (var redirects = 0; ; redirects++)
            {
                clients.Asked.Add(request.RequestUri!.AbsoluteUri);
                var response = clients._answer(request.RequestUri);
                response.RequestMessage = request;
                if (!follows || redirects == 10 || response.Headers.Location is not { } location) return Task.FromResult(response);
                request.RequestUri = new Uri(request.RequestUri, location);
            }
        }
    }
}
