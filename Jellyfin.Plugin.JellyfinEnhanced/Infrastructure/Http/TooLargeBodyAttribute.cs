using System;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http
{
    /// <summary>
    /// Answers a request body over the route's size limit with 413 and the code "too-large". Reading the body throws while the
    /// action's parameters are bound, before the action runs, and Jellyfin's own error handling makes a 500 of that.
    /// </summary>
    [AttributeUsage(AttributeTargets.Class)]
    public sealed class TooLargeBodyAttribute : ExceptionFilterAttribute
    {
        /// <inheritdoc />
        public override void OnException(ExceptionContext context)
        {
            if (context.Exception is not BadHttpRequestException { StatusCode: StatusCodes.Status413PayloadTooLarge }) return;
            context.Result = new ObjectResult(new { error = "too-large" }) { StatusCode = StatusCodes.Status413PayloadTooLarge };
            context.ExceptionHandled = true;
        }
    }
}
