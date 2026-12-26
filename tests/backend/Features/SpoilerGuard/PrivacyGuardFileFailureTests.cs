using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// The routes that read or change the caller's own guards, when their spoilerblur.json is damaged or cannot be read:
/// each says so, none answers as if nothing were guarded.
/// </summary>
[Collection("Plugin singleton")]
public class PrivacyGuardFileFailureTests
{
    public static TheoryData<string> Routes() =>
    [
        "GET series", "GET prefs", "POST prefs", "POST series", "DELETE series", "POST movie", "DELETE movie",
        "POST collection", "DELETE collection", "POST pending", "DELETE pending", "POST document",
    ];

    [Theory]
    [MemberData(nameof(Routes))]
    public void ADamagedFileIsReportedAndSetAside(string route)
    {
        foreach (var content in new[] { "{\"Series\":{", string.Empty })
        {
            using var caller = new Caller();
            File.WriteAllText(caller.Path, content);
            var answer = Assert.IsType<ObjectResult>(caller.Call(route));
            Assert.Equal(503, answer.StatusCode);
            Assert.StartsWith("Spoiler Guard data was corrupt and has been backed up.", Message(answer), StringComparison.Ordinal);
            Assert.Equal(content, File.ReadAllText(Assert.Single(Directory.GetFiles(System.IO.Path.GetDirectoryName(caller.Path)!, "*.corrupt-*"))));
            Assert.True(SpoilerUserResolver.GetCorruptionLog().ContainsKey(caller.Key));
        }
    }

    [Theory]
    [MemberData(nameof(Routes))]
    public void AFileThatCannotBeReadIsAFailureAndStaysAsItIs(string route)
    {
        using var caller = new Caller();
        const string Content = "{\"Series\":{}}";
        File.WriteAllText(caller.Path, Content);
        using (new FileStream(caller.Path, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            var answer = Assert.IsType<ObjectResult>(caller.Call(route));
            Assert.Equal(500, answer.StatusCode);
            Assert.StartsWith("Failed to ", Message(answer), StringComparison.Ordinal);
        }

        // Nothing is wrong with what it says.
        Assert.Equal(Content, File.ReadAllText(caller.Path));
        Assert.Empty(Directory.GetFiles(System.IO.Path.GetDirectoryName(caller.Path)!, "*.corrupt-*"));
        Assert.False(SpoilerUserResolver.GetCorruptionLog().ContainsKey(caller.Key));
    }

    [Theory]
    [MemberData(nameof(Routes))]
    [System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
    public void AFolderThatDoesNotOpenIsAFailureToo(string route)
    {
        if (ClosedFolder.OpensAnyway) return;
        using var caller = new Caller();
        File.WriteAllText(caller.Path, "{\"Series\":{}}");
        var own = System.IO.Path.GetDirectoryName(caller.Path)!;
        foreach (var folder in new[] { own, System.IO.Path.GetDirectoryName(own)! })
        {
            using var closed = new ClosedFolder(folder);
            var answer = Assert.IsType<ObjectResult>(caller.Call(route));
            Assert.Equal(500, answer.StatusCode);
            Assert.StartsWith("Failed to ", Message(answer), StringComparison.Ordinal);
        }
    }

    private static string Message(ObjectResult answer)
    {
        var body = JsonSerializer.SerializeToElement(answer.Value);
        Assert.False(body.GetProperty("success").GetBoolean());
        return body.GetProperty("message").GetString()!;
    }

    private sealed class Caller : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        private readonly User _user = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        private readonly Series _series = new() { Id = Guid.NewGuid(), Name = "Show" };
        private readonly Movie _movie = new() { Id = Guid.NewGuid(), Name = "Film" };
        private readonly BoxSet _collection = new() { Id = Guid.NewGuid(), Name = "Collection" };
        private readonly SpoilerUserResolver _resolver;
        private readonly JeSpoilerGuardController _controller;

        public Caller()
        {
            _plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
            var library = new Mock<ILibraryManager>();
            foreach (var item in new BaseItem[] { _series, _movie, _collection })
            {
                library.Setup(l => l.GetItemById(item.Id)).Returns(item);
                library.Setup(l => l.GetItemById<BaseItem>(item.Id, _user)).Returns(item);
            }

            library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]);
            var users = Mock.Of<IUserManager>(u => u.GetUserById(_user.Id) == _user);
            _resolver = new SpoilerUserResolver(_plugin.Core.Manager, library.Object, _plugin.Core.Logger, null!);
            _controller = (JeSpoilerGuardController)ApiAssetTests.Controller(typeof(JeSpoilerGuardController), _plugin.Core, library.Object, users, _plugin.Core.Manager, _resolver);
            _controller.HttpContext.User = PrivacyPolicyTests.Principal(_user.Id);
            Path = System.IO.Path.Combine(_plugin.Core.ConfigRoot, Key, SpoilerBlurImageFilter.SpoilerBlurFileName);
            Directory.CreateDirectory(System.IO.Path.GetDirectoryName(Path)!);
        }

        public string Key => _user.Id.ToString("N");

        public string Path { get; }

        public IActionResult Call(string route) => route switch
        {
            "GET series" => _controller.GetSpoilerBlurSeries(),
            "GET prefs" => _controller.GetSpoilerBlurUserPrefs(),
            "POST prefs" => _controller.SetSpoilerBlurUserPrefs(new SpoilerBlurUserPrefs()),
            "POST series" => _controller.EnableSpoilerBlurForSeries(_series.Id.ToString("N")),
            "DELETE series" => _controller.DisableSpoilerBlurForSeries(_series.Id.ToString("N")),
            "POST movie" => _controller.EnableSpoilerBlurForMovie(_movie.Id.ToString("N")),
            "DELETE movie" => _controller.DisableSpoilerBlurForMovie(_movie.Id.ToString("N")),
            "POST collection" => _controller.EnableSpoilerBlurForCollection(_collection.Id.ToString("N")),
            "DELETE collection" => _controller.DisableSpoilerBlurForCollection(_collection.Id.ToString("N")),
            "POST pending" => _controller.EnableSpoilerBlurPending("movie", "603"),
            "DELETE pending" => _controller.DisableSpoilerBlurPending("movie", "603"),
            "POST document" => _controller.SaveUserSpoilerBlur(Key, new UserSpoilerBlur()),
            _ => throw new ArgumentOutOfRangeException(nameof(route), route, null),
        };

        public void Dispose()
        {
            _resolver.Dispose();
            SpoilerUserResolver.InvalidateUser(Key);
            SpoilerUserResolver.ClearCorruption(Key);
            _plugin.Dispose();
        }
    }
}
