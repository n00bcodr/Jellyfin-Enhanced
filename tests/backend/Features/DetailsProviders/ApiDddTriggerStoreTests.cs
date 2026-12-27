using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>A user's DoesTheDogDie picks that cannot be read are never answered as none, nor written over.</summary>
[Collection("Plugin singleton")]
public class ApiDddTriggerStoreTests
{
    private static readonly Guid User = Guid.NewGuid();

    private static (JeDetailsProvidersController Controller, string Path) Store(ApiPluginFixture f, string? content)
    {
        var path = Path.Combine(f.Core.ConfigRoot, User.ToString("N"), "ddd-triggers.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        if (content != null) File.WriteAllText(path, content);
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), f.Core, f.Core.Manager);
        controller.HttpContext.User = JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(User);
        return (controller, path);
    }

    private static int Status(IActionResult result) => Assert.IsAssignableFrom<ObjectResult>(result).StatusCode ?? 200;

    [Theory]
    [InlineData("{\"Triggers\":[153,")][InlineData("null")]
    public void ADamagedFileIsAnErrorAndIsKept(string content)
    {
        using var f = new ApiPluginFixture();
        var (controller, path) = Store(f, content);
        Assert.Equal(500, Status(controller.GetUserSettingsDdd(User.ToString("N"))));
        Assert.Equal(content, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!, "ddd-triggers.json.corrupt-*"))));
    }

    [Fact]
    public void ASaveOverADamagedFileKeepsItAndAsksToRetry()
    {
        using var f = new ApiPluginFixture();
        var (controller, path) = Store(f, "{\"Triggers\":[153,");
        Assert.Equal(503, Status(controller.SaveUserSettingsDdd(User.ToString("N"), new DddSettings { Triggers = [1] })));
        Assert.Equal("{\"Triggers\":[153,", File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!, "ddd-triggers.json.corrupt-*"))));
        // The retry starts from a clean file.
        Assert.Equal(200, Status(controller.SaveUserSettingsDdd(User.ToString("N"), new DddSettings { Triggers = [1] })));
        Assert.Equal([1], f.Core.Manager.GetUserConfiguration<DddSettings>(User.ToString("N"), "ddd-triggers.json").Triggers);
    }

    // The picks that are numbers count, and the first save goes through; what it writes over is kept.
    [Fact]
    public void ASaveOverAPickThatIsNoNumberWorksAndKeepsTheFile()
    {
        using var f = new ApiPluginFixture();
        const string Stored = "{\"Triggers\":[153,\"dogs\"]}";
        var (controller, path) = Store(f, Stored);
        Assert.Equal([153], Assert.IsType<DddSettings>(Assert.IsType<OkObjectResult>(controller.GetUserSettingsDdd(User.ToString("N"))).Value).Triggers);
        Assert.Equal(200, Status(controller.SaveUserSettingsDdd(User.ToString("N"), new DddSettings { Triggers = [153, 201] })));
        Assert.Equal([153, 201], f.Core.Manager.GetUserConfiguration<DddSettings>(User.ToString("N"), "ddd-triggers.json").Triggers);
        Assert.Equal(Stored, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!, "ddd-triggers.json.corrupt-*"))));
    }

    [Fact]
    public void AFileThatCannotBeReadRightNowIsLeftAlone()
    {
        using var f = new ApiPluginFixture();
        var (controller, path) = Store(f, "{\"Triggers\":[153]}");
        using (new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.None))
        {
            Assert.Equal(500, Status(controller.GetUserSettingsDdd(User.ToString("N"))));
            Assert.Equal(500, Status(controller.SaveUserSettingsDdd(User.ToString("N"), new DddSettings { Triggers = [1] })));
        }
        Assert.Equal([153], Assert.IsType<DddSettings>(Assert.IsType<OkObjectResult>(controller.GetUserSettingsDdd(User.ToString("N"))).Value).Triggers);
        Assert.Equal([path], Directory.GetFiles(Path.GetDirectoryName(path)!, "ddd-triggers.json*"));
    }

    [Fact]
    public void NoFileIsNoPicksAndAnEmptyBodySavesNothing()
    {
        using var f = new ApiPluginFixture();
        var (controller, path) = Store(f, null);
        Assert.Empty(Assert.IsType<DddSettings>(Assert.IsType<OkObjectResult>(controller.GetUserSettingsDdd(User.ToString("N"))).Value).Triggers);
        Assert.Equal(400, Status(controller.SaveUserSettingsDdd(User.ToString("N"), null!)));
        Assert.False(File.Exists(path));
    }

    // Two tabs, or two devices: the page saves all picks, made from the ones it read a moment ago.
    [Fact]
    public void PicksMadeFromOlderOnesAreRefusedAndTakeNothingBack()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = Store(f, "{\"Triggers\":[1]}");
        f.Core.Manager.UserConfigurationSaved += LiveState.Current.UserFileSaved; // as LivePushService does on a server
        var id = User.ToString("N");
        int Save(params int[] picks) => Status(controller.SaveUserSettingsDdd(id, new DddSettings { Triggers = [.. picks] }));
        List<int> Stored() => f.Core.Manager.GetUserConfiguration<DddSettings>(id, "ddd-triggers.json").Triggers;

        Assert.Equal(200, Status(controller.GetUserSettingsDdd(id)));
        controller.Request.Headers[LiveState.Header] = controller.Response.Headers[LiveState.Header].ToString();
        f.Core.Manager.SaveUserConfiguration(id, "ddd-triggers.json", new DddSettings { Triggers = [1, 7] });
        Assert.Equal(409, Save(1, 2));
        Assert.Equal([1, 7], Stored());

        // Read again it is taken. A page from before an update and an app say nothing of it, and save as they always did.
        Assert.Equal(200, Status(controller.GetUserSettingsDdd(id)));
        controller.Request.Headers[LiveState.Header] = controller.Response.Headers[LiveState.Header].ToString();
        Assert.Equal(200, Save(1, 2, 7));
        controller.Request.Headers.Remove(LiveState.Header);
        Assert.Equal(200, Save(2));
        Assert.Equal([2], Stored());
    }
}
