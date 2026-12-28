using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>One of Maintainerr's collections as its <c>GET /api/collections</c> lists it.</summary>
    public sealed record MaintainerrCollection(int Id, string Title, string? LibraryId, string Type, bool IsActive, bool Manual, int? DeleteAfterDays, int? RadarrSettingsId, int? SonarrSettingsId, bool Deletes = true, bool RulesOff = false, IReadOnlyList<int>? FurtherServers = null);

    /// <summary>One of Maintainerr's Radarr or Sonarr servers (<c>GET /api/settings/radarr|sonarr</c>), with its key for the probe only.</summary>
    public sealed record MaintainerrArrServer(int Id, string Name, string Url, string ApiKey);

    /// <summary>What a resolution ended with: the collection, or why none fits.</summary>
    public sealed record MaintainerrMatch(MaintainerrCollection? Collection, string? Error)
    {
        public static MaintainerrMatch Of(MaintainerrCollection collection) => new(collection, null);
        public static MaintainerrMatch Fail(string error) => new(null, error);
    }

    /// <summary>The state of one item the item menu reads, and the answer of every action.</summary>
    public sealed record MaintainerrItemState
    {
        public string ItemId { get; init; } = string.Empty;
        public bool Marked { get; init; }
        public int? CollectionId { get; init; }
        public string? CollectionName { get; init; }
        public long? DeleteAt { get; init; }
        /// <summary>Whether the item is of a kind the actions handle (movies, series and seasons).</summary>
        public bool Supported { get; init; }
        /// <summary>For administrators, when Jellyfin has the title more than once: what this copy's folder is called that the others' are not.</summary>
        public string? Copy { get; init; }
        /// <summary>For administrators, of a movie in several versions: the one that leaves, or would without one picked, as far as that is known.</summary>
        public string? Version { get; init; }
        /// <summary>Why a mark that the tool accepted did not put the title on its list, or null.</summary>
        public string? Problem { get; init; }
    }

    /// <summary>
    /// The administrator's Maintainerr actions: mark an item for removal (add it to the manual
    /// collection that fits it), keep it (remove it from its collection), postpone its removal
    /// or reset its timer. Every call goes through <see cref="MaintainerrHttp"/> (address guard,
    /// no redirects, timeouts, size cap, <c>X-Api-Key</c>) and ends with a forced Leaving soon
    /// refresh, so badges and the home row follow at once. The plugin never creates a
    /// collection: an item is matched to an existing manual collection of Maintainerr's by its
    /// library, then (several collections on one library) by the Radarr or Sonarr server that
    /// holds it, then by its type. The browser never sees the key, the addresses or the keys of
    /// the *arr servers Maintainerr knows.
    /// </summary>
    public sealed class MaintainerrActions
    {
        /// <summary>Longest postponement Maintainerr accepts (days).</summary>
        public const int MaxPostponeDays = 3650;

        private readonly IHttpClientFactory _http;
        private readonly ILibraryManager _library;
        private readonly LeavingSoonService _leaving;
        private readonly TagCacheService _cache;
        private readonly Logger _logger;
        /// <summary>The collection each item was in that Keep took out of one, for Undo.</summary>
        private readonly BoundedMap<Guid, int> _kept = new(200, TimeSpan.FromHours(1));
        private string? _loggedRedirectHost;

        /// <summary>The request timeout (tests shorten it).</summary>
        internal TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(30);

        public MaintainerrActions(IHttpClientFactory http, ILibraryManager library, LeavingSoonService leaving, TagCacheService cache, Logger logger)
        {
            _http = http;
            _library = library;
            _leaving = leaving;
            _cache = cache;
            _logger = logger;
        }

        /// <summary>Whether the actions are on: the switch, Maintainerr as the removal tool, and a Maintainerr URL.</summary>
        public static bool Enabled(PluginConfiguration? config) => LeavingSoonSources.MaintainerrActionsEnabled(config);

        /// <summary>Maintainerr's type word for an item, or null for a kind the actions do not handle.</summary>
        public static string? MediaType(BaseItem item) => item switch
        {
            Movie => "movie",
            Series => "show",
            Season => "season",
            _ => null,
        };

        /// <summary>The item's state from the last read (cache-only; no Maintainerr call).</summary>
        public MaintainerrItemState State(BaseItem item, PluginConfiguration config, IReadOnlyList<MaintainerrCollection>? collections = null)
        {
            var fact = _leaving.Get(item.Id, config);
            var collectionId = _leaving.CollectionOf(item.Id, config);
            return new MaintainerrItemState
            {
                ItemId = item.Id.ToString("N"),
                Marked = fact != null && fact.Collections == null,
                CollectionId = collectionId,
                CollectionName = collectionId is { } id ? collections?.FirstOrDefault(c => c.Id == id)?.Title : null,
                DeleteAt = fact?.DeleteAt,
                Supported = MediaType(item) != null,
                Copy = MediaType(item) == null ? null : _leaving.CopiesOf(item).Folder(),
            };
        }

        /// <summary>
        /// Pick the manual collection for an item among <paramref name="collections"/>: active manual
        /// collections whose action deletes, of the item's type on the item's library (<paramref name="libraryId"/>, N format);
        /// several of them are told apart by the *arr server that holds the item (<paramref name="servers"/>
        /// lists Maintainerr's servers of a kind, read only then; <paramref name="holds"/> answers true, false,
        /// or null when a server could not be asked). No fit, or more than one, fails with a reason naming the
        /// collections, so the administrator can see what Maintainerr has.
        /// </summary>
        internal static async Task<MaintainerrMatch> MatchAsync(BaseItem item, string? libraryId, IReadOnlyList<MaintainerrCollection> collections, Func<string, Task<IReadOnlyList<MaintainerrArrServer>>> servers, Func<MaintainerrArrServer, string, Task<bool?>> holds, string? rulesError = null)
        {
            var type = MediaType(item);
            if (type == null) return MaintainerrMatch.Fail("Only movies, series and seasons can be marked.");
            var manual = collections.Where(c => c.IsActive && c.Manual && c.Deletes).ToList();
            if (manual.Count == 0) return MaintainerrMatch.Fail(NoManualCollection(collections, rulesError));
            var typed = manual.Where(c => c.Type == type).ToList();
            if (typed.Count == 0) return MaintainerrMatch.Fail($"Maintainerr has no manual collection for {type}s (it has: {Names(manual)}).");
            var inLibrary = libraryId == null ? typed : typed.Where(c => c.LibraryId != null && string.Equals(c.LibraryId.Replace("-", string.Empty), libraryId, StringComparison.OrdinalIgnoreCase)).ToList();
            if (inLibrary.Count == 0) return MaintainerrMatch.Fail($"No Maintainerr manual collection is on this item's library (the {type} collections are: {Names(typed)}).");
            // A Use rules off collection beside a Custom collection (manualCollection) on one library: the former is the one meant for marking by hand.
            if (inLibrary.Count > 1 && inLibrary.Any(c => c.RulesOff) && inLibrary.Any(c => !c.RulesOff)) inLibrary = inLibrary.Where(c => c.RulesOff).ToList();
            if (inLibrary.Count == 1) return MaintainerrMatch.Of(inLibrary[0]);

            // Several collections on one library: the one whose *arr server has the item.
            var known = await servers(type == "movie" ? "radarr" : "sonarr").ConfigureAwait(false);
            var owned = new List<MaintainerrCollection>();
            var unknown = false;
            foreach (var candidate in inLibrary)
            {
                var server = known.FirstOrDefault(s => s.Id == (type == "movie" ? candidate.RadarrSettingsId : candidate.SonarrSettingsId));
                if (server == null) { unknown = true; continue; }
                var answer = await holds(server, type).ConfigureAwait(false);
                if (answer == true) owned.Add(candidate);
                else if (answer == null) unknown = true;
            }

            if (owned.Count == 1) return MaintainerrMatch.Of(owned[0]);
            if (owned.Count > 1) return MaintainerrMatch.Fail($"Several Maintainerr collections fit this item ({Names(owned)}): more than one Radarr/Sonarr server has it.");
            return MaintainerrMatch.Fail(unknown
                ? $"Several Maintainerr collections fit this item ({Names(inLibrary)}) and their Radarr/Sonarr servers could not be asked which one holds it."
                : $"Several Maintainerr collections fit this item ({Names(inLibrary)}) but none of their Radarr/Sonarr servers has it.");
        }

        /// <summary>The "no manual collection" reason, with what Maintainerr did return so the administrator can see which condition failed.</summary>
        private static string NoManualCollection(IReadOnlyList<MaintainerrCollection> collections, string? rulesError = null)
        {
            const string Hint = "A manual collection comes from a Maintainerr rule with 'Use rules' off; the rule must also be active and its action must delete files.";
            if (collections.Count == 0) return "Maintainerr returned no collections. " + Hint;
            var found = string.Join(", ", collections.Take(5).Select(c => $"{c.Title} ({(c.Manual ? "manual" : "not manual")}, {(c.IsActive ? "active" : "inactive")}{(c.Deletes ? "" : ", does not delete")})"));
            if (collections.Count > 5) found += ", ...";
            return $"Maintainerr has no active manual collection that deletes. It returned {collections.Count}: {found}. {Hint}" + (rulesError == null ? string.Empty : $" Maintainerr's rule groups could not be read ({rulesError}), so rules with 'Use rules' off could not be recognised.");
        }

        private static string Names(IEnumerable<MaintainerrCollection> collections) => string.Join(", ", collections.Select(c => c.Title));

        /// <summary>The movie's version (media source) picked on the item page, or null when none was sent or the movie has no such version.</summary>
        internal static MediaSourceInfo? FindVersion(BaseItem item, string? mediaSourceId)
        {
            if (string.IsNullOrWhiteSpace(mediaSourceId) || item is not Movie movie) return null;
            var wanted = mediaSourceId.Replace("-", string.Empty, StringComparison.Ordinal);
            try { return movie.GetMediaSources(false).FirstOrDefault(s => string.Equals(s.Id?.Replace("-", string.Empty, StringComparison.Ordinal), wanted, StringComparison.OrdinalIgnoreCase)); }
            catch (Exception ex) when (ex is not OperationCanceledException) { return null; }
        }

        /// <summary>
        /// Whether a version was picked that this movie does not have (any more). The movie's own id is always it. What is done to the
        /// movie instead would reach a file nobody picked.
        /// </summary>
        internal static bool VersionGone(BaseItem item, string? mediaSourceId)
            => item is Movie && !string.IsNullOrWhiteSpace(mediaSourceId) && FindVersion(item, mediaSourceId) == null && !(Guid.TryParse(mediaSourceId, out var own) && own == item.Id);

        private static string FileName(string? path) => (path ?? string.Empty).Split('/', '\\').LastOrDefault() ?? string.Empty;

        /// <summary>
        /// Whether a Radarr movie's file is the picked version: the same file name (Radarr and Jellyfin may mount the
        /// library at different paths). True when either side gives no file name to compare.
        /// </summary>
        internal static bool FileMatchesVersion(JsonElement movie, MediaSourceInfo version)
        {
            if (!movie.TryGetProperty("movieFile", out var file) || file.ValueKind != JsonValueKind.Object) return true;
            var path = file.TryGetProperty("path", out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() : null;
            var wanted = FileName(version.Path);
            if (string.IsNullOrEmpty(path) || wanted.Length == 0) return true;
            return string.Equals(FileName(path), wanted, StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Add the item to the manual collection that fits it, then refresh the facts. <paramref name="mediaSourceId"/>
        /// is the version picked on the item page: when one library has a collection per Radarr (4K and 1080p), the
        /// one whose Radarr holds that version's file is chosen. A version that is gone is refused, and so is a copy that Maintainerr
        /// might not be the one to delete (<see cref="EnsureHeldAsync"/>). <paramref name="undo"/> takes a Keep back instead: the
        /// item returns to the collection it was in. Maintainerr's servers are asked at most once, and not for a title that Jellyfin has once.
        /// </summary>
        public async Task<MaintainerrItemState> MarkAsync(BaseItem item, PluginConfiguration config, CancellationToken token, string? mediaSourceId = null, bool undo = false)
        {
            var type = MediaType(item) ?? throw new ActionException("Only movies, series and seasons can be marked.");
            var (collections, rulesError) = await GetCollectionsWithRulesAsync(config, token).ConfigureAwait(false);
            var existing = await MembershipAsync(item, config, token).ConfigureAwait(false);
            if (existing != null && collections.Any(c => c.Id == existing)) throw new ActionException("This item is already marked for removal.");
            string? version = null;
            if (!undo || !_kept.TryGetValue(item.Id, out var was) || collections.FirstOrDefault(c => c.Id == was) is not { } collection)
            {
                var copies = _leaving.CopiesOf(item, FindVersion(item, mediaSourceId));
                var servers = new RemovalServers(_http, _logger, "Maintainerr", copies.Title, token);
                Task<IReadOnlyList<MaintainerrArrServer>?>? listed = null;
                Task<IReadOnlyList<MaintainerrArrServer>?> Known() => listed ??= GetArrServersAsync(config, copies.Title is Movie ? "radarr" : "sonarr", token);
                var match = await MatchAsync(item, ItemLibraryResolver.Resolve(_library, item), collections, async _ => await Known().ConfigureAwait(false) ?? [], (server, _) => HoldsAsync(server, copies, servers), rulesError).ConfigureAwait(false);
                var gone = VersionGone(item, mediaSourceId) ? "This version is not there any more, so nothing was marked. Open the movie again and choose another one." : null;
                collection = match.Collection ?? throw new ActionException(string.Join(' ', new[] { gone, match.Error }.OfType<string>()));
                if (gone != null) throw new ActionException(gone);
                version = await EnsureHeldAsync(copies, collection, Known, servers).ConfigureAwait(false);
            }

            await SendAsync(config, HttpMethod.Post, "/api/collections/media/add", new { action = 0, mediaId = item.Id.ToString("N"), context = new { id = item.Id.ToString("N"), type }, collectionId = collection.Id }, token).ConfigureAwait(false);
            _kept.Remove(item.Id);
            _logger.Info($"[Maintainerr] {(undo ? "Put back" : "Marked")} '{item.Name}' for removal in collection '{collection.Title}'.");
            var (state, read) = await AfterAsync(item, config, collections, token).ConfigureAwait(false);
            // Older versions of Maintainerr answer that all is well also when they added nothing. (A list that could not be read again says nothing.)
            if (read && !state.Marked) _logger.Warning($"[Maintainerr] '{item.Name}' is not on the list after it was marked.");
            return state with { Version = version, Problem = read && !state.Marked ? "Maintainerr did not add this title to its list, so nothing was marked." : null };
        }

        /// <summary>
        /// Refuses to mark a copy that Maintainerr might not be the one to delete, and answers what the version is called that it will.
        /// Maintainerr deletes what the collection's Radarr or Sonarr has under the title's number, and what each further server of the collection has. Of a
        /// title that Jellyfin has once, that is the title. Else every one of them must surely hold this very copy (<see cref="RemovalCopies"/>).
        /// </summary>
        private static async Task<string?> EnsureHeldAsync(TitleCopies copies, MaintainerrCollection collection, Func<Task<IReadOnlyList<MaintainerrArrServer>?>> known, RemovalServers servers)
        {
            if (!copies.Several) return null;
            var (service, title) = copies.Title is Movie ? ("Radarr", "movie") : ("Sonarr", "series");
            if ((copies.Title is Movie ? collection.RadarrSettingsId : collection.SonarrSettingsId) is not { } main)
            {
                // Maintainerr then goes by the title's Jellyfin id: that is not its twin, but it is all of its versions.
                if (!copies.OneVersion) return null;
                throw new ActionException($"The Maintainerr collection {collection.Title} has no Radarr, so Maintainerr knows this movie only as a whole and not the version chosen here. Nothing was marked.");
            }

            var one = copies.Twins is { Count: 0 } ? "version" : "copy";
            var which = $"which {one} of this {title}";
            var unsure = new ActionException($"Could not tell {which} {service} holds, so nothing was marked. You can mark it in Maintainerr.");
            var notAsked = new ActionException($"{service} could not be asked {which} it holds, so nothing was marked. Try again, or mark it in Maintainerr.");
            if (!servers.CanAsk) throw unsure;
            var listed = await known().ConfigureAwait(false) ?? throw notAsked;
            var held = new List<CopyFile>();
            foreach (var id in (collection.FurtherServers ?? []).Prepend(main).Distinct())
            {
                var server = listed.FirstOrDefault(s => s.Id == id) ?? throw unsure;
                var files = await servers.FilesAsync(server).ConfigureAwait(false) ?? throw notAsked;
                // A further server without the title has nothing to delete.
                if (id != main && await servers.HeldAsync(server).ConfigureAwait(false) is { Count: 0 }) continue;
                switch (copies.Tell(files))
                {
                    case HeldCopy.This: held.AddRange(files); break;
                    case HeldCopy.Another: throw new ActionException($"{service} holds another {one} of this {title}, so nothing was marked: Maintainerr would remove that one.");
                    default: throw unsure;
                }
            }

            return copies.NameOf(held);
        }

        /// <summary>Remove the item from its Maintainerr collection (Keep), then refresh the facts.</summary>
        public async Task<MaintainerrItemState> UnmarkAsync(BaseItem item, PluginConfiguration config, CancellationToken token)
        {
            var type = MediaType(item) ?? throw new ActionException("Only movies, series and seasons can be kept.");
            var collections = await GetCollectionsAsync(config, token).ConfigureAwait(false);
            var collectionId = await MembershipAsync(item, config, token).ConfigureAwait(false);
            if (collectionId == null) throw new ActionException("This item is not marked for removal.");
            await SendAsync(config, HttpMethod.Post, "/api/collections/media/add", new { action = 1, mediaId = item.Id.ToString("N"), context = new { id = item.Id.ToString("N"), type }, collectionId }, token).ConfigureAwait(false);
            _kept[item.Id] = collectionId.Value;
            _logger.Info($"[Maintainerr] Kept '{item.Name}' (removed from collection {collectionId}).");
            return (await AfterAsync(item, config, collections, token).ConfigureAwait(false)).State;
        }

        /// <summary>
        /// Move the item's removal later by <paramref name="days"/> (1 to <see cref="MaxPostponeDays"/>), or
        /// restart its timer from today when null, then refresh the facts. Maintainerr never moves a removal
        /// sooner.
        /// </summary>
        public async Task<MaintainerrItemState> PostponeAsync(BaseItem item, int? days, PluginConfiguration config, CancellationToken token)
        {
            if (MediaType(item) == null) throw new ActionException("Only movies, series and seasons can be postponed.");
            if (days is { } d && (d < 1 || d > MaxPostponeDays)) throw new ActionException($"Days must be between 1 and {MaxPostponeDays}.");
            var collections = await GetCollectionsAsync(config, token).ConfigureAwait(false);
            var collectionId = await MembershipAsync(item, config, token).ConfigureAwait(false);
            if (collectionId == null) throw new ActionException("This item is not marked for removal.");
            object body = days is { } n ? new { collectionId, mediaId = item.Id.ToString("N"), days = n } : new { collectionId, mediaId = item.Id.ToString("N") };
            await SendAsync(config, HttpMethod.Post, "/api/collections/media/postpone", body, token).ConfigureAwait(false);
            _logger.Info(days is { } p ? $"[Maintainerr] Postponed '{item.Name}' by {p} days." : $"[Maintainerr] Reset the removal timer of '{item.Name}'.");
            return (await AfterAsync(item, config, collections, token).ConfigureAwait(false)).State;
        }

        /// <summary>Maintainerr's collections, now, as <c>GET /api/collections</c> lists them.</summary>
        public async Task<IReadOnlyList<MaintainerrCollection>> GetCollectionsAsync(PluginConfiguration config, CancellationToken token)
        {
            using var doc = await SendAsync(config, HttpMethod.Get, "/api/collections", null, token).ConfigureAwait(false);
            return ParseCollections(doc.RootElement);
        }

        /// <summary>
        /// The collections plus, for Mark, the rule groups' view of which are manual. Maintainerr 3.x keeps "Use rules" off
        /// on the rule group, not on <c>/api/collections</c>. The second value is why the rule groups could not be read (null when they were),
        /// so a failed or slow read leaves the collections as listed and never marks or unmarks anything.
        /// </summary>
        internal async Task<(IReadOnlyList<MaintainerrCollection> Collections, string? RulesError)> GetCollectionsWithRulesAsync(PluginConfiguration config, CancellationToken token)
        {
            var collections = await GetCollectionsAsync(config, token).ConfigureAwait(false);
            try
            {
                using var rules = await SendAsync(config, HttpMethod.Get, "/api/rules", null, token).ConfigureAwait(false);
                return (MarkRulelessAsManual(collections, rules.RootElement), null);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !token.IsCancellationRequested)
            {
                var why = MaintainerrHttp.Describe(ex);
                _logger.Warning($"[Maintainerr] Could not read the rule groups ({why}); only collections flagged manual are used.");
                return (collections, why);
            }
        }

        /// <summary>
        /// Flag as manual each collection whose rule group (<c>GET /api/rules</c>) has <c>useRules</c> off: its items are added by hand,
        /// which is what Maintainerr 3.x calls a manual rule. Collections already flagged manual (<c>manualCollection</c>) stay so.
        /// </summary>
        internal static IReadOnlyList<MaintainerrCollection> MarkRulelessAsManual(IReadOnlyList<MaintainerrCollection> collections, JsonElement rules)
        {
            var list = rules;
            if (rules.ValueKind == JsonValueKind.Object)
            {
                list = default;
                foreach (var name in new[] { "data", "items", "results" })
                {
                    if (rules.TryGetProperty(name, out var inner) && inner.ValueKind == JsonValueKind.Array) { list = inner; break; }
                }
            }

            if (list.ValueKind != JsonValueKind.Array) return collections;
            var manualIds = new HashSet<int>();
            foreach (var group in list.EnumerateArray())
            {
                if (group.ValueKind != JsonValueKind.Object) continue;
                if (!group.TryGetProperty("useRules", out var use) || use.ValueKind != JsonValueKind.False) continue;
                var id = RemovalToolJson.Int(group, "collectionId");
                if (id == null && group.TryGetProperty("collection", out var inline) && inline.ValueKind == JsonValueKind.Object) id = RemovalToolJson.Int(inline, "id");
                if (id is { } found) manualIds.Add(found);
            }

            return manualIds.Count == 0 ? collections : collections.Select(c => manualIds.Contains(c.Id) ? c with { Manual = true, RulesOff = true } : c).ToList();
        }

        /// <summary>Read <c>GET /api/collections</c> into the fields the resolver needs.</summary>
        internal static IReadOnlyList<MaintainerrCollection> ParseCollections(JsonElement root)
        {
            var list = root;
            if (root.ValueKind == JsonValueKind.Object)
            {
                list = default;
                foreach (var name in new[] { "data", "items", "collections", "results" })
                {
                    if (root.TryGetProperty(name, out var inner) && inner.ValueKind == JsonValueKind.Array) { list = inner; break; }
                }
            }

            if (list.ValueKind != JsonValueKind.Array) throw new JsonException("Expected a list of collections");
            var result = new List<MaintainerrCollection>();
            foreach (var c in list.EnumerateArray())
            {
                if (RemovalToolJson.Int(c, "id") is not { } id) continue;
                var type = c.TryGetProperty("type", out var t) ? t.ValueKind == JsonValueKind.String ? (t.GetString() ?? "").Trim().ToLowerInvariant() : t.ValueKind == JsonValueKind.Number && t.TryGetInt32(out var n) ? n switch { 1 => "movie", 2 => "show", 3 => "season", 4 => "episode", _ => "unknown" } : "unknown" : "unknown";
                result.Add(new MaintainerrCollection(
                    id,
                    c.TryGetProperty("title", out var title) && title.ValueKind == JsonValueKind.String ? title.GetString() ?? ("Collection " + id) : "Collection " + id.ToString(CultureInfo.InvariantCulture),
                    c.TryGetProperty("libraryId", out var lib) && lib.ValueKind == JsonValueKind.String ? lib.GetString() : null,
                    type,
                    !(c.TryGetProperty("isActive", out var active) && active.ValueKind == JsonValueKind.False),
                    c.TryGetProperty("manualCollection", out var manual) && manual.ValueKind == JsonValueKind.True,
                    c.TryGetProperty("deleteAfterDays", out var days) && days.ValueKind == JsonValueKind.Number && days.TryGetInt32(out var dd) ? dd : null,
                    RemovalToolJson.Int(c, "radarrSettingsId"),
                    RemovalToolJson.Int(c, "sonarrSettingsId"),
                    LeavingSoonService.Deletes(c),
                    // Maintainerr repeats the deletion on these.
                    FurtherServers: c.TryGetProperty("additionalArrSettingsIds", out var further) && further.ValueKind == JsonValueKind.Array ? further.EnumerateArray().Where(v => v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out _)).Select(v => v.GetInt32()).ToList() : null));
            }

            return result;
        }

        /// <summary>Maintainerr's servers of a kind, or null when it did not say.</summary>
        private async Task<IReadOnlyList<MaintainerrArrServer>?> GetArrServersAsync(PluginConfiguration config, string kind, CancellationToken token)
        {
            try
            {
                using var doc = await SendAsync(config, HttpMethod.Get, "/api/settings/" + kind, null, token).ConfigureAwait(false);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) return null;
                var servers = new List<MaintainerrArrServer>();
                foreach (var s in doc.RootElement.EnumerateArray())
                {
                    if (s.ValueKind != JsonValueKind.Object || RemovalToolJson.Int(s, "id") is not { } id) continue;
                    var url = s.TryGetProperty("url", out var u) && u.ValueKind == JsonValueKind.String ? u.GetString() ?? "" : "";
                    var key = s.TryGetProperty("apiKey", out var k) && k.ValueKind == JsonValueKind.String ? k.GetString() ?? "" : "";
                    var name = s.TryGetProperty("serverName", out var sn) && sn.ValueKind == JsonValueKind.String ? sn.GetString() ?? kind : kind;
                    servers.Add(new MaintainerrArrServer(id, name, url.Trim().TrimEnd('/'), key));
                }

                return servers;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.Warning($"[Maintainerr] Could not read the {kind} servers ({MaintainerrHttp.Describe(ex)}); collections on one library cannot be told apart, nor copies of one title.");
                return null;
            }
        }

        /// <summary>
        /// Whether a Radarr/Sonarr server of Maintainerr's holds the item: for a movie whose version was picked, that version's file, and with
        /// several copies not another one of them. Null when it could not say.
        /// </summary>
        private static async Task<bool?> HoldsAsync(MaintainerrArrServer server, TitleCopies copies, RemovalServers servers)
        {
            if (await servers.HeldAsync(server).ConfigureAwait(false) is not { } held) return null;
            if (!held.Any(m => copies.Picked == null || FileMatchesVersion(m, copies.Picked))) return false;
            if (!copies.Several) return true;
            return await servers.FilesAsync(server).ConfigureAwait(false) is { } files ? copies.Tell(files) != HeldCopy.Another : null;
        }

        /// <summary>
        /// The collection holding the item: the last read's, or a fresh read's when that read does not list the
        /// item (marked since, in Maintainerr itself, or by an older snapshot without collection ids).
        /// </summary>
        private async Task<int?> MembershipAsync(BaseItem item, PluginConfiguration config, CancellationToken token)
        {
            var known = _leaving.CollectionOf(item.Id, config);
            if (known != null) return known;
            await _leaving.RefreshAsync(config, force: true, token).ConfigureAwait(false);
            return _leaving.CollectionOf(item.Id, config);
        }

        /// <summary>The item's state after an action, and whether it is as Maintainerr's list says now.</summary>
        private async Task<(MaintainerrItemState State, bool Read)> AfterAsync(BaseItem item, PluginConfiguration config, IReadOnlyList<MaintainerrCollection> collections, CancellationToken token)
        {
            var read = false;
            // The facts are read again now (the answer needs them); stamping the tag cache happens in the background, so the
            // answer never waits for the cache's rebuild lock (a rebuild after a restart can hold it for minutes).
            try { read = await _leaving.ReadAgainAsync(config, token).ConfigureAwait(false); _cache.QueueLeavingPublish(); }
            catch (Exception ex) when (ex is not OperationCanceledException) { _logger.Warning($"[Maintainerr] The refresh after an action failed: {ex.Message}"); }
            return (State(item, config, collections), read);
        }

        private async Task<JsonDocument> SendAsync(PluginConfiguration config, HttpMethod method, string path, object? body, CancellationToken token)
        {
            var baseUrl = MaintainerrHttp.BaseUrl(config) ?? throw new ActionException("No Maintainerr URL is set.");
            return await MaintainerrHttp.SendAsync(_http, config, method, baseUrl + path, body == null ? null : JsonSerializer.Serialize(body), Timeout, LogRedirect, token).ConfigureAwait(false);
        }

        private void LogRedirect(Uri from, Uri? location)
        {
            var host = location == null ? "(no location)" : !location.IsAbsoluteUri ? from.Host : location.Host;
            if (string.Equals(_loggedRedirectHost, host, StringComparison.OrdinalIgnoreCase)) return;
            _loggedRedirectHost = host;
            _logger.Warning($"[Maintainerr] Maintainerr answered with a redirect to host '{host}'; redirects are not followed, so set the Maintainerr URL to the final address.");
        }

        /// <summary>A refusal with a reason for the administrator (never the URL or key).</summary>
        public sealed class ActionException : Exception
        {
            public ActionException(string message) : base(message)
            {
            }

            /// <summary>Whether anyone may read the reason: it is about what they asked for or their own account, not about how the tool is set up or failed.</summary>
            public bool ForEveryone { get; init; }

            /// <summary>Whether the tool turned the title down (it is protected or already asked for), rather than failed.</summary>
            public bool TitleRefused { get; init; }
        }
    }
}
