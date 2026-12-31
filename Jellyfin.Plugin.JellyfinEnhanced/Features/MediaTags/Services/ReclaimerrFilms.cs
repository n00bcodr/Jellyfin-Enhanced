using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// A film whose files somebody wants: by Reclaimerr's number, or by its TMDB id where Reclaimerr names no number (what it removed).
    /// What was read before <see cref="After"/> does not count.
    /// </summary>
    internal readonly record struct FilmAsked(int? Film, long? Tmdb = null, DateTimeOffset? After = null);

    /// <summary>
    /// Which files Reclaimerr has of a film (<c>GET /api/v1/movies</c>, scope <c>media:read</c>), each with its number and its item in
    /// Jellyfin, for <see cref="LeavingFilms"/>. A film that cannot be read is not known, which is no failure of whoever asks.
    /// </summary>
    internal sealed class ReclaimerrFilms
    {
        /// <summary>How long an answer is used before the film is read again.</summary>
        private static readonly TimeSpan KeepFor = TimeSpan.FromMinutes(10);

        /// <summary>Up to this many films are asked for one by one; the list of all films gives 200 in a request.</summary>
        private const int OneByOne = 40;
        private const int MaxPages = 100;

        private readonly IHttpClientFactory _http;
        private readonly Logger _logger;
        // By the source's signature (its address and key) and the film's number. No files: what was known no longer counts.
        private readonly BoundedMap<(string Source, int Film), (DateTimeOffset At, List<FilmFile>? Files)> _known = new(50_000);
        // Which number a TMDB id has. None: Reclaimerr does not have the film any more.
        private readonly BoundedMap<(string Source, long Tmdb), (DateTimeOffset At, int? Film)> _numbers = new(50_000);
        // What the reading that is under way takes next.
        private readonly BoundedMap<(string Source, int? Film, long? Tmdb), Wish> _wanted = new(50_000);
        private long _version;
        private Task _reading = Task.CompletedTask;
        private bool _busy;
        private volatile string? _said;

        private sealed record Wish(PluginConfiguration Config, DateTimeOffset Now, DateTimeOffset? After, TimeSpan Timeout);

        /// <summary>How long a page waits for the files of films (tests change it).</summary>
        internal TimeSpan Patience { get; set; } = TimeSpan.FromSeconds(2);

        public ReclaimerrFilms(IHttpClientFactory http, Logger logger)
        {
            _http = http;
            _logger = logger;
        }

        /// <summary>Another number after every change of what is known of the files of films.</summary>
        internal long Version => Interlocked.Read(ref _version);

        /// <summary>Takes over what was read before Jellyfin started again.</summary>
        public void Restore(string source, DateTimeOffset at, IReadOnlyDictionary<int, List<FilmFile>> files)
        {
            foreach (var (film, list) in files) _known.TryAdd((source, film), (at, list));
        }

        /// <summary>A film was, or may have been, changed: what was known of its files no longer counts, and neither does an answer that is still on its way.</summary>
        public void Forget(PluginConfiguration config, int film, DateTimeOffset now)
        {
            _known[(LeavingSoonService.Signature(config), film)] = (now, null);
            Interlocked.Increment(ref _version);
        }

        /// <summary>A film's number and files as last read, without asking Reclaimerr, and whether that was a moment ago. Null: not known.</summary>
        public (int? Film, IReadOnlyList<FilmFile>? Files, bool Current) Last(PluginConfiguration config, FilmAsked asked, DateTimeOffset now)
        {
            var source = LeavingSoonService.Signature(config);
            var film = asked.Film;
            if (film == null)
            {
                if (asked.Tmdb is not { } tmdb || !_numbers.TryGetValue((source, tmdb), out var number) || number.At <= asked.After) return (null, null, false);
                if (number.Film == null) return (null, [], now - number.At < KeepFor);
                film = number.Film;
            }

            return _known.TryGetValue((source, film.Value), out var known) && known.Files != null && !(known.At <= asked.After) ? (film, known.Files, now - known.At < KeepFor) : (film, null, false);
        }

        /// <summary>
        /// Has those of <paramref name="films"/> read that were not read a moment ago; <see cref="Last"/> then has them. What could not be
        /// read stays as it was, except when the key may not read films at all. With many films this takes a while, so it goes on by
        /// itself, once for everybody who asks. Whoever has somebody waiting uses <see cref="WaitAsync"/>.
        /// </summary>
        /// <returns>Ends when they were read, or could not be.</returns>
        public Task ReadAsync(PluginConfiguration config, IEnumerable<FilmAsked> films, DateTimeOffset now, TimeSpan timeout)
        {
            var source = LeavingSoonService.Signature(config);
            lock (_wanted)
            {
                var missing = films.Where(f => (f.Film != null || f.Tmdb != null) && !Last(config, f, now).Current).ToList();
                if (missing.Count == 0) return Task.CompletedTask;
                foreach (var film in missing) _wanted[(source, film.Film, film.Film == null ? film.Tmdb : null)] = new Wish(config, now, film.After, timeout);
                if (!_busy)
                {
                    _busy = true;
                    _reading = Task.Run(ReadWantedAsync);
                }

                return _reading;
            }
        }

        /// <summary>As <see cref="ReadAsync"/>, for somebody who waits: after <see cref="Patience"/> they go on with what is known, and it is read on.</summary>
        public async Task WaitAsync(PluginConfiguration config, IEnumerable<FilmAsked> films, DateTimeOffset now, TimeSpan timeout, CancellationToken token)
        {
            try { await ReadAsync(config, films, now, timeout).WaitAsync(Patience, token).ConfigureAwait(false); }
            catch (TimeoutException) { }
        }

        private async Task ReadWantedAsync()
        {
            while (true)
            {
                List<IGrouping<string, (FilmAsked Film, Wish Wish)>> turn;
                lock (_wanted)
                {
                    // (One that was asked for again while it was read is there by now.)
                    turn = _wanted.ToList().Select(w => (w.Key.Source, Film: new FilmAsked(w.Key.Film, w.Key.Tmdb, w.Value.After), Wish: w.Value))
                        .Where(w => !Last(w.Wish.Config, w.Film, w.Wish.Now).Current).GroupBy(w => w.Source, w => (w.Film, w.Wish)).ToList();
                    _wanted.Clear();
                    _busy = turn.Count > 0;
                    if (!_busy) return;
                }

                foreach (var films in turn) await ReadNowAsync(films.Key, films.ToDictionary(f => f.Film with { After = null }, f => f.Wish)).ConfigureAwait(false);
            }
        }

        private async Task ReadNowAsync(string source, Dictionary<FilmAsked, Wish> missing)
        {
            var (config, _, _, timeout) = missing.Values.First();
            // Another Reclaimerr was set since.
            if (LeavingSoonService.Signature(config) != source) return;
            void Know(int film, DateTimeOffset at, List<FilmFile> files)
            {
                if (!_known.TryGetValue((source, film), out var newer) || newer.At <= at) _known[(source, film)] = (at, files);
                Interlocked.Increment(ref _version);
            }

            void Found((int Film, long? Tmdb, List<FilmFile> Files) read, DateTimeOffset at)
            {
                Know(read.Film, at, read.Files);
                if (read.Tmdb is { } tmdb) _numbers[(source, tmdb)] = (at, read.Film);
            }

            // It does not have the film, so no file of it either.
            void None(FilmAsked film, DateTimeOffset at)
            {
                if (film.Film is { } number) Know(number, at, []);
                else _numbers[(source, film.Tmdb!.Value)] = (at, null);
            }

            Exception? failed = null;
            try
            {
                var oneByOne = missing.Count <= OneByOne;
                if (!oneByOne)
                {
                    var rows = new List<JsonElement>();
                    var all = false;
                    try { all = (await ReclaimerrApi.ListPagesAsync(_http, config, "/api/v1/movies", MaxPages, timeout, null, CancellationToken.None, rows).ConfigureAwait(false)).Complete; }
                    // The films on the pages before it were read, and some of the others are asked for by themselves: it can be the same page that fails each time.
                    catch (Exception ex) when (!Refused(ex)) { (failed, oneByOne) = (ex, true); }
                    foreach (var row in rows)
                    {
                        if (Parse(row) is not { } read) continue;
                        var asked = missing.Remove(new FilmAsked(read.Film), out var wish);
                        if (read.Tmdb is { } tmdb && missing.Remove(new FilmAsked(null, tmdb), out var other)) (asked, wish) = (true, other);
                        if (asked) Found(read, wish!.Now);
                    }

                    if (all) foreach (var (film, wish) in missing) None(film, wish.Now);
                }

                if (oneByOne)
                {
                    foreach (var (film, wish) in missing.Take(OneByOne))
                    {
                        try
                        {
                            var path = film.Film is { } number ? "/api/v1/movies/" + number.ToString(CultureInfo.InvariantCulture) : "/api/v1/movies?tmdb_id=" + film.Tmdb!.Value.ToString(CultureInfo.InvariantCulture) + "&per_page=5";
                            using var answer = await ReclaimerrApi.TokenAsync(_http, config, HttpMethod.Get, path, null, timeout, null, CancellationToken.None).ConfigureAwait(false);
                            var rows = film.Film != null ? [answer.RootElement]
                                : answer.RootElement.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array ? items.EnumerateArray().ToList() : throw new NotToolAnswerException(config);
                            if (rows.Count == 0) { None(film, wish.Now); continue; }
                            if (rows.Count > 1 || Parse(rows[0]) is not { } read || (film.Film ?? read.Film) != read.Film || (film.Tmdb ?? read.Tmdb) != read.Tmdb) throw new NotToolAnswerException(config);
                            Found(read, wish.Now);
                        }
                        catch (MaintainerrHttp.MaintainerrException ex) when (ex.Status == (int)HttpStatusCode.NotFound && film.Film != null)
                        {
                            None(film, wish.Now);
                        }
                        // It is there, and has trouble with this one film: the others have their turn.
                        catch (Exception ex) when (ex is NotToolAnswerException or MaintainerrHttp.MaintainerrException { Status: 400 or 404 or 422 or 500 })
                        {
                            failed = ex;
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                failed = ex;
                if (Refused(ex))
                {
                    _known.RemoveWhere((key, _) => key.Source == source);
                    _numbers.RemoveWhere((key, _) => key.Source == source);
                    Interlocked.Increment(ref _version);
                }
            }

            var why = failed == null ? null : MaintainerrHttp.Describe(failed);
            if (_said == why) return;
            _said = why;
            if (why != null) _logger.Warning($"[LeavingSoon] Reclaimerr's films could not all be read ({why}): the Leaving soon page does not say of every film when only one version goes.");
        }

        /// <summary>Whether the key may not read films (any more).</summary>
        private static bool Refused(Exception ex) => ex is MaintainerrHttp.MaintainerrException { Status: (int)HttpStatusCode.Forbidden or (int)HttpStatusCode.Unauthorized };

        /// <summary>A film with its files, or null when the answer is no such thing.</summary>
        private static (int Film, long? Tmdb, List<FilmFile> Files)? Parse(JsonElement film)
        {
            if (film.ValueKind != JsonValueKind.Object || RemovalToolJson.Int(film, "id") is not { } id || !film.TryGetProperty("versions", out var versions) || versions.ValueKind != JsonValueKind.Array) return null;
            var files = new List<FilmFile>();
            foreach (var version in versions.EnumerateArray())
            {
                if (RemovalToolJson.Int(version, "id") is not { } number) return null;
                // Another media server has ids of its own.
                var item = version.TryGetProperty("service_media_id", out var media) && media.ValueKind == JsonValueKind.String && Guid.TryParse(media.GetString(), out var found) ? found : Guid.Empty;
                files.Add(new FilmFile(number, item));
            }

            return (id, RemovalToolJson.Int(film, "tmdb_id"), files);
        }
    }
}
