using System.Collections.Concurrent;
using System.Security.Claims;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Moq;

namespace JE.Tests.Features.Platform;

/// <summary>
/// The code of the first page is compiled before anybody asks for it. Real routes, filters and controllers of the plugin;
/// what is counted is which of them the server's start has asked.
/// </summary>
[Collection("Plugin singleton")]
public class FirstPageWarmUpTests
{
    private sealed class Server : IDisposable
    {
        private readonly ApiPluginFixture _fixture = new();
        private readonly CancellationTokenSource _started = new();
        private readonly PluginClients _outside = new(_ => new HttpResponseMessage());
        private readonly ServiceProvider _services;
        // The tag routes keep the web server's JSON settings for as long as the process lives. This web server has others than
        // the tests of those routes, which may run after it: they get back what was there.
        private readonly (System.Reflection.FieldInfo Field, object? Value)[] _keptSettings = [.. new[] { "_tagCacheJsonOptions", "_tagCacheLeanJsonOptions" }
            .Select(name => typeof(JeMediaTagsController).GetField(name, System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic)!).Select(field => (field, field.GetValue(null)))];
        public readonly Mock<IUserManager> Users = new();
        public readonly ConcurrentQueue<(string Route, string Caller, string? Outcome)> Asked = new();
        /// <summary>The request each of them was, and what work it left running would still see of it.</summary>
        public readonly ConcurrentQueue<(string? Address, ExecutionContext Left)> Requests = new();
        public readonly Guid Film = Guid.NewGuid();
        public volatile bool Ready = true;
        public bool HasTitles = true;
        public int Looks;
        public TagCacheService Tags { get; }
        public IReadOnlyList<string> AskedOutside => _outside.Asked;

        public Server()
        {
            var core = _fixture.Core;
            // The very first page load of an installation makes it; a server that starts again has it.
            new PluginSecretFile(PluginSecretFile.DefaultPath(core.Paths.Object), _ => { }).Get();
            var library = new Mock<ILibraryManager>();
            library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(() => HasTitles ? [Film] : []);
            Tags = new(library.Object, core.Paths.Object, Mock.Of<ILocalizationManager>(), core.Logger, new MatroskaLanguageCache(core.Paths.Object, core.Logger));
            var life = new Mock<IHostApplicationLifetime>();
            life.SetupGet(l => l.ApplicationStarted).Returns(_started.Token);
            var jellyfin = new Mock<IServerApplicationHost>();
            jellyfin.SetupGet(host => host.CoreStartupHasCompleted).Returns(() => { Interlocked.Increment(ref Looks); return Ready; });
            var maintenance = new MaintenanceModeService(Users.Object, Mock.Of<ISessionManager>(), core.Paths.Object, core.Logger);
            var collection = new ServiceCollection().AddLogging().AddHttpContextAccessor().AddSingleton(new System.Diagnostics.DiagnosticListener("JE.Tests"))
                .AddSingleton(life.Object).AddSingleton(jellyfin.Object).AddSingleton(core.Manager).AddSingleton(Users.Object).AddSingleton(library.Object).AddSingleton(Tags);
            collection.AddControllers(mvc => mvc.Filters.Add(new Noted(Asked, Requests))).AddApplicationPart(typeof(Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced).Assembly);
            collection.AddSingleton<IControllerActivator>(new Activator(type => ApiAssetTests.Controller(type, core, maintenance, core.Manager, Users.Object, library.Object, Tags, _outside)));
            _services = collection.BuildServiceProvider();
            new ScriptInjectionStartupFilter(core.Logger).Configure(_ => { })(new ApplicationBuilder(_services));
        }

        public User Person(bool administrator, bool withSettings)
        {
            var user = new User("person", "provider", "reset") { Id = Guid.NewGuid() };
            user.AddDefaultPermissions();
            user.SetPermission(PermissionKind.IsAdministrator, administrator);
            Users.Setup(u => u.GetUserById(user.Id)).Returns(user);
            if (withSettings) _fixture.Core.Write(user.Id.ToString("N"), "{}");
            return user;
        }

        /// <summary>The web server runs.</summary>
        public void Start() => _started.Cancel();

        /// <summary>What the start then does, to its end.</summary>
        /// <param name="index">Whether the saved index of tags had entries.</param>
        public Task RunAsync(bool index = false)
        {
            var load = typeof(TagCacheService).GetField("_startupLoad", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(Tags)!;
            ((TaskCompletionSource<bool>)load).TrySetResult(index);
            return new FirstPageWarmUp(_services, _fixture.Core.Logger, CancellationToken.None).RunAsync();
        }

        /// <summary>The address of the request that work with this context belongs to now.</summary>
        public string? AddressIn(ExecutionContext work)
        {
            string? address = null;
            ExecutionContext.Run(work, _ => address = _services.GetRequiredService<IHttpContextAccessor>().HttpContext?.Request.Path.Value, null);
            return address;
        }

        public string[] Files() => [.. Directory.EnumerateFileSystemEntries(_fixture.Core.ConfigRoot, "*", SearchOption.AllDirectories).Select(path => path + (File.Exists(path) ? File.ReadAllText(path) : "")).Order()];

        public void Dispose()
        {
            foreach (var (field, value) in _keptSettings) field.SetValue(null, value);
            Tags.Dispose();
            _services.Dispose();
            _outside.Dispose();
            _started.Dispose();
            _fixture.Dispose();
        }

        private sealed class Activator(Func<Type, ControllerBase> create) : IControllerActivator
        {
            public object Create(ControllerContext context)
            {
                var controller = create(context.ActionDescriptor.ControllerTypeInfo.AsType());
                controller.ControllerContext = context;
                return controller;
            }

            public void Release(ControllerContext context, object controller) { }
        }

        // Around the action: what was asked, for whom, and what came of it (none when the test's server has not what it needs).
        private sealed class Noted(ConcurrentQueue<(string, string, string?)> asked, ConcurrentQueue<(string?, ExecutionContext)> requests) : IAsyncActionFilter
        {
            public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
            {
                requests.Enqueue((context.HttpContext.RequestServices.GetRequiredService<IHttpContextAccessor>().HttpContext?.Request.Path.Value, ExecutionContext.Capture()!));
                var done = await next();
                var user = context.HttpContext.User;
                asked.Enqueue((context.ActionDescriptor.AttributeRouteInfo!.Template!["JellyfinEnhanced/".Length..] + context.HttpContext.Request.QueryString,
                    $"{user.FindFirstValue(ClaimTypes.Role)} {UserHelper.GetCurrentUserId(user):N}", done.Exception == null ? done.Result?.GetType().Name : null));
            }
        }
    }

    [Fact]
    public async Task AStartAsksForOneWholePageBeforeAnybodyDoes()
    {
        using var server = new Server();
        server.Person(administrator: false, withSettings: true);
        var admin = server.Person(administrator: true, withSettings: true);
        var files = server.Files();
        Assert.Empty(server.Asked);

        server.Start();
        await Until.True(() => server.Asked.Count == 3, "the page");
        Assert.Equal(["script", "bundle.js?g=core", "bootstrap"], server.Asked.Select(asked => asked.Route));
        Assert.Equal([nameof(FileStreamResult), nameof(FileContentResult), nameof(JsonResult)], server.Asked.Select(asked => asked.Outcome));

        server.Tags.EndStartupLoad(); // the titles wait for the index
        await Until.True(() => server.Asked.Count == 6, "a film, a series and the activity page");
        Assert.Equal(["item-page/{itemId}?stats=true&audio=true", "item-page/{itemId}?stats=true&audio=true", "activity?limit=20"], server.Asked.Skip(3).Select(asked => asked.Route));
        // As one of the people here would, with the rights they have, and leaving nothing behind.
        Assert.All(server.Asked, asked => Assert.Equal($"Administrator {admin.Id:N}", asked.Caller));
        Assert.Equal(files, server.Files());
        Assert.Empty(server.AskedOutside);
    }

    /// <summary>
    /// Some of JE's code runs only for a request to JE (<c>RememberedUsers</c>): the first visitor would wait for it, had the
    /// start not asked as one. Each ends like a visitor's, so that nothing later on the server passes for a request to JE.
    /// </summary>
    [Fact]
    public async Task WhatTheStartAsksAreRequestsToJeThatEnd()
    {
        using var server = new Server();
        server.Person(administrator: true, withSettings: true);

        await server.RunAsync();

        Assert.Equal(server.Asked.Select(asked => "/JellyfinEnhanced/" + asked.Route.Split('?')[0]), server.Requests.Select(request => request.Address));
        Assert.All(server.Requests, request => Assert.Null(server.AddressIn(request.Left)));
    }

    // Asked without titles the route answers with the tags of the whole library, as web pages of the release before want them.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task TheTagsOfTwoPostersAreAskedForNeverThoseOfTheWholeLibrary(bool titles)
    {
        using var server = new Server { HasTitles = titles };
        server.Person(administrator: true, withSettings: true);

        await server.RunAsync(index: true);

        var film = server.Film.ToString("N");
        Assert.Equal(titles ? [$"tag-cache/{{userId}}?ids={film},{film}"] : [], server.Asked.Select(asked => asked.Route).Where(route => route.StartsWith("tag-cache", StringComparison.Ordinal)));
    }

    /// <summary>The web server runs seconds before Jellyfin is done with its own start, which gets the processor to itself.</summary>
    [Fact]
    public async Task NothingIsAskedWhileJellyfinStillStarts()
    {
        using var server = new Server { Ready = false };
        server.Person(administrator: true, withSettings: true);
        server.Start();
        await Until.True(() => Volatile.Read(ref server.Looks) >= 3, "three looks at Jellyfin's start");
        Assert.Empty(server.Asked);

        server.Ready = true;
        await Until.True(() => server.Asked.Count == 3, "the page");
    }

    [Fact]
    public async Task SomebodyWithoutAdministratorRightsIsNotGivenThem()
    {
        using var server = new Server();
        var user = server.Person(administrator: false, withSettings: true);
        await server.RunAsync();
        Assert.Equal(6, server.Asked.Count);
        Assert.All(server.Asked, asked => Assert.Equal($"User {user.Id:N}", asked.Caller));
    }

    /// <summary>The bootstrap writes the settings of somebody new. That is for them to do, not for a server start.</summary>
    [Fact]
    public async Task ANewInstallationGetsItsScriptsOnly()
    {
        using var server = new Server();
        server.Person(administrator: true, withSettings: false);
        var files = server.Files();
        await server.RunAsync();
        Assert.Equal(["script", "bundle.js?g=core"], server.Asked.Select(asked => asked.Route));
        Assert.Equal(files, server.Files());
    }
}
