using System.Diagnostics;
using System.Text;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Hosting;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Chapters;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests.Features.SpoilerGuard;

// Another plugin may answer a request in place of Jellyfin (Reco+ does it for the suggestions): its action filter sets a
// result and never runs the action. ASP.NET then marks the executed action as canceled for the filters around it, and does
// not run those further in at all. What JE hides must be hidden in that answer too. Real MVC pipeline with JE's filters as
// the plugin registers them.
[Collection("Plugin singleton")]
public class PrivacyOtherPluginAnswerTests
{
    public enum Answers
    {
        /// <summary>Nobody but Jellyfin: the action runs.</summary>
        Jellyfin,

        /// <summary>A plugin that registered its filter before JE did.</summary>
        PluginBeforeJe,

        /// <summary>A plugin that registered its filter after JE did.</summary>
        PluginAfterJe,

        /// <summary>A plugin that asked for the place next to the action, as Reco+ does.</summary>
        PluginNextToTheAction,

        /// <summary>A plugin that answers because the action failed.</summary>
        PluginAfterAFailure,
    }

    private const string PublicForAYear = "public, max-age=31536000";

    private sealed class Answer(Answers who, Func<HttpContext, IActionResult> make)
    {
        public Answers Who => who;

        public bool ActionRan { get; set; }

        public IActionResult Make(HttpContext http) => make(http);
    }

    private sealed class OtherPlugin(Answer answer) : IAsyncActionFilter
    {
        public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
        {
            if (answer.Who != Answers.PluginAfterAFailure)
            {
                context.Result = answer.Make(context.HttpContext);
                return;
            }

            var executed = await next();
            Assert.NotNull(executed.Exception);
            executed.ExceptionHandled = true;
            executed.Result = answer.Make(context.HttpContext);
        }
    }

    public abstract class JellyfinController : ControllerBase
    {
        protected IActionResult Answer()
        {
            var answer = HttpContext.RequestServices.GetRequiredService<Answer>();
            answer.ActionRan = true;
            return answer.Who == Answers.Jellyfin ? answer.Make(HttpContext) : throw new InvalidOperationException("fixture: the action failed");
        }
    }

    public sealed class SuggestionsController : JellyfinController
    {
        public IActionResult GetSuggestions() => Answer();
    }

    public sealed class UserLibraryController : JellyfinController
    {
        public IActionResult GetItem() => Answer();
    }

    public sealed class ImageController : JellyfinController
    {
        public IActionResult GetItemImage([FromRoute] Guid itemId, [FromRoute] ImageType imageType, [FromQuery] string? tag) => Answer();
    }

    private sealed class JellyfinControllers : IApplicationFeatureProvider<ControllerFeature>
    {
        public void PopulateFeature(IEnumerable<ApplicationPart> parts, ControllerFeature feature)
        {
            foreach (var type in new[] { typeof(SuggestionsController), typeof(UserLibraryController), typeof(ImageController) })
                feature.Controllers.Add(System.Reflection.IntrospectionExtensions.GetTypeInfo(type));
        }
    }

    /// <summary>Asks for <paramref name="action"/> as the fixture's user and returns what is written to the client.</summary>
    private static async Task<(byte[] Body, HttpResponse Response)> Ask(
        PrivacyFieldFilterTests.Fixture f, Answers who, string action, Func<HttpContext, IActionResult> answer, string query = "", Guid item = default)
    {
        var logger = f.Plugin.Core.Logger;
        f.Users.Setup(u => u.GetUserById(f.User)).Returns(new User("viewer", "default", "default") { Id = f.User });
        var markers = new SpoilerIdentityService(f.Users.Object, logger, f.Plugin.Core.Paths.Object);
        var answered = new Answer(who, answer);
        var services = new ServiceCollection();
        services.AddLogging().AddSingleton(new DiagnosticListener("test")).AddSingleton(answered).AddSingleton<OtherPlugin>()
            .AddSingleton(new HiddenContentResponseFilter(f.Plugin.Core.Manager, logger, f.Library.Object))
            .AddSingleton(new SpoilerIdentityTagFilter(markers, f.Resolver, new NativePosterTagStamper(new NativeClientPolicy(), null!, null!, null!, markers, null!, null!, null!, null!)))
            .AddSingleton(f.Filter)
            .AddSingleton(new PosterTagImageFilter(null!, null!, null!, null!, null!, null!, null!, null!, null!, logger))
            .AddSingleton(new SpoilerBlurImageFilter(f.Library.Object, f.Data.Object, Mock.Of<IChapterManager>(), f.Resolver, new ImageBlurService(logger), f.Next, f.Identities, logger));
        services.AddControllers().ConfigureApplicationPartManager(parts => parts.FeatureProviders.Add(new JellyfinControllers()));
        if (who == Answers.PluginBeforeJe) services.Configure<MvcOptions>(o => o.Filters.AddService<OtherPlugin>());
        if (who == Answers.PluginNextToTheAction) services.Configure<MvcOptions>(o => o.Filters.AddService<OtherPlugin>(int.MaxValue - 100));
        services.AddJeMvcFilters();
        if (who is Answers.PluginAfterJe or Answers.PluginAfterAFailure) services.Configure<MvcOptions>(o => o.Filters.AddService<OtherPlugin>());

        await using var provider = services.BuildServiceProvider();
        using var body = new MemoryStream();
        var http = new DefaultHttpContext { RequestServices = provider, User = PrivacyPolicyTests.Principal(f.User) };
        http.Request.Method = "GET";
        http.Request.QueryString = new QueryString(query);
        http.Response.Body = body;
        var descriptor = provider.GetRequiredService<IActionDescriptorCollectionProvider>().ActionDescriptors.Items
            .OfType<ControllerActionDescriptor>().Single(d => d.ActionName == action);
        var route = new RouteData(new RouteValueDictionary(descriptor.RouteValues) { ["itemId"] = item, ["imageType"] = "Primary" });
        await provider.GetRequiredService<IActionInvokerFactory>().CreateInvoker(new ActionContext(http, route, descriptor))!.InvokeAsync();
        Assert.Equal(who is Answers.Jellyfin or Answers.PluginAfterAFailure, answered.ActionRan);
        return (body.ToArray(), http.Response);
    }

    private static BaseItemDto WithPicture(BaseItemDto item)
    {
        item.ImageTags = new Dictionary<ImageType, string> { [ImageType.Primary] = "original" };
        return item;
    }

    [Theory]
    [InlineData(Answers.Jellyfin)]
    [InlineData(Answers.PluginBeforeJe)]
    [InlineData(Answers.PluginAfterJe)]
    [InlineData(Answers.PluginNextToTheAction)]
    [InlineData(Answers.PluginAfterAFailure)]
    public async Task AListIsCleanedWhoeverAnswers(Answers who)
    {
        using var f = new PrivacyFieldFilterTests.Fixture();
        f.Plugin.Plugin.Configuration.HiddenContentEnabled = true;
        var hidden = Guid.NewGuid();
        f.Plugin.Core.Manager.SaveUserConfiguration(f.User.ToString("N"), "hidden-content.json", new UserHiddenContent
        {
            Items = new() { ["hidden"] = new HiddenContentItem { ItemId = hidden.ToString("N"), Type = "Movie", HideScope = "global" } },
        });
        HiddenContentResponseFilter.InvalidateUser(f.User.ToString("N"));

        var (body, _) = await Ask(f, who, "GetSuggestions", _ => new OkObjectResult(new QueryResult<BaseItemDto>(0, 3,
        [
            WithPicture(f.Episode()),
            new() { Id = hidden, Type = BaseItemKind.Movie, Name = "Hidden film" },
            WithPicture(new() { Id = Guid.NewGuid(), Type = BaseItemKind.Movie, Name = "Other film", Overview = "Its plot" }),
        ])));

        var text = Encoding.UTF8.GetString(body);
        Assert.Contains("Its plot", text, StringComparison.Ordinal);
        Assert.DoesNotContain("Secret", text, StringComparison.Ordinal);
        Assert.DoesNotContain("Hidden film", text, StringComparison.Ordinal);
        // The mark that names the viewer when the picture is asked for.
        Assert.Equal(2, text.Split(SpoilerIdentityService.MarkerSentinel).Length - 1);
    }

    [Theory]
    [InlineData(Answers.Jellyfin)]
    [InlineData(Answers.PluginBeforeJe)]
    [InlineData(Answers.PluginAfterJe)]
    [InlineData(Answers.PluginNextToTheAction)]
    [InlineData(Answers.PluginAfterAFailure)]
    public async Task ASingleTitleIsCleanedWhoeverAnswers(Answers who)
    {
        using var f = new PrivacyFieldFilterTests.Fixture();
        var (body, _) = await Ask(f, who, "GetItem", _ => new OkObjectResult(WithPicture(f.Episode())));

        var text = Encoding.UTF8.GetString(body);
        Assert.Contains(f.Series.ToString(), text, StringComparison.Ordinal);
        Assert.DoesNotContain("Secret", text, StringComparison.Ordinal);
        Assert.Contains(SpoilerIdentityService.MarkerSentinel, text, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(Answers.Jellyfin)]
    [InlineData(Answers.PluginBeforeJe)]
    [InlineData(Answers.PluginAfterJe)]
    [InlineData(Answers.PluginNextToTheAction)]
    [InlineData(Answers.PluginAfterAFailure)]
    public async Task APictureIsBlurredWhoeverAnswers(Answers who)
    {
        using var f = new PrivacyFieldFilterTests.Fixture();
        var episode = new Episode { Id = Guid.NewGuid(), SeriesId = f.Series, ParentIndexNumber = 2, IndexNumber = 3 };
        f.Library.Setup(l => l.GetItemById(episode.Id)).Returns(episode);
        f.Plugin.Plugin.Configuration.SpoilerBlurMode = "blur";
        f.Plugin.Plugin.Configuration.SpoilerKeepEpisodeThumbnails = false;
        var original = PosterBlurTests.Source();

        var (body, response) = await Ask(f, who, "GetItemImage", http =>
        {
            http.Response.Headers.CacheControl = PublicForAYear;
            return new FileContentResult(original, "image/png");
        }, item: episode.Id);

        Assert.Equal("image/jpeg", response.ContentType);
        Assert.NotEqual(original, body);
        Assert.Contains("no-store", response.Headers.CacheControl.ToString(), StringComparison.Ordinal);
    }

    // The address of a poster with JE's tags drawn on it, from before the tags were switched off: the plain picture goes
    // out, and no client may keep it under that address.
    [Theory]
    [InlineData(Answers.Jellyfin)]
    [InlineData(Answers.PluginBeforeJe)]
    [InlineData(Answers.PluginAfterJe)]
    [InlineData(Answers.PluginNextToTheAction)]
    [InlineData(Answers.PluginAfterAFailure)]
    public async Task APictureUnderAnOldTagAddressIsNotKeptWhoeverAnswers(Answers who)
    {
        using var f = new PrivacyFieldFilterTests.Fixture();
        f.Plugin.Plugin.Configuration.NativePosterTagsEnabled = false;
        var tag = "original" + ImageTagDecoration.VariantSentinel + new string('a', ImageTagDecoration.VariantHexLength);

        var (_, response) = await Ask(f, who, "GetItemImage", http =>
        {
            http.Response.Headers.CacheControl = PublicForAYear;
            return new FileContentResult(PosterBlurTests.Source(), "image/png");
        }, "?tag=" + tag, Guid.NewGuid());

        Assert.Contains("no-store", response.Headers.CacheControl.ToString(), StringComparison.Ordinal);
    }
}
