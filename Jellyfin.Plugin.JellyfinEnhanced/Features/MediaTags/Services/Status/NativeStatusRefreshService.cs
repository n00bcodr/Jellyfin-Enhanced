using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;

/// <summary>Refreshes public native status snapshots off the image route, on stale reads and once a minute.</summary>
public sealed class NativeStatusRefreshService : BackgroundService
{
    private const int MaxSeries = 512;
    // Schedules refresh in batches: the series service runs a batch under its own in-flight and rate
    // limits, and each batch publishes before the next starts, so cards fill in as the queue drains.
    private const int SeriesBatch = 16;
    // Made when first asked: they read what TMDB answered before from disk, and this service is made while Jellyfin starts.
    private readonly Lazy<StatusTagsTrendingService> _trending;
    private readonly Lazy<StatusTagsSeriesService> _series;
    private readonly Logger _logger;
    private readonly TimeProvider _clock;
    private readonly object _lock = new();
    private readonly SemaphoreSlim _wake = new(0, 1);
    private readonly Dictionary<string, (SeriesSchedule? Value, DateTimeOffset Until)> _snapshots = new(StringComparer.Ordinal);
    private PluginConfiguration? _config;
    // What the schedules came from: a save of anything else keeps them, and the badges on the posters with them.
    private string? _source;
    private bool _trendingMissLogged;
    private static readonly TimeSpan MissesLoggedEvery = TimeSpan.FromMinutes(1);
    // Series posters asked for that had no schedule yet: counted, and written by the worker once a minute at most.
    private int _seriesMissed;
    private DateTimeOffset _seriesMissesLogged = DateTimeOffset.MinValue;

    public NativeStatusRefreshService(IServiceProvider services, Logger logger)
        : this(new Lazy<StatusTagsTrendingService>(services.GetRequiredService<StatusTagsTrendingService>), new Lazy<StatusTagsSeriesService>(services.GetRequiredService<StatusTagsSeriesService>), logger, TimeProvider.System) { }

    internal NativeStatusRefreshService(StatusTagsTrendingService trending, StatusTagsSeriesService series, Logger logger, TimeProvider clock)
        : this(new Lazy<StatusTagsTrendingService>(trending), new Lazy<StatusTagsSeriesService>(series), logger, clock) { }

    private NativeStatusRefreshService(Lazy<StatusTagsTrendingService> trending, Lazy<StatusTagsSeriesService> series, Logger logger, TimeProvider clock)
    {
        _trending = trending;
        _series = series;
        _logger = logger;
        _clock = clock;
    }

    private void SetConfig(PluginConfiguration config)
    {
        if (ReferenceEquals(config, _config)) return;
        _config = config;
        var source = ServiceAnswerSource.Of(config);
        if (source == _source) return;
        _source = source;
        _snapshots.Clear();
        _trendingMissLogged = false;
        _seriesMissed = 0;
    }

    private void RequestRefresh()
    {
        if (_wake.CurrentCount == 0) _wake.Release();
    }

    /// <summary>Immediately omit a missing or expired daily rank; coalesce the background refresh signal.</summary>
    public TrendingSnapshot GetTrending(PluginConfiguration config)
    {
        lock (_lock)
        {
            SetConfig(config);
            if (_trending.Value.TryGetNative(config, out var snapshot)) return snapshot;
            if (!_trendingMissLogged)
            {
                _logger.Debug("[StatusTags] Native trending snapshot cold/stale; omitting popular badge and queueing background refresh.");
                _trendingMissLogged = true;
            }
            RequestRefresh();
            return StatusTagsTrendingService.Empty;
        }
    }

    /// <summary>Immediately read a fresh schedule; bounded pending entries include five-minute failure suppression.</summary>
    public SeriesSchedule? GetSeries(PluginConfiguration config, string tmdbId)
    {
        if (string.IsNullOrWhiteSpace(config.TMDB_API_KEY)) return null;
        lock (_lock)
        {
            SetConfig(config);
            if (_snapshots.TryGetValue(tmdbId, out var snapshot) && snapshot.Until > _clock.GetUtcNow()) return snapshot.Value;
            if (!_snapshots.ContainsKey(tmdbId))
            {
                if (_snapshots.Count >= MaxSeries) _snapshots.Remove(_snapshots.Keys.First());
                _snapshots[tmdbId] = (null, DateTimeOffset.MinValue);
                _seriesMissed++;
            }
            RequestRefresh();
            return null;
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                var config = JellyfinEnhanced.Instance?.Configuration;
                if (config != null) await RefreshAsync(config, stoppingToken).ConfigureAwait(false);
                await _wake.WaitAsync(TimeSpan.FromMinutes(1), stoppingToken).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }

    private void LogSeriesMisses()
    {
        int missed;
        lock (_lock)
        {
            var now = _clock.GetUtcNow();
            if (_seriesMissed == 0 || now - _seriesMissesLogged < MissesLoggedEvery) return;
            missed = _seriesMissed;
            _seriesMissed = 0;
            _seriesMissesLogged = now;
        }

        _logger.Debug($"[StatusTags] The air dates of {missed} series were not known yet when their posters were drawn. They are looked up in the background, and the posters show them the next time they are loaded.");
    }

    /// <summary>Only the worker performs remote work. Shared TMDB responses and flights remain authoritative.</summary>
    internal async Task RefreshAsync(PluginConfiguration config, CancellationToken cancellationToken)
    {
        string[] pending;
        string? source;
        lock (_lock)
        {
            SetConfig(config);
            source = _source;
            pending = _snapshots.Where(p => p.Value.Until <= _clock.GetUtcNow()).Select(p => p.Key).ToArray();
        }
        if (!config.NativePosterTagsEnabled || !config.StatusTagsEnabled) return;
        LogSeriesMisses();
        try
        {
            await _trending.Value.GetNativeAsync(config, cancellationToken, workerLifetime: cancellationToken).ConfigureAwait(false);
            lock (_lock) _trendingMissLogged = false;
            foreach (var batch in pending.Chunk(SeriesBatch))
            {
                cancellationToken.ThrowIfCancellationRequested();
                var result = await _series.Value.GetAsync(config.TMDB_API_KEY, batch.ToDictionary(id => id, id => id, StringComparer.Ordinal), cancellationToken).ConfigureAwait(false);
                cancellationToken.ThrowIfCancellationRequested();
                lock (_lock)
                {
                    // Other service settings cleared the queue; their own pass refreshes what it needs.
                    if (source != _source) return;
                    var now = _clock.GetUtcNow();
                    foreach (var id in batch)
                    {
                        if (!_snapshots.ContainsKey(id)) continue;
                        result.TryGetValue(id, out var schedule);
                        _snapshots[id] = (schedule?.Retry == true ? null : schedule,
                            now.Add(schedule == null || schedule.Retry ? TimeSpan.FromMinutes(5) : TimeSpan.FromHours(6)));
                    }
                }
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception ex) { _logger.Debug($"[StatusTags] Native background refresh failed: {ex.Message}"); }
    }
}
