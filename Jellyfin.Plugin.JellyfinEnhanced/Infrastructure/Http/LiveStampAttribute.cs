using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http
{
    /// <summary>
    /// Every answer of the plugin to a signed-in caller says how current that caller's page is (docs/rewrite/live.md), so
    /// a page the socket does not reach learns of a change with what it asks for anyway.
    /// </summary>
    [AttributeUsage(AttributeTargets.Class)]
    public sealed class LiveStampAttribute : ActionFilterAttribute
    {
        public override void OnResultExecuting(ResultExecutingContext context)
        {
            if (UserHelper.GetCurrentUserId(context.HttpContext.User) is { } user)
                context.HttpContext.Response.Headers[LiveState.Header] = LiveState.Current.For(user.ToString("N"));
        }
    }
}
