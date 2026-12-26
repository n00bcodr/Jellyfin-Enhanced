using System.Net;
using System.Net.Http.Headers;

namespace JE.Tests;

/// <summary>
/// A server that sends successful headers and then nothing more. A read of the body ends only when its own token is
/// cancelled, or when the test disposes this, so that a reader without a limit fails its test instead of hanging.
/// </summary>
internal sealed class StallingBody(string mediaType) : IDisposable
{
    private readonly CancellationTokenSource _release = new();
    private readonly List<CancellationToken> _reads = [];

    /// <summary>How many bodies are being read, or were.</summary>
    public int Reads { get { lock (_reads) return _reads.Count; } }

    /// <summary>How many of those reads were told to stop.</summary>
    public int Stopped { get { lock (_reads) return _reads.Count(token => token.IsCancellationRequested); } }

    /// <summary>Waits until <paramref name="count"/> bodies are being read.</summary>
    public Task Reading(int count = 1) => Until.True(() => Reads >= count, $"{count} stalled bodies being read");

    public HttpResponseMessage Response() => new(HttpStatusCode.OK)
    {
        Content = new StreamContent(new Body(this)) { Headers = { ContentType = new MediaTypeHeaderValue(mediaType) } },
    };

    public void Dispose() => _release.Cancel();

    private sealed class Body(StallingBody owner) : MemoryStream
    {
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default)
        {
            lock (owner._reads) owner._reads.Add(ct);
            using var end = CancellationTokenSource.CreateLinkedTokenSource(ct, owner._release.Token);
            await Task.Delay(Timeout.Infinite, end.Token);
            return 0;
        }

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken ct)
            => ReadAsync(buffer.AsMemory(offset, count), ct).AsTask();
    }
}
