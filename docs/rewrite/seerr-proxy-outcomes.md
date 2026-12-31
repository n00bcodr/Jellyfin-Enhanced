# Seerr proxy write outcomes

Server side of SEERR-CORE-06 / SRC-R1-004. Jellyfin 12.x only.

`ProxyJellyseerrRequest` in `Features/Seerr/JeSeerrController.cs` forwards the browser's Seerr calls. Its only writes are `POST /api/v1/request` (`jellyseerr/request` and `jellyseerr/request/tv/{tmdbId}/seasons`) and `POST /api/v1/issue` (`jellyseerr/issue`). Seerr has no idempotency key, so a write that may already have been applied must not be repeated, and the browser must be told when the proxy cannot know whether it was applied.

## Contract

A failed write returns the existing failure envelope with one more property:

```json
{ "error": true, "code": "unreachable", "message": "Can't reach Seerr right now. Please try again in a moment.", "requestOutcome": "unknown" }
```

| `requestOutcome` | Meaning | Browser treatment |
| --- | --- | --- |
| `unknown` | The write was handed to the network and Seerr may have applied it. | Uncertain: refresh the title's status, do not report a definite failure or invite a blind retry. |
| `rejected` | Seerr answered with its own JSON 4xx (other than 408): quota, permission, duplicate (409), validation, rate limit, API key (401/403). | Definite failure. |
| `not_sent` | JE refused or failed the write before any byte reached a Seerr URL. | Definite failure; retrying is safe. |

- The property name is lowercase `requestOutcome` under every host serializer (default, PascalCase, CamelCase profile); the value is exactly one of the three strings. The typed contract is `Shared/Seerr/SeerrRequestOutcome.cs`: `SeerrRequestOutcome` (enum, pinned wire names), `SeerrRequestOutcomes.PropertyName`, and `SeerrProxyErrorResponse` (the envelope).
- Successful writes are unchanged: Seerr's JSON body is returned as-is (`ContentResult`, `application/json`) with no envelope.
- A comment on an issue and a change of its status (`jellyseerr/issue/{id}/comment`, `jellyseerr/issue/{id}/status`) read the issue first. When that read fails, its answer goes back with the same status and body and `requestOutcome: "not_sent"`.
- Reads never carry `requestOutcome`. A read that ends with a JSON 5xx carries `"repeated": true`: the proxy has sent it three times, so the page does not send it again (`client/src/core/api/retry.ts`). Every other read envelope is byte-for-byte what it was.
- `code`, `message`, `error`, `httpStatus` and the HTTP status keep their existing values. Non-admins get the sanitized message only; Jellyfin administrators also get the technical message, `url` and `cfRay`, as before.
- A failed write without `requestOutcome` can still occur in exactly one case: the principal carries no Jellyfin user id, which answers an empty `ForbidResult` (403) before any lookup. It is unreachable behind `[Authorize]` and is pre-dispatch. Route validation in `RequestTvSeasons` (`400 invalid_tmdb_id`, `media_type_mismatch`, `media_id_mismatch`) also answers before the proxy and has no outcome; it is pre-dispatch too.

### Which failures get which outcome

| Failure | HTTP / `code` | `requestOutcome` |
| --- | --- | --- |
| Seerr disabled or not configured | 503 / `not_configured` (writes now get this JSON envelope; reads keep the plain-text body) | `not_sent` |
| Every Seerr URL unreachable during the user lookup | 502 / `unreachable` | `not_sent` |
| User blocked from Seerr / not linked | 403 `blocked` / 404 `unlinked` | `not_sent` |
| JE permission gate (`no_request_permission`, `no_issue_permission`) | 403 (no `error` field, as before) | `not_sent` |
| Parental rating block on the request body | 403 / `parental_block` | `not_sent` |
| The number in a report, a comment, a status change or a request action is from another database than the one Seerr has now (below) | 409 / `seerr_changed` | `not_sent` |
| The number came with a mark, and Seerr did not say which database it has | 502 / `unreachable` | `not_sent` |
| The person an administrator requests for (`requestedFor`) is not known in the Seerr the request goes to | 409 / `request_as_unknown` | `not_sent` |
| Seerr did not answer, or refused to say, who that is | 502 / `unreachable` | `not_sent` |
| The server no longer has the folder a request names by its number (`#7`) | 409 / `folder_unknown` | `not_sent` |
| The server, quality profile, folder or tags were chosen in another Seerr than the one that is set up now (`seerr`) | 409 / `folder_unknown` | `not_sent` |
| Seerr did not say which folder that is | 502 / `unreachable` | `not_sent` |
| DNS failure, a host name that leads to an address `ArrUrlGuard` blocks, refused / unroutable TCP connect, or a TCP connect that took over 5 s, on every URL | 502 / `unreachable` | `not_sent` |
| Request could not be built for a URL (malformed configured URL) | 502 / `unreachable` | `not_sent` |
| Seerr JSON 401 / 403 | 401 `Unauthorized` / 403 `Forbidden` | `rejected` |
| Seerr JSON 4xx except 408 (400, 404, 409, 429, ...) | same status / `UpstreamError` | `rejected` |
| Seerr JSON 202 to `POST /api/v1/request` (nothing left to request) | 409 / `nothing_to_request`, Seerr's `message` or "Everything you selected has already been requested." | `rejected` |
| Seerr JSON 408 or 5xx | same status / `UpstreamError` | `unknown` |
| Non-JSON reply of any status (HTML 2xx login page, 204, proxy 403/504 page) | 502 / `HtmlResponse` | `unknown` |
| Redirect | 502 / `UpstreamRedirect` | `unknown` |
| Cloudflare 520-530 | 502 / `Cloudflare5xx` | `unknown` |
| JSON 2xx whose body is empty, truncated or malformed, or that has no numeric `id` (Seerr answers every write with what it made or changed; a proxy's own `{"message": "Login required"}` has none) | 502 / `ParseError` (new code, writes only) | `unknown` |
| Timeout (`HttpClient.Timeout`, 15 s), connection reset or closed after sending, response ended early, body read failure, TLS failure, any other exception after dispatch | 502 / `unreachable` | `unknown` |

A non-JSON 4xx (for example a reverse-proxy or WAF block page) is deliberately `unknown`, not `rejected`: it is not Seerr's validated answer. TLS handshake failures are also `unknown`: they are not distinguished from later transport faults.

A Seerr JSON 4xx other than 401 carries Seerr's own `message` (trimmed, at most 200 characters) as the envelope's `message`, for administrators and everyone else, because it says why (quota used up, no 4K permission, already requested); without one the generic sentence stays. A 401 never forwards Seerr's text (upstream 616ed621).

### Numbers of another database

Seerr counts its requests, issues and titles from one. When it is set up anew, or another Seerr is put at the address, the number a page still shows is something else there. So a change that names something by such a number is only sent to the database the number was read from (`Shared/Seerr/SeerrNumberSource.cs`, on top of `SeerrDatabases`):

- `GET arr/requests` and `GET jellyseerr/issue/{id}` answer with `seerrDatabase`, the database's mark. `GET jellyseerr/movie/{tmdbId}` and `jellyseerr/tv/{tmdbId}` have it in `mediaInfo`, only for a reader who sends the header `X-JE-Seerr` (any value). There is none (or `null`) when Seerr has not said which database it has.
- The page sends the mark back as `X-JE-Seerr` with the change: a report, a comment, a status change, and approve, options, decline and remove. JE then asks Seerr first, unless it did in the last 5 s. Another database is 409 `seerr_changed`. No answer, an error or half an answer is not another database: 502 `unreachable`, and nothing JE knows of Seerr is thrown away. Right before the write it compares once more, without asking.
- A change without a mark (another app) goes by the database JE knew when the change came in. It is refused when the change's own questions find another one, and is sent as before otherwise.
- The page says that Seerr has changed and reads again what it shows. It never repeats the change.
- A new request and an entry on the watchlist name their title by its TMDB number, so they carry no mark.

## Dispatch and failover

- **Reads** are unchanged: up to three attempts per URL on a JSON 5xx (400 ms, 800 ms back-off), then the next configured URL; exceptions fail over; a browser abort answers 499 and does not fail over. Only verified JSON 2xx responses are cached; the parental filter and Spoiler Guard redaction run on the way out.
- **Writes** get one attempt. Once a write has been passed to `HttpClient.SendAsync` for a URL, it ends there whatever happens: a response of any kind, a timeout, or a lost connection returns immediately and is never retried on that URL or sent to another one. Baseline failed a write over to the next URL after a 4xx/5xx, a non-JSON reply or any exception, so a quota refusal or a lost reply produced a second, independent request.
- The only write failover left is when the exception proves nothing was sent: `HttpRequestException` with `HttpRequestError.NameResolutionError` or `ConnectionError` **and** an inner `SocketException` of `ConnectionRefused`, `HostNotFound`, `TryAgain`, `NoData`, `HostUnreachable`, `NetworkUnreachable`, `AddressNotAvailable` or `TimedOut` (`SeerrRequestOutcomes.IsProvablyUnsent`). An inner `RefusedAddressException` proves the same: `Shared/Arr/GuardedConnect.cs` looked the name up and connected to none of its addresses, because `ArrUrlGuard` blocks one. The named client connects through `SeerrHttpHelper.ConnectAsync` (upstream 616ed621): a TCP connect that takes over 5 s ends as such a `ConnectionError` with `TimedOut`, and the handler's 10 s `ConnectTimeout` backstops the TLS handshake and proxy tunnel (that one stays `unknown`). A failure to build the request for a URL also fails over. Everything else is `unknown`.
- Writes are never cancelled by the browser going away (unchanged): the upstream call runs to completion with `CancellationToken.None`. The questions who a request is for (`requestedFor`) and which folder a number stands for come before the write and belong to it.
- `SeerrCsrfHandler` still repeats a write once when Seerr's CSRF middleware answers 403 with a body mentioning `csrf`. That first answer is a complete refusal from Seerr before route handling, so the repeat is not a duplicate write. Its status probe failures are swallowed and do not affect the outcome.

### Request actions

The Requests page's actions (`arr/requests/{id}/options`, `/approve`, `/decline` and `DELETE arr/requests/{id}`) do not go through the proxy but keep its rules (`Features/Downloads/Services/SeerrRequestActions.cs`):

- The read of the request (options, approve with options, remove) tries each configured URL, 15 s each, until Seerr itself answers; a JSON 4xx is its answer. The writes that follow go to the URL that answered.
- A DELETE is done only when Seerr answers 204, or 404 (it was gone already).
- An edit that Seerr answers with 202 (another open request has all the seasons of this one) changed nothing: 409 with Seerr's `message`, `rejected`, and the approval is not sent.
- A write gets one attempt. Approve and decline without options have no read: they move to the next URL only when `IsProvablyUnsent` says nothing was sent. A PUT, POST or DELETE that may have been applied is never repeated.
- The whole action has a time limit: account lookup, read and the start of the first write fit in 45 s, so it ends within 75 s (`SeerrRequestActions.LongestAction`: a last-moment edit and the approval after it). Nothing is written when that time is up, or for a caller who has gone away; once the first write is under way the action runs to its end. The page waits 90 s (`ACTION_TIMEOUT_MS`), or it would report on an action that is still going on.
- The page (`client/src/features/downloads/request-outcome.ts`) reports `unknown`, a lost connection, its own timeout and a 5xx without an outcome as "may have gone through", never as failed, and reads the list again, never sharing a poll that left before the action ended; the options dialog closes. `rejected`, `not_sent` and any other 4xx are failures.
- When the options were saved and the approval after it was refused, the message says so.
- A failure is the envelope above, `requestOutcome` included for a failed write; a failure before the write (the caller's account, the read) is `not_sent`. The status is Seerr's own for a JSON error and 502 for everything else.

### Automatic requests and the user import

- The automatic movie and season requests (`Features/Seerr/Services/AutoRequestSender.cs`) go to one address, like a proxied write: the next one gets the request only when `IsProvablyUnsent`. An unknown outcome is logged as "may have been made", not as failed; the next playback reads the title's status in Seerr before it asks again. The Seerr user id comes from the address that gets the request, so two addresses that lead to different Seerrs never mix up two people.
- The import of all users (`JellyseerrUserImportHelper.BulkImportAsync`) also moves on when Seerr itself answered with an error: a JSON 4xx other than 408, or its own 500 or 503. That run has ended, and an import skips the users Seerr already has. After anything else it stops and answers 502 ("may still be running").

## Cache

A successful `POST /api/v1/request` evicts the title's cached `/movie/{id}` and `/tv/{id}` entries for every user (unchanged). An `unknown` request outcome now evicts them too, so the browser's follow-up status read reaches Seerr rather than a cached pre-write answer. A `rejected` or `not_sent` outcome leaves the cache alone.

## Tests

- `tests/backend/Features/Seerr/ApiSeerrProxyOutcomeTests.cs` drives the real `JellyseerrRequest` / `ReportJellyseerrIssue` / `GetMovie` / `GetTvShow` routes with two configured Seerr URLs through the production client shape (`SeerrCsrfHandler` over the primary handler). Synthetic-transport cases cover every row of the table above, admin/non-admin message privacy, cache eviction, read retry/failover and browser cancellation. Real-socket cases use a loopback HTTP/1.1 server and the production primary handler (`SocketsHttpHandler` with `SeerrHttpHelper.ConnectAsync`, no redirects, no cookies): an accepted write whose connection is dropped or whose body is cut short is `unknown` with exactly one POST across both URLs; the same on a reused pooled keep-alive connection is still sent once; a refused port fails over and the second URL receives the only POST; refusal on every URL is `not_sent`. These tests only read the serialized envelope, so they also compile against the baseline controller.
- `tests/backend/Shared/SeerrRequestOutcomeContractTests.cs` pins the wire values and property names under Jellyfin's default, PascalCase and CamelCase serializer options, checks read envelopes are identical to the old anonymous shapes, and tables the classification rules.

## Not covered

- No live Seerr, reverse proxy or Jellyfin host was exercised. Behaviour of real proxies (nginx, Traefik, Cloudflare) answering mid-write is inferred from their status codes.
- Platform resend: the test shows .NET 10's handler did not resend the POST after a silent close on a reused connection in this case; it does not prove no runtime version or HTTP/2 path ever does.
- Two Seerr writes outside this proxy keep their own rule: the just-in-time import of one user (`TryAutoImportJellyseerrUser`, still fails over after an error or an exception; importing the same Jellyfin id is not a new request) and the recently-added scan trigger, which goes to every address.
- The browser consumer of `requestOutcome` is owned separately and is not part of this change.
