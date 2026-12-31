using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Chrome;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Primitives;
using Moq;
using Plugin = Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced;

namespace JE.Tests.Features.Chrome;

[Collection("Plugin singleton")]
public class ApiBrandingTests
{
    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=");
    // An icon file with one picture.
    private static readonly byte[] Icon = [0, 0, 1, 0, 1, 0, 1, 1, 0, 0, 1, 0, 32, 0, 48, 0, 0, 0, 22, 0, 0, 0];

    private static JeChromeController Controller(ApiPluginFixture f, bool admin = true)
    {
        var c = (JeChromeController)ApiAssetTests.Controller(typeof(JeChromeController), f.Core);
        c.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, admin ? "Administrator" : "User")], "test"));
        return c;
    }
    private static void Form(JeChromeController c, string? name, string mime = "image/png", long? length = null, bool withFile = true, byte[]? bytes = null)
    {
        var files = new FormFileCollection();
        var body = bytes ?? Png;
        if (withFile) files.Add(new FormFile(new MemoryStream(body), 0, length ?? body.Length, "file", "client-name.png") { Headers = new HeaderDictionary(), ContentType = mime });
        c.Request.Form = new FormCollection(name == null ? new() : new Dictionary<string, StringValues> { ["fileName"] = name }, files);
    }

    [Theory]
    [InlineData("icon-transparent.png")]
    [InlineData("ICON-TRANSPARENT.PNG")]
    [InlineData("../icon-transparent.png")]
    public async Task UploadReadStatusAndDeleteUseCanonicalFixedSlot(string requestedName)
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        Form(c, requestedName);
        Assert.IsType<OkObjectResult>(await c.UploadBrandingImage());
        var canonicalPath = Path.Combine(Plugin.BrandingDirectory, "icon-transparent.png");
        Assert.True(File.Exists(canonicalPath), "Accepted filename must address the same fixed slot used by middleware and status.");
        Assert.Equal(Png, File.ReadAllBytes(canonicalPath));
        var status = Assert.IsType<Dictionary<string, bool>>(Assert.IsType<OkObjectResult>(c.GetBrandingStatus()).Value);
        Assert.True(status["icon-transparent.png"]);
        Assert.Equal(6, status.Count);
        var image = Assert.IsType<PhysicalFileResult>(c.GetBrandingImage(requestedName));
        Assert.Equal(canonicalPath, image.FileName);
        Assert.Equal("image/png", image.ContentType);
        Assert.IsType<OkObjectResult>(c.DeleteBrandingImage());
        Assert.False(File.Exists(canonicalPath));
        Assert.IsType<NotFoundObjectResult>(c.DeleteBrandingImage());
        Assert.IsType<NotFoundResult>(c.GetBrandingImage(requestedName));
    }

    [Theory]
    [InlineData("banner-light.png", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>")]
    [InlineData("favicon.ico", "\uFEFF\n <?xml version=\"1.0\"?><svg/>")]
    [InlineData("icon-transparent.png", "<!DOCTYPE html><title>A page</title>")]
    public async Task ADrawingOrAPageIsRefusedWhereOnlyAPictureCanShow(string slot, string text)
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        Form(c, slot, bytes: System.Text.Encoding.UTF8.GetBytes(text));
        Assert.Contains("PNG or JPEG", Assert.IsType<BadRequestObjectResult>(await c.UploadBrandingImage()).Value?.ToString());
        // A packed SVG is none by its first bytes, but its type says so.
        Form(c, slot, "image/svg+xml", bytes: [0x1F, 0x8B, 8, 0, 1, 2, 3, 4]);
        Assert.IsType<BadRequestObjectResult>(await c.UploadBrandingImage());
        Assert.False(File.Exists(Path.Combine(Plugin.BrandingDirectory, slot)));
        // Whatever else a browser draws goes in as before.
        Form(c, slot, "image/jpeg", bytes: [0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4]);
        Assert.IsType<OkObjectResult>(await c.UploadBrandingImage());
    }

    [Fact]
    public void ElsewhereIconRouteNeedsNoLoginBecauseImgTagsSendNoAuthHeader()
    {
        var method = typeof(JeChromeController).GetMethod("GetElsewhereBrandingIcon");
        Assert.NotNull(method);
        Assert.NotNull(method!.GetCustomAttribute<AllowAnonymousAttribute>());
        Assert.Null(method.GetCustomAttribute<AuthorizeAttribute>());
        Assert.Equal("ElsewhereBrandingIcon", method.GetCustomAttribute<HttpGetAttribute>()?.Template);
    }

    [Fact]
    public async Task PublicConfigIconVersionTracksUploadReuploadAndDelete()
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        var platform = ApiAssetTests.Controller(f.Core, f.Core.Manager,
            new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), f.Core.Paths.Object, f.Core.Logger));
        platform.HttpContext.User = SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: false);
        string Version() => JsonSerializer.SerializeToElement(Assert.IsType<JsonResult>(platform.GetPublicConfig()).Value)
            .GetProperty("ElsewhereCustomBrandingIconVersion").GetString()!;

        Assert.Equal(string.Empty, Version());
        Form(c, "elsewhere-icon.png");
        Assert.IsType<OkObjectResult>(await c.UploadBrandingImage());
        // Backdate the first upload before reading its version: two uploads within one filesystem clock
        // step get the same write time, and with the same bytes the same version.
        File.SetLastWriteTimeUtc(Path.Combine(Plugin.BrandingDirectory, "elsewhere-icon.png"), DateTime.UtcNow.AddMinutes(-5));
        var first = Version();
        Assert.NotEqual(string.Empty, first);
        Form(c, "elsewhere-icon.png");
        Assert.IsType<OkObjectResult>(await c.UploadBrandingImage());
        Assert.NotEqual(first, Version());
        Form(c, "elsewhere-icon.png", withFile: false);
        Assert.IsType<OkObjectResult>(c.DeleteBrandingImage());
        Assert.Equal(string.Empty, Version());
    }

    [Fact]
    public void ElsewhereIconIsAbsentUntilUploaded()
    {
        using var f = new ApiPluginFixture();
        Assert.IsType<NotFoundResult>(ElsewhereIcon(Controller(f, false)));
    }

    [Fact]
    public async Task ElsewhereIconPngIsServedPubliclyAsPng()
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        Form(c, "elsewhere-icon.png");
        Assert.IsType<OkObjectResult>(await c.UploadBrandingImage());
        var icon = Assert.IsType<PhysicalFileResult>(ElsewhereIcon(Controller(f, false)));
        Assert.Equal(Path.Combine(Plugin.BrandingDirectory, "elsewhere-icon.png"), icon.FileName);
        Assert.Equal("image/png", icon.ContentType);
        Assert.True(Assert.IsType<Dictionary<string, bool>>(Assert.IsType<OkObjectResult>(c.GetBrandingStatus()).Value)["elsewhere-icon.png"]);
    }

    [Fact]
    public async Task ElsewhereIconSvgIsServedAsSvgInASandbox()
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        // A prolog and comment longer than 512 bytes before the <svg> element.
        var svg = System.Text.Encoding.UTF8.GetBytes("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!--" + new string('x', 1500) + "-->\n"
            + "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"10\"/><script>alert(1)</script></svg>");
        Form(c, "elsewhere-icon.png", "image/svg+xml", bytes: svg);
        Assert.IsType<OkObjectResult>(await c.UploadBrandingImage());
        var viewer = Controller(f, false);
        var icon = Assert.IsType<PhysicalFileResult>(ElsewhereIcon(viewer));
        Assert.Equal("image/svg+xml", icon.ContentType);
        Assert.Contains("sandbox", viewer.Response.Headers["Content-Security-Policy"].ToString());
        Assert.Contains("default-src 'none'", viewer.Response.Headers["Content-Security-Policy"].ToString());
        Assert.Equal("nosniff", viewer.Response.Headers["X-Content-Type-Options"].ToString());
        // The admin preview gets the real type too, not the slot name's, and the same sandbox.
        Assert.Equal("image/svg+xml", Assert.IsType<PhysicalFileResult>(c.GetBrandingImage("elsewhere-icon.png")).ContentType);
        Assert.Contains("sandbox", c.Response.Headers["Content-Security-Policy"].ToString());
    }

    [Theory]
    [InlineData("image/png", "not an image at all")]
    [InlineData("image/png", "")]
    [InlineData("image/svg+xml", "PAD")] // <svg> beyond the 64 KB sniff window
    public async Task ElsewhereIconRejectsContentThatWouldNotBeServedAsAnImage(string mime, string kind)
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        var body = kind == "PAD"
            ? System.Text.Encoding.UTF8.GetBytes("<?xml version=\"1.0\"?><!--" + new string('x', 70 * 1024) + "--><svg xmlns=\"http://www.w3.org/2000/svg\"/>")
            : System.Text.Encoding.UTF8.GetBytes(kind);
        Form(c, "elsewhere-icon.png", mime, bytes: body);
        Assert.IsType<BadRequestObjectResult>(await c.UploadBrandingImage());
        Assert.False(File.Exists(Path.Combine(Plugin.BrandingDirectory, "elsewhere-icon.png")));
    }

    [Theory]
    [InlineData("image/x-icon")]
    [InlineData("image/bmp")]
    [InlineData("image/tiff")]
    public async Task ElsewhereIconRejectsTypesBrowsersMayNotShow(string mime)
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        Form(c, "elsewhere-icon.png", mime);
        Assert.IsType<BadRequestObjectResult>(await c.UploadBrandingImage());
        Assert.False(File.Exists(Path.Combine(Plugin.BrandingDirectory, "elsewhere-icon.png")));
    }

    [Fact]
    public async Task OtherSlotsKeepTheirTypeRulesAndPreviewHeaders()
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        // The Elsewhere slot's narrower rules do not reach the stock slots: a favicon may be an icon file.
        Form(c, "favicon.ico", "image/x-icon", bytes: Icon);
        Assert.IsType<OkObjectResult>(await c.UploadBrandingImage());
        var preview = Assert.IsType<PhysicalFileResult>(c.GetBrandingImage("favicon.ico"));
        Assert.Equal("image/x-icon", preview.ContentType);
        Assert.Contains("sandbox", c.Response.Headers["Content-Security-Policy"].ToString());
        Assert.Equal("nosniff", c.Response.Headers["X-Content-Type-Options"].ToString());
    }

    /// <summary>Every slot is a file everybody's browser gets from Jellyfin's address: what is no picture is not stored, whatever it says it is.</summary>
    [Theory]
    [InlineData("icon-transparent.png")]
    [InlineData("banner-light.png")]
    [InlineData("banner-dark.png")]
    [InlineData("favicon.ico")]
    [InlineData("apple-touch-icon.png")]
    [InlineData("elsewhere-icon.png")]
    public async Task ASlotTakesOnlyAPicture(string slot)
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        foreach (var body in new[] { "<!DOCTYPE html><title>A page</title>", "a text", string.Empty })
        {
            Form(c, slot, bytes: System.Text.Encoding.UTF8.GetBytes(body));
            Assert.IsType<BadRequestObjectResult>(await c.UploadBrandingImage());
        }

        Assert.False(Directory.Exists(Plugin.BrandingDirectory) && Directory.GetFiles(Plugin.BrandingDirectory).Length > 0);
    }

    public static readonly TheoryData<string, byte[]> Pictures = new()
    {
        { "image/png", Png },
        { "image/x-icon", Icon },
        { "image/jpeg", [0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 74, 70, 73, 70, 0, 1, 1] },
        { "image/gif", [71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 0, 0, 0] },
        { "image/webp", [82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80] },
        { "image/avif", [0, 0, 0, 32, 102, 116, 121, 112, 97, 118, 105, 102] },
        { "image/bmp", [66, 77, 70, 0, 0, 0, 0, 0, 0, 0, 54, 0] },
    };

    [Theory]
    [MemberData(nameof(Pictures))]
    public async Task ASlotTakesEveryPictureABrowserShows(string mime, byte[] picture)
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        Form(c, "banner-light.png", mime, bytes: picture);
        Assert.IsType<OkObjectResult>(await c.UploadBrandingImage());
        Assert.Equal(picture, File.ReadAllBytes(Path.Combine(Plugin.BrandingDirectory, "banner-light.png")));
    }

    /// <summary>An upload whose bytes stop arriving at the disk half way. The look at what kind of file it is comes before, and succeeds.</summary>
    private sealed class BreaksHalfWay(byte[] bytes) : MemoryStream(bytes)
    {
        public bool Broke { get; private set; }
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken token) => ReadAsync(buffer.AsMemory(offset, count), token).AsTask();
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken token = default)
        {
            if (Position > 0)
            {
                Broke = true;
                throw new IOException("No space left on device");
            }

            return base.ReadAsync(buffer[..1], token);
        }
    }

    [Fact]
    public async Task AnUploadThatCannotBeWrittenLeavesTheImageThatWasThere()
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        Form(c, "icon-transparent.png");
        Assert.IsType<OkObjectResult>(await c.UploadBrandingImage());

        var upload = new BreaksHalfWay(Png);
        c.Request.Form = new FormCollection(new Dictionary<string, StringValues> { ["fileName"] = "icon-transparent.png" },
            new FormFileCollection { new FormFile(upload, 0, Png.Length, "file", "client-name.png") { Headers = new HeaderDictionary(), ContentType = "image/png" } });
        Assert.Equal(500, Assert.IsType<ObjectResult>(await c.UploadBrandingImage()).StatusCode);
        Assert.True(upload.Broke, "it broke while it was written");

        // Nothing half-written stays either: the old image is the folder's only file.
        Assert.Equal(Png, File.ReadAllBytes(Assert.Single(Directory.GetFiles(Plugin.BrandingDirectory))));
    }

    /// <summary>The new route, by name, so this file compiles against the tree before the port and fails there.</summary>
    private static IActionResult? ElsewhereIcon(JeChromeController c)
    {
        var method = typeof(JeChromeController).GetMethod("GetElsewhereBrandingIcon");
        Assert.NotNull(method);
        return (IActionResult?)method!.Invoke(c, null);
    }

    [Fact]
    public async Task NonAdminCannotUploadOrDeleteEvenBeforeReadingForm()
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f, false);
        Assert.IsType<ForbidResult>(await c.UploadBrandingImage());
        Assert.IsType<ForbidResult>(c.DeleteBrandingImage());
        Assert.False(Directory.Exists(Plugin.BrandingDirectory));
    }

    [Theory]
    [InlineData(null, "image/png", 1, true)]
    [InlineData("", "image/png", 1, true)]
    [InlineData("unknown.png", "image/png", 1, true)]
    [InlineData("../../private.xml", "image/png", 1, true)]
    [InlineData("icon-transparent.png", "text/html", 1, true)]
    [InlineData("icon-transparent.png", "application/octet-stream", 1, true)]
    [InlineData("icon-transparent.png", "image/png", 10485761, true)]
    [InlineData("icon-transparent.png", "image/png", 1, false)]
    public async Task InvalidUploadsReturn400WithoutChangingExistingAsset(string? name, string mime, long length, bool withFile)
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        Directory.CreateDirectory(Plugin.BrandingDirectory);
        var path = Path.Combine(Plugin.BrandingDirectory, "icon-transparent.png");
        File.WriteAllBytes(path, Png);
        Form(c, name, mime, length, withFile);
        Assert.IsType<BadRequestObjectResult>(await c.UploadBrandingImage());
        Assert.Equal(Png, File.ReadAllBytes(path));
        Assert.Single(Directory.GetFiles(Plugin.BrandingDirectory));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("unknown.png")]
    [InlineData("../../private.xml")]
    public void InvalidReadAndDeleteNamesReturn400(string? name)
    {
        using var f = new ApiPluginFixture();
        var c = Controller(f);
        Form(c, name, withFile: false);
        Assert.IsType<BadRequestObjectResult>(c.GetBrandingImage(name));
        Assert.IsType<BadRequestObjectResult>(c.DeleteBrandingImage());
    }
}
