using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Primitives;
using Microsoft.Net.Http.Headers;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services
{
    /// <summary>
    /// Injects the Jellyfin Enhanced client &lt;script&gt; tag into jellyfin-web's
    /// index.html at request time, via ASP.NET middleware registered through
    /// <see cref="Microsoft.AspNetCore.Hosting.IStartupFilter"/>.
    ///
    /// Jellyfin 12 serves index.html as a plain static file with no native
    /// script-injection hook, so the plugin injects its own script by running
    /// middleware ahead of the static-file handler. This keeps script injection
    /// self-contained without writing to
    /// the web folder (the legacy on-disk rewrite needs a writable web folder /
    /// root container and is wiped on every jellyfin-web update).
    ///
    /// Two small versions of jellyfin-web's font sheet go the same way, and a script beside the tag that has the page
    /// use it (<see cref="WebFontSheet"/>).
    /// jellyfin-web's other files only get a rule for keeping them (<see cref="WebFiles"/>).
    ///
    /// The filter is deliberately defensive and additive:
    ///   - only ever rewrites the responses for the web index.html and those versions of the sheet;
    ///   - idempotent: no-ops if the script tag is already present (e.g. a legacy
    ///     on-disk rewrite already added it);
    ///   - on any error it serves the original response unchanged, never throwing
    ///     into the pipeline;
    ///   - can be disabled via the DisableScriptInjectionMiddleware config flag.
    ///
    /// Compression and validators (canopy K3a). The static handler is asked for the
    /// plain identity file (Accept-Encoding, Range and If-Range removed), so the
    /// rewrite never has to decode a compressed body. The injected page is then
    /// served by the plugin itself, as <see cref="ServedFile"/> does for the bundle:
    /// brotli or gzip by the client's Accept-Encoding, with a strong ETag per
    /// representation (a hash of the bytes sent) and Vary: Accept-Encoding. This
    /// also compresses over HTTPS, where Jellyfin's own response compression is off
    /// by default. The page holds no secret and reflects no request input, so
    /// compressing it is BREACH-safe.
    ///
    /// The injected representations are cached per request path in any letters, keyed by the
    /// source's ETag/Last-Modified and the script tag. A warm request turns the
    /// client's conditional request into a validator-only request for the source
    /// (the cached source ETag/Last-Modified), so an unchanged index.html costs the
    /// static handler a bodyless 304 and no rewrite; the client then gets a 304 or
    /// the cached bytes. A changed source answers 200 and replaces the entry. The
    /// ETag derives from the injected bytes alone, so it survives a restart and a
    /// cold cache still answers the client's If-None-Match with a 304.
    ///
    /// Memory is bounded: a source response is captured up to
    /// <see cref="MaxCaptureBytes"/> and streams through unchanged beyond that;
    /// at most <see cref="MaxCachedEntries"/> entries of at most
    /// <see cref="MaxCacheableBytes"/> (identity bytes) are kept.
    /// </summary>
    public class ScriptInjectionStartupFilter : IStartupFilter
    {
        /// <summary>Largest source body captured for rewriting; a larger one streams through un-injected.</summary>
        internal const int MaxCaptureBytes = 2 * 1024 * 1024;

        /// <summary>Largest injected page kept in the cache (jellyfin-web's index.html is about 5 KB).</summary>
        internal const int MaxCacheableBytes = 512 * 1024;

        /// <summary>
        /// Most cached entries. Jellyfin has four addresses for them (/web/, /web/index.html, the two font sheets), behind its base address when it has
        /// one, and nothing at any other: the rest is room for a page of another plugin whose address ends in /web/.
        /// </summary>
        internal const int MaxCachedEntries = 8;

        // The page is small and rewritten once per source version: the slowest levels cost well under a millisecond.
        private static readonly ServedFile.Levels IndexLevels = new(11, 0, CompressionLevel.SmallestSize);

        private readonly Logger _logger;
        private readonly object _cacheLock = new();
        // Jellyfin takes /web, and on some systems the file's name, in any letters: a page made for each way to write it would push out the others, and all would be made anew.
        private readonly Dictionary<string, Entry> _cache = new(StringComparer.OrdinalIgnoreCase);
        private readonly WebFontSheet _fonts = new();
        private long _sequence;
        private int _loggedOnce;
        private int _loggedOverflow;

        /// <summary>For the page JE asks itself for at the start: only one somebody opened is worth the line.</summary>
        internal bool Quiet { init => _loggedOnce = value ? 1 : 0; }

        public ScriptInjectionStartupFilter(Logger logger)
        {
            _logger = logger;
        }

        /// <summary>As Jellyfin makes it, together with its web server and after every plugin: the server describes the routes next.</summary>
        public ScriptInjectionStartupFilter(Logger logger, IServiceProvider services)
            : this(logger)
        {
            _ = StartAhead.DescribeRoutesAsync(services);
        }

        /// <summary>What is made of one of jellyfin-web's files.</summary>
        /// <param name="Tag">What it is made with: another one makes the file anew.</param>
        /// <param name="MediaType">What the file has to be.</param>
        /// <param name="Rewrite">The new text; null when the file has to stay as it is.</param>
        /// <param name="CacheControl">How long a browser may keep it, unless Jellyfin says so itself.</param>
        private sealed record Change(string Tag, string MediaType, Func<string, string?> Rewrite, string CacheControl = "");

        /// <summary>One cached rewritten file and the source validators it was built from.</summary>
        private sealed record Entry(string ScriptTag, string SourceETag, string SourceLastModified, string CacheControl, ServedFile Page)
        {
            internal long Used { get; set; }
        }

        /// <summary>Number of cached entries; for tests.</summary>
        internal int CachedEntryCount
        {
            get { lock (_cacheLock) return _cache.Count; }
        }

        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)
        {
            return app =>
            {
                // Registered before the rest of the pipeline (next(app)) so this runs
                // outermost: Jellyfin's response compression runs inside it and, with
                // Accept-Encoding removed below, leaves the source body as plain text.
                app.Use(InvokeAsync);
                next(app);
                StartupService.Attach(app.ApplicationServices, _logger);
                FirstPageWarmUp.Attach(app.ApplicationServices, _logger, _fonts);
            };
        }

        internal async Task InvokeAsync(HttpContext context, Func<Task> nextMw)
        {
            var fontSheet = _fonts.IsAsked(context.Request);
            if (!fontSheet && !IsIndexRequest(context.Request.Path.Value))
            {
                if (JellyfinEnhanced.Instance is { Configuration.DisableScriptInjectionMiddleware: false } plugin) WebFiles.Prepare(context, plugin.WebPath);
                await nextMw().ConfigureAwait(false);
                return;
            }

            // Only GET produces a body we can rewrite. HEAD/OPTIONS/etc. must pass
            // straight through so the host emits correct headers (buffering them would
            // compute a bogus Content-Length against an empty downstream body).
            // For the sheet HEAD is asked as a GET: Jellyfin would answer for its own.
            var head = fontSheet && HttpMethods.IsHead(context.Request.Method);
            if (!head && !HttpMethods.IsGet(context.Request.Method))
            {
                await nextMw().ConfigureAwait(false);
                return;
            }

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || config.DisableScriptInjectionMiddleware)
            {
                await nextMw().ConfigureAwait(false);
                return;
            }

            Change change;
            try
            {
                // The config guard above implies the plugin instance is non-null.
                change = fontSheet
                    ? new Change("fonts", "text/css", context.Request.QueryString.Value == WebFontSheet.Query ? _fonts.Slim : WebFontSheet.SignsOf, WebFontSheet.CacheControl)
                    : PageChange((_fonts.Name is { } name ? WebFontScript.For(name) : string.Empty) + JellyfinEnhanced.Instance!.BuildScriptTag());
            }
            catch (Exception ex)
            {
                // Nothing has been changed yet, so the host serves its own untouched shell.
                _logger.Warning($"[ClientScript] Script injection middleware error (serving original HTML): {ex.Message}");
                await nextMw().ConfigureAwait(false);
                return;
            }

            var path = context.Request.Path.Value + (fontSheet ? context.Request.QueryString.Value : string.Empty);
            var cached = Lookup(path, change.Tag);
            var headers = context.Request.Headers;
            var saved = new SavedHeaders(headers);

            // Normalize the request so the static handler returns the complete plain-text
            // file: no compression (the plugin encodes the rewritten page itself) and no
            // Range/If-Range (a 206 would otherwise pass through un-injected). The client's
            // validators describe the injected page, not the source file, so they never
            // reach the static handler; a warm entry sends the source validators it was
            // built from instead, which turns an unchanged source into a bodyless 304.
            headers.Remove(HeaderNames.AcceptEncoding);
            headers.Remove(HeaderNames.Range);
            headers.Remove(HeaderNames.IfRange);
            headers.Remove(HeaderNames.IfMatch);
            headers.Remove(HeaderNames.IfUnmodifiedSince);
            SetOrRemove(headers, HeaderNames.IfNoneMatch, cached?.SourceETag);
            SetOrRemove(headers, HeaderNames.IfModifiedSince, cached?.SourceLastModified);

            var originalBody = context.Response.Body;
            using var capture = new CaptureStream(originalBody, MaxCaptureBytes);
            context.Response.Body = capture;
            if (head) context.Request.Method = HttpMethods.Get;
            try
            {
                await nextMw().ConfigureAwait(false);
            }
            finally
            {
                if (head) context.Request.Method = HttpMethods.Head;
                // On a downstream failure the partially captured body is discarded (it
                // never reached the real stream) and the exception propagates: the real
                // response hasn't started, so the host's exception handler can still
                // render a clean error page.
                context.Response.Body = originalBody;
                saved.Restore(headers);
            }

            if (capture.PassedThrough)
            {
                // Too large to rewrite: it already streamed through unchanged.
                if (Interlocked.Exchange(ref _loggedOverflow, 1) == 0)
                {
                    _logger.Warning($"[ClientScript] Script injection middleware: {path} is larger than {MaxCaptureBytes} bytes; served it as it is.");
                }

                return;
            }

            if (context.RequestAborted.IsCancellationRequested)
            {
                // The client is gone, and a body cut short by the abort must not be cached.
                return;
            }

            var response = context.Response;
            if (response.StatusCode == StatusCodes.Status304NotModified && cached != null)
            {
                // The source is unchanged since the entry was built.
                await ServeAsync(context, change, cached, saved, originalBody).ConfigureAwait(false);
                return;
            }

            var source = capture.Captured;
            string? text = null;
            if (response.StatusCode == StatusCodes.Status200OK && (response.ContentType?.Contains(change.MediaType, StringComparison.OrdinalIgnoreCase) ?? false))
            {
                try
                {
                    using var reader = new StreamReader(new MemoryStream(source, writable: false), Encoding.UTF8, true, 1024, leaveOpen: false);
                    text = change.Rewrite(await reader.ReadToEndAsync(context.RequestAborted).ConfigureAwait(false));
                }
                catch (Exception ex)
                {
                    // Never break the web app: serve the original response as the host made it.
                    _logger.Warning($"[ClientScript] Script injection middleware error (serving the original of {path}): {ex.Message}");
                }
            }

            if (text == null)
            {
                // Redirects, errors, another kind of file, one that stays as it is: pass straight through unchanged.
                if (!head) await capture.CopyCapturedToAsync(originalBody, context.RequestAborted).ConfigureAwait(false);
                return;
            }

            var bytes = Encoding.UTF8.GetBytes(text);
            var entry = new Entry(
                change.Tag,
                response.Headers.ETag.ToString(),
                response.Headers.LastModified.ToString(),
                response.Headers.CacheControl.ToString(),
                new ServedFile(bytes, IndexLevels, upgradeBrotli: false, _logger));

            // Cache only a complete file that can be revalidated: a source validator to
            // ask the static handler with, the length it announced, and a page's closing body tag.
            var complete = (response.ContentLength is not long announced || announced == source.Length)
                && (fontSheet || text.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase) >= 0);
            if (complete
                && bytes.Length <= MaxCacheableBytes
                && (entry.SourceETag.Length > 0 || entry.SourceLastModified.Length > 0))
            {
                Store(path, entry);
            }

            await ServeAsync(context, change, entry, saved, originalBody).ConfigureAwait(false);
        }

        private Change PageChange(string scriptTag) => new(scriptTag, "text/html", html => Inject(html, scriptTag));

        /// <summary>
        /// The rewrite itself, unchanged by K3a: the tag goes just before the last
        /// &lt;/body&gt; unless the page already loads the plugin's script.
        /// </summary>
        private string Inject(string html, string scriptTag)
        {
            // Idempotency guard keyed on the controller endpoint, so we never
            // double-inject alongside a legacy on-disk tag.
            var alreadyInjected = html.IndexOf("/JellyfinEnhanced/script", StringComparison.OrdinalIgnoreCase) >= 0;
            var bodyClose = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);

            if (!alreadyInjected && bodyClose >= 0)
            {
                html = html.Substring(0, bodyClose) + scriptTag + "\n" + html.Substring(bodyClose);

                if (Interlocked.Exchange(ref _loggedOnce, 1) == 0)
                {
                    _logger.Info("[ClientScript] Injected the client script via request-time middleware (IStartupFilter).");
                }
            }

            return html;
        }

        /// <summary>
        /// Writes the rewritten file in the client's preferred encoding, or a 304/412
        /// when the client's own validators (for the rewritten file) say so.
        /// </summary>
        private static async Task ServeAsync(HttpContext context, Change change, Entry entry, SavedHeaders client, Stream body)
        {
            var response = context.Response;
            var representation = entry.Page.Select(client.AcceptEncoding);

            response.ContentType = change.MediaType + ";charset=utf-8";
            // Says what the content type says. A page's other rules (who it tells its address, who may frame it) are the server owner's.
            response.Headers.XContentTypeOptions = "nosniff";
            response.Headers.ETag = representation.ETag;
            var vary = response.Headers.Vary.ToString();
            if (vary.IndexOf(HeaderNames.AcceptEncoding, StringComparison.OrdinalIgnoreCase) < 0)
            {
                response.Headers.Vary = vary.Length == 0 ? HeaderNames.AcceptEncoding : vary + ", " + HeaderNames.AcceptEncoding;
            }

            var cacheControl = entry.CacheControl.Length > 0 ? entry.CacheControl : change.CacheControl;
            if (cacheControl.Length > 0)
            {
                response.Headers.CacheControl = cacheControl;
            }

            // The source file's timestamp does not describe the injected page (the script
            // tag can change while index.html does not), so only the ETag validates it.
            // Range requests are not supported on the rewritten document.
            response.Headers.Remove(HeaderNames.LastModified);
            response.Headers.Remove(HeaderNames.AcceptRanges);
            response.Headers.Remove(HeaderNames.ContentRange);

            if (client.IfMatch.Count > 0 && !MatchesStrong(client.IfMatch, representation.ETag))
            {
                response.StatusCode = StatusCodes.Status412PreconditionFailed;
                response.Headers.Remove(HeaderNames.ContentEncoding);
                response.ContentLength = 0;
                return;
            }

            if (ServedFile.NotModified(client.IfNoneMatch.ToString(), representation))
            {
                response.StatusCode = StatusCodes.Status304NotModified;
                response.Headers.Remove(HeaderNames.ContentEncoding);
                response.ContentLength = null;
                return;
            }

            response.StatusCode = StatusCodes.Status200OK;
            if (representation.Encoding != null)
            {
                response.Headers.ContentEncoding = representation.Encoding;
            }
            else
            {
                response.Headers.Remove(HeaderNames.ContentEncoding);
            }

            response.ContentLength = representation.Bytes.Length;
            if (!HttpMethods.IsHead(context.Request.Method)) await body.WriteAsync(representation.Bytes.AsMemory(), context.RequestAborted).ConfigureAwait(false);
        }

        /// <summary>If-Match uses the strong comparison (RFC 9110 13.1.1): "*" or the exact strong tag.</summary>
        private static bool MatchesStrong(StringValues ifMatch, string etag)
        {
            foreach (var raw in ifMatch.ToString().Split(','))
            {
                var tag = raw.Trim();
                if (tag == "*" || tag == etag) return true;
            }

            return false;
        }

        private Entry? Lookup(string path, string scriptTag)
        {
            lock (_cacheLock)
            {
                if (_cache.TryGetValue(path, out var entry) && entry.ScriptTag == scriptTag)
                {
                    entry.Used = ++_sequence;
                    return entry;
                }

                return null;
            }
        }

        private void Store(string path, Entry entry)
        {
            lock (_cacheLock)
            {
                if (!_cache.ContainsKey(path) && _cache.Count >= MaxCachedEntries)
                {
                    string? oldest = null;
                    var oldestUse = long.MaxValue;
                    foreach (var (key, value) in _cache)
                    {
                        if (value.Used < oldestUse)
                        {
                            oldest = key;
                            oldestUse = value.Used;
                        }
                    }

                    _cache.Remove(oldest!);
                }

                entry.Used = ++_sequence;
                _cache[path] = entry;
            }
        }

        private static void SetOrRemove(IHeaderDictionary headers, string name, string? value)
        {
            if (string.IsNullOrEmpty(value))
            {
                headers.Remove(name);
            }
            else
            {
                headers[name] = value;
            }
        }

        // Matches the web app shell however it is requested: bare "/web", "/web/"
        // (SPA serve), and explicit "/web/index.html". EndsWith keeps this correct
        // when Jellyfin is hosted under a base-url prefix (e.g. /jellyfin/web/).
        private static bool IsIndexRequest(string? path)
        {
            if (string.IsNullOrEmpty(path))
            {
                return false;
            }

            return path.EndsWith("/web/index.html", StringComparison.OrdinalIgnoreCase)
                || path.EndsWith("/web/", StringComparison.OrdinalIgnoreCase)
                || path.EndsWith("/web", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>The request headers the filter changes, as the client sent them.</summary>
        private sealed class SavedHeaders
        {
            private static readonly string[] Names =
            {
                HeaderNames.AcceptEncoding, HeaderNames.Range, HeaderNames.IfRange, HeaderNames.IfMatch,
                HeaderNames.IfUnmodifiedSince, HeaderNames.IfNoneMatch, HeaderNames.IfModifiedSince,
            };

            private readonly Dictionary<string, StringValues> _values = new(StringComparer.OrdinalIgnoreCase);

            internal SavedHeaders(IHeaderDictionary headers)
            {
                foreach (var name in Names)
                {
                    if (headers.TryGetValue(name, out var value))
                    {
                        _values[name] = value;
                    }
                }
            }

            internal string? AcceptEncoding => Get(HeaderNames.AcceptEncoding).ToString();

            internal StringValues IfMatch => Get(HeaderNames.IfMatch);

            internal StringValues IfNoneMatch => Get(HeaderNames.IfNoneMatch);

            internal void Restore(IHeaderDictionary headers)
            {
                foreach (var name in Names)
                {
                    if (_values.TryGetValue(name, out var value))
                    {
                        headers[name] = value;
                    }
                    else
                    {
                        headers.Remove(name);
                    }
                }
            }

            private StringValues Get(string name) => _values.TryGetValue(name, out var value) ? value : StringValues.Empty;
        }

        /// <summary>
        /// Captures what the downstream pipeline writes, up to a limit. Past the limit it
        /// writes everything captured so far to the real stream and passes the rest
        /// straight through, so memory per request never exceeds the limit. Flushes are
        /// ignored while capturing, so the response does not start before the rewrite.
        /// </summary>
        internal sealed class CaptureStream : Stream
        {
            private readonly Stream _inner;
            private readonly int _limit;
            private MemoryStream? _buffer = new();

            internal CaptureStream(Stream inner, int limit)
            {
                _inner = inner;
                _limit = limit;
            }

            /// <summary>True once the limit was passed and the body went to the real stream.</summary>
            internal bool PassedThrough => _buffer == null;

            internal byte[] Captured => _buffer?.ToArray() ?? Array.Empty<byte>();

            public override bool CanRead => false;

            public override bool CanSeek => false;

            public override bool CanWrite => true;

            public override long Length => throw new NotSupportedException();

            public override long Position
            {
                get => throw new NotSupportedException();
                set => throw new NotSupportedException();
            }

            internal Task CopyCapturedToAsync(Stream destination, CancellationToken cancellationToken)
                => destination.WriteAsync(Captured.AsMemory(), cancellationToken).AsTask();

            public override void Write(byte[] buffer, int offset, int count) => Write(buffer.AsSpan(offset, count));

            public override void Write(ReadOnlySpan<byte> buffer)
            {
                if (_buffer != null && _buffer.Length + buffer.Length <= _limit)
                {
                    _buffer.Write(buffer);
                    return;
                }

                if (_buffer != null)
                {
                    _inner.Write(_buffer.GetBuffer(), 0, (int)_buffer.Length);
                    _buffer = null;
                }

                _inner.Write(buffer);
            }

            public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
                => WriteAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

            public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
            {
                if (_buffer != null && _buffer.Length + buffer.Length <= _limit)
                {
                    _buffer.Write(buffer.Span);
                    return;
                }

                if (_buffer != null)
                {
                    var captured = _buffer;
                    _buffer = null;
                    await _inner.WriteAsync(captured.GetBuffer().AsMemory(0, (int)captured.Length), cancellationToken).ConfigureAwait(false);
                }

                await _inner.WriteAsync(buffer, cancellationToken).ConfigureAwait(false);
            }

            public override void Flush()
            {
                if (_buffer == null) _inner.Flush();
            }

            public override Task FlushAsync(CancellationToken cancellationToken)
                => _buffer == null ? _inner.FlushAsync(cancellationToken) : Task.CompletedTask;

            public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();

            public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

            public override void SetLength(long value) => throw new NotSupportedException();
        }
    }
}
