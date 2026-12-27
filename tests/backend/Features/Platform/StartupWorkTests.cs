using JE.Tests.Architecture;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Tasks;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Moq;

namespace JE.Tests.Features.Platform;

/// <summary>
/// Jellyfin's startup trigger fires three seconds after Jellyfin made the task, but finds it only when all tasks are made. On a
/// slow start that takes longer, and the trigger is lost. The plugin's services are the real ones, Jellyfin is a stand-in.
/// </summary>
[Collection("Plugin singleton")]
public class StartupWorkTests
{
    private sealed class Server : IDisposable
    {
        private readonly ApiPluginFixture _fixture = new();
        private readonly CancellationTokenSource _started = new();
        private readonly CancellationTokenSource _stopping = new();
        private readonly Mock<ITaskManager> _tasks = new();
        private readonly ServiceProvider _services;
        private volatile bool _ready;
        private int _askedTooEarly;
        /// <summary>Runs in the middle of the work, as it begins to listen for what is played.</summary>
        public Action InTheWork = () => { };
        /// <summary>Runs whenever the library is asked for its titles.</summary>
        public Action LibraryAsked = () => { };
        /// <summary>The tag index that was asked for last, being built.</summary>
        public Task Build { get; private set; } = Task.CompletedTask;

        public Server()
        {
            // Somebody sees tags and there is no index of them yet: each time the work is done, it asks for one.
            _fixture.Plugin.Configuration.QualityTagsEnabled = true;
            IndexHtml = Path.Combine(_fixture.Core.Paths.Object.WebPath, "index.html");
            _fixture.Core.Paths.SetupGet(paths => paths.CachePath).Returns(Path.Combine(_fixture.Core.Root, "cache"));
            var life = new Mock<IHostApplicationLifetime>();
            life.SetupGet(l => l.ApplicationStarted).Returns(_started.Token);
            life.SetupGet(l => l.ApplicationStopping).Returns(_stopping.Token);
            var jellyfin = new Mock<IServerApplicationHost>();
            jellyfin.SetupGet(host => host.CoreStartupHasCompleted).Returns(() =>
            {
                if (!_ready) Interlocked.Increment(ref _askedTooEarly);
                return _ready;
            });
            jellyfin.SetupGet(host => host.ApplicationVersion).Returns(new Version("12.0.0"));
            var sessions = new Mock<ISessionManager>();
            sessions.SetupAdd(manager => manager.PlaybackStopped += It.IsAny<EventHandler<PlaybackStopEventArgs>>()).Callback(() => InTheWork());

            var services = new ServiceCollection();
            services.AddLogging().AddSingleton(_fixture.Core.Paths.Object).AddSingleton(life.Object).AddSingleton(jellyfin.Object).AddSingleton(sessions.Object).AddSingleton(_tasks.Object);
            new PluginServiceRegistrator().RegisterServices(services, jellyfin.Object);
            services.AddSingleton(Mock.Of<IHttpClientFactory>());
            ControllerActivationTests.AddHostFakes(services, [typeof(StartupService)], _fixture.Core.Root);
            _services = services.BuildServiceProvider();
            _services.GetRequiredService<StartupService>().Clock = Clock;
            Mock.Get(_services.GetRequiredService<ILibraryManager>()).Setup(library => library.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns([]).Callback(() => LibraryAsked());
            // Jellyfin makes the task and runs it at once, as nothing else asked for it.
            _tasks.Setup(tasks => tasks.QueueScheduledTask<BuildTagCacheTask>()).Callback(() => Build = ActivatorUtilities.CreateInstance<BuildTagCacheTask>(_services).ExecuteAsync(new Progress<double>(), CancellationToken.None));
            new ScriptInjectionStartupFilter(_fixture.Core.Logger).Configure(_ => { })(new ApplicationBuilder(_services));
        }

        public PluginConfiguration Settings => _fixture.Plugin.Configuration;
        public string IndexHtml { get; }
        public bool Ready => _ready;
        public int AskedTooEarly => Volatile.Read(ref _askedTooEarly);
        public VirtualClock Clock { get; } = new(DateTimeOffset.UnixEpoch);

        public int TimesDone => _tasks.Invocations.Count(call => call.Method.Name == nameof(ITaskManager.QueueScheduledTask));

        /// <summary>The web server runs, and some time later Jellyfin is done with its own start.</summary>
        public async Task StartAsync()
        {
            _started.Cancel();
            // More often than the first page's preparation, which waits for the same, asks at once.
            await Until.True(() => AskedTooEarly > 4, "both ask again and again whether Jellyfin is done");
            _ready = true;
        }

        /// <summary>What <see cref="StartAsync"/> sets off, to wait for its end.</summary>
        public Task JellyfinIsDone()
        {
            _ready = true;
            return StartupService.WhenJellyfinRunsAsync(_services, _fixture.Core.Logger, CancellationToken.None);
        }

        /// <summary>By Jellyfin's trigger or by hand: Jellyfin makes the task for itself, apart from the registered service.</summary>
        public Task RunTask()
        {
            var task = ActivatorUtilities.CreateInstance<StartupService>(_services);
            task.Clock = Clock;
            return task.ExecuteAsync(new Progress<double>(), CancellationToken.None);
        }

        public void Dispose()
        {
            _stopping.Cancel();
            _services.Dispose();
            _started.Dispose();
            _stopping.Dispose();
            _fixture.Dispose();
        }
    }

    [Fact]
    public async Task ALostTriggerLosesNothingAndALateOneDoesNothingTwice()
    {
        using var server = new Server();
        var tooEarly = false;
        server.InTheWork = () => tooEarly = !server.Ready;

        await server.StartAsync();
        await Until.True(() => server.TimesDone > 0, "the work of a start without a trigger");
        Assert.False(tooEarly);

        await server.RunTask();
        Assert.Equal(1, server.TimesDone);

        // The trigger comes once: a run after it is somebody's wish, however soon.
        await server.RunTask();
        Assert.Equal(2, server.TimesDone);
    }

    [Fact]
    public async Task ATriggerThatCameInTimeLeavesNothingToDo()
    {
        using var server = new Server();
        await server.RunTask();
        Assert.Equal(1, server.TimesDone);

        // However long the rest of the start takes.
        server.Clock.Advance(TimeSpan.FromHours(1));
        await server.JellyfinIsDone();
        Assert.Equal(1, server.TimesDone);
    }

    /// <summary>With two processors the rest of Jellyfin's start needs both, and the first page the threads of the pool.</summary>
    [Fact]
    public async Task TheFirstTagIndexIsBuiltBesideJellyfinAndNotBeforeItRuns()
    {
        using var server = new Server();
        bool? early = null, onPoolThread = null;
        server.LibraryAsked = () => (early, onPoolThread) = (!server.Ready, Thread.CurrentThread.IsThreadPoolThread);

        await server.RunTask();
        Assert.Equal(1, server.TimesDone);
        await Until.True(() => early != null || server.AskedTooEarly > 0, "the build begins, or asks whether Jellyfin is done");
        Assert.True(early == null, "the index was built while Jellyfin was still starting");

        await server.JellyfinIsDone();
        await server.Build.WaitAsync(Until.Hang);
        Assert.False(early);
        Assert.False(onPoolThread);
    }

    [Fact]
    public async Task ARunByHandMeanwhileWaitsForTheSameWork()
    {
        using var server = new Server();
        using var begun = new SemaphoreSlim(0);
        using var goOn = new ManualResetEventSlim();
        server.InTheWork = () =>
        {
            begun.Release();
            goOn.Wait(Until.Hang);
        };

        var trigger = server.RunTask();
        Assert.True(await begun.WaitAsync(Until.Hang));
        var byHand = server.RunTask();
        Assert.False(byHand.IsCompleted);
        goOn.Set();
        await Task.WhenAll(trigger, byHand);
        Assert.Equal(1, server.TimesDone);
    }

    /// <summary>The guide sends people here once the cause of an error is gone, or for the script in a new index.html.</summary>
    [Fact]
    public async Task ARunByHandLaterDoesAllOfItAgain()
    {
        const string Page = "<html><body></body></html>";
        using var server = new Server();
        server.Settings.DisableScriptInjectionMiddleware = true;   // the older way, which writes into the file
        Directory.CreateDirectory(Path.GetDirectoryName(server.IndexHtml)!);
        await File.WriteAllTextAsync(server.IndexHtml, Page);
        await server.JellyfinIsDone();
        Assert.Contains("JellyfinEnhanced/script", await File.ReadAllTextAsync(server.IndexHtml));

        await File.WriteAllTextAsync(server.IndexHtml, Page);
        server.Clock.Advance(StartupService.TriggerMayBeLate - TimeSpan.FromTicks(1));
        await server.RunTask();
        Assert.Equal(1, server.TimesDone);

        server.Clock.Advance(TimeSpan.FromTicks(1));
        await server.RunTask();
        Assert.Equal(2, server.TimesDone);
        Assert.Contains("JellyfinEnhanced/script", await File.ReadAllTextAsync(server.IndexHtml));

        // And once more right away, for somebody who sees in the log what is still wrong.
        await server.RunTask();
        Assert.Equal(3, server.TimesDone);
    }

    [Fact]
    public async Task WorkThatFailedIsTriedAgainAtOnce()
    {
        using var server = new Server();
        server.InTheWork = () => throw new InvalidOperationException("the first time");
        await Assert.ThrowsAsync<InvalidOperationException>(server.RunTask);
        Assert.Equal(0, server.TimesDone);

        server.InTheWork = () => { };
        await server.JellyfinIsDone();
        Assert.Equal(1, server.TimesDone);
    }
}
