using System.Xml.Serialization;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using MediaBrowser.Controller;
using MediaBrowser.Model.Tasks;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Moq;

namespace JE.Tests;

/// <summary>What is prepared beside Jellyfin's start must be the very thing the start then asks for.</summary>
public class StartAheadTests
{
    [Fact]
    public async Task TheSettingsReaderIsMadeOnceAndAheadOfTheStart()
    {
        await StartAhead.PrepareAsync();
        var made = Readers();
        Assert.True(made > 0);

        // As Jellyfin reads the file.
        var read = (PluginConfiguration)new XmlSerializer(typeof(PluginConfiguration)).Deserialize(new StringReader("<PluginConfiguration><ToastDuration>4321</ToastDuration></PluginConfiguration>"))!;
        Assert.Equal(4321, read.ToastDuration);
        Assert.Equal(made, Readers());
    }

    /// <summary>
    /// The code that describes the routes has run once when ASP.NET needs it. ASP.NET still describes them itself, so what
    /// another plugin adds until then counts.
    /// </summary>
    [Fact]
    public async Task TheRoutesAreDescribedBesideTheStartAndWhatComesOutIsNotKept()
    {
        using var core = new CoreFixture();
        var described = new Described();
        var collection = new ServiceCollection().AddLogging().AddSingleton(core.Logger).AddSingleton<IActionDescriptorProvider>(described)
            .AddSingleton<IStartupFilter, ScriptInjectionStartupFilter>();
        collection.AddControllers().AddApplicationPart(typeof(PluginConfiguration).Assembly);
        await using var services = collection.BuildServiceProvider();

        // As Jellyfin's web server asks for it.
        Assert.Single(services.GetServices<IStartupFilter>().OfType<ScriptInjectionStartupFilter>());
        await Until.True(() => described.Times == 1, "the routes were described");
        Assert.True(described.Routes > 200);
        Assert.False(described.OnPoolThread);

        services.GetRequiredService<IOptions<MvcOptions>>().Value.Filters.Add(new LateFilter());
        var routes = services.GetRequiredService<IActionDescriptorCollectionProvider>().ActionDescriptors.Items;
        Assert.Equal(2, described.Times);
        Assert.Equal(described.Routes, routes.Count);
        Assert.All(routes, route => Assert.Contains(route.FilterDescriptors, filter => filter.Filter is LateFilter));
    }

    /// <summary>
    /// .NET's pool begins with a thread for each processor, and Jellyfin's start runs on one of them. On two processors, long
    /// work of JE on the other left Jellyfin waiting for a thread to read what ffmpeg answers.
    /// </summary>
    [Fact]
    public async Task LongWorkOfTheStartLeavesThePoolToJellyfin()
    {
        var ahead = StartAhead.PrepareAsync();
        Assert.True(ahead.CreationOptions.HasFlag(TaskCreationOptions.LongRunning));
        await ahead;

        // The startup task asks for the version of Jellyfin first, and waits for the tag index in the same work.
        using var core = new CoreFixture();
        bool? onPoolThread = null;
        var host = new Mock<IServerApplicationHost>();
        host.SetupGet(h => h.ApplicationVersion).Returns(() =>
        {
            onPoolThread = Thread.CurrentThread.IsThreadPoolThread;
            throw new InvalidOperationException("nothing more is needed of it here");
        });
        var parts = typeof(StartupService).GetConstructors().Single().GetParameters().Select(part =>
            part.ParameterType == typeof(Logger) ? core.Logger : part.ParameterType == typeof(HostCompatibilityService) ? new HostCompatibilityService(host.Object)
            : part.ParameterType == typeof(ITaskManager) ? Mock.Of<ITaskManager>() : (object?)null).ToArray();
        var startup = (StartupService)Activator.CreateInstance(typeof(StartupService), parts)!;
        await Assert.ThrowsAsync<InvalidOperationException>(() => startup.ExecuteAsync(new Progress<double>(), CancellationToken.None));
        Assert.False(onPoolThread);
    }

    private sealed class LateFilter : IFilterMetadata;

    // The last to hear of the routes, each time they are described.
    private sealed class Described : IActionDescriptorProvider
    {
        private int _times;

        public int Times => Volatile.Read(ref _times);
        public int Routes { get; private set; }
        public bool OnPoolThread { get; private set; }
        public int Order => int.MinValue;

        public void OnProvidersExecuting(ActionDescriptorProviderContext context) { }

        public void OnProvidersExecuted(ActionDescriptorProviderContext context)
        {
            Routes = context.Results.Count;
            OnPoolThread = Thread.CurrentThread.IsThreadPoolThread;
            Interlocked.Increment(ref _times);
        }
    }

    // .NET puts each reader it makes for this type into an assembly of its own. Asked for by its name: a list of all types
    // would trip over one that a test beside this one is still making.
    private static int Readers() => AppDomain.CurrentDomain.GetAssemblies().Count(made =>
        made.IsDynamic && made.GetType("Microsoft.Xml.Serialization.GeneratedAssembly.XmlSerializationReader" + nameof(PluginConfiguration)) != null);
}
