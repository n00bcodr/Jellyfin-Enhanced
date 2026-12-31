using System;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http
{
    /// <summary>
    /// Every answer of JE's own routes is what its content type says: a browser must not look into a picture, a text or a
    /// list and take it for a page or a script. Also the answers another filter gives in place of the action.
    /// </summary>
    [AttributeUsage(AttributeTargets.Class)]
    public sealed class AsSentAttribute : ResultFilterAttribute, IAlwaysRunResultFilter
    {
        public override void OnResultExecuting(ResultExecutingContext context)
        {
            if (!context.HttpContext.Response.HasStarted) context.HttpContext.Response.Headers.XContentTypeOptions = "nosniff";
        }
    }
}
