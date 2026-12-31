using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;

namespace JE.Tests.Architecture;

// A browser takes an answer for what its content type says, on every route of the plugin and of those to come.
public class AnswersAreAsSentTests
{
    [Fact]
    public void EveryControllerSaysSo()
    {
        var controllers = typeof(JeControllerBase).Assembly.GetTypes().Where(type => typeof(ControllerBase).IsAssignableFrom(type) && !type.IsAbstract).ToList();
        Assert.True(controllers.Count >= 15);
        Assert.Empty(controllers.Where(type => type.GetCustomAttribute<AsSentAttribute>(inherit: true) == null).Select(type => type.Name));
    }

    [Fact]
    public void TheAnswerCarriesIt()
    {
        var http = new DefaultHttpContext();
        var context = new ActionContext(http, new RouteData(), new ActionDescriptor());
        new AsSentAttribute().OnResultExecuting(new ResultExecutingContext(context, [], new OkResult(), new object()));
        Assert.Equal("nosniff", http.Response.Headers.XContentTypeOptions);
        // Also where a filter answers in place of the action, as for a body that is too large.
        Assert.IsAssignableFrom<IAlwaysRunResultFilter>(new AsSentAttribute());
    }
}
