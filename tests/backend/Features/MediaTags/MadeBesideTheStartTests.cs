using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Microsoft.Extensions.DependencyInjection;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// What the tag services keep on disk (ratings, awards, logos, what TMDB said) is read when they are made. In a large
/// library that is most of a second, and Jellyfin's start does not stand still for it.
/// </summary>
[Collection("Plugin singleton")]
public class MadeBesideTheStartTests
{
    [Fact]
    public async Task TheStartGoesOnWhileTheTagCacheIsMade()
    {
        using var plugin = new ApiPluginFixture();
        using var mayMake = new ManualResetEventSlim();
        var making = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var services = new ServiceCollection().AddSingleton<TagCacheService>(_ =>
        {
            making.TrySetResult(Thread.CurrentThread.IsThreadPoolThread);
            mayMake.Wait(Until.Hang);
            throw new InvalidOperationException("nothing more is needed of it here");
        }).BuildServiceProvider();
        using var refresh = new LeavingSoonStartupRefresh(services, plugin.Core.Logger) { StartDelay = Timeout.InfiniteTimeSpan };

        var started = Until.OnThread(() => refresh.StartAsync(CancellationToken.None), out var starting);
        Assert.False(await making.Task.WaitAsync(Until.Hang)); // Jellyfin's start needs the pool's threads
        Until.BlockedOrEnded(starting, started);
        var wentOn = started.IsCompleted;
        mayMake.Set();

        Assert.True(wentOn);
        await await started.WaitAsync(Until.Hang);
        await refresh.StopAsync(CancellationToken.None);
    }

    [Fact]
    public async Task WhatTmdbSaidIsReadOnlyOnceAStatusIsAskedFor()
    {
        using var plugin = new ApiPluginFixture();
        var made = 0;
        using var services = new ServiceCollection().AddSingleton<StatusTagsTrendingService>(_ =>
        {
            made++;
            throw new InvalidOperationException("nothing more is needed of it here");
        }).BuildServiceProvider();
        using var refresh = new NativeStatusRefreshService(services, plugin.Core.Logger);

        await refresh.StartAsync(CancellationToken.None);
        Assert.Equal(0, made);
        await refresh.StopAsync(CancellationToken.None);

        plugin.Plugin.Configuration.NativePosterTagsEnabled = plugin.Plugin.Configuration.StatusTagsEnabled = true;
        Assert.Throws<InvalidOperationException>(() => refresh.GetTrending(plugin.Plugin.Configuration));
        Assert.Equal(1, made);
    }
}
