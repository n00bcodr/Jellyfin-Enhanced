using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Microsoft.Extensions.DependencyInjection;

namespace JE.Tests;

// The plugin's own Leaving soon HTTP client (Maintainerr, Reclaimerr) with a stop in front of the network. A request the
// test picks is never answered, so the caller's timeout or cancellation ends it and no fake server has to sleep.
internal sealed class UnansweredRequests
{
    /// <summary>Which requests get no answer.</summary>
    public Func<HttpRequestMessage, bool> Unanswered { get; set; } = _ => false;

    /// <summary>
    /// Told of every request before it goes out, when its own timeout is already set: the place to cancel, or to shorten the
    /// timeout of the next request only, so that a request which is answered never runs against a short one.
    /// </summary>
    public Action<HttpRequestMessage> Sending { get; set; } = _ => { };

    public IHttpClientFactory Clients { get; }

    public UnansweredRequests()
    {
        var services = new ServiceCollection();
        LeavingSoonService.AddHttpClient(services);
        services.AddHttpClient(LeavingSoonService.ClientName).AddHttpMessageHandler(() => new Handler(this));
        Clients = services.BuildServiceProvider().GetRequiredService<IHttpClientFactory>();
    }

    private sealed class Handler(UnansweredRequests owner) : DelegatingHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            owner.Sending(request);
            if (owner.Unanswered(request)) await Task.Delay(Timeout.Infinite, cancellationToken);
            return await base.SendAsync(request, cancellationToken);
        }
    }
}
