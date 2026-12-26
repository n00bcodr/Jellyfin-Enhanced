using System.Net;
using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>GET arr/identify-url: which service answers at an address the administrator typed.</summary>
[Collection("Plugin singleton")]
public class IdentifyUrlTests
{
    private const string Address = "http://127.0.0.1:5000";

    /// <summary>A body that arrives in the given parts, one per read, and counts what is read of it.</summary>
    private sealed class Parts(params byte[][] parts) : Stream
    {
        private int _next;
        public long Taken { get; private set; }
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) => ValueTask.FromResult(Read(buffer.Span));
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) => Task.FromResult(Read(buffer.AsSpan(offset, count)));
        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));
        public override int Read(Span<byte> buffer)
        {
            if (_next == parts.Length || buffer.IsEmpty) return 0;
            var part = parts[_next];
            var taken = Math.Min(part.Length, buffer.Length);
            part.AsSpan(0, taken).CopyTo(buffer);
            if (taken == part.Length) _next++; else parts[_next] = part[taken..];
            Taken += taken;
            return taken;
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    private static HttpResponseMessage Streamed(Stream body, string type)
    {
        var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new StreamContent(body) };
        response.Content.Headers.ContentType = new(type);
        return response;
    }

    private static HttpResponseMessage Redirect(string location)
    {
        var response = new HttpResponseMessage(HttpStatusCode.MovedPermanently) { Content = new StringContent(string.Empty) };
        response.Headers.Location = new Uri(location, UriKind.RelativeOrAbsolute);
        return response;
    }

    private static async Task<(bool Reachable, string? Service, List<string> Asked)> Identify(Func<Uri, HttpResponseMessage?> answer)
    {
        using var f = new ApiPluginFixture();
        var asked = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            asked.Add(request.RequestUri!.AbsoluteUri);
            return Task.FromResult(answer(request.RequestUri) ?? IntegrationTransport.Response("", 404));
        });
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), f.Core, transport);
        controller.HttpContext.User = JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: true);
        var body = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await controller.IdentifyUrl(Address + "/")).Value);
        return (body.GetProperty("reachable").GetBoolean(), body.GetProperty("service").GetString(), asked);
    }

    [Fact]
    public async Task ATitleThatArrivesInALaterPartOfThePageIsFound()
    {
        var page = new[] { "<html><head><meta charset=utf-8><ti", "tle>Bazarr</ti", "tle></head>" }.Select(Encoding.UTF8.GetBytes).ToArray();
        var found = await Identify(uri => uri.AbsolutePath == "/" ? Streamed(new Parts(page), "text/html") : null);
        Assert.Equal((true, "Bazarr"), (found.Reachable, found.Service));
    }

    [Theory]
    [InlineData("/api/v3/system/status", "application/json")]
    [InlineData("/System/Info/Public", "application/json")]
    [InlineData("/", "text/html")]
    public async Task NoAnswerIsReadPast64Kilobytes(string path, string type)
    {
        var body = new Parts(Enumerable.Range(0, 64).Select(_ => new byte[16 * 1024]).ToArray());
        var found = await Identify(uri => uri.AbsolutePath == path ? Streamed(body, type) : null);
        Assert.Equal((true, "unknown"), (found.Reachable, found.Service));
        Assert.Equal(64 * 1024, body.Taken);
    }

    [Fact]
    public async Task ARedirectWithinTheHostIsFollowed()
    {
        var found = await Identify(uri => uri.Scheme == "http" ? Redirect("https://127.0.0.1:5001" + uri.AbsolutePath)
            : uri.AbsolutePath == "/api/v3/system/status" ? IntegrationTransport.Response("{\"appName\":\"Radarr\"}") : null);
        Assert.Equal((true, "Radarr"), (found.Reachable, found.Service));
    }

    // A login proxy on another host: something answers here, but what is behind it is not known and is not asked.
    [Fact]
    public async Task ARedirectToAnotherHostIsReachableButNotFollowed()
    {
        var found = await Identify(_ => Redirect("https://login.invalid/?next=x"));
        Assert.Equal((true, "unknown"), (found.Reachable, found.Service));
        Assert.All(found.Asked, address => Assert.StartsWith(Address, address, StringComparison.Ordinal));
    }

    [Fact]
    public async Task AnAddressNobodyAnswersAtIsUnreachable()
    {
        var found = await Identify(_ => throw new HttpRequestException("refused"));
        Assert.Equal((false, "unknown"), (found.Reachable, found.Service));
    }
}
