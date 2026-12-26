using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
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
    [InlineData("")][InlineData("{\"Triggers\":[153,")][InlineData("null")]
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
}
