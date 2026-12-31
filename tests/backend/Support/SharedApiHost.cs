using System.Collections.Concurrent;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace JE.Tests;

/// <summary>
/// One ASP.NET host per configuration for the whole test process: real routing, authentication, authorization, model
/// binding and result execution over every plugin controller. Building that host (discovering 237 routes and
/// compiling their matcher) costs far more than the request a test makes, and nothing in it changes between tests.
/// Everything that does belong to a test (its controllers, fixture and services) is reached through the
/// <see cref="Session"/> each request names, so tests share no mutable state. Requests of a disposed session fail.
/// </summary>
internal sealed class SharedApiHost
{
    private const string SessionHeader = "X-Test-Session";
    private static readonly object SessionItem = new();
    private readonly ConcurrentDictionary<string, Session> sessions = new();
    private readonly Lazy<IServiceProvider> services;
    private TestServer? server;
    private string? address;

    /// <param name="configure">Adds this configuration's authentication and MVC options.</param>
    /// <param name="kestrel">Listen on a loopback port, for a client outside this process or for server limits.</param>
    /// <param name="map">Endpoints beside the controllers.</param>
    public SharedApiHost(Action<IServiceCollection, IMvcBuilder> configure, bool kestrel = false, Action<WebApplication>? map = null)
    {
        void Services(IServiceCollection collection)
        {
            collection.AddRouting();
            // Jellyfin registers this policy itself; the plugin only names it (JeArrSearchController).
            collection.AddAuthorization(options => options.AddPolicy(MediaBrowser.Common.Api.Policies.RequiresElevation,
                policy => policy.RequireAuthenticatedUser().RequireRole("Administrator")));
            configure(collection, collection.AddControllers().AddApplicationPart(typeof(Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced).Assembly));
            collection.AddSingleton<IControllerActivator>(new SessionActivator());
        }

        services = new Lazy<IServiceProvider>(() =>
        {
            var builder = WebApplication.CreateEmptyBuilder(new());
            builder.Logging.ClearProviders();
            builder.Services.AddLogging();
            if (kestrel) builder.WebHost.UseKestrelCore().UseUrls("http://127.0.0.1:0");
            else builder.WebHost.UseTestServer();
            Services(builder.Services);
            var app = builder.Build();
            if (kestrel)
            {
                app.Use((context, next) =>
                {
                    context.Items[SessionItem] = sessions[context.Request.Headers[SessionHeader].ToString()];
                    return next(context);
                });
            }
            app.UseRouting();
            app.Use((context, next) => Of(context).Middleware is { } middleware ? middleware(context, next) : next(context));
            app.UseAuthentication();
            app.UseAuthorization();
            app.MapControllers();
            map?.Invoke(app);
            ((Microsoft.Extensions.Hosting.IHost)app).StartAsync().GetAwaiter().GetResult();
            if (kestrel) address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            else server = app.GetTestServer();
            return app.Services;
        });
    }

    /// <summary>The host's own services, for the endpoint list.</summary>
    public IServiceProvider Services => services.Value;

    /// <summary>The session <paramref name="context"/>'s request belongs to.</summary>
    public static Session Of(HttpContext context) => (Session)context.Items[SessionItem]!;

    /// <summary>Opens a test's own view of the host.</summary>
    /// <param name="create">Builds the controllers its requests reach.</param>
    /// <param name="middleware">Runs between routing and authentication.</param>
    public Session Open(Func<Type, ControllerBase> create, Func<HttpContext, RequestDelegate, Task>? middleware = null) => new(this, create, middleware);

    private sealed class SessionActivator : IControllerActivator
    {
        public object Create(ControllerContext context)
        {
            var controller = Of(context.HttpContext).Create(context.ActionDescriptor.ControllerTypeInfo.AsType());
            controller.ControllerContext = context;
            return controller;
        }

        public void Release(ControllerContext context, object controller) { }
    }

    internal sealed class Session : IDisposable
    {
        private readonly SharedApiHost host;
        private readonly Func<Type, ControllerBase> create;
        private int activations;
        private volatile bool disposed;

        public Session(SharedApiHost host, Func<Type, ControllerBase> create, Func<HttpContext, RequestDelegate, Task>? middleware)
        {
            this.host = host;
            this.create = create;
            Middleware = middleware;
            _ = host.Services;
            host.sessions[Id] = this;
        }

        /// <summary>What a Kestrel client sends as <c>X-Test-Session</c>; <see cref="CreateClient"/> adds it.</summary>
        public string Id { get; } = Guid.NewGuid().ToString("N");

        /// <summary>The loopback origin of a Kestrel host.</summary>
        public string Address => host.address!;

        public Func<HttpContext, RequestDelegate, Task>? Middleware { get; }

        /// <summary>Controllers built for this session so far.</summary>
        public int Activations => Volatile.Read(ref activations);

        public ControllerBase Create(Type type)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            Interlocked.Increment(ref activations);
            return create(type);
        }

        public HttpClient CreateClient()
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            if (host.server is { } server)
                return new HttpClient(server.CreateHandler(context => context.Items[SessionItem] = this)) { BaseAddress = server.BaseAddress };
            // Only for a client that asks before it sends a body: it does not start on its own on a busy computer.
            var client = new HttpClient(new SocketsHttpHandler { Expect100ContinueTimeout = Until.Hang }) { BaseAddress = new Uri(Address) };
            client.DefaultRequestHeaders.Add(SessionHeader, Id);
            return client;
        }

        public void Dispose()
        {
            disposed = true;
            host.sessions.TryRemove(Id, out _);
        }
    }
}
