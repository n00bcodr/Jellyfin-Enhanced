using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;

namespace JE.Tests.Features.ArrSearch;

/// <summary>In-memory bridge library. Discovery, on-disk stamps and read-back metadata are independently controlled.</summary>
internal sealed class FakeLibraryAccess : IJellyfinLibraryAccess
{
    public List<JfLibraryRoot> Libs { get; } = [];
    public Dictionary<string, JfPathItem> Items { get; } = new(StringComparer.Ordinal);
    public Dictionary<Guid, JfItemFacts> Facts { get; } = [];
    public Dictionary<string, (long Size, DateTime ModifiedUtc)> Files { get; } = new(StringComparer.Ordinal);
    public Dictionary<(bool Movie, int Provider), string[]> PathsByProvider { get; } = [];
    public List<(Guid Folder, string[] Paths)> Refreshes { get; } = [];
    public List<Guid> Probes { get; } = [];
    public List<(Guid Item, bool? HadNfoTitle)> Hydrations { get; } = [];
    public List<Guid[]> TwinBatches { get; } = [];
    public List<string> Lookups { get; } = [];
    public bool LibraryScanRunning { get; set; }
    public Func<string, JfPathItem?>? Lookup { get; set; }
    public Action<Guid>? InvalidateLookup { get; set; }
    public Func<CancellationToken, Task>? BeforeDiscover { get; set; }
    public Action<Guid, IReadOnlyList<string>>? Discover { get; set; }
    public Func<Guid, int, int, int, bool>? PlayableEpisodes { get; set; }

    public JfPathItem AddLibrary(string path, string type)
    {
        Libs.Add(new JfLibraryRoot { CollectionType = type, Locations = [path] });
        return Index(path, "folder");
    }

    public JfPathItem Index(string path, string kind)
    {
        var item = new JfPathItem { Id = Guid.NewGuid(), Kind = kind, IsFolder = kind is "series" or "season" or "folder" };
        Items[BridgePaths.Norm(path)] = item;
        return item;
    }

    public IReadOnlyList<JfLibraryRoot> Libraries() => Libs;

    public JfPathItem? FindByPath(string path)
    {
        Lookups.Add(path);
        return Lookup != null ? Lookup(path) : Items.GetValueOrDefault(BridgePaths.Norm(path));
    }

    public void InvalidatePathLookup(Guid folderId) => InvalidateLookup?.Invoke(folderId);

    public IReadOnlyList<string> TitlePaths(bool movie, int providerId) => PathsByProvider.GetValueOrDefault((movie, providerId)) ?? [];

    public async Task RefreshFolderAsync(Guid folderId, IReadOnlyList<string> paths, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        Refreshes.Add((folderId, paths.ToArray()));
        if (BeforeDiscover != null) await BeforeDiscover(ct);
        Discover?.Invoke(folderId, paths);
    }

    /// <summary>Another item waits in Jellyfin's line; a late read sets it, as long as nobody takes it back.</summary>
    public bool ReadsWaiting { get; set; }

    public bool QueueFileRefresh(Guid itemId)
    {
        Probes.Add(itemId);
        return true;
    }

    public bool HasPlayableEpisodes(Guid seriesId, int season, int first, int last)
        => PlayableEpisodes?.Invoke(seriesId, season, first, last) ?? false;

    public Action<IReadOnlyList<Guid>>? OnRemoveTwins { get; set; }

    public void RemoveMissingTwins(IReadOnlyList<Guid> items)
    {
        TwinBatches.Add(items.ToArray());
        OnRemoveTwins?.Invoke(items);
    }
    /// <summary>Video files directly inside a folder, from <see cref="Files"/>.</summary>
    public IReadOnlyList<string> MediaFiles(string folder)
        => Files.Keys.Where(path => BridgePaths.Parent(path) is { } parent && BridgePaths.SamePath(parent, folder)
            && Path.GetExtension(path) is ".mkv" or ".mp4" or ".avi").Order(StringComparer.Ordinal).ToArray();

    public (long Size, DateTime ModifiedUtc)? FileStamp(string path) => Files.TryGetValue(path, out var stamp) ? stamp : null;
    public JfItemFacts? ReadFacts(Guid id) => Facts.GetValueOrDefault(id);

    /// <summary>Those of <see cref="Hydrations"/> that Jellyfin does after everything else.</summary>
    public int LateReads { get; private set; }

    public bool LateHydrationFails { get; set; }

    public bool QueueHydration(Guid itemId, JfNfoTitle? nfoTitle, bool late = false)
    {
        if (late && LateHydrationFails) throw new InvalidOperationException("fixture");
        Hydrations.Add((itemId, nfoTitle?.For(mixedFolder: false)));
        if (!late) return true;
        LateReads++;
        ReadsWaiting = true;
        return true;
    }

    /// <summary>Videos an NFO file lies beside.</summary>
    public HashSet<string> Nfos { get; } = new(StringComparer.Ordinal);

    public JfNfoTitle FindNfoTitle(string path, bool movie) => new(null, Nfos.Contains(path) ? true : null);

    public void ReadBack(string path, DateTime refreshed, (long Size, DateTime ModifiedUtc)? stamp = null, bool probed = true,
        bool complete = true, Guid series = default, Guid season = default, int episode = 1)
    {
        var item = Items[BridgePaths.Norm(path)];
        Facts[item.Id] = new JfItemFacts
        {
            Id = item.Id, Kind = item.Kind, Path = path, Name = complete ? "Provider title" : Path.GetFileNameWithoutExtension(path),
            Stamp = stamp ?? Files[path], LastRefreshed = refreshed, Probed = probed, HasOverview = complete,
            HasBackdrop = complete, HasPrimary = complete, SeriesId = series, SeasonId = season, Season = 1, Episode = episode,
            Series = series == Guid.Empty ? null : new JfItemFacts { Kind = "series", Name = "Series", HasOverview = true, HasPrimary = true, HasBackdrop = true },
        };
    }
}
