using System.Net;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Chrome.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;

namespace JE.Tests.Features.Platform;

/// <summary>jellyfin-web's own files behind the filter, sent by the web server's real parts in the order Jellyfin has them.</summary>
[Collection("Plugin singleton")]
public class WebFilesTests
{
    private const string Chunk = "65126.1932a6d52e2f813f2205.chunk.js", Font = "MaterialIcons-Regular.2d8017489da689caedc1.woff2", Picture = "32px.7b8ef9809145cfec0aa6.png", Bundle = "node_modules.@mui.material.bundle.js";
    private const string Build = "?c4b2af8a2931aff1f2de", UseThenAsk = "stale-while-revalidate=2592000";
    private static readonly string Script = string.Concat(Enumerable.Repeat("console.log('jellyfin');\n", 400));

    /// <summary>jellyfin-web's folder as Jellyfin serves it, with the filter in front.</summary>
    internal sealed class Web : IAsyncDisposable
    {
        private readonly IHost _host;
        public readonly string Folder;
        public readonly ApiPluginFixture Plugin = new();
        /// <summary>What another plugin does with a file on its way out. Plugins stand around the whole of Jellyfin.</summary>
        public Func<HttpContext, Func<Task>, Task> Another = (_, next) => next();

        public Web(params string[] more)
        {
            Folder = Directory.CreateDirectory(Path.Combine(Plugin.Core.Root, "web")).FullName;
            foreach (var name in more.Concat([Chunk, Font, Bundle])) File.WriteAllText(Path.Combine(Folder, name), Script);
            var filter = new ScriptInjectionStartupFilter(Plugin.Core.Logger);
            _host = new HostBuilder().ConfigureWebHost(web => web.UseTestServer().ConfigureServices(services => services.AddResponseCompression()).Configure(server =>
            {
                server.Use(filter.InvokeAsync);
                new BrandingAssetStartupFilter(Plugin.Core.Logger).Configure(_ => { })(server);
                server.Use((context, next) => Another(context, next));
                foreach (var address in new[] { "/jellyfin", string.Empty })
                {
                    server.Map(address, app =>
                    {
                        app.UseResponseCompression();
                        app.UseStaticFiles(new StaticFileOptions { FileProvider = new PhysicalFileProvider(Folder), RequestPath = "/web" });
                    });
                }
            })).Start();
        }

        public Task<HttpContext> Ask(string address, string method = "GET", string? kept = null, string? range = null, string packed = "gzip, br") => _host.GetTestServer().SendAsync(context =>
        {
            var parts = address.Split('?', 2);
            (context.Request.Method, context.Request.Scheme, context.Request.Path) = (method, "https", parts[0]);
            if (parts.Length > 1) context.Request.QueryString = new QueryString("?" + parts[1]);
            context.Request.Headers.AcceptEncoding = packed;
            if (kept != null) context.Request.Headers.IfNoneMatch = kept;
            if (range != null) context.Request.Headers.Range = range;
        });

        public async ValueTask DisposeAsync()
        {
            await _host.StopAsync();
            _host.Dispose();
            Plugin.Dispose();
        }
    }

    private static (HttpStatusCode, string) Said(HttpContext context) => ((HttpStatusCode)context.Response.StatusCode, context.Response.Headers.CacheControl.ToString());

    [Theory]
    [InlineData("/web/" + Chunk)]
    [InlineData("/web/" + Font)]
    [InlineData("/web/" + Bundle + Build)]
    [InlineData("/jellyfin/web/" + Chunk)]
    public async Task ABrowserUsesAFileWithItsHashAtOnceAndAsksBehindThePage(string address)
    {
        await using var web = new Web();
        var first = await web.Ask(address);
        Assert.Equal((HttpStatusCode.OK, UseThenAsk), Said(first));
        // The answer to that question carries it too: it takes the place of what the browser knew.
        Assert.Equal((HttpStatusCode.NotModified, UseThenAsk), Said(await web.Ask(address, kept: first.Response.Headers.ETag)));
    }

    /// <summary>Custom Image Assets puts an upload in the place of these: a browser that was told nothing would show the old one for a tenth of its age.</summary>
    [Theory]
    [InlineData("icon-transparent.baba78f2a106d9baee83.png")]
    [InlineData("banner-light.b113d4d1c6c07fcb73f0.png")]
    [InlineData("banner-dark.31011bc0c5e6acb07879.png")]
    [InlineData("favicon.bc8d51405ec040305a87.ico")]
    [InlineData("touchicon144.39209dd2362c0db7c673.png")]
    public async Task APictureThatAnAdministratorCanReplaceIsAskedForFirst(string name)
    {
        await using var web = new Web(name, Picture);
        var first = await web.Ask("/web/" + name);
        Assert.Equal((HttpStatusCode.OK, "no-cache"), Said(first));
        Assert.Equal((HttpStatusCode.NotModified, "no-cache"), Said(await web.Ask("/web/" + name, kept: first.Response.Headers.ETag)));
        Assert.Equal((HttpStatusCode.OK, UseThenAsk), Said(await web.Ask("/web/" + Picture)));
    }

    [Theory]
    [InlineData("/web/" + Bundle, "GET", null, HttpStatusCode.OK)]
    [InlineData("/web/" + Bundle + "?v=12.4", "GET", null, HttpStatusCode.OK)]
    [InlineData("/web/" + Chunk, "HEAD", null, HttpStatusCode.OK)]
    [InlineData("/web/" + Chunk, "GET", "bytes=0-9", HttpStatusCode.PartialContent)]
    [InlineData("/web/65126.0000a6d52e2f813f2205.chunk.js", "GET", null, HttpStatusCode.NotFound)]
    public async Task EverythingElseGoesOutAsJellyfinSendsIt(string address, string method, string? range, HttpStatusCode status)
    {
        await using var web = new Web();
        Assert.Equal((status, string.Empty), Said(await web.Ask(address, method, range: range)));
    }

    /// <summary>With an ETag of its own, as File Transformation, or under the one the web server gave the file.</summary>
    [Theory]
    [InlineData("\"another\"")]
    [InlineData(null)]
    public async Task AFileThatAnotherPluginChangesIsLeftAlone(string? tag)
    {
        await using var web = new Web();
        web.Another = async (context, next) =>
        {
            context.Request.Headers.Remove("Accept-Encoding"); // or it could not read the file
            var body = context.Response.Body;
            using var file = new MemoryStream();
            context.Response.Body = file;
            await next();
            context.Response.Body = body;
            if (tag != null) context.Response.Headers.ETag = tag;
            context.Response.ContentLength = file.Length + 10;
            await body.WriteAsync(file.ToArray());
            await context.Response.WriteAsync("changed();");
        };
        Assert.Equal((HttpStatusCode.OK, string.Empty), Said(await web.Ask("/web/" + Chunk)));
    }

    [Fact]
    public async Task WhatIsSaidAboutKeepingAlreadyStays()
    {
        await using var web = new Web { Another = (context, next) => { context.Response.Headers.CacheControl = "no-cache"; return next(); } };
        Assert.Equal((HttpStatusCode.OK, "no-cache"), Said(await web.Ask("/web/" + Chunk)));
    }

    [Fact]
    public async Task SwitchedOffTheFilterLeavesTheFilesAlone()
    {
        await using var web = new Web();
        web.Plugin.Plugin.Configuration.DisableScriptInjectionMiddleware = true;
        Assert.Equal((HttpStatusCode.OK, string.Empty), Said(await web.Ask("/web/" + Chunk)));
    }
}
