using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch;

/// <summary>
/// Service registrations of Sonarr/Radarr Search, Manage, download progress and import pickup. The guarded *arr
/// client, the action, queue and progress services and the Jellyfin library bridge are singletons; the bridge and
/// the queue/history watcher also run as hosted services.
/// </summary>
public static class ArrSearchServiceRegistration
{
    /// <summary>Adds the feature's services.</summary>
    /// <param name="services">The plugin's service collection.</param>
    /// <returns>The same collection.</returns>
    public static IServiceCollection AddJeArrSearch(this IServiceCollection services)
    {
        ArrHttp.AddHttpClient(services);
        services.AddSingleton<ArrActionService>();
        services.AddSingleton<ArrHttp>();
        services.AddSingleton<ArrQueueSnapshot>();
        services.AddSingleton<ArrProgressService>();
        services.AddSingleton<IJellyfinLibraryAccess, JellyfinLibraryAccess>();
        services.AddSingleton<BridgeImportReadiness>();
        services.AddSingleton<JellyfinBridge>();
        services.AddHostedService(provider => provider.GetRequiredService<JellyfinBridge>());
        services.AddSingleton<ArrArrivalService>();
        services.AddHostedService(provider => provider.GetRequiredService<ArrArrivalService>());
        return services;
    }
}
