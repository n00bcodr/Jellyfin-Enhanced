using System.Collections.Concurrent;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using MediaBrowser.Controller;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests.Architecture;

/// <summary>
/// What lives as long as the server and starts empty grows with what is put into it: it is a <see cref="BoundedMap{TKey,TValue}"/>, or
/// it is named here with what keeps it small. A property that can be set belongs to a document that is replaced as a whole, and is not looked at.
/// </summary>
public class MemoryLimitsTests
{
    private static readonly Dictionary<string, string[]> Known = new(StringComparer.Ordinal)
    {
        ["one for each account, forgotten with it or a few words long"] =
        [
            "HiddenContentResponseFilter._hcGenerations", "LivePushService._waiting", "LiveState._rights", "LiveState._userAnswers", "LiveState._users",
            "ReviewAuthorCache._entries", "SeerrCaches._userCache", "SeerrCaches._userIdCache", "SeriesAnswers._users", "SpoilerIdentityService._markerMap",
            "SpoilerSeerrPendingPromoter._unread", "SpoilerUserResolver._corruptionLog", "SpoilerUserResolver._lastReadState", "SpoilerUserResolver._userStateCache", "SpoilerUserResolver._userStateGeneration", "SpoilerUserResolver._userStateReads",
            "TagCacheService._reviewedTitles", "TagCacheService._tagCacheReaders", "TagCacheService._userDemand", "UserConfigurationManager._userFileLocks",
        ],
        ["has a limit of its own where it is filled"] =
        [
            "AnilistReviewsService._cache", "Answers._numbersOf", "Answers.ByNumber", "ArrActionService._monitorLocks", "ArrReleaseHandles._listings", "BoundedMap._byUse", "BoundedMap._entries",
            "BridgeImportReadiness._byItem", "BridgeImportReadiness._byPath", "CompositeImageCache._lruEntries", "CompositeImageCache._lruOrder", "DoesTheDogDieService._cache", "Entry.Items",
            "ImageBlurService._cache", "JeSeerrController._pollLogDedup", "JellyfinBridge._active", "JellyfinBridge._late", "JellyfinBridge._pending", "LanguageFlagRules.Memo",
            "LargeReadLog._reported", "MdblistService._cache", "NativeStatusRefreshService._snapshots", "NumberedTitles._questions", "OutageLog._reported", "PosterTagAssets._logos",
            "PosterTagAssets._qualityImages", "PosterTagDataProvider._memo", "PosterTagSettingsProvider._cache", "PosterTagText._fallbacks", "PosterTagText._layouts",
            "PosterTagText._shapes", "PosterTagTileCache._lru", "PosterTagTileCache._map", "PosterTagUserCache._cache", "PureMemo._known",
            "ReviewTranslationService._cache", "ReviewTranslationService._clientUse", "ScriptInjectionStartupFilter._cache", "SeerrCaches._avatarCache", "SeerrCaches._tmdbEnrichmentCache",
            "SeerrParentalFilter._certCache", "SeriesAnswers._slots", "SharedRead._entries", "Shelf._entries", "Shelf._order", "SilentServiceHandler.Services",
            "SpoilerSeerrRedactor._indexes", "SpoilerUserResolver._collectionScopeCache", "StatusTagsSeriesService._upstreamStarts", "TagCacheService._tombstones", "TagLogoService._images",
            "TagLogoService._upstreamStarts", "TmdbResponseCache._entries", "TmdbResponseCache._lru", "UserIdentityCache._entries", "WikidataAwardsService._cache",
        ],
        ["what is old goes when something is added, or with the next look at the clock"] =
        [
            "ArrArrivalService._reads", "ArrArrivalService._state", "ArrQueueSnapshot._queues", "AutoMovieRequestMonitor._checkedSessions", "AutoMovieRequestService._requestedMovies",
            "AutoSeasonRequestMonitor._checkedSessions", "AutoSeasonRequestService._requestedSeasons", "DestinationState.Disappeared", "DestinationState.Episodes", "DestinationState.HiddenDownloads",
            "DestinationState.RefusedTitles", "DestinationState.Seen", "DestinationState.Titles", "JellyfinBridge._validationBackoff", "SeerrParentalFilter._markMissing", "SeerrParentalFilter._tagFetchFailedAt",
            "TagCacheService._userAccessCache", "TagLogoService._imageFailures", "TagLogoService._knownFiles", "TagLogoService._lookups",
        ],
        ["only what is under way at this moment"] =
        [
            "AnilistReviewsService._inFlight", "ArrOrphanLookup.InFlight", "AutoSeasonRequestService._seriesDetailsInFlight", "CompositeImageCache._inFlight",
            "DoesTheDogDieService._inFlight", "HistoryRead.Episodes", "HistoryRead.Imports", "ImageBlurService._resizing",
            "MdblistService._inFlight", "MdblistService._lookedUpAlone", "MovieVersionIndex._duringRead", "PosterTagDataProvider._building", "RequestedTitleFetches.InFlight", "SeerrCaches._tmdbEnrichmentInFlight",
            "SeerrParentalFilter._inFlight", "SeerrResponseCache._underway", "SeerrUserListDownloads._userListFlights", "SpoilerLibraryAddAutoEnabler._primaryOf", "SpoilerLibraryAddAutoEnabler._queue",
            "SpoilerLibraryAddAutoEnabler._retries", "SpoilerSeerrPendingPromoter._activeSweeps", "SpoilerSeerrPendingPromoter._arrivals", "SpoilerSeerrPendingPromoter._withdrawn", "TagCachePendingChanges._applying", "TagCacheService._accessFlights",
            "TagCacheService._accessWarms", "TagCacheService._afterSaveWaiting", "TagCacheService._newTitles", "TagLogoService._imageFetches", "TmdbResponseCache._inFlight",
            "WatchlistMonitor._requestsInFlight", "WikidataAwardsService._inFlight",
        ],
        ["one for each address or key an administrator typed"] =
        [
            "JeDetailsProvidersController._arrLinksInstanceGates", "ReclaimerrActions._lists", "SeerrDetailGate.Gates", "StatusTagsScenesService._providerRetry", "WatchlistMonitor._requestsCache",
        ],
        ["made whole from the settings, a file or the library, and replaced by the next"] =
        [
            "CustomTagMatcher._byCollection", "CustomTagMatcher._byTag", "Detected.Labels", "GuardIndex.Movies", "GuardIndex.Series",
            "HideContext.ItemIdScopes", "HideContext.SeriesIdScopes", "JellyfinBridge._mappings", "LeavingSoonService._tmdbIndex",
            "MdblistPosterScales._maximums", "PosterTagSettings._itemVariants", "QualityTagImageSet._images", "SeerrAllowedTagExclusions._patterns", "SpoilerAutoEnableFilter._cachedIds",
            "TagCachePieces._full", "TagHiddenSet._labels", "TagStyleSet.NoEntries", "TagStyleSet.NoPresets", "TagTextSet._texts",
            "UserAccess.Ids", "UserSpoilerBlur._collections", "UserSpoilerBlur._movies", "UserSpoilerBlur._pendingTmdb", "UserSpoilerBlur._series",
        ],
        ["one for each title, picture or language of the library"] =
        [
            "ArrivingTitles._arriving", "ArrivingTitles._settled", "AwardTagsService._lists", "AwardTagsService._titles", "LanguageIdentities._identities",
            "MatroskaLanguageCache._files", "MovieVersionIndex._primaryOf", "MovieVersionIndex._versionsOf", "SpoilerNextUnwatchedService._merged", "SpoilerSeerrPendingPromoter._pendingUsersByKey",
            "StatusTagsScenesService._snapshots", "TagCachePendingChanges._pending", "TagCacheService._buildingCache", "TagCacheService._cache", "TagCacheService._collectionEntrylessLanguages",
            "TagCacheService._collectionMemberChanges", "TagCacheService._collectionMembers", "TagCacheService._collectionsAwaitingBuild", "TagCacheService._failedBuilds", "TagCacheService._firstStored",
            "TagCacheService._memberCollections", "TagCacheService._pendingLogoOwners", "TagCacheService._pendingRatingOwners", "TagCacheService._pendingScenes", "TagCacheService._savedCache",
            "TagCacheService._serializedItems", "TagCacheService._unsavedKeys",
        ],
        ["one for each thing JE brings with it or the computer has"] =
        [
            "CdnAssetService._bundledCache", "ClientScriptBundle._groupPieces", "FeatureTaskTriggers._seen", "PosterTagAssets._flagCodes", "PosterTagAssets._flags",
            "PosterTagAssets._icons", "PosterTagAssets._sourceLogos", "PosterTagAssets._vectorIcons", "PosterTagText._fallbackFaces", "PosterTagText._shapers",
            "TagCacheService._afterSave", "TagCacheService._afterSaveBegan", "UsageEventCounterService._counters",
        ],
    };

    private static readonly HashSet<Type> Growing =
    [
        typeof(ConcurrentDictionary<,>), typeof(ConcurrentQueue<>), typeof(ConcurrentBag<>), typeof(ConcurrentStack<>), typeof(Dictionary<,>), typeof(HashSet<>),
        typeof(List<>), typeof(LinkedList<>), typeof(Queue<>), typeof(Stack<>), typeof(SortedDictionary<,>), typeof(SortedList<,>), typeof(SortedSet<>), typeof(OrderedDictionary<,>),
    ];

    private static readonly Assembly Plugin = typeof(PluginServiceRegistrator).Assembly;

    [Fact]
    public void WhatLivesAsLongAsTheServerHasALimit()
    {
        var named = Known.SelectMany(group => group.Value).ToList();
        var found = Plugin.GetTypes().Where(type => !IsGenerated(type)).SelectMany(type => Fields(type, BindingFlags.Static)).Where(StartsEmpty)
            .Concat(LongLived().SelectMany(type => Fields(type, BindingFlags.Instance)))
            .Select(Name).Distinct(StringComparer.Ordinal).ToList();

        var unnamed = found.Except(named, StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        Assert.True(unnamed.Count == 0, "These can grow for as long as the server runs. Make each a BoundedMap, or name it in MemoryLimitsTests with what keeps it small:\n" + string.Join('\n', unnamed));
        var gone = named.Except(found, StringComparer.Ordinal).ToList();
        Assert.True(gone.Count == 0, "Named in MemoryLimitsTests but not there any more:\n" + string.Join('\n', gone));
    }

    private static string Name(FieldInfo field)
    {
        var type = field.DeclaringType!.Name.Split('`')[0];
        return $"{type}.{(field.Name.StartsWith('<') ? field.Name[1..field.Name.IndexOf('>', StringComparison.Ordinal)] : field.Name)}";
    }

    private static IEnumerable<FieldInfo> Fields(Type type, BindingFlags kind)
        => type.GetFields(kind | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly).Where(field => field.FieldType.IsGenericType && Growing.Contains(field.FieldType.GetGenericTypeDefinition()))
            .Where(field => !field.Name.StartsWith('<') || type.GetProperty(Name(field).Split('.')[1], kind | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly)?.SetMethod == null);

    private static bool IsGenerated(Type type) => type.Name.Contains('<', StringComparison.Ordinal) || type.IsDefined(typeof(CompilerGeneratedAttribute), false);

    /// <summary>The services there is one of, what static fields hold, and the plugin's own classes these are made of.</summary>
    private static HashSet<Type> LongLived()
    {
        var services = new ServiceCollection();
        new PluginServiceRegistrator().RegisterServices(services, Mock.Of<IServerApplicationHost>());
        var found = new HashSet<Type>();
        var shared = Plugin.GetTypes().Where(type => !IsGenerated(type))
            .SelectMany(type => type.GetFields(BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly)).Select(field => field.FieldType);
        var next = new Queue<Type>(services.Where(service => service.Lifetime == ServiceLifetime.Singleton && !service.IsKeyedService)
            .Select(service => service.ImplementationType ?? service.ImplementationInstance?.GetType() ?? service.ServiceType).Concat(shared));
        while (next.TryDequeue(out var type))
        {
            if (type.IsGenericParameter || typeof(Delegate).IsAssignableFrom(type)) continue;
            // What a Lazy or a map holds lives as long as it does.
            foreach (var held in type.GetGenericArguments()) next.Enqueue(held);
            if (type.GetElementType() is { } element) next.Enqueue(element);
            if (type.Assembly != Plugin || !type.IsClass) continue;
            if (!found.Add(type.IsGenericType ? type.GetGenericTypeDefinition() : type)) continue;
            foreach (var field in type.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)) next.Enqueue(field.FieldType);
        }

        return found;
    }

    /// <summary>Whether a static field is made without entries; one that is made with them is a table nobody adds to.</summary>
    private static bool StartsEmpty(FieldInfo field)
    {
        var name = Regex.Escape(Name(field).Split('.')[1]);
        var declaring = field.DeclaringType!;
        var type = new Regex($@"\b(?:class|struct|record)\s+{Regex.Escape(declaring.Name.Split('`')[0])}\b", RegexOptions.CultureInvariant);
        var outer = Arch.Outermost(declaring);
        if (outer.IsGenericType) outer = outer.GetGenericTypeDefinition();
        IEnumerable<string> candidates = outer.FullName is { } full && SourceFolders.TypeFiles.TryGetValue(full, out var files)
            ? files.Select(path => SourceFolders.BlankedByPath[path])
            : SourceFolders.BlankedSources.Select(s => s.Code);
        var made = candidates.Where(source => type.IsMatch(source))
            .Select(source => Regex.Match(source, $@"\s{name}\s*(?:\{{[^}}]*\}}\s*)?(?<with>=(?!>)[^;]*)?;", RegexOptions.CultureInvariant)).FirstOrDefault(match => match.Success);
        return made is not { } match || !match.Groups["with"].Success
            || Regex.IsMatch(match.Groups["with"].Value, @"^=\s*(?:null!?|\[\s*\]|new\b[^({]*\(\s*(?:[^,{]*Comparer[^,{]*|\d+)?\s*\))\s*\z", RegexOptions.CultureInvariant);
    }
}
