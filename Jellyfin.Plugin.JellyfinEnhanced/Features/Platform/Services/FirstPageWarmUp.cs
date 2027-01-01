using System.Diagnostics;
using System.Security.Claims;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Hosting;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ActionConstraints;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services
{
    /// <summary>
    /// .NET compiles a plugin's code when it first runs, so whoever opened the first page after a server start waited a
    /// second or more for JE's part of it. This asks for that page once inside the server as soon as Jellyfin has started,
    /// one part after the other, and throws the answers away: the same controllers and filters, no connection, no sign-in.
    /// Only parts that ask no other service are in it, for somebody who has JE settings already, so none have to be written. The
    /// pages of one film and one series may look up the languages in the film's and the first episode's file and keep them, as
    /// they do for whoever opens them first.
    /// </summary>
    internal sealed class FirstPageWarmUp(IServiceProvider services, Logger logger, CancellationToken stopping, WebFontSheet? fonts = null)
    {
        private const string Shell = "<!DOCTYPE html><html><head></head><body></body></html>";

        /// <summary>Warms up once Jellyfin runs.</summary>
        public static void Attach(IServiceProvider services, Logger logger, WebFontSheet fonts)
        {
            if (services.GetService<IHostApplicationLifetime>() is not { } host) return;
            host.ApplicationStarted.Register(() => _ = Task.Run(() => new FirstPageWarmUp(services, logger, host.ApplicationStopping, fonts).RunAsync(), host.ApplicationStopping));
        }

        /// <summary>Never fails: a part that does is compiled by the first page instead, as all of it was.</summary>
        internal async Task RunAsync()
        {
            await JellyfinStart.DoneAsync(services.GetService<IServerApplicationHost>(), stopping).ConfigureAwait(false);

            var clock = Stopwatch.StartNew();
            // The page names it, and finding it is reading all of it.
            _ = fonts?.Name;
            await Try(PageAsync).ConfigureAwait(false);
            var somebody = SomebodyWithSettings();
            await AskAsync("script", somebody).ConfigureAwait(false);
            await AskAsync("bundle.js", somebody, "?g=core").ConfigureAwait(false);
            if (somebody == null) return;
            await AskAsync("bootstrap", somebody).ConfigureAwait(false);
            logger.Debug($"[Start] The first page is prepared ({clock.ElapsedMilliseconds} ms).");

            // The posters' tags come from the saved index, and opening a title comes later than the page.
            var tags = await MediaTagsApi.TagCache.StartupLoad.WaitAsync(stopping).ConfigureAwait(false);
            clock.Restart();
            var titles = Titles();
            // An index that nobody's settings ask for is empty, and a question would wake it. One without titles asks for all.
            if (tags && titles.Count > 0) await AskAsync("tag-cache/{userId}", somebody, "?ids=" + string.Join(',', titles.Select(id => id.ToString("N"))), ("userId", somebody.FindFirstValue("Jellyfin-UserId")!)).ConfigureAwait(false);
            foreach (var title in titles) await AskAsync("item-page/{itemId}", somebody, "?stats=true&audio=true", ("itemId", title.ToString("N"))).ConfigureAwait(false);
            await AskAsync("activity", somebody, "?limit=20").ConfigureAwait(false);
            logger.Debug($"[Start] Tags, title pages and the activity page are prepared ({clock.ElapsedMilliseconds} ms).");
        }

        // A filter of its own, so that the page made here is not kept for anybody.
        private Task PageAsync()
        {
            var page = new DefaultHttpContext { RequestServices = services };
            (page.Request.Method, page.Request.Path, page.Request.Headers.AcceptEncoding) = ("GET", "/web/index.html", "gzip, br");
            return new ScriptInjectionStartupFilter(logger) { Quiet = true }.InvokeAsync(page, () =>
            {
                page.Response.ContentType = "text/html";
                page.Response.Headers.ETag = "\"start\"";
                return page.Response.WriteAsync(Shell);
            });
        }

        private async Task AskAsync(string route, ClaimsPrincipal? somebody, string query = "", params (string Name, string Value)[] values)
        {
            if (stopping.IsCancellationRequested) return;
            await Try(async () =>
            {
                var action = services.GetRequiredService<IActionDescriptorCollectionProvider>().ActionDescriptors.Items.First(known =>
                    known.AttributeRouteInfo?.Template == "JellyfinEnhanced/" + route
                    && known.ActionConstraints?.OfType<HttpMethodActionConstraint>().Any(verb => verb.HttpMethods.Contains("GET")) == true);
                await using var scope = services.CreateAsyncScope();
                var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider, RequestAborted = stopping };
                if (somebody != null) context.User = somebody;
                (context.Request.Method, context.Request.Path, context.Request.QueryString) = ("GET", "/JellyfinEnhanced/" + route, new QueryString(query));
                var data = new RouteData();
                foreach (var (name, value) in values) data.Values[name] = value;
                // A request to JE for whoever asks which one runs, as a visitor's is: some code runs only for those (RememberedUsers).
                var requests = services.GetRequiredService<IHttpContextAccessor>();
                requests.HttpContext = context;
                try { await services.GetRequiredService<IActionInvokerFactory>().CreateInvoker(new ActionContext(context, data, action))!.InvokeAsync().ConfigureAwait(false); }
                finally { requests.HttpContext = null; }
            }).ConfigureAwait(false);
        }

        private async Task Try(Func<Task> part)
        {
            try { await part().ConfigureAwait(false); }
            catch (Exception ex) { logger.Debug($"[Start] A part of the first page could not be prepared: {ex.Message}"); }
        }

        /// <summary>Somebody whose settings are on disk, an administrator if one is among the first few: their page has more in it.</summary>
        private ClaimsPrincipal? SomebodyWithSettings()
        {
            try
            {
                var settings = services.GetRequiredService<UserConfigurationManager>();
                var users = services.GetRequiredService<IUserManager>();
                var known = settings.GetAllUserIds().Where(id => settings.UserConfigurationExists(id, "settings.json")).Take(5)
                    .Select(id => users.GetUserById(Guid.ParseExact(id, "N"))).OfType<JUser>().ToList();
                var somebody = known.Find(user => user.HasPermission(PermissionKind.IsAdministrator)) ?? known.FirstOrDefault();
                return somebody == null ? null : new ClaimsPrincipal(new ClaimsIdentity(
                [
                    new Claim("Jellyfin-UserId", somebody.Id.ToString("N")),
                    new Claim(ClaimTypes.Role, somebody.HasPermission(PermissionKind.IsAdministrator) ? "Administrator" : "User"),
                ], "Start"));
            }
            catch (Exception ex)
            {
                logger.Debug($"[Start] The first page is not prepared: {ex.Message}");
                return null;
            }
        }

        private List<Guid> Titles()
        {
            try
            {
                var library = services.GetRequiredService<ILibraryManager>();
                return [.. new[] { BaseItemKind.Movie, BaseItemKind.Series }.SelectMany(kind => library.GetItemIds(new InternalItemsQuery { IncludeItemTypes = [kind], Recursive = true, Limit = 1 }))];
            }
            catch (Exception ex)
            {
                logger.Debug($"[Start] No title to prepare: {ex.Message}");
                return [];
            }
        }
    }
}
