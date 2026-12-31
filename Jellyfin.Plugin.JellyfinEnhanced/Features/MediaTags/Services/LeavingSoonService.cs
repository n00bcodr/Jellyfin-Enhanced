using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using Microsoft.Extensions.DependencyInjection;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using static Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.LeavingSoonSources;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Leaving soon facts (Status group): which library items Maintainerr will delete and
    /// when, from its REST API (<c>GET /api/collections</c>, then every member of each active
    /// collection page by page, <c>addDate + deleteAfterDays</c> per item), and which items
    /// are in the administrator's leaving collections (existing
    /// Jellyfin collections by name, no date). A collection fact keeps which collections
    /// produced it (<see cref="TagLeaving.Collections"/>) and is only served to a user who
    /// can access one of them (<see cref="Visible"/>), as collection-matched custom badges
    /// are; Maintainerr's facts carry no collection and are served to anyone who can see
    /// the item. Only the refresh (the scheduled task, a
    /// configuration change or the admin page's Refresh) does any work; card and poster
    /// reads are cache-only. A failed Maintainerr request keeps the last good answer and
    /// retries with a growing delay (15 minutes, doubling, at most the refresh interval).
    /// The API key is sent as <c>X-Api-Key</c> and is never logged, persisted here or
    /// handed to clients. Redirects are never followed (<see cref="ClientName"/>): a 3xx
    /// answer is a failed refresh, so the key only ever goes to the configured origin,
    /// whose address the URL guard checked.
    /// </summary>
    public sealed class LeavingSoonService
    {
        /// <summary>The named HttpClient for Maintainerr: automatic redirects off (see <see cref="AddHttpClient"/>).</summary>
        public const string ClientName = "JellyfinEnhanced.Maintainerr";
        /// <summary>Largest Maintainerr answer read (bytes).</summary>
        internal const int MaxResponseBytes = MaintainerrHttp.MaxResponseBytes;
        /// <summary>First retry delay after a failed Maintainerr request.</summary>
        internal static readonly TimeSpan FirstRetry = TimeSpan.FromMinutes(15);
        private const long DayMs = 86_400_000L;
        /// <summary>How far from now a computed delete time may be (10 years); further is a bad answer.</summary>
        internal const long MaxDateDistanceMs = 3653 * DayMs;
        /// <summary>The snapshot layout (2: collection facts keep their collections).</summary>
        /// <summary>3: Reclaimerr items by the Jellyfin ids it lists (not TMDB), with the sizes it gives (<see cref="Snapshot.ApiSizes"/>).</summary>
        /// <summary>4: Maintainerr collections whose action deletes nothing are no longer read (<see cref="Deletes"/>).</summary>
        private const int SnapshotSchema = 4;

        private readonly IHttpClientFactory _http;
        private readonly ILibraryManager? _library;
        private readonly Logger _logger;
        private readonly string _path;
        private readonly SemaphoreSlim _refresh = new(1, 1);
        private readonly object _sync = new();
        private Snapshot _snapshot = new();
        internal readonly ReclaimerrFilms Films;
        private string? _loggedRedirectHost;

        /// <summary>The clock (tests replace it).</summary>
        internal Func<DateTimeOffset> Now { get; set; } = () => DateTimeOffset.UtcNow;

        /// <summary>The request timeout (tests shorten it).</summary>
        internal TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(30);

        /// <summary>
        /// The Home Screen Sections row as <see cref="LeavingSoonHomeSection"/> last found it: registered, hss-missing,
        /// ft-missing or failed; null before its first look and while the row is not wanted.
        /// </summary>
        internal volatile string? HomeRowStatus;

        public LeavingSoonService(IHttpClientFactory http, IApplicationPaths paths, ILibraryManager library, Logger logger)
            : this(http, Path.Combine(paths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced", "leaving-soon.json"), library, logger)
        {
        }

        /// <summary>A service over an explicit snapshot file (tests).</summary>
        internal LeavingSoonService(IHttpClientFactory http, string path, ILibraryManager? library, Logger logger)
        {
            _http = http;
            _library = library;
            _logger = logger;
            _path = path;
            Films = new ReclaimerrFilms(http, logger);
            try
            {
                if (!File.Exists(_path)) return;
                var disk = JsonSerializer.Deserialize<Snapshot>(File.ReadAllText(_path));
                // An older layout, or a file without one of its lists, is read again by the next refresh.
                if (disk is not
                    {
                        Schema: SnapshotSchema, Signature: not null, Api: not null, ApiCollections: not null, ApiSizes: not null, Named: not null, NamedCollections: not null, Shown: not null,
                        Films: null or { Films: not null, Files: not null, Named: not null, Whole: not null, Mains: not null },
                    }) return;
                _snapshot = disk;
                if (disk is { Films: { } films, LastSuccess: { } read }) Films.Restore(disk.Signature, DateTimeOffset.FromUnixTimeMilliseconds(read), films.Files);
            }
            catch (Exception ex) { _logger.Warning($"[LeavingSoon] Could not read snapshot: {ex.Message}"); }
        }

        /// <summary>
        /// Register <see cref="ClientName"/>: a client that never follows a redirect, so the
        /// <c>X-Api-Key</c> header cannot be carried to another origin or to an address the
        /// URL guard never checked.
        /// </summary>
        public static IHttpClientBuilder AddHttpClient(IServiceCollection services)
            => services.AddHttpClient(ClientName).RemoveAllLoggers().ConfigurePrimaryHttpMessageHandler(Shared.Arr.GuardedConnect.CreateHandler)
                .AddHttpMessageHandler(() => new Infrastructure.Http.SilentServiceHandler());

        /// <summary>
        /// What the facts depend on: the chosen removal tool with its URL and key or token, and the names. Only a digest
        /// is kept. With Maintainerr on it is the digest earlier versions kept, so an update does not read it again.
        /// </summary>
        internal static string Signature(PluginConfiguration config) => Settings(config).Signature;

        /// <summary><see cref="LeavingSoonSources.Configured"/>, for callers that ask once per title.</summary>
        internal static bool HasSource(PluginConfiguration? config) => config != null && Settings(config).Configured;

        // Every title of the library is looked up under them while the tag index is built, an episode three times, so the
        // digest is worked out once per choice.
        private static SourceSettings Settings(PluginConfiguration config)
        {
            var choice = new Choice(UsesReclaimerr(config), config.ReclaimerrUrl, config.ReclaimerrToken, config.LeavingSoonMaintainerrEnabled, config.LeavingSoonMaintainerrUrl, config.LeavingSoonMaintainerrApiKey, config.LeavingSoonCollections);
            if (_settings is { } known && known.Of == choice) return known;
            return _settings = new(choice, Configured(config), Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
                (choice.Reclaimerr ? "reclaimerr\n" + (IsMaintainerrUrl(choice.ReclaimerrUrl) ? choice.ReclaimerrUrl!.Trim().TrimEnd('/') : string.Empty) : string.Empty)
                + (!choice.Reclaimerr && IsMaintainerrUrl(choice.MaintainerrUrl) ? choice.MaintainerrUrl!.Trim().TrimEnd('/') : string.Empty)
                + (!choice.Reclaimerr && !choice.Maintainerr ? "\nmaintainerr-off" : string.Empty)
                + "\n" + (choice.Reclaimerr ? (choice.ReclaimerrToken ?? string.Empty).Trim() : (choice.MaintainerrApiKey ?? string.Empty).Trim())
                + "\n" + string.Join("\n", CollectionNames(choice.Collections).Select(n => n.ToLowerInvariant()).Order(StringComparer.Ordinal))))));
        }

        private static volatile SourceSettings? _settings;

        private readonly record struct Choice(bool Reclaimerr, string? ReclaimerrUrl, string? ReclaimerrToken, bool Maintainerr, string? MaintainerrUrl, string? MaintainerrApiKey, string? Collections);

        private sealed record SourceSettings(Choice Of, bool Configured, string Signature);

        /// <summary>
        /// Whether anything reads the leaving facts: a source is set and the badge default, the Leaving soon page, the
        /// home row or the item-menu actions use it, or (checked last, it reads each user's settings) some user has the
        /// badge on.
        /// </summary>
        public static bool Consumed(PluginConfiguration? config, Func<bool> anyUserShowsBadge)
            => config != null && Configured(config)
                && (config.StatusTagsLeaving || config.LeavingSoonPageEnabled || HomeRowWanted(config) || MaintainerrActionsEnabled(config) || ReclaimerrActionsEnabled(config) || anyUserShowsBadge());

        /// <summary>Only a source change needs a refresh on an admin save.</summary>
        internal static string ConfigurationIdentity(PluginConfiguration? config) => config == null || !Configured(config) ? string.Empty : Signature(config);

        /// <summary>The facts for one item under the current configuration (cache-only), or null.</summary>
        public TagLeaving? Get(Guid itemId, PluginConfiguration? config)
        {
            if (itemId == Guid.Empty || config == null || Settings(config) is not { Configured: true, Signature: var signature }) return null;
            lock (_sync)
            {
                if (_snapshot.Signature != signature) return null;
                return Lookup(_snapshot, itemId.ToString("N"));
            }
        }

        /// <summary>
        /// An item's facts with its Season's and Series' (a Season/Episode leaves with them):
        /// the earliest known date wins, and any date wins over none.
        /// </summary>
        public TagLeaving? Resolve(Guid itemId, Guid? seasonId, Guid? seriesId, PluginConfiguration? config)
        {
            var own = Get(itemId, config);
            var season = seasonId is { } s ? Get(s, config) : null;
            var series = seriesId is { } p ? Get(p, config) : null;
            return Earliest(Earliest(own, season), series);
        }

        /// <summary>
        /// The leaving of two that comes first: a dated one before an undated one. Of two
        /// undated ones, one anyone may see (Maintainerr's) wins; two collection facts join
        /// their collections, so a user who can access either sees it.
        /// </summary>
        internal static TagLeaving? Earliest(TagLeaving? a, TagLeaving? b)
        {
            if (a == null) return b;
            if (b == null) return a;
            if (a.DeleteAt is { } x && b.DeleteAt is { } y) return x <= y ? a : b;
            if (a.DeleteAt != null) return a;
            if (b.DeleteAt != null) return b;
            if (a.Collections == null) return a;
            if (b.Collections == null || a.Collections == b.Collections) return b;
            return new TagLeaving { Collections = JoinIds(a.Collections.Split(',').Concat(b.Collections.Split(','))) };
        }

        /// <summary>
        /// A fact as one user may see it: Maintainerr's as it is, a collection fact only while
        /// <paramref name="access"/> (the user's accessible ids, N format) holds one of its
        /// collections. The provenance never leaves the server.
        /// </summary>
        public static TagLeaving? Visible(TagLeaving? leaving, ItemAccess access)
        {
            if (leaving?.Collections is not { } ids) return leaving;
            foreach (var id in ids.Split(','))
            {
                if (access.Contains(id)) return leaving with { Collections = null };
            }

            return null;
        }

        /// <summary>Collection ids (N format) as one sorted, comma-separated value.</summary>
        private static string JoinIds(IEnumerable<string> ids) => string.Join(",", ids.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal));

        /// <summary>
        /// A copy of the current item map (N-format id → facts with their provenance), for
        /// publishing to the cache, and the snapshot revision it belongs to (for <see cref="MarkPublished"/>).
        /// <paramref name="shown"/>: <see cref="Snapshot.Shown"/>.
        /// </summary>
        internal IReadOnlyDictionary<string, TagLeaving> Items(PluginConfiguration? config, out long revision, out IReadOnlyCollection<string> shown)
        {
            lock (_sync)
            {
                (revision, shown) = (_snapshot.Revision, _snapshot.Shown);
                if (!Configured(config) || _snapshot.Signature != Signature(config!)) return new Dictionary<string, TagLeaving>();
                return Merge(_snapshot);
            }
        }

        /// <summary>
        /// Whether a changed answer is saved but not yet published to the cache (a publish was
        /// cancelled or failed, or the server stopped in between). Persisted, so the next run
        /// publishes it even when nothing is due and the answer is unchanged.
        /// </summary>
        internal bool PublishPending
        {
            get { lock (_sync) return _snapshot.PublishedRevision != _snapshot.Revision; }
        }

        /// <summary>Record that the cache now carries the facts of <paramref name="revision"/> (see <see cref="Items"/>).</summary>
        internal void MarkPublished(long revision)
        {
            lock (_sync)
            {
                if (revision <= _snapshot.PublishedRevision) return;
                _snapshot.PublishedRevision = Math.Min(revision, _snapshot.Revision);
                if (_snapshot.PublishedRevision == _snapshot.Revision) _snapshot.Shown = [];
            }

            Save();
        }

        /// <summary>
        /// The Maintainerr collection (its id) holding <paramref name="itemId"/> as of the last read,
        /// or null when the item is not a Maintainerr member (or the snapshot predates this fact).
        /// </summary>
        public int? CollectionOf(Guid itemId, PluginConfiguration? config)
        {
            if (itemId == Guid.Empty || !Configured(config)) return null;
            var signature = Signature(config!);
            lock (_sync)
            {
                if (_snapshot.Signature != signature) return null;
                return _snapshot.ApiCollections.TryGetValue(itemId.ToString("N"), out var id) ? id : null;
            }
        }

        /// <summary>
        /// The removal tool's members as of the last read (item id and delete time). What an account is shown is <see cref="Listed"/>. Empty while no tool is set up. With Reclaimerr, a hidden
        /// alternate version of a merged movie is left out when its primary (the movie card) is listed too, as the read marks it: listing
        /// both would show the movie twice. One merged only after the last read still has just the alternate, which then stays listed so
        /// the movie does not vanish. The alternate keeps its fact for its own badge either way.
        /// </summary>
        public IReadOnlyList<(Guid ItemId, long? DeleteAt)> MaintainerrItems(PluginConfiguration? config)
        {
            if (config == null || !ApiConfigured(config)) return Array.Empty<(Guid, long?)>();
            var signature = Signature(config);
            List<(Guid, long?)> list;
            HashSet<Guid> listed;
            lock (_sync)
            {
                if (_snapshot.Signature != signature) return Array.Empty<(Guid, long?)>();
                list = new List<(Guid, long?)>(_snapshot.Api.Count);
                foreach (var pair in _snapshot.Api)
                {
                    if (Guid.TryParseExact(pair.Key, "N", out var id)) list.Add((id, pair.Value));
                }

                listed = list.Select(m => m.Item1).ToHashSet();
            }

            return UsesReclaimerr(config) ? list.Where(m => PrimaryVersionOf(m.Item1) is not { } primary || !listed.Contains(primary)).ToList() : list;
        }

        /// <summary>
        /// What is leaving as one account sees it, soonest first (undated last), for the Leaving soon page, the home row and the item
        /// list: each title once, with the day, the size the removal tool gives and whether another version stays. Reclaimerr's films go
        /// file by file (<see cref="LeavingFilms"/>), so one of which this account can open no file that leaves is not on its list; what
        /// is no film is, and whoever asks looks whether the account can open it.
        /// </summary>
        public IEnumerable<LeavingTitle> Listed(PluginConfiguration? config, Func<BaseItem, bool> canOpen)
        {
            if (config == null || !ApiConfigured(config)) return [];
            Snapshot now;
            lock (_sync) now = _snapshot;
            if (now.Signature != Signature(config)) return [];
            LeavingTitle Whole(Guid id, long? at) => new(id, at, false, now.ApiSizes.TryGetValue(id.ToString("N"), out var size) ? size : null);
            // Maintainerr goes by titles. What an earlier version of JE read of Reclaimerr is shown until it is read again.
            if (now.Films is not { } films) return MaintainerrItems(config).OrderBy(m => m.DeleteAt ?? long.MaxValue).Select(m => Whole(m.ItemId, m.DeleteAt));
            var ofFilms = films.Films.Values.SelectMany(entries => entries).Select(entry => entry.Owner).ToHashSet();
            var others = now.Api.Where(m => !now.ApiCollections.TryGetValue(m.Key, out var owner) || !ofFilms.Contains(owner));
            return films.Listed(others.Select(m => Whole(Guid.ParseExact(m.Key, "N"), m.Value)), film => Films.Last(config, new(film), Now()).Files, Find, canOpen);
        }

        /// <summary>
        /// The sign on films as one account has it: what <see cref="Listed"/> says to it. An item that belongs to no film of Reclaimerr's
        /// removal list has the same fact for everybody. All of it is from one read, so an answer is made with one of these.
        /// </summary>
        /// <param name="config">The configuration.</param>
        /// <param name="user">The account.</param>
        /// <param name="only">The items asked about (N format): only their films are looked at. Null for all.</param>
        /// <param name="known">All of them as worked out before, given back while they are the same.</param>
        internal FilmSigns SignsFor(PluginConfiguration? config, JUser user, IEnumerable<string>? only = null, FilmSigns? known = null)
        {
            Snapshot now;
            bool published;
            lock (_sync) (now, published) = (_snapshot, _snapshot.PublishedRevision == _snapshot.Revision);
            // Switched off: nothing leaves, but the entries say so only when what was read is dropped and they were stamped with that.
            if (config == null || Settings(config) is not { Configured: true, Signature: var signature })
                return published && now.Signature.Length == 0 ? FilmSigns.None : FilmSigns.Nothing(";o");
            // Another tool or key was set, and it was not read yet.
            if (now.Signature != signature) return FilmSigns.Nothing(";p");
            var from = (now, published, Films.Version);
            if (only == null && from.Equals(known?.From)) return known!;
            var signs = new Dictionary<string, TagLeaving?>(StringComparer.Ordinal);
            if (now.Films is { } films)
            {
                var filmsOf = now.FilmsOf ??= FilmsOf(now, films);
                var asked = new HashSet<int>();
                foreach (var id in only ?? filmsOf.Keys)
                {
                    if (!filmsOf.TryGetValue(id, out var its)) continue;
                    signs[id] = null;
                    asked.UnionWith(its);
                }

                IReadOnlyList<FilmFile>? Files(int film) => Films.Last(config, new(film), Now()).Files;
                var find = only == null ? FindAll(films, Files) : Find;
                foreach (var (item, day) in films.Signs(asked, Files, find, item => LeavingFilms.CanOpen(item, user, find)))
                {
                    var id = item.ToString("N");
                    if (signs.TryGetValue(id, out var sign) && (sign == null || day < sign.DeleteAt)) signs[id] = new TagLeaving { DeleteAt = day };
                }
            }

            if (only == null) foreach (var id in now.Shown) signs.TryAdd(id, Lookup(now, id));
            return new(signs, id => Lookup(now, id), published ? string.Empty : ";p" + now.Revision.ToString(CultureInfo.InvariantCulture)) { Collections = now.NamedCollections, From = from };
        }

        /// <summary>
        /// The items (N format) whose fact comes from a film on the removal list, each with its films: the files that go, and the film
        /// Jellyfin shows them under. From what the read noted: somebody waits for this, and the list can have thousands of films.
        /// </summary>
        private static Dictionary<string, HashSet<int>> FilmsOf(Snapshot snapshot, LeavingFilms films)
        {
            var filmsOf = new Dictionary<string, HashSet<int>>(StringComparer.Ordinal);
            var owners = new Dictionary<int, int>();
            void Add(string id, int film)
            {
                if (!filmsOf.TryGetValue(id, out var its)) filmsOf[id] = its = [];
                its.Add(film);
            }

            foreach (var (film, entry) in films.Films.SelectMany(film => film.Value.Select(entry => (film.Key, entry))))
            {
                owners[entry.Owner] = film;
                foreach (var id in entry.Items)
                {
                    Add(id.ToString("N"), film);
                    if (films.Mains.TryGetValue(id, out var main)) Add(main.ToString("N"), film);
                }
            }

            foreach (var (id, owner) in snapshot.ApiCollections)
            {
                if (owners.TryGetValue(owner, out var film)) Add(id, film);
            }

            return filmsOf;
        }

        /// <summary><see cref="Find"/> for whoever needs all films of the list: they are read together, not each by itself.</summary>
        private Func<Guid, BaseItem?> FindAll(LeavingFilms films, Func<int, IReadOnlyList<FilmFile>?> filesOf)
        {
            var ids = films.Films.Values.SelectMany(entries => entries).SelectMany(entry => entry.Items).Concat(films.Mains.Values)
                .Concat(films.InVersions.SelectMany(film => filesOf(film) ?? []).Select(file => file.Item)).Where(id => id != Guid.Empty).Distinct();
            var read = (_library?.ReadInPages(ids) ?? []).ToDictionary(item => item.Id);
            return id => read.TryGetValue(id, out var item) ? item : Find(id);
        }

        /// <summary>The library's item, or null.</summary>
        internal BaseItem? Find(Guid id) => _library?.GetItemById(id);

        /// <summary>Every copy Jellyfin has of an item's title, seen from the version <paramref name="picked"/> when there is one.</summary>
        internal TitleCopies CopiesOf(BaseItem item, MediaSourceInfo? picked = null) => new(item, picked, _library, _logger);

        /// <summary>The items of the files that leave with an entry of the list (<see cref="CollectionOf"/>), when it is about files and not about the whole film.</summary>
        internal HashSet<Guid> FilesLeavingWith(int owner, PluginConfiguration config)
        {
            Snapshot now;
            lock (_sync) now = _snapshot;
            return now.Films is not { } films || now.Signature != Signature(config) ? []
                : films.Films.Values.SelectMany(entries => entries).Where(entry => entry.Owner == owner && entry.File != null).SelectMany(entry => entry.Items).ToHashSet();
        }

        /// <summary>
        /// The rule for "One version" as of the last read, for what Reclaimerr says beside the removal list (deletions on hold
        /// or done). <paramref name="alsoNamed"/>: deletions that the list may not have, as film and file. Null: not known.
        /// </summary>
        internal LeavingFilms? Rule(PluginConfiguration config, IEnumerable<(int Film, int? File)> alsoNamed)
        {
            Snapshot now;
            lock (_sync) now = _snapshot;
            if (now.Films is not { } films || now.Signature != Signature(config)) return null;
            var rule = new LeavingFilms { Complete = films.Complete, Named = [.. films.Named], Whole = [.. films.Whole] };
            foreach (var (film, file) in alsoNamed) rule.Name(film, file);
            return rule;
        }

        /// <summary>What the admin page shows: counts, times and the last failure (never the URL or key).</summary>
        public LeavingSoonStatus Status(PluginConfiguration? config)
        {
            lock (_sync)
            {
                var current = config != null && Configured(config) && _snapshot.Signature == Signature(config);
                var merged = current ? Merge(_snapshot) : new Dictionary<string, TagLeaving>();
                // A merged movie names its own item and each version's item; the page lists it once (see MaintainerrItems), so count it once.
                if (current && UsesReclaimerr(config))
                {
                    foreach (var key in merged.Keys.ToList())
                    {
                        if (Guid.TryParseExact(key, "N", out var id) && PrimaryVersionOf(id) is { } primary && merged.ContainsKey(primary.ToString("N"))) merged.Remove(key);
                    }
                }

                return new LeavingSoonStatus
                {
                    Configured = Configured(config),
                    Maintainerr = ApiConfigured(config),
                    Provider = UsesReclaimerr(config) ? "reclaimerr" : "maintainerr",
                    Actions = MaintainerrActionsEnabled(config) || ReclaimerrActionsEnabled(config),
                    HomeRow = !HomeRowWanted(config) ? "off" : HomeRowStatus ?? "unknown",
                    Collections = config == null ? 0 : CollectionNames(config.LeavingSoonCollections).Count,
                    Items = merged.Count,
                    Dated = merged.Count(p => p.Value.DeleteAt != null),
                    CollectionsFound = current ? _snapshot.CollectionsFound : 0,
                    LastSuccess = current ? _snapshot.LastSuccess : null,
                    LastAttempt = current ? _snapshot.LastAttempt : null,
                    NextRefresh = current ? DueAt(_snapshot, config!) : null,
                    LastError = current ? _snapshot.LastError : null,
                };
            }
        }

        /// <summary>
        /// Refresh when due (or always, with <paramref name="force"/>): Maintainerr when a URL is
        /// set, then the collection names. A part that fails keeps its previous answer. Returns
        /// whether the published item map changed.
        /// </summary>
        public async Task<bool> RefreshAsync(PluginConfiguration config, bool force, CancellationToken token)
            => (await ReadAsync(config, force, token).ConfigureAwait(false)).Changed;

        /// <summary>Has the removal tool's list read again now. False when that failed: what is known is then from before.</summary>
        internal async Task<bool> ReadAgainAsync(PluginConfiguration config, CancellationToken token)
            => (await ReadAsync(config, true, token).ConfigureAwait(false)).ListRead;

        private async Task<(bool Changed, bool ListRead)> ReadAsync(PluginConfiguration config, bool force, CancellationToken token)
        {
            await _refresh.WaitAsync(token).ConfigureAwait(false);
            try
            {
                Snapshot before;
                lock (_sync) before = _snapshot;
                if (!Configured(config))
                {
                    if (before.Api.Count == 0 && before.Named.Count == 0 && before.Signature.Length == 0) return default;
                    var cleared = Merge(before).Count > 0;
                    lock (_sync) _snapshot = new Snapshot { Revision = before.Revision + (cleared ? 1 : 0), PublishedRevision = before.PublishedRevision, Shown = NotStamped(before) };
                    Save();
                    return (cleared, false);
                }

                var signature = Signature(config);
                var now = Now().ToUnixTimeMilliseconds();
                var sameSource = before.Signature == signature;
                // Read by an earlier version of JE, which did not note the files of films.
                var filmsMissing = UsesReclaimerr(config) && before is { Films: null, LastError: null };
                if (!force && sameSource && !filmsMissing && DueAt(before, config) is { } due && now < due) return default;

                var next = new Snapshot { Signature = signature, LastAttempt = now, Failures = sameSource ? before.Failures : 0, Revision = before.Revision, PublishedRevision = before.PublishedRevision };
                string? error = null;
                var listRead = false;
                if (ApiConfigured(config))
                {
                    try
                    {
                        var read = UsesReclaimerr(config)
                            ? await FetchReclaimerrAsync(config, token).ConfigureAwait(false)
                            : await FetchMaintainerrAsync(config, token).ConfigureAwait(false);
                        (next.Api, next.ApiCollections, next.ApiSizes, next.Films) = read;
                        listRead = true;
                        // A file that is off the list may have been deleted: then it is not one that stays.
                        if (read.Films is { } listed)
                        {
                            var was = sameSource ? before.Films?.Films : null;
                            foreach (var film in was?.Where(f => f.Value.Any(e => e.File is { } file && !listed.Named.Contains(file))).Select(f => f.Key) ?? []) Films.Forget(config, film, Now());
                            listed.Files = FilesOf(listed, config);
                        }
                    }
                    catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
                    catch (Exception ex)
                    {
                        error = Describe(ex);
                        // Never log the request: the URL may carry a token-bearing path and the key is in a header.
                        _logger.Warning($"[LeavingSoon] {(UsesReclaimerr(config) ? "Reclaimerr" : "Maintainerr")} refresh failed ({error}); keeping the previous answer.");
                        // A Reclaimerr found too old (a downgrade) drops its facts: nothing more is read from it or done in it, so its
                        // badges and owner ids would only go stale. Any other failure keeps the last answer.
                        var keep = sameSource && ex is not ReclaimerrApi.VersionException;
                        next.Api = keep ? before.Api : new Dictionary<string, long?>();
                        next.ApiCollections = keep ? before.ApiCollections : new Dictionary<string, int>(StringComparer.Ordinal);
                        next.ApiSizes = keep ? before.ApiSizes : new Dictionary<string, long>(StringComparer.Ordinal);
                        next.Films = keep ? before.Films : null;
                    }
                }

                var names = CollectionNames(config.LeavingSoonCollections);
                if (names.Count > 0)
                {
                    try
                    {
                        (next.Named, next.NamedCollections) = ReadCollections(names);
                        next.CollectionsFound = next.NamedCollections.Count;
                    }
                    catch (Exception ex)
                    {
                        error ??= "collections could not be read";
                        _logger.Warning($"[LeavingSoon] Reading the leaving collections failed: {ex.Message}");
                        next.Named = sameSource ? before.Named : new Dictionary<string, string>(StringComparer.Ordinal);
                        next.NamedCollections = sameSource ? before.NamedCollections : new List<string>();
                        next.CollectionsFound = sameSource ? before.CollectionsFound : 0;
                    }
                }

                var cadence = Cadence(config);
                if (error == null)
                {
                    next.Failures = 0;
                    next.LastSuccess = now;
                    next.NextRefresh = now + (long)cadence.TotalMilliseconds;
                }
                else
                {
                    next.Failures = Math.Min(next.Failures + 1, 16);
                    next.LastSuccess = sameSource ? before.LastSuccess : null;
                    next.LastError = error;
                    next.NextRefresh = now + (long)RetryDelay(next.Failures, cadence).TotalMilliseconds;
                }

                var changed = !SameItems(sameSource ? Merge(before) : new Dictionary<string, TagLeaving>(), Merge(next)) || !sameSource;
                // A changed answer is a new revision, published by the caller (see PublishPending).
                if (changed) next.Revision++;
                lock (_sync)
                {
                    // A publish that finished while this refresh ran.
                    next.PublishedRevision = Math.Max(next.PublishedRevision, _snapshot.PublishedRevision);
                    next.Shown = NotStamped(before);
                    _snapshot = next;
                }

                Save();
                if (next.Films is { } films && films != before.Films) FilmsRead = ReadFilmsAsync(films, config);
                return (changed, listRead);
            }
            finally
            {
                _refresh.Release();
            }
        }

        /// <summary>What the next snapshot notes as <see cref="Snapshot.Shown"/> when it takes this one's place.</summary>
        private static List<string> NotStamped(Snapshot before)
            => before.PublishedRevision == before.Revision ? []
                : before.Films is { } films ? before.Shown.Union((before.FilmsOf ??= FilmsOf(before, films)).Keys).ToList() : before.Shown;

        /// <summary>When the next refresh is due: as noted, or sooner when the hours between two were shortened since.</summary>
        private static long? DueAt(Snapshot snapshot, PluginConfiguration config) => snapshot.NextRefresh is { } noted
            ? Math.Min(noted, (snapshot.LastAttempt ?? 0) + (long)Cadence(config).TotalMilliseconds)
            : null;

        private static TimeSpan Cadence(PluginConfiguration config) => TimeSpan.FromHours(Math.Clamp(config.LeavingSoonRefreshHours, 1, 168));

        /// <summary>The wait after the <paramref name="failures"/>th failure in a row: 15 minutes, doubling, at most the cadence.</summary>
        internal static TimeSpan RetryDelay(int failures, TimeSpan cadence)
        {
            var delay = FirstRetry * Math.Pow(2, Math.Clamp(failures - 1, 0, 10));
            return delay < cadence ? delay : cadence;
        }

        /// <summary>A short reason for the admin page, without the URL or key (a failure status is its number only).</summary>
        private static string Describe(Exception ex) => ex switch
        {
            MaintainerrHttp.MaintainerrException m => "HTTP " + m.Status.ToString(CultureInfo.InvariantCulture),
            // Everything read from Maintainerr here is its collections and their members.
            NotToolAnswerException { FromReclaimerr: false } => MaintainerrHttp.Describe(new JsonException()),
            _ => MaintainerrHttp.Describe(ex),
        };

        /// <summary>How many members one page of a collection is asked for.</summary>
        private const int PageSize = 500;
        /// <summary>Most pages read per collection (20,000 members).</summary>
        private const int MaxMemberPages = 40;

        private async Task<(Dictionary<string, long?> Items, Dictionary<string, int> Collections, Dictionary<string, long> Sizes, LeavingFilms? Films)> FetchMaintainerrAsync(PluginConfiguration config, CancellationToken token)
        {
            var baseUrl = config.LeavingSoonMaintainerrUrl.Trim().TrimEnd('/');
            using var document = await GetJsonAsync(config, baseUrl + "/api/collections", token).ConfigureAwait(false);

            // /api/collections embeds only a few members per collection; the paged route has all of them.
            var pages = new Dictionary<int, List<JsonDocument>>();
            try
            {
                foreach (var id in PagedCollections(document.RootElement))
                {
                    if (pages.ContainsKey(id)) continue;
                    var fetched = new List<JsonDocument>();
                    pages[id] = fetched;
                    for (var page = 1; page <= MaxMemberPages; page++)
                    {
                        JsonDocument doc;
                        try
                        {
                            doc = await GetJsonAsync(config, baseUrl + "/api/collections/media/" + id.ToString(CultureInfo.InvariantCulture) + "/content/" + page.ToString(CultureInfo.InvariantCulture) + "?size=" + PageSize.ToString(CultureInfo.InvariantCulture), token).ConfigureAwait(false);
                        }
                        catch (MaintainerrHttp.MaintainerrException ex) when (page == 1 && ex.Status == (int)HttpStatusCode.NotFound)
                        {
                            // A Maintainerr without the paged route: the embedded list is all there is for this collection.
                            break;
                        }

                        fetched.Add(doc);
                        var root = doc.RootElement;
                        if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array)
                        {
                            // Any other failure, and a later answer that is not a page, fails the refresh, which keeps
                            // the previous answer: carrying on with the members read so far would untag the others.
                            if (page > 1) throw new JsonException("Not a page of collection members");
                            // A first answer that is JSON but no page: no paged route here either, as with the 404.
                            fetched.Clear();
                            doc.Dispose();
                            break;
                        }

                        // Rows whose media-server metadata is gone are dropped from a page, so a short page is not the last one: stop on totalSize or an empty page.
                        if (items.GetArrayLength() == 0) break;
                        if (root.TryGetProperty("totalSize", out var total) && total.ValueKind == JsonValueKind.Number && total.TryGetInt64(out var totalSize) && (long)page * PageSize >= totalSize) break;
                    }
                }

                var parsed = ParseCollections(document.RootElement, Now(), id =>
                    pages.TryGetValue(id, out var docs) ? docs.SelectMany(d => d.RootElement.GetProperty("items").EnumerateArray()).ToList() : null);
                var resolved = ToItems(parsed, TmdbLookup, out var collections);
                return (resolved, collections, new Dictionary<string, long>(StringComparer.Ordinal), null);
            }
            finally
            {
                foreach (var d in pages.Values.SelectMany(x => x)) d.Dispose();
            }
        }

        /// <summary>Most leaving-soon pages read (10,000 entries).</summary>
        private const int ReclaimerrMaxPages = 50;

        /// <summary>
        /// Reclaimerr's leaving-soon feed through its token API (<c>GET /api/v1/leaving-soon</c>, paged): the cleanup candidates
        /// whose automatic deletion runs, the manual deletions scheduled (from Jellyfin or Reclaimerr), and the approved deletion
        /// requests waiting for their day, each with the Jellyfin items it names, its day and the size it frees. A candidate's id
        /// (or a schedule's id negated) stands in for the collection, so keep and postpone address what governs the badge.
        /// </summary>
        private async Task<(Dictionary<string, long?> Items, Dictionary<string, int> Collections, Dictionary<string, long> Sizes, LeavingFilms? Films)> FetchReclaimerrAsync(PluginConfiguration config, CancellationToken token)
        {
            var (entries, complete) = await ReclaimerrApi.ListPagesAsync(_http, config, "/api/v1/leaving-soon", ReclaimerrMaxPages, Timeout, LogRedirect, token).ConfigureAwait(false);
            if (!complete) _logger.Warning($"[LeavingSoon] Reclaimerr lists more than {ReclaimerrMaxPages * ReclaimerrApi.PageSize} leaving entries; only the soonest are read.");
            // Ids of items this server does not have (another media server Reclaimerr knows) name nothing here.
            var films = new LeavingFilms { Complete = complete };
            var members = ParseReclaimerrLeaving(entries, Now(), out var unmatched, out var outOfRange, films, id => _library?.GetItemById(id) != null);
            if (outOfRange > 0) _logger.Warning($"[LeavingSoon] Skipped {outOfRange} of Reclaimerr's leaving entries with a date more than ten years away.");
            if (unmatched > 0) _logger.Debug($"[LeavingSoon] {unmatched} of Reclaimerr's leaving entries name no Jellyfin item.");
            var sizes = new Dictionary<string, long>(StringComparer.Ordinal);
            var resolved = ToItems(members, null, out var collections, primaryOf: id => PrimaryVersionOf(id) is { } main ? films.Mains[id] = main : null, sizes: sizes);
            return (resolved, collections, sizes, films);
        }

        /// <summary>What is known of the films on the list that go by files. (One that leaves whole needs no look at its files.)</summary>
        private Dictionary<int, List<FilmFile>> FilesOf(LeavingFilms films, PluginConfiguration config)
            => films.InVersions.Select(film => (Film: film, Films.Last(config, new(film), Now()).Files)).Where(f => f.Files != null).ToDictionary(f => f.Film, f => f.Files!.ToList());

        /// <summary>
        /// Has the files of the listed films read, behind whoever had the list read: it is there without them, and an action does not
        /// wait for them. They are then kept for after a restart too.
        /// </summary>
        private async Task ReadFilmsAsync(LeavingFilms films, PluginConfiguration config, bool unknownOnly = false)
        {
            var reading = Films.ReadAsync(config, films.InVersions.Select(film => new FilmAsked(film)).Where(film => !unknownOnly || Films.Last(config, film, Now()).Files == null), Now(), Timeout);
            if (reading.IsCompleted) return;
            await reading.ConfigureAwait(false);
            lock (_sync) films.Files = FilesOf(films, config);
            Save();
        }

        private static readonly TimeSpan MissingFilmsEvery = TimeSpan.FromMinutes(5);
        private DateTimeOffset _missingFilmsAt = DateTimeOffset.MinValue;

        /// <summary>
        /// Has the listed films read again of which no files are known, as after a failure: the next refresh can be hours away. For a page
        /// that is looked at; it does not wait, and one that fails each time is not asked for at every look.
        /// </summary>
        internal void ReadMissingFilms(PluginConfiguration config)
        {
            LeavingFilms films;
            lock (_sync)
            {
                if (_snapshot.Films is not { } listed || _snapshot.Signature != Signature(config) || !FilmsRead.IsCompleted || Now() - _missingFilmsAt < MissingFilmsEvery) return;
                (films, _missingFilmsAt) = (listed, Now());
            }

            FilmsRead = ReadFilmsAsync(films, config, unknownOnly: true);
        }

        /// <summary>Ends when the files of the films on the list were read (for tests).</summary>
        internal Task FilmsRead { get; private set; } = Task.CompletedTask;

        /// <summary>The primary version of a hidden alternate version of a movie, or null.</summary>
        private Guid? PrimaryVersionOf(Guid id)
            => _library?.GetItemById(id) is Video { PrimaryVersionId: { } primary } && primary != Guid.Empty && primary != id ? primary : null;

        /// <summary>
        /// Leaving-soon entries to members, one per Jellyfin item each names (<c>media_server_items</c>: the item, and for a movie the
        /// version's own item, its media source). Whole movies and series, single movie versions and single seasons: a season (marked on its own item, its
        /// series is not) or an episode on its own does not mark its series, and an episode is not listed. A candidate is listed by its id, a scheduled deletion (manual or an approved request's) by its id
        /// negated. Candidates count while their timer is scheduled, eligible or postponed, schedules while scheduled or running (a
        /// blocked or failed one waits for an administrator). <paramref name="unmatched"/> counts entries that name no Jellyfin item, and
        /// <paramref name="outOfRange"/> those skipped for a date more than ten years away (one such entry must not stop the rest).
        /// Items this server does not have (<paramref name="has"/>) are left out. <paramref name="films"/> gets the entries about films,
        /// file by file.
        /// </summary>
        internal static IReadOnlyList<MaintainerrMember> ParseReclaimerrLeaving(IEnumerable<JsonElement> entries, DateTimeOffset now, out int unmatched, out int outOfRange, LeavingFilms? films = null, Func<Guid, bool>? has = null)
        {
            var members = new List<MaintainerrMember>();
            unmatched = 0;
            outOfRange = 0;
            foreach (var e in entries)
            {
                if (e.ValueKind != JsonValueKind.Object) continue;
                string? Str(string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
                int? Num(string name) => RemovalToolJson.Int(e, name) is { } n && n > 0 ? n : null;
                var scope = Str("scope");
                if (scope is not ("movie" or "version" or "series" or "season")) continue;
                var film = Str("media_type") == "movie" ? Num("media_id") : null;
                var file = Num("movie_version_id");
                if (film is { } named) films?.Name(named, file);
                var source = Str("source");
                var state = Str("state");
                int owner;
                if (source == "candidate" && Num("candidate_id") is { } candidate)
                {
                    if (state is not ("scheduled" or "eligible" or "postponed")) continue;
                    owner = candidate;
                }
                else if (source is "manual" or "delete_request" && Num("scheduled_deletion_id") is { } schedule)
                {
                    if (state is not ("scheduled" or "running")) continue;
                    owner = -schedule;
                }
                else continue;

                if (!e.TryGetProperty("delete_at", out var when) || !TryReadDate(when, out var date)) continue;
                if (Math.Abs(date.ToUnixTimeMilliseconds() - now.ToUnixTimeMilliseconds()) > MaxDateDistanceMs) { outOfRange++; continue; }
                long? size = e.TryGetProperty("size_bytes", out var bytes) && bytes.ValueKind == JsonValueKind.Number && bytes.TryGetInt64(out var b) && b >= 0 ? b : null;
                var ids = new List<Guid>();
                var files = new List<Guid>();
                if (e.TryGetProperty("media_server_items", out var items))
                {
                    ids.AddRange(ReclaimerrApi.JellyfinIds(items, "source_item_id"));
                    // A movie's media source id is the version's own item (a hidden alternate version of a merged movie).
                    if (Str("media_type") == "movie") files.AddRange(ReclaimerrApi.JellyfinIds(items, "source_media_id"));
                }

                if (ids.Count + files.Count == 0) { unmatched++; continue; }
                var here = ids.Union(files).Where(id => has == null || has(id)).ToList();
                // What goes with one file is that file's own item, not the film it belongs to. A file that is gone already takes nothing with it.
                var going = file != null && files.Count > 0 ? here.Intersect(files).ToList() : here;
                if (going.Count == 0) continue;
                foreach (var id in here) members.Add(new MaintainerrMember(id, null, scope == "series" ? "show" : scope == "season" ? "season" : "movie", date.ToUnixTimeMilliseconds(), owner, size));
                if (film is not { } of || films == null) continue;
                if (!films.Films.TryGetValue(of, out var known)) films.Films[of] = known = [];
                known.Add(new LeavingFilms.Entry(owner, file, going, date.ToUnixTimeMilliseconds(), size));
            }

            return members;
        }

        /// <summary>
        /// One guarded GET of a Maintainerr address, as JSON (<see cref="MaintainerrHttp.SendAsync"/>): the address
        /// guard, the key header, the timeout, no redirect followed and at most <see cref="MaxResponseBytes"/> read.
        /// Anything else throws.
        /// </summary>
        private Task<JsonDocument> GetJsonAsync(PluginConfiguration config, string url, CancellationToken token)
            => MaintainerrHttp.SendAsync(_http, config, HttpMethod.Get, url, null, Timeout, LogRedirect, token);

        /// <summary>A computed delete time too far from now to be real (and possibly beyond what a renderer can show).</summary>
        internal sealed class DateRangeException : JsonException
        {
            public DateRangeException() : base("Delete date out of range")
            {
            }
        }

        /// <summary>
        /// Say once per destination host where a redirect pointed (the host only: a path or
        /// query may carry a token, and the key is never logged).
        /// </summary>
        private void LogRedirect(Uri from, Uri? location)
        {
            var host = location == null ? "(no location)" : !location.IsAbsoluteUri ? from.Host : location.Host;
            if (string.Equals(_loggedRedirectHost, host, StringComparison.OrdinalIgnoreCase)) return;
            _loggedRedirectHost = host;
            _logger.Warning($"[LeavingSoon] Maintainerr answered with a redirect to host '{host}'; redirects are not followed, so set the Maintainerr URL to the final address.");
        }

        /// <summary>One Maintainerr collection member: its Jellyfin id (when the answer has one), TMDB id and type, delete time, and the Maintainerr collection (id) listing it.</summary>
        /// <remarks>
        /// Reclaimerr's members (upstream da0ea773, da3d9ee9) use the same record: <see cref="ItemId"/> is a Jellyfin item its
        /// leaving-soon feed names, <see cref="CollectionId"/> the candidate id or a scheduled deletion's id negated,
        /// and <see cref="Size"/> the bytes it frees.
        /// </remarks>
        internal sealed record MaintainerrMember(Guid? ItemId, string? TmdbId, string Type, long? DeleteAt, int? CollectionId = null, long? Size = null);

        /// <summary>
        /// Read <c>GET /api/collections</c>: an array of collections (or one wrapped in
        /// <c>data</c>/<c>items</c>/<c>collections</c>), each with <c>isActive</c>,
        /// <c>deleteAfterDays</c>, <c>type</c> and <c>media</c> (<c>mediaServerId</c> or
        /// <c>plexId</c>, <c>tmdbId</c>, <c>addDate</c>). Inactive collections and those whose
        /// action deletes nothing (<see cref="Deletes"/>) are skipped; a
        /// member without a usable date (or a collection without <c>deleteAfterDays</c>)
        /// leaves undated. An empty list (or only inactive or empty collections) is a real
        /// "nothing is leaving". Entries that are not collections, and members without a usable
        /// id, are skipped while others are usable; an answer with entries but no collection, or
        /// with members but none usable, is refused with <see cref="JsonException"/> (so the
        /// last good answer stays), as is any other shape. A delete time more than
        /// <see cref="MaxDateDistanceMs"/> from <paramref name="now"/> refuses the answer with
        /// <see cref="DateRangeException"/>. <paramref name="fullMedia"/> gives the members the
        /// paged route listed for a collection id (null when it was not asked); they are read
        /// like the embedded ones and add to them.
        /// </summary>
        internal static IReadOnlyList<MaintainerrMember> ParseCollections(JsonElement root, DateTimeOffset? now = null, Func<int, IReadOnlyList<JsonElement>?>? fullMedia = null)
        {
            var nowMs = (now ?? DateTimeOffset.UtcNow).ToUnixTimeMilliseconds();
            var collections = CollectionList(root);
            if (collections.ValueKind != JsonValueKind.Array) throw new JsonException("Expected a list of collections");
            var members = new List<MaintainerrMember>();
            int entries = 0, recognised = 0, listed = 0;
            foreach (var collection in collections.EnumerateArray())
            {
                entries++;
                if (!IsCollection(collection)) continue;
                recognised++;
                if (collection.TryGetProperty("isActive", out var active) && active.ValueKind == JsonValueKind.False) continue;
                if (!Deletes(collection)) continue;
                int? days = collection.TryGetProperty("deleteAfterDays", out var d) && d.ValueKind == JsonValueKind.Number && d.TryGetInt32(out var n) && n is >= 0 and <= 36500 ? n : null;
                var type = CollectionType(collection);
                JsonElement media = default;
                foreach (var name in new[] { "media", "collectionMedia" })
                {
                    if (collection.TryGetProperty(name, out var m) && m.ValueKind == JsonValueKind.Array) { media = m; break; }
                }

                IEnumerable<JsonElement> mediaItems = media.ValueKind == JsonValueKind.Array ? media.EnumerateArray() : Enumerable.Empty<JsonElement>();
                int? ownId = TryCollectionId(collection, out var collectionId) ? collectionId : null;
                // The pages add to the embedded list: a row a page left out (its media-server metadata is gone) is still a member.
                if (fullMedia != null && ownId is { } own && fullMedia(own) is { } full) mediaItems = mediaItems.Concat(full);
                foreach (var item in mediaItems)
                {
                    listed++;
                    if (item.ValueKind != JsonValueKind.Object) continue;
                    Guid? id = null;
                    foreach (var name in new[] { "mediaServerId", "jellyfinId", "plexId" })
                    {
                        if (item.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && Guid.TryParse(v.GetString(), out var g) && g != Guid.Empty) { id = g; break; }
                    }

                    string? tmdb = null;
                    if (item.TryGetProperty("tmdbId", out var t) && t.ValueKind is JsonValueKind.Number or JsonValueKind.String)
                    {
                        var text = t.ToString();
                        if (text.Length is > 0 and < 12 && text.All(char.IsAsciiDigit) && text != "0") tmdb = text;
                    }

                    if (id == null && tmdb == null) continue;
                    long? deleteAt = null;
                    if (days != null && item.TryGetProperty("addDate", out var added) && TryReadDate(added, out var addedAt))
                    {
                        // No overflow: |addDate| < 2.6e14 ms and days * DayMs < 3.2e12.
                        var at = addedAt.ToUnixTimeMilliseconds() + days.Value * DayMs;
                        if (Math.Abs(at - nowMs) > MaxDateDistanceMs) throw new DateRangeException();
                        deleteAt = at;
                    }

                    members.Add(new MaintainerrMember(id, tmdb, type, deleteAt, ownId));
                }
            }

            if (entries > 0 && recognised == 0) throw new JsonException("No Maintainerr collection in the answer");
            if (listed > 0 && members.Count == 0) throw new JsonException("No usable collection member in the answer");
            return members;
        }

        /// <summary>The answer's list of collections: the root array, or the one an object wraps in <c>data</c>, <c>items</c>, <c>collections</c> or <c>results</c> (else not an array).</summary>
        private static JsonElement CollectionList(JsonElement root)
        {
            if (root.ValueKind != JsonValueKind.Object) return root;
            foreach (var name in new[] { "data", "items", "collections", "results" })
            {
                if (root.TryGetProperty(name, out var inner) && inner.ValueKind == JsonValueKind.Array) return inner;
            }

            return default;
        }

        /// <summary>A collection's id for the paged route: a whole number (any other id has no pages to ask for).</summary>
        private static bool TryCollectionId(JsonElement collection, out int id)
        {
            id = 0;
            return collection.TryGetProperty("id", out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out id);
        }

        /// <summary>The ids to ask the paged route with: the list's active collections that delete (<see cref="Deletes"/>) and have one.</summary>
        private static IEnumerable<int> PagedCollections(JsonElement root)
        {
            var collections = CollectionList(root);
            if (collections.ValueKind != JsonValueKind.Array) yield break;
            foreach (var collection in collections.EnumerateArray())
            {
                if (!IsCollection(collection) || (collection.TryGetProperty("isActive", out var active) && active.ValueKind == JsonValueKind.False)) continue;
                if (!Deletes(collection)) continue;
                if (TryCollectionId(collection, out var id)) yield return id;
            }
        }

        /// <summary>
        /// Whether the collection's action removes files. Maintainerr's <c>arrAction</c>: 0 delete, 1 unmonitor and delete all,
        /// 2 unmonitor and delete existing, 5 delete and delete the empty show (the set its own overlay countdown uses); the others
        /// (unmonitor, do nothing, change quality profile) leave the media watchable. An answer without it counts as deleting.
        /// </summary>
        internal static bool Deletes(JsonElement collection)
            => !collection.TryGetProperty("arrAction", out var action) || action.ValueKind != JsonValueKind.Number
                || (action.TryGetInt32(out var n) && n is 0 or 1 or 2 or 5);

        /// <summary>A Maintainerr collection: an object with its media list, its active flag or its delete delay.</summary>
        private static bool IsCollection(JsonElement collection)
        {
            if (collection.ValueKind != JsonValueKind.Object) return false;
            foreach (var name in new[] { "media", "collectionMedia" })
            {
                if (collection.TryGetProperty(name, out var media) && media.ValueKind == JsonValueKind.Array) return true;
            }

            return (collection.TryGetProperty("isActive", out var active) && active.ValueKind is JsonValueKind.True or JsonValueKind.False)
                || (collection.TryGetProperty("deleteAfterDays", out var days) && days.ValueKind is JsonValueKind.Number or JsonValueKind.Null);
        }

        /// <summary>movie, show, season or episode, from Maintainerr's text or numeric (Plex data type) form.</summary>
        private static string CollectionType(JsonElement collection)
        {
            if (!collection.TryGetProperty("type", out var type)) return "unknown";
            if (type.ValueKind == JsonValueKind.Number && type.TryGetInt32(out var number))
            {
                return number switch { 1 => "movie", 2 => "show", 3 => "season", 4 => "episode", _ => "unknown" };
            }

            var text = type.ValueKind == JsonValueKind.String ? type.GetString()?.Trim().ToLowerInvariant() : null;
            return text switch { "movie" or "movies" => "movie", "show" or "shows" or "tv" or "series" => "show", "season" or "seasons" => "season", "episode" or "episodes" => "episode", _ => "unknown" };
        }

        /// <summary>An ISO 8601 date-time (UTC unless it says otherwise) or Unix milliseconds.</summary>
        internal static bool TryReadDate(JsonElement value, out DateTimeOffset date)
        {
            date = default;
            if (value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var ms) && ms > 0 && ms <= DateTimeOffset.MaxValue.ToUnixTimeMilliseconds())
            {
                date = DateTimeOffset.FromUnixTimeMilliseconds(ms);
                return true;
            }

            return value.ValueKind == JsonValueKind.String
                && DateTimeOffset.TryParse(value.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out date);
        }

        /// <summary>
        /// Members to items: a Jellyfin id as it is; otherwise (a Plex-backed Maintainerr) a
        /// movie or show by its TMDB id, through <paramref name="tmdbLookup"/>.
        /// </summary>
        internal static Dictionary<string, long?> ToItems(IReadOnlyList<MaintainerrMember> members, Func<string, string, IReadOnlyList<Guid>>? tmdbLookup)
            => ToItems(members, tmdbLookup, out _);

        /// <summary>
        /// <see cref="ToItems(IReadOnlyList{MaintainerrMember}, Func{string, string, IReadOnlyList{Guid}})"/>, also
        /// giving the Maintainerr collection each item was found in (<paramref name="collections"/>, the one whose
        /// delete time won, so a postpone or removal addresses the collection that governs the badge). With
        /// <paramref name="primaryOf"/>, an item that is a hidden alternate version also marks the primary version the
        /// library shows; <paramref name="sizes"/> collects, from the member whose time won, the bytes leaving frees.
        /// </summary>
        internal static Dictionary<string, long?> ToItems(IReadOnlyList<MaintainerrMember> members, Func<string, string, IReadOnlyList<Guid>>? tmdbLookup, out Dictionary<string, int> collections, Func<Guid, Guid?>? primaryOf = null, Dictionary<string, long>? sizes = null)
        {
            var items = new Dictionary<string, long?>(StringComparer.Ordinal);
            var owners = new Dictionary<string, int>(StringComparer.Ordinal);
            void Add(Guid id, long? at, int? collection, long? size)
            {
                var key = id.ToString("N");
                if (!items.TryGetValue(key, out var old) || Earliest(new TagLeaving { DeleteAt = old }, new TagLeaving { DeleteAt = at })!.DeleteAt != old)
                {
                    items[key] = at;
                    if (collection is { } c) owners[key] = c; else owners.Remove(key);
                    // The soonest member decides, and its size is what leaving frees.
                    if (size is { } bytes && sizes != null) sizes[key] = bytes; else sizes?.Remove(key);
                }
                else if (collection is { } c && !owners.ContainsKey(key)) owners[key] = c;
            }

            foreach (var member in members)
            {
                if (member.ItemId is { } id)
                {
                    Add(id, member.DeleteAt, member.CollectionId, member.Size);
                    // A hidden alternate version (the 4K of a merged movie): the card the library shows is its primary version, so
                    // that one carries the fact too (a version of the title is leaving).
                    if (primaryOf?.Invoke(id) is { } primary && primary != Guid.Empty && primary != id) Add(primary, member.DeleteAt, member.CollectionId, member.Size);
                    continue;
                }

                if (tmdbLookup == null || member.TmdbId == null || member.Type is not ("movie" or "show")) continue;
                foreach (var found in tmdbLookup(member.Type, member.TmdbId)) Add(found, member.DeleteAt, member.CollectionId, member.Size);
            }

            collections = owners;
            return items;
        }

        private Dictionary<string, List<Guid>>? _tmdbIndex;

        /// <summary>Library movies/series by TMDB id, read once per refresh when a member needs it.</summary>
        private IReadOnlyList<Guid> TmdbLookup(string type, string tmdb)
        {
            if (_library == null) return Array.Empty<Guid>();
            _tmdbIndex ??= _library.ReadInPages(_library.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = new[] { BaseItemKind.Movie, BaseItemKind.Series },
                Recursive = true,
                IsVirtualItem = false,
            })).Select(i => (Key: (i.GetBaseItemKind() == BaseItemKind.Series ? "show:" : "movie:") + i.GetProviderId(MetadataProvider.Tmdb), i.Id))
              .Where(p => !p.Key.EndsWith(':'))
              .GroupBy(p => p.Key, StringComparer.Ordinal)
              .ToDictionary(g => g.Key, g => g.Select(p => p.Id).ToList(), StringComparer.Ordinal);
            return _tmdbIndex.TryGetValue(type + ":" + tmdb, out var ids) ? ids : Array.Empty<Guid>();
        }

        /// <summary>
        /// The members (N-format ids) of the existing collections with these names, each with
        /// the collections holding it, and the ids of the collections that matched.
        /// </summary>
        private (Dictionary<string, string> Members, List<string> Collections) ReadCollections(IReadOnlyList<string> names)
        {
            var members = new Dictionary<string, string>(StringComparer.Ordinal);
            var collections = new List<string>();
            if (_library == null) return (members, collections);
            var wanted = new HashSet<string>(names, StringComparer.OrdinalIgnoreCase);
            var by = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            foreach (var boxSet in _library.GetItemList(new InternalItemsQuery { IncludeItemTypes = new[] { BaseItemKind.BoxSet }, Recursive = true, DtoOptions = LibraryReads.StoredColumns }))
            {
                if (boxSet is not Folder folder || boxSet.Name == null || !wanted.Contains(boxSet.Name.Trim())) continue;
                var collection = boxSet.Id.ToString("N");
                collections.Add(collection);
                foreach (var member in _library.MemberIds(folder))
                {
                    var key = member.ToString("N");
                    if (!by.TryGetValue(key, out var list)) by[key] = list = new List<string>(1);
                    list.Add(collection);
                }
            }

            foreach (var pair in by) members[pair.Key] = JoinIds(pair.Value);
            return (members, collections);
        }

        /// <summary>Maintainerr's answer over the undated collection members (which keep their collections).</summary>
        private static Dictionary<string, TagLeaving> Merge(Snapshot snapshot)
        {
            var merged = new Dictionary<string, TagLeaving>(StringComparer.Ordinal);
            foreach (var pair in snapshot.Api) merged[pair.Key] = new TagLeaving { DeleteAt = pair.Value };
            foreach (var pair in snapshot.Named) merged.TryAdd(pair.Key, new TagLeaving { Collections = pair.Value });
            return merged;
        }

        private static TagLeaving? Lookup(Snapshot snapshot, string key)
        {
            if (snapshot.Api.TryGetValue(key, out var at)) return new TagLeaving { DeleteAt = at };
            return snapshot.Named.TryGetValue(key, out var collections) ? new TagLeaving { Collections = collections } : null;
        }

        private static bool SameItems(IReadOnlyDictionary<string, TagLeaving> a, IReadOnlyDictionary<string, TagLeaving> b)
            => a.Count == b.Count && a.All(p => b.TryGetValue(p.Key, out var v) && v == p.Value);

        private void Save()
        {
            _tmdbIndex = null;
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
                lock (_sync)
                {
                    File.WriteAllText(_path + ".tmp", JsonSerializer.Serialize(_snapshot));
                    File.Move(_path + ".tmp", _path, overwrite: true);
                }
            }
            catch (Exception ex) { _logger.Warning($"[LeavingSoon] Could not save snapshot: {ex.Message}"); }
        }

        /// <summary>The persisted answer. Holds a digest of the source, never the URL or key.</summary>
        public sealed class Snapshot
        {
            public int Schema { get; set; } = SnapshotSchema;
            public string Signature { get; set; } = string.Empty;
            public Dictionary<string, long?> Api { get; set; } = new(StringComparer.Ordinal);
            /// <summary>Maintainerr members (N format) → the Maintainerr collection (id) whose delete time governs them. Absent in older snapshots until the next read.</summary>
            public Dictionary<string, int> ApiCollections { get; set; } = new(StringComparer.Ordinal);
            /// <summary>Members (N format) → the bytes leaving frees, as the removal tool says (Reclaimerr only; Maintainerr gives none).</summary>
            public Dictionary<string, long> ApiSizes { get; set; } = new(StringComparer.Ordinal);
            /// <summary>Reclaimerr's films, file by file. Null with Maintainerr, and in older snapshots until the next read, which is then due.</summary>
            public LeavingFilms? Films { get; set; }
            /// <summary>The items of those films (<see cref="LeavingSoonService.FilmsOf"/>), worked out once when somebody looks; not saved.</summary>
            internal Dictionary<string, HashSet<int>>? FilmsOf { get; set; }
            /// <summary>Collection members (N format) → the ids of the leaving collections holding them (sorted, comma-separated).</summary>
            public Dictionary<string, string> Named { get; set; } = new(StringComparer.Ordinal);
            /// <summary>The ids (N format) of the leaving collections the last read found.</summary>
            public List<string> NamedCollections { get; set; } = new();
            public int CollectionsFound { get; set; }
            public long? LastSuccess { get; set; }
            public long? LastAttempt { get; set; }
            public long? NextRefresh { get; set; }
            public int Failures { get; set; }
            public string? LastError { get; set; }
            /// <summary>Counts changed answers.</summary>
            public long Revision { get; set; }
            /// <summary>The last revision published to the tag cache.</summary>
            public long PublishedRevision { get; set; }
            /// <summary>
            /// The items (N format) of films in reads before this one that were not published. Somebody may have been shown their signs,
            /// and an entry that never had one does not differ from this read, so nothing would tell them that it is gone.
            /// </summary>
            public List<string> Shown { get; set; } = new();
        }
    }

    /// <summary>The Leaving soon source state the admin page shows.</summary>
    public sealed class LeavingSoonStatus
    {
        public bool Configured { get; init; }
        /// <summary>Whether the chosen removal tool can be read (its address, and Reclaimerr's token).</summary>
        public bool Maintainerr { get; init; }
        /// <summary>The chosen removal tool: <c>maintainerr</c> or <c>reclaimerr</c>.</summary>
        public string Provider { get; init; } = "maintainerr";
        /// <summary>Whether administrators' item-menu actions are on (the switch and the chosen tool's address).</summary>
        public bool Actions { get; init; }
        /// <summary>The Home Screen Sections row: off, registered, hss-missing, ft-missing, failed or unknown.</summary>
        public string HomeRow { get; init; } = "off";
        public int Collections { get; init; }
        public int CollectionsFound { get; init; }
        public int Items { get; init; }
        public int Dated { get; init; }
        public long? LastSuccess { get; init; }
        public long? LastAttempt { get; init; }
        public long? NextRefresh { get; init; }
        public string? LastError { get; init; }
    }
}
