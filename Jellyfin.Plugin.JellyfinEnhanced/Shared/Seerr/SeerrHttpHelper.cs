using System;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    public enum SeerrErrorCode
    {
        Ok = 0,
        Unreachable,
        Unauthorized,
        Forbidden,
        UserUnlinked,
        UserBlocked,
        HtmlResponse,
        UpstreamRedirect,
        Cloudflare5xx,
        UpstreamError,
        ParseError,
        Timeout,
        UrlNotAllowed,
        ConfigInvalid,

        /// <summary>Another database answers than the one a number was read from (<see cref="SeerrNumberSource"/>).</summary>
        DatabaseChanged,
    }

    // Message holds the technical text (URL, cf-ray, status) for admins/logs.
    // UserMessage is plain English for non-admin callers — never leaks the URL.
    public partial class SeerrError
    {
        public SeerrErrorCode Code { get; set; }
        public int HttpStatus { get; set; }
        public string Message { get; set; } = string.Empty;
        public string UserMessage { get; set; } = string.Empty;
        public string? CfRay { get; set; }
        public string? Url { get; set; }

        /// <summary>Seerr's own explanation from a 4xx JSON body, when it gave one.</summary>
        public string? SeerrMessage { get; set; }

        /// <summary>The text for callers who are not administrators: <see cref="UserMessage"/> without addresses, or the sentence for this kind of error.</summary>
        internal string PublicMessage => !string.IsNullOrEmpty(UserMessage) ? SanitizeMessage(UserMessage) : DefaultUserMessage(Code);

        /// <summary>A write that Seerr answered with success, but with a body that is not whole JSON: it may have been applied.</summary>
        internal static SeerrError UnusableWriteAnswer(int status, string requestUri) => new()
        {
            Code = SeerrErrorCode.ParseError,
            HttpStatus = status,
            Url = requestUri,
            Message = $"Seerr answered {status} from {SeerrHttpHelper.WithoutQuery(requestUri)} with a body that does not say so; the write may have been applied.",
            UserMessage = "Got an unexpected response from Seerr. Please try again in a moment.",
        };

        /// <summary>
        /// A change that Seerr answered with 202: it found nothing left to do and changed nothing (an edit of a series request whose
        /// seasons are all in another open request).
        /// </summary>
        internal static SeerrError NothingChanged(string json, string requestUri)
        {
            var reason = SeerrHttpHelper.ExtractSeerrMessage(json);
            return new()
            {
                Code = SeerrErrorCode.UpstreamError,
                HttpStatus = 409,
                Url = requestUri,
                Message = $"Seerr changed nothing at {SeerrHttpHelper.WithoutQuery(requestUri)}." + (reason != null ? $" Seerr said: {reason}" : string.Empty),
                SeerrMessage = reason,
                UserMessage = reason ?? "Seerr left the request as it was.",
            };
        }

        /// <summary>A read that Seerr answered with success, but with a body that is not whole JSON, or not what was asked for.</summary>
        internal static SeerrError UnusableReadAnswer(int status, string requestUri) => new()
        {
            Code = SeerrErrorCode.ParseError,
            HttpStatus = status,
            Url = requestUri,
            Message = $"Seerr answered {status} from {SeerrHttpHelper.WithoutQuery(requestUri)} with a body that is empty, cut short, not JSON or something else than was asked for.",
            UserMessage = "Got an unexpected response from Seerr. Please try again in a moment.",
        };

        public object ToResponseShape() => new
        {
            error = true,
            code = Code.ToString(),
            httpStatus = HttpStatus,
            message = PublicMessage,
        };

        public object ToAdminResponseShape() => new
        {
            error = true,
            code = Code.ToString(),
            httpStatus = HttpStatus,
            message = SeerrMessage ?? Message,
            cfRay = CfRay,
            url = Url,
        };

        /// <summary>
        /// The typed proxy envelope: the same fields as <see cref="ToAdminResponseShape"/> for
        /// administrators and <see cref="ToResponseShape"/> for everyone else, plus the write outcome.
        /// </summary>
        /// <param name="admin">Whether the caller is a Jellyfin administrator (may see the URL and cf-ray).</param>
        /// <param name="outcome">The write outcome, or null for a read.</param>
        /// <returns>The envelope.</returns>
        public SeerrProxyErrorResponse ToProxyErrorResponse(bool admin, SeerrRequestOutcome? outcome) => admin
            ? new SeerrProxyErrorResponse
            {
                Error = true,
                Code = Code.ToString(),
                HttpStatus = HttpStatus,
                Message = SeerrMessage ?? Message,
                CfRay = CfRay,
                Url = Url,
                RequestOutcome = outcome,
            }
            : new SeerrProxyErrorResponse
            {
                Error = true,
                Code = Code.ToString(),
                HttpStatus = HttpStatus,
                Message = PublicMessage,
                RequestOutcome = outcome,
            };

        private static string DefaultUserMessage(SeerrErrorCode code) => code switch
        {
            SeerrErrorCode.Unreachable       => "Can't reach Seerr right now. Please try again in a moment.",
            SeerrErrorCode.Unauthorized      => "Seerr couldn't sign in. Ask your administrator to check the Seerr settings.",
            SeerrErrorCode.Forbidden         => "Seerr declined the request. Ask your administrator to check your account permissions.",
            SeerrErrorCode.UserUnlinked      => "Your Seerr account isn't linked yet. Sign in to Seerr once to enable requests.",
            SeerrErrorCode.UserBlocked       => "Your administrator has disabled Seerr for your account.",
            SeerrErrorCode.HtmlResponse      => "Seerr is unreachable. Ask your administrator to check the connection.",
            SeerrErrorCode.UpstreamRedirect  => "Seerr is unreachable. Ask your administrator to check the connection.",
            SeerrErrorCode.Cloudflare5xx     => "Seerr is having connection issues. Please try again in a moment.",
            SeerrErrorCode.UpstreamError     => "Seerr returned an error. Please try again in a moment.",
            SeerrErrorCode.ParseError        => "Got an unexpected response from Seerr. Please try again in a moment.",
            SeerrErrorCode.Timeout           => "Seerr took too long to respond. Please try again in a moment.",
            SeerrErrorCode.UrlNotAllowed     => "Seerr is not configured correctly. Ask your administrator to check the Seerr URL.",
            SeerrErrorCode.ConfigInvalid     => "Seerr is not configured. Ask your administrator to set it up.",
            _                                => "Seerr is unavailable right now.",
        };

        /// <summary>
        /// The message with "&lt;seerr-url&gt;" for each address of a service in it: one with http://, an IP address, and a
        /// computer's name with its port. A name alone stays, because it looks like any other word.
        /// </summary>
        public static string SanitizeMessage(string message)
            => string.IsNullOrEmpty(message) ? message : ServiceAddress().Replace(message, "<seerr-url>");

        // Numbers people read are none of these: 12:30, S01:E02, Dune:2021, tmdb:12345, status:404, version 10.11.0.0.
        [GeneratedRegex(
            """
            (?: https?:(?:\\?/){2} (?:\[[^\]\s]+\]|[^\s)\]"'<>/]) [^\s)\]"'<>]*    # with http://, also as "http:\/\/" in JSON
              | (?<![\w.:-])
                (?: \[[0-9a-f:.]*::?[0-9a-f:.]+(?:%\w+)?\]:[0-9]{1,5}                # [fd00::7]:5055
                  | (?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?::[0-9a-f][0-9a-f:.]*(?<=[0-9a-f])(?:%\w+)?    # fd00::7, ::ffff:192.0.2.7
                  | (?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?::[0-9]{1,5})?
                  | (?<!version\s)(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?::[0-9]{1,5})?       # 192.0.2.7:5055
                  | (?:(?:[a-z0-9_-]+\.)+[a-z][a-z0-9-]*|localhost):[0-9]{1,5}         # seerr.home.lan:80
                  | (?!(?:[a-z]*id|(?:tm|tv|im|ani)db):)[a-z][a-z0-9_-]+:(?!(?:19|20)[0-9]{2}\b)[0-9]{4,5}    # seerr:5055
                )
                (?![\w-]|[.:][0-9])
                (?:[/?][^\s)\]"'<>]*)?
            )
            (?<![.,;:!?])
            """,
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.IgnorePatternWhitespace)]
        private static partial Regex ServiceAddress();
    }

    public static class SeerrHttpHelper
    {
        public static string UserAgent { get; set; } = "JellyfinEnhanced/unknown";

        // Named client registered with AllowAutoRedirect=false so a 302 to a
        // login URL is detected (UpstreamRedirect) instead of being followed
        // and producing a 200 + login-page HTML body.
        public const string NamedClient = "JellyfinEnhancedSeerr";

        /// <summary>
        /// Opens the TCP connection for the named client. Running out of time is reported as a connection
        /// error whose inner <see cref="SocketException"/> says <see cref="SocketError.TimedOut"/>, a socket
        /// failure keeps its own <see cref="SocketException"/>, and an address the guard blocks is a
        /// <see cref="Arr.RefusedAddressException"/>, so <see cref="SeerrRequestOutcomes.IsProvablyUnsent"/>
        /// lets a write move on to the next Seerr URL: nothing was sent. A cancelled
        /// <paramref name="cancellationToken"/> stays a cancellation.
        /// </summary>
        /// <param name="endPoint">The host and port to connect to.</param>
        /// <param name="timeout">How long the TCP connect may take.</param>
        /// <param name="cancellationToken">The request's cancellation.</param>
        /// <returns>The connected stream, which owns the socket.</returns>
        public static async ValueTask<Stream> ConnectAsync(System.Net.DnsEndPoint endPoint, TimeSpan timeout, CancellationToken cancellationToken)
        {
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            linked.CancelAfter(timeout);
            try
            {
                return await Arr.GuardedConnect.ConnectAsync(endPoint, linked.Token).ConfigureAwait(false);
            }
            // A cancelled connect ends as an OperationCanceledException or, on Linux, as a SocketException
            // (OperationAborted): which token fired says whether time ran out or the caller gave up.
            catch (Exception ex) when (ex is OperationCanceledException or SocketException
                && linked.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
            {
                throw new HttpRequestException(HttpRequestError.ConnectionError, "The connection could not be established in time.",
                    new SocketException((int)SocketError.TimedOut));
            }
            catch (Exception ex) when (ex is OperationCanceledException or SocketException && cancellationToken.IsCancellationRequested)
            {
                throw new OperationCanceledException(ex.Message, ex, cancellationToken);
            }
            catch (SocketException ex)
            {
                var error = ex.SocketErrorCode is SocketError.HostNotFound or SocketError.TryAgain or SocketError.NoData
                    ? HttpRequestError.NameResolutionError
                    : HttpRequestError.ConnectionError;
                throw new HttpRequestException(error, ex.Message, ex);
            }
        }

        public static HttpClient CreateClient(IHttpClientFactory factory)
        {
            // Never the default client: it follows redirects and connects to addresses the guard blocks.
            var client = factory.CreateClient(NamedClient);

            // The client buffers an answer before ReadResponseAsync counts it.
            client.MaxResponseContentBufferSize = MaxBufferedBytes;
            return client;
        }

        private const int MaxBodyBytes = 8 * 1024 * 1024;

        /// <summary>How much of an answer is kept in memory before it is given up.</summary>
        internal const int MaxBufferedBytes = 4 * MaxBodyBytes;

        public static HttpRequestMessage BuildRequest(
            HttpMethod method,
            string url,
            string apiKey,
            string? apiUserId = null,
            string? bodyJson = null)
        {
            var req = new HttpRequestMessage(method, url);
            req.Headers.UserAgent.ParseAdd(UserAgent);
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            req.Headers.Add("X-Api-Key", apiKey);
            if (!string.IsNullOrEmpty(apiUserId))
            {
                req.Headers.Add("X-Api-User", apiUserId);
            }
            if (bodyJson != null)
            {
                req.Content = new StringContent(bodyJson, Encoding.UTF8, "application/json");
            }
            else if (method != HttpMethod.Get && method != HttpMethod.Head)
            {
                // .NET sends a request without content again, up to three times, when a reused connection closes before the
                // answer, although Seerr may have done it by then. One whose content went out, even an empty one, is sent once.
                req.Content = new ByteArrayContent([]);
            }
            return req;
        }

        public static bool IsJsonContentType(HttpResponseMessage response)
        {
            var ct = response.Content.Headers.ContentType?.MediaType;
            if (string.IsNullOrEmpty(ct)) return false;
            return ct.Equals("application/json", StringComparison.OrdinalIgnoreCase)
                || (ct.StartsWith("application/", StringComparison.OrdinalIgnoreCase) && ct.EndsWith("+json", StringComparison.OrdinalIgnoreCase));
        }

        /// <summary>
        /// Whether Seerr's answer to a DELETE says that the thing is gone, now (204, without a body) or already before (404). A
        /// proxy's login page and its own message ("Login required") have status 200.
        /// </summary>
        internal static bool IsDeleted(HttpResponseMessage response)
            => response.StatusCode == System.Net.HttpStatusCode.NoContent
                || (response.StatusCode == System.Net.HttpStatusCode.NotFound && (response.Content.Headers.ContentType == null || IsJsonContentType(response)));

        /// <summary>An address as the log may have it: what follows the question mark can be the words somebody searched for.</summary>
        internal static string WithoutQuery(string address) => address.Split('?', 2)[0];

        public static async Task<(string? Json, SeerrError? Error)> ReadResponseAsync(HttpResponseMessage response, string url, CancellationToken ct = default)
        {
            string? cfRay = null;
            if (response.Headers.TryGetValues("cf-ray", out var rays))
            {
                foreach (var r in rays) { cfRay = r; break; }
            }

            int status = (int)response.StatusCode;
            if (status >= 520 && status <= 530)
            {
                return (null, new SeerrError
                {
                    Code = SeerrErrorCode.Cloudflare5xx,
                    HttpStatus = status,
                    CfRay = cfRay,
                    Url = url,
                    Message = $"Cloudflare returned {status} for {WithoutQuery(url)}. Check Cloudflare logs (cf-ray={cfRay ?? "n/a"}).",
                    UserMessage = "Seerr is having connection issues. Please try again in a moment."
                });
            }

            if (status >= 300 && status < 400 && response.Headers.Location != null)
            {
                return (null, new SeerrError
                {
                    Code = SeerrErrorCode.UpstreamRedirect,
                    HttpStatus = status,
                    CfRay = cfRay,
                    Url = url,
                    Message = $"Got redirect to {WithoutQuery(response.Headers.Location.ToString())} — likely a reverse-proxy auth challenge. Configure your proxy to bypass auth for the Jellyfin server's IP.",
                    UserMessage = "Seerr is unreachable. Ask your administrator to check the connection."
                });
            }

            string body;
            var tooLarge = false;
            using (var stream = await response.Content.ReadAsStreamAsync(ct).ConfigureAwait(false))
            using (var reader = new StreamReader(stream, Encoding.UTF8))
            {
                var buffer = new char[8192];
                var sb = new StringBuilder(8192);
                int read;
                while ((read = await reader.ReadAsync(buffer.AsMemory(), ct).ConfigureAwait(false)) > 0)
                {
                    if (sb.Length + read > MaxBodyBytes) { tooLarge = true; break; }
                    sb.Append(buffer, 0, read);
                }
                body = sb.ToString();
            }

            // HTML when JSON expected = reverse-proxy auth challenge intercepting
            // the request. Reject before attempting to parse.
            if (!IsJsonContentType(response))
            {
                return (null, new SeerrError
                {
                    Code = SeerrErrorCode.HtmlResponse,
                    HttpStatus = status,
                    CfRay = cfRay,
                    Url = url,
                    Message = $"Seerr returned non-JSON response (Content-Type: {response.Content.Headers.ContentType?.MediaType ?? "n/a"}). This usually means Cloudflare, Pangolin, or another reverse-proxy intercepted the request. Configure your proxy to bypass auth challenges for the Jellyfin server's IP.",
                    UserMessage = "Seerr is unreachable. Ask your administrator to check the connection."
                });
            }

            if (response.IsSuccessStatusCode && tooLarge)
            {
                // Status 0, as for any other answer that cannot be used: a caller must not report Seerr's 200.
                return (null, new SeerrError
                {
                    Code = SeerrErrorCode.ParseError,
                    HttpStatus = 0,
                    CfRay = cfRay,
                    Url = url,
                    Message = $"Seerr's answer from {WithoutQuery(url)} is too large (over {MaxBodyBytes / (1024 * 1024)} MB).",
                    UserMessage = "Seerr's answer is too large to show."
                });
            }

            if (response.IsSuccessStatusCode)
            {
                return (body, null);
            }

            if (status == 401)
            {
                return (null, new SeerrError
                {
                    Code = SeerrErrorCode.Unauthorized,
                    HttpStatus = 401,
                    CfRay = cfRay,
                    Url = url,
                    Message = "Seerr rejected the API key. Check the key has not been rotated and matches the Seerr install.",
                    UserMessage = "Seerr couldn't sign in. Ask your administrator to check the Seerr settings."
                });
            }
            // Seerr's own {"message"} on a 4xx says why (quota used up, missing 4K permission,
            // already requested, blocklisted), so keep it for the person who made the request. On a 5xx it
            // is an internal error text, and on a 400 Seerr's check of the request JE sent ("request/body/seasons must be
            // array"): only administrators and the log get those.
            var reason = ExtractSeerrMessage(body);
            var seerrMessage = status >= 400 && status < 500 ? reason : null;
            if (status == 403)
            {
                return (null, new SeerrError
                {
                    Code = SeerrErrorCode.Forbidden,
                    HttpStatus = 403,
                    CfRay = cfRay,
                    Url = url,
                    Message = "Seerr returned 403. Common causes: API key rotated, user lacks permission, or CSRF protection enabled in Seerr."
                        + (seerrMessage != null ? $" Seerr said: {seerrMessage}" : string.Empty),
                    SeerrMessage = seerrMessage,
                    UserMessage = seerrMessage ?? "Seerr declined the request. Ask your administrator to check your account permissions."
                });
            }

            return (null, new SeerrError
            {
                Code = SeerrErrorCode.UpstreamError,
                HttpStatus = status,
                CfRay = cfRay,
                Url = url,
                Message = $"Seerr returned {status} from {WithoutQuery(url)}." + (reason != null ? $" Seerr said: {reason}" : string.Empty),
                SeerrMessage = seerrMessage,
                UserMessage = (status == 400 ? null : seerrMessage) ?? "Seerr returned an error. Please try again in a moment."
            });
        }

        /// <summary>
        /// As <see cref="ReadResponseAsync"/>, for one of Seerr's documents, known by a field it <paramref name="always"/> has. A
        /// proxy's own message ("Login required") comes as JSON and with status 200 too, and is an answer nobody can use.
        /// </summary>
        internal static async Task<(string? Json, SeerrError? Error)> ReadDocumentAsync(HttpResponseMessage response, string url, string always, CancellationToken ct = default)
        {
            var (json, error) = await ReadResponseAsync(response, url, ct).ConfigureAwait(false);
            return error != null || Has(json, always) ? (json, error) : (null, SeerrError.UnusableReadAnswer((int)response.StatusCode, url));
        }

        private static bool Has(string? json, string name)
        {
            try
            {
                using var document = JsonDocument.Parse(json ?? "null");
                return document.RootElement.ValueKind == JsonValueKind.Object && document.RootElement.TryGetProperty(name, out _);
            }
            catch (JsonException)
            {
                return false; // cut short
            }
        }

        /// <summary>
        /// Reads the <c>message</c> string Seerr puts in its JSON error bodies.
        /// Returns null when the body has none, and caps the length so a long page cannot reach the browser.
        /// </summary>
        /// <param name="body">Raw response body.</param>
        /// <returns>The trimmed message, or null.</returns>
        public static string? ExtractSeerrMessage(string? body)
        {
            if (string.IsNullOrWhiteSpace(body)) return null;
            try
            {
                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.ValueKind != JsonValueKind.Object
                    || !doc.RootElement.TryGetProperty("message", out var el)
                    || el.ValueKind != JsonValueKind.String) return null;
                var text = el.GetString()?.Trim();
                if (string.IsNullOrEmpty(text)) return null;
                return text.Length > 200 ? text[..200] : text;
            }
            catch (JsonException)
            {
                return null;
            }
        }
    }
}
