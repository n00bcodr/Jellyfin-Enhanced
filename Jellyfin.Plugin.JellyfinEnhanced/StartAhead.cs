using System.Runtime.CompilerServices;
using System.Xml.Serialization;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Hosting;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.JellyfinEnhanced
{
    /// <summary>
    /// What Jellyfin's start would stand still for, made on another thread from the first moment JE runs. .NET builds a
    /// reader for the settings file when it is first asked for one, the tag cache compiles its writers when it is first
    /// named, and the live state looks up every setting: together more than half a second.
    /// </summary>
    internal static class StartAhead
    {
        /// <summary>Whatever fails here fails again where it is needed, and is told of there.</summary>
        /// <returns>The work, for a test: a start does not wait for it.</returns>
        internal static Task PrepareAsync() => OwnThread.Run(() =>
        {
            new XmlSerializer(typeof(PluginConfiguration)).Deserialize(new StringReader($"<{nameof(PluginConfiguration)} />"));
            RuntimeHelpers.RunClassConstructor(typeof(TagCacheService).TypeHandle);
            RuntimeHelpers.RunClassConstructor(typeof(LiveState).TypeHandle);
        });

        /// <summary>
        /// ASP.NET describes every route before the web server takes requests, JE's 300 among them. Nearly all of that time
        /// goes into code that runs for the first time, so it is run here once before. What comes out is thrown away:
        /// ASP.NET describes the routes itself, with whatever another plugin has changed about them by then.
        /// </summary>
        /// <returns>The work, for a test: a start does not wait for it.</returns>
        internal static Task DescribeRoutesAsync(IServiceProvider services) => OwnThread.Run(() =>
        {
            var routes = new ActionDescriptorProviderContext();
            var describers = services.GetServices<IActionDescriptorProvider>().OrderBy(describer => describer.Order).ToArray();
            foreach (var describer in describers) describer.OnProvidersExecuting(routes);
            foreach (var describer in describers.Reverse()) describer.OnProvidersExecuted(routes);
        });
    }
}
