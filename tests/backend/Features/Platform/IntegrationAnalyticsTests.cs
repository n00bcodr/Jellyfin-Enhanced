using System.Globalization;
using System.Reflection;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Analytics;

namespace JE.Tests.Features.Platform;

[Collection("Plugin singleton")]
public class IntegrationAnalyticsTests
{
    private static AnalyticsReportingService Service(ApiPluginFixture f, UsageEventCounterService counters, IHttpClientFactory transport)
    {
        var host = new Mock<IServerApplicationHost>();
        host.SetupGet(h => h.ApplicationVersionString).Returns("12.0.0-test");
        return new(transport, f.Core.Paths.Object, host.Object, counters, f.Core.Manager, f.Core.Logger);
    }

    [Theory]
    [InlineData("none", 1, 7, false)]
    [InlineData("plugin", 1, 7, true)]
    [InlineData("target", 1, 7, true)]
    [InlineData("host", 1, 7, true)]
    [InlineData("none", 8, 1, true)]
    [InlineData("none", 2, 1, false)]
    [InlineData("none", 31, 99, true)]
    [InlineData("none", 29, 99, false)]
    // Sent while the server's clock was a year ahead; and a little ahead, which says nothing.
    [InlineData("none", -365, 7, true)]
    [InlineData("none", -1, 7, false)]
    public async Task ReportingCadenceDetectsEnvironmentChangesAndClampsInterval(string changed, int ageDays, int interval, bool expectedSend)
    {
        using var f = new ApiPluginFixture();
        var c = f.Plugin.Configuration;
        c.AnalyticsEnabled = true;
        c.AnalyticsInstallId = "server-id"; c.AnalyticsInstallSecret = "server-secret";
        c.AnalyticsLastReportedAt = DateTimeOffset.UtcNow.AddDays(-ageDays).ToUnixTimeMilliseconds();
        c.AnalyticsLastReportedPluginVersion = changed == "plugin" ? "older" : f.Plugin.Version.ToString();
        c.AnalyticsLastReportedJellyfinTarget = changed == "target" ? "older-target" : HostCompatibilityService.BuiltFor;
        c.AnalyticsLastReportedJellyfinVersion = changed == "host" ? "older-host" : "12.0.0-test";
        c.AnalyticsReportIntervalDays = interval;
        using var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response()));
        await Service(f, counters, transport).ReportIfDueAsync(default);
        Assert.Equal(expectedSend ? 1 : 0, transport.Calls);
        if (expectedSend)
        {
            Assert.Equal(f.Plugin.Version.ToString(), c.AnalyticsLastReportedPluginVersion);
            Assert.Equal(HostCompatibilityService.BuiltFor, c.AnalyticsLastReportedJellyfinTarget);
            Assert.Equal("12.0.0-test", c.AnalyticsLastReportedJellyfinVersion);
        }
    }

    [Theory]
    [InlineData(false, 0)]
    [InlineData(true, 2)]
    public async Task OnlyConsentLetsAnOverdueOrForcedReportReachTheNetwork(bool consent, int expectedCalls)
    {
        using var f = new ApiPluginFixture();
        var c = f.Plugin.Configuration;
        c.AnalyticsEnabled = consent;
        c.AnalyticsInstallId = "server-id"; c.AnalyticsInstallSecret = "server-secret";
        // Overdue and every version changed: only consent can stop the scheduled report.
        c.AnalyticsLastReportedAt = DateTimeOffset.UtcNow.AddDays(-60).ToUnixTimeMilliseconds();
        c.AnalyticsLastReportedPluginVersion = "older";
        c.AnalyticsLastReportedJellyfinTarget = "older-target";
        c.AnalyticsLastReportedJellyfinVersion = "older-host";
        using var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response()));
        var service = Service(f, counters, transport);
        await service.ReportIfDueAsync(default);
        Assert.Equal(consent ? 1 : 0, transport.Calls);
        await service.ForceSendAsync(default);
        Assert.Equal(expectedCalls, transport.Calls);
    }

    [Theory]
    [InlineData(200)][InlineData(403)][InlineData(429)][InlineData(500)]
    public async Task OnlyAcknowledgedReportAdvancesCheckpointAndSubtractsExactlySentCounters(int status)
    {
        using var f = new ApiPluginFixture();
        var c = f.Plugin.Configuration;
        c.AnalyticsEnabled = true; c.AnalyticsShareUsageCounts = true;
        c.AnalyticsInstallId = "server-id"; c.AnalyticsInstallSecret = "server-secret";
        c.AnalyticsLastReportedAt = 123;
        using var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        counters.Increment("seerr.request_submitted");
        using var transport = new IntegrationTransport(async (request, _) =>
        {
            using var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
            var sent = payload.RootElement.GetProperty("p_events").EnumerateArray().Single(e => e.GetProperty("key").GetString() == "seerr.request_submitted");
            Assert.Equal(1, sent.GetProperty("count").GetInt32());
            counters.Increment("seerr.request_submitted"); // an action completed while HTTP was in flight
            return IntegrationTransport.Response("{}", status);
        });
        await Service(f, counters, transport).ForceSendAsync(default);
        Assert.Equal(status == 200 ? 1 : 2, counters.GetSnapshot().Counters["seerr.request_submitted"]);
        if (status == 200) Assert.True(c.AnalyticsLastReportedAt > 123);
        else Assert.Equal(123, c.AnalyticsLastReportedAt);
        Assert.Equal("server-id", c.AnalyticsInstallId);
    }

    private static string Day(int fromToday) => DateTime.UtcNow.AddDays(fromToday).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string CountersFile(string period) => "{\"SchemaVersion\":1,\"PeriodStart\":\"" + period + "\",\"Counters\":{\"seerr.request_submitted\":13}}";

    // The backend refuses a period that began more than 90 days ago, and only a report it takes ends a period. Without a
    // new start such a server never reports again. The counts go along, and the period after it has a start of its own:
    // of two reports for one period the backend keeps the higher count.
    [Theory]
    [InlineData("-89", -89)]
    [InlineData("-90", -1)] // refused from tomorrow on
    [InlineData("-700", -1)]
    [InlineData("1970-01-01", -1)] // begun before the server's clock was set
    [InlineData("1", 0)] // begun while the clock was ahead
    [InlineData("2569-12-06", 0)] // a year of the Buddhist calendar
    [InlineData("not-a-date", 0)]
    public async Task APeriodTheBackendWouldRefuseIsBegunAnewWithItsCounts(string stored, int begins)
    {
        string today;
        List<string> reports = [];
        do
        {
            today = Day(0);
            reports.Clear();
            using var f = new ApiPluginFixture();
            var c = f.Plugin.Configuration;
            c.AnalyticsEnabled = true; c.AnalyticsShareUsageCounts = true;
            c.AnalyticsInstallId = "server-id"; c.AnalyticsInstallSecret = "server-secret";
            var file = Path.Combine(f.Core.ConfigRoot, "usage-counters.json");
            File.WriteAllText(file, CountersFile(int.TryParse(stored, out var days) ? Day(days) : stored));
            using var transport = new IntegrationTransport(async (request, _) =>
            {
                using var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
                var count = payload.RootElement.GetProperty("p_events").EnumerateArray().Single(e => e.GetProperty("key").GetString() == "seerr.request_submitted").GetProperty("count").GetInt32();
                var period = payload.RootElement.GetProperty("p_period").GetString()!;
                // A server that is stopped now has to repeat this very report when it is back.
                var kept = reports.Count == 2 || File.ReadAllText(file) == CountersFile(period);
                reports.Add($"{count} since {period}{(kept ? "" : ", not on disk")}");
                return IntegrationTransport.Response("{}", reports.Count == 1 ? 500 : 200);
            });
            using (var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger))
                await Service(f, counters, transport).ForceSendAsync(default);
            using var restarted = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
            await Service(f, restarted, transport).ForceSendAsync(default);
            restarted.Increment("seerr.request_submitted");
            await Service(f, restarted, transport).ForceSendAsync(default);
        }
        while (today != Day(0)); // once more if the day ended meanwhile
        Assert.Equal([$"13 since {Day(begins)}", $"13 since {Day(begins)}", $"1 since {today}"], reports);
    }

    // Looking at the preview is no report, and with reports off nothing about them moves.
    [Fact]
    public async Task ThePreviewShowsTheNewPeriodAndOnlyAReportStoresIt()
    {
        using var f = new ApiPluginFixture();
        var c = f.Plugin.Configuration;
        var file = Path.Combine(f.Core.ConfigRoot, "usage-counters.json");
        File.WriteAllText(file, CountersFile("not-a-date"));
        using var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("Neither a preview nor a server with reports off makes HTTP calls"));
        var service = Service(f, counters, transport);
        var before = Day(0);
        var preview = service.BuildPayload(c, false, true, false);
        Assert.Contains(preview.Period, new[] { before, Day(0) });
        Assert.Equal(13, Assert.Single(preview.Events!, e => e.Key == "seerr.request_submitted").Count);
        Assert.False(c.AnalyticsEnabled);
        await service.ReportIfDueAsync(default);
        await service.ForceSendAsync(default);
        Assert.Equal(0, transport.Calls);
        Assert.Equal(CountersFile("not-a-date"), File.ReadAllText(file));
    }

    [Theory]
    [InlineData(false, false, false)][InlineData(true, false, false)]
    [InlineData(false, true, false)][InlineData(false, false, true)]
    [InlineData(true, true, true)]
    public void PayloadHonorsIndependentPrivacyCategoriesWithoutSecretsOrUserIds(bool flags, bool usage, bool sizes)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AnalyticsEnabled = true; config.AnalyticsShareUsageCounts = true;
        config.AnalyticsInstallId = "random-install-id";
        config.AnalyticsInstallSecret = "private-install-secret";
        config.TMDB_API_KEY = "private-tmdb-key";
        config.MdblistApiKey = "private-mdblist-key";
        config.ShokoUrl = "http://private-shoko.internal";
        var userId = Guid.NewGuid().ToString();
        config.MaintenanceModeAffectedUsers = "[\"" + userId + "\"]";
        config.LanguageTagsPriority = "English,ja,zh-Hans-CN,private@email.invalid";
        using var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        counters.Increment("seerr.request_submitted");
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("Building previews must not make HTTP calls"));
        var payload = Service(f, counters, transport).BuildPayload(config, flags, usage, sizes);
        Assert.Equal(flags, payload.Config != null);
        Assert.Equal(flags, payload.Settings != null);
        Assert.Equal(usage, payload.Events != null);
        Assert.Equal(sizes, payload.DataFileSizes != null);
        Assert.Equal("random-install-id", payload.InstallId);
        if (flags)
        {
            Assert.True(payload.Config!["TmdbEnabled"]);
            Assert.True(payload.Config["MdblistEnabled"]);
            Assert.Equal("ja,zh-hans-cn", payload.Settings!["LanguageTagsPriority"]);
            Assert.DoesNotContain(payload.Config.Keys, k => k.StartsWith("Analytics", StringComparison.Ordinal));
        }
        if (usage) Assert.Equal(1, Assert.Single(payload.Events!, e => e.Key == "seerr.request_submitted").Count);
        var serialized = JsonSerializer.Serialize(payload);
        foreach (var secret in new[] { "private-install-secret", "private-tmdb-key", "private-mdblist-key", "private-shoko.internal", userId, "private@email.invalid" }) Assert.DoesNotContain(secret, serialized);
        Assert.Equal(0, transport.Calls);
    }

    [Theory]
    [InlineData("[]")][InlineData("null")][InlineData("{}")][InlineData("{\"install_id\":1,\"secret\":\"secret\"}")][InlineData("{")]
    public async Task MalformedRegistrationCannotReplaceIdentity(string body)
    {
        using var f = new ApiPluginFixture();
        using var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(body)));
        await Service(f, counters, transport).EnsureRegisteredAsync(f.Plugin.Configuration, default);
        Assert.True(string.IsNullOrEmpty(f.Plugin.Configuration.AnalyticsInstallId));
        Assert.True(string.IsNullOrEmpty(f.Plugin.Configuration.AnalyticsInstallSecret));
    }

    [Fact]
    public async Task RegistrationUsesServerIssuedIdentityAndSubsequentCallsAreIdempotent()
    {
        using var f = new ApiPluginFixture();
        using var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        using var transport = new IntegrationTransport(async (request, _) =>
        {
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.EndsWith("/register_install", request.RequestUri!.AbsolutePath);
            Assert.Equal("{}", await request.Content!.ReadAsStringAsync());
            return IntegrationTransport.Response("[{\"install_id\":\"server-id\",\"secret\":\"server-secret\"}]");
        });
        var service = Service(f, counters, transport);
        await service.EnsureRegisteredAsync(f.Plugin.Configuration, default);
        await service.EnsureRegisteredAsync(f.Plugin.Configuration, default);
        Assert.Equal("server-id", f.Plugin.Configuration.AnalyticsInstallId);
        Assert.Equal("server-secret", f.Plugin.Configuration.AnalyticsInstallSecret);
        Assert.Equal(1, transport.Calls);
        Assert.DoesNotContain("server-secret", JsonSerializer.Serialize(service.BuildPayload(f.Plugin.Configuration, false, false, false)));
    }

    // Upstream b0a8a963: GET usage/fields names the settings the report carries, so the configuration page can mark
    // them. A report with feature flags on and every reported text setting filled carries exactly these names (the two
    // "is a key set" flags, TmdbEnabled and MdblistEnabled, are not settings): the derived ones included, among them
    // LanguageTagsPriority, which upstream's list leaves out.
    [Fact]
    public void ReportedSettingNamesAreExactlyTheSettingsAFullReportCarries()
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        foreach (var p in typeof(PluginConfiguration).GetProperties(BindingFlags.Public | BindingFlags.Instance)
                     .Where(p => p.PropertyType == typeof(string) && p.CanWrite && p.GetCustomAttribute<AnalyticsIncludeAttribute>() != null))
        {
            if (string.IsNullOrEmpty(p.GetValue(config) as string)) p.SetValue(config, "x");
        }
        config.LanguageTagsPriority = "en,ja";
        config.NativePosterTagsWebClientNames = "Some App";
        using var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("Listing the reported settings must not make HTTP calls"));
        var payload = Service(f, counters, transport).BuildPayload(config, true, false, false);
        var carried = payload.Config!.Keys.Except(new[] { "TmdbEnabled", "MdblistEnabled" }).Concat(payload.Settings!.Keys);
        Assert.Contains("LanguageTagsPriority", carried);
        Assert.Equal(carried.OrderBy(k => k, StringComparer.Ordinal), AnalyticsReportingService.GetReportedSettingNames().OrderBy(k => k, StringComparer.Ordinal));
        Assert.Equal(0, transport.Calls);
    }

    // The list is the configuration's shape, so like the report preview it is for administrators only.
    [Fact]
    public void UsageFieldsRouteAnswersAdministratorsAndRefusesOthers()
    {
        using var f = new ApiPluginFixture();
        var controller = ApiAssetTests.Controller(f.Core, f.Core.Manager);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: true);
        var names = Assert.IsAssignableFrom<IEnumerable<string>>(Assert.IsType<JsonResult>(controller.GetUsageReportedFields()).Value);
        Assert.Equal(AnalyticsReportingService.GetReportedSettingNames(), names);
        Assert.Contains("ShowWatchProgress", names);
        Assert.DoesNotContain(names, n => n.StartsWith("Analytics", StringComparison.Ordinal) || n == "TMDB_API_KEY" || n == "MdblistApiKey");

        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: false);
        Assert.IsType<ForbidResult>(controller.GetUsageReportedFields());
    }

    // The plugin with a running analytics service, turned on and registered; `answer` is the backend's status.
    private sealed class OptOut : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new(mockXml: true);
        public VirtualClock Clock { get; } = new(DateTimeOffset.UtcNow);
        public System.Collections.Concurrent.ConcurrentQueue<string> Calls { get; } = new();
        public Func<int> Answer { get; set; } = () => 500;
        /// <summary>What a request goes through before its first byte can leave; the switch or its time limit ends it.</summary>
        public Func<string, CancellationToken, Task> Connect { get; set; } = (_, _) => Task.CompletedTask;
        public Func<string, CancellationToken, Task<HttpResponseMessage>> Reply { get; set; }
        /// <summary>Instead of <see cref="Connect"/> and <see cref="Reply"/>.</summary>
        public Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>>? Network { get; set; }
        /// <summary>The last text sent to each address.</summary>
        public System.Collections.Concurrent.ConcurrentDictionary<string, string> Sent { get; } = new();
        public AnalyticsReportingService Service { get; private set; }
        private readonly UsageEventCounterService _counters;
        private readonly IntegrationTransport _transport;

        public OptOut(string? countersFile = null)
        {
            if (countersFile != null) File.WriteAllText(CountersPath, countersFile);
            _counters = new(Plugin.Core.Paths.Object, Plugin.Core.Logger);
            Reply = (_, _) => Task.FromResult(IntegrationTransport.Response("{}", Answer()));
            _transport = new(async (request, ct) =>
            {
                if (Network != null) return await Network(request, ct);
                var call = request.RequestUri!.Segments[^1];
                await Connect(call, ct);
                Sent[call] = await request.Content!.ReadAsStringAsync(ct);
                Calls.Enqueue(call);
                return await Reply(call, ct);
            });
            Plugin.Plugin.Configuration.AnalyticsEnabled = true;
            Plugin.Plugin.Configuration.AnalyticsInstallId = "server-id";
            Plugin.Plugin.Configuration.AnalyticsInstallSecret = "server-secret";
            Service = Start();
        }

        /// <summary>A server start: a new service on the same files.</summary>
        public AnalyticsReportingService Start()
        {
            Assert.True(Marker.Wait(Until.Hang), "the marker of the unsent opt-out is not kept");
            var host = new Mock<IServerApplicationHost>();
            host.SetupGet(h => h.ApplicationVersionString).Returns("12.0.0-test");
            var service = new AnalyticsReportingService(_transport, Plugin.Core.Paths.Object, host.Object, _counters, Plugin.Core.Manager, Plugin.Core.Logger) { Clock = Clock };
            typeof(Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced).GetField("_analyticsReportingService", BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(Plugin.Plugin, service);
            return Service = service;
        }

        /// <summary>Saves as the configuration page does; back when the page has its answer.</summary>
        public void Save(Action<PluginConfiguration> change)
        {
            var saved = JsonSerializer.Deserialize<PluginConfiguration>(JsonSerializer.Serialize(Plugin.Plugin.Configuration))!;
            change(saved);
            Plugin.Plugin.UpdateConfiguration(saved);
        }

        /// <summary>What the saves so far have queued.</summary>
        public Task Queued => (Task)typeof(Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced).GetField("_analyticsTransitionChain", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(Plugin.Plugin)!;

        /// <summary>The marker file of an unsent opt-out, as the service has left it when this ends.</summary>
        public Task Marker => Service == null ? Task.CompletedTask : (Task)typeof(AnalyticsReportingService).GetField("_marker", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(Service)!;

        public string MarkerPath => Path.Join(Plugin.Core.ConfigRoot, "analytics-optout-pending");

        public string CountersPath => Path.Join(Plugin.Core.ConfigRoot, "usage-counters.json");

        /// <summary>The start of the counting period in memory.</summary>
        public string Period => (string)typeof(UsageEventCounterService).GetField("_periodStart", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(_counters)!;

        /// <summary>A save that Jellyfin cannot write.</summary>
        public void SaveUnwritten(bool enabled)
        {
            var folder = Path.Join(Plugin.Core.Root, "config");
            if (Directory.Exists(folder)) Directory.Delete(folder, true);
            File.WriteAllText(folder, "a file where the folder belongs");
            Assert.ThrowsAny<IOException>(() => Save(c => c.AnalyticsEnabled = enabled));
            File.Delete(folder);
        }

        /// <summary>Happens once, when Jellyfin has new settings in memory and writes them.</summary>
        public void WhileWritten(Action happens)
        {
            Action? once = happens;
            var xml = (MediaBrowser.Model.Serialization.IXmlSerializer)typeof(MediaBrowser.Common.Plugins.BasePlugin<PluginConfiguration>).GetProperty("XmlSerializer", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(Plugin.Plugin)!;
            Mock.Get(xml).Setup(x => x.SerializeToStream(It.IsAny<object>(), It.IsAny<Stream>())).Callback(() => Interlocked.Exchange(ref once, null)?.Invoke());
        }

        /// <summary>The scheduled task, to its end.</summary>
        public void RunDaily() => Assert.True(Service.ReportIfDueAsync(default).Wait(Until.Hang), "the daily run does not end");

        /// <summary>Holds the counters' file as a save does that has begun and does not end; back once it is held.</summary>
        public async Task<IDisposable> HoldCounters()
        {
            var saveLock = typeof(UsageEventCounterService).GetField("_saveLock", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(_counters)!;
            var held = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var end = new ManualResetEventSlim();
            _ = Until.OnThread(() => { lock (saveLock) { held.SetResult(); end.Wait(); return true; } }, out _);
            await held.Task.WaitAsync(Until.Hang);
            return new Ending(end.Set);
        }

        private sealed class Ending(Action end) : IDisposable { public void Dispose() => end(); }

        /// <summary>Saves the switch and waits until the queued call is through.</summary>
        public Task Save(bool enabled)
        {
            Save(c => c.AnalyticsEnabled = enabled);
            return Queued.WaitAsync(Until.Hang);
        }

        /// <summary>A report that has begun to read somebody's bookmarks; the file does not answer yet.</summary>
        public async Task<(HeldRead File, Task Report)> ReportHeldAtAFile()
        {
            var file = new HeldRead(Path.Join(Plugin.Core.ConfigRoot, Guid.NewGuid().ToString("N"), "bookmark.json"));
            var report = Task.Run(() => Service.ReportIfDueAsync(default));
            await file.Opened();
            return (file, report);
        }

        /// <summary>The connection for one call comes when the test says so.</summary>
        public (Task Asked, TaskCompletionSource Connected) HoldConnectionOf(string held)
        {
            TaskCompletionSource asked = new(TaskCreationOptions.RunContinuationsAsynchronously), connected = new(TaskCreationOptions.RunContinuationsAsynchronously);
            Connect = (call, ct) =>
            {
                if (call != held) return Task.CompletedTask;
                asked.TrySetResult();
                return connected.Task.WaitAsync(ct);
            };
            return (asked.Task, connected);
        }

        /// <summary>The answer to one call waits until the test gives it; the call is noted when it arrives and when it is answered.</summary>
        public (Task Asked, TaskCompletionSource<HttpResponseMessage> Answer) HoldAnswerTo(string held)
        {
            var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var answer = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
            var others = Reply;
            Reply = async (call, ct) =>
            {
                if (call != held) return await others(call, ct);
                asked.SetResult();
                var response = await answer.Task.WaitAsync(ct);
                Calls.Enqueue(call + " answered");
                return response;
            };
            return (asked.Task, answer);
        }

        public void Dispose() { _transport.Dispose(); _counters.Dispose(); Plugin.Dispose(); }
    }

    /// <summary>A connection for .NET's own handler: keeps what is written to it and answers with an empty object.</summary>
    private sealed class Wire : MemoryStream
    {
        private readonly TaskCompletionSource _asked = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private byte[] _reply = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}"u8.ToArray();

        public string Written => System.Text.Encoding.UTF8.GetString(ToArray());

        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            Write(buffer.Span);
            _asked.TrySetResult();
            return default;
        }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            await _asked.Task.WaitAsync(cancellationToken);
            var reply = Interlocked.Exchange(ref _reply, []);
            reply.CopyTo(buffer);
            return reply.Length;
        }
    }

    private static void ShareNothing(PluginConfiguration c) => c.AnalyticsShareFeatureFlags = c.AnalyticsShareUsageCounts = c.AnalyticsShareDataSizes = false;

    private static void AssertNothingShared(string report)
    {
        using var sent = JsonDocument.Parse(report);
        foreach (var part in new[] { "p_config", "p_settings", "p_events", "p_data_file_sizes" })
            Assert.Equal(JsonValueKind.Null, sent.RootElement.GetProperty(part).ValueKind);
    }

    [Fact]
    public async Task AnOptOutThatFailedIsSentAgainAtTheNextStartUntilItArrives()
    {
        using var lab = new OptOut();
        await lab.Save(false);
        Assert.Equal(["set_opted_out"], lab.Calls);
        await lab.Start().ReportIfDueAsync(default);
        Assert.Equal(["set_opted_out", "set_opted_out"], lab.Calls);
        lab.Answer = () => 200;
        await lab.Start().ReportIfDueAsync(default);
        Assert.Equal(3, lab.Calls.Count);
        await lab.Start().ReportIfDueAsync(default);
        Assert.Equal(["set_opted_out", "set_opted_out", "set_opted_out"], lab.Calls);
    }

    // The settings file cannot be read at that start: that there is no key says nothing, and the backend still has to be told.
    [Fact]
    public async Task AnOptOutWaitsUntilTheSettingsCanBeRead()
    {
        using var lab = new OptOut();
        await lab.Save(false);
        var settings = lab.Plugin.Plugin.Configuration;
        lab.Plugin.SettingsCannotBeRead();
        await lab.Start().ReportIfDueAsync(default);
        Assert.Equal(["set_opted_out"], lab.Calls);
        lab.Plugin.InForce(settings);
        lab.Answer = () => 200;
        await lab.Start().ReportIfDueAsync(default);
        Assert.Equal(["set_opted_out", "set_opted_out"], lab.Calls);
    }

    [Fact]
    public async Task AnOptOutThatFailedIsSentAgainWhileTheServerRuns()
    {
        using var lab = new OptOut();
        await lab.Save(false);
        await lab.Clock.Waiting();
        lab.Clock.Advance(TimeSpan.FromHours(1));
        await Until.True(() => lab.Calls.Count == 2 && lab.Clock.Due.Length == 1, "the second attempt");
        // It waits longer each time, up to a day.
        lab.Answer = () => 200;
        lab.Clock.Advance(TimeSpan.FromHours(1));
        Assert.Equal(2, lab.Calls.Count);
        lab.Clock.Advance(TimeSpan.FromHours(1));
        await Until.True(() => lab.Calls.Count == 3, "the third attempt");
        await lab.Start().ReportIfDueAsync(default);
        Assert.Equal(3, lab.Calls.Count);
        Assert.Empty(lab.Clock.Due);
    }

    [Fact]
    public async Task AnOptOutThatIsRefusedForAWhileStillArrives()
    {
        using var lab = new OptOut { Answer = () => 403 };
        await lab.Save(false);
        for (var attempt = 2; attempt <= 10; attempt++)
        {
            await lab.Clock.Waiting();
            lab.Clock.Advance(TimeSpan.FromDays(1));
            await Until.True(() => lab.Calls.Count == attempt && lab.Clock.Due.Length == 1, "the next attempt");
        }

        lab.Answer = () => 200;
        await lab.Start().ReportIfDueAsync(default);
        Assert.Equal(11, lab.Calls.Count);
        await lab.Start().ReportIfDueAsync(default);
        Assert.Equal(11, lab.Calls.Count);
    }

    [Fact]
    public async Task TurningAnalyticsOnAgainEndsAnUnsentOptOut()
    {
        using var lab = new OptOut();
        await lab.Save(false);
        lab.Answer = () => 200;
        await lab.Save(true);
        Assert.Equal(["set_opted_out", "report_stats"], lab.Calls);
        lab.Clock.Advance(TimeSpan.FromDays(1));
        await lab.Start().ReportIfDueAsync(default);
        Assert.Equal(["set_opted_out", "report_stats"], lab.Calls);
    }

    [Fact]
    public async Task SwitchingOffEndsAReportThatWaitsForAFile()
    {
        using var lab = new OptOut { Answer = () => 200 };
        var (file, report) = await lab.ReportHeldAtAFile();
        using var _ = file;
        await lab.Save(false);
        Assert.Equal(["set_opted_out"], lab.Calls);
        file.Finish("{}");
        await report.WaitAsync(Until.Hang);
        Assert.Equal(["set_opted_out"], lab.Calls);
    }

    [Fact]
    public async Task AReportFromBeforeTheSwitchOffDoesNotGoOutWhenItIsOnAgain()
    {
        using var lab = new OptOut { Answer = () => 200 };
        var (file, report) = await lab.ReportHeldAtAFile();
        using var _ = file;
        await lab.Save(false);
        var on = lab.Save(true);
        file.Finish("{}");
        await Task.WhenAll(report, on).WaitAsync(Until.Hang);
        Assert.Equal(["set_opted_out", "report_stats"], lab.Calls);
    }

    [Theory]
    [InlineData("report_stats")]
    [InlineData("register_install")]
    public async Task NothingLeavesAfterTheSwitchOffWhenTheConnectionComesLate(string call)
    {
        using var lab = new OptOut { Answer = () => 200 };
        if (call == "register_install") lab.Plugin.Plugin.Configuration.AnalyticsInstallId = lab.Plugin.Plugin.Configuration.AnalyticsInstallSecret = string.Empty;
        var (asked, connected) = lab.HoldConnectionOf(call);
        var report = Task.Run(() => lab.Service.ReportIfDueAsync(default));
        await asked.WaitAsync(Until.Hang);
        lab.Save(c => c.AnalyticsEnabled = false);
        connected.SetResult();
        await Task.WhenAll(report, lab.Queued).WaitAsync(Until.Hang);
        // An installation the backend never heard of has nothing to opt out.
        Assert.Equal(call == "register_install" ? [] : ["set_opted_out"], lab.Calls);
    }

    // Its request had left before the switch-off. Without the answer nobody could name that installation any more.
    [Fact]
    public async Task ARegistrationUnderWayIsFinishedAndThenOptedOutWithoutAReport()
    {
        using var lab = new OptOut { Answer = () => 200 };
        lab.Plugin.Plugin.Configuration.AnalyticsInstallId = lab.Plugin.Plugin.Configuration.AnalyticsInstallSecret = string.Empty;
        var (asked, answer) = lab.HoldAnswerTo("register_install");
        var report = Task.Run(() => lab.Service.ReportIfDueAsync(default));
        await asked.WaitAsync(Until.Hang);
        lab.Save(c => c.AnalyticsEnabled = false);
        answer.SetResult(IntegrationTransport.Response("[{\"install_id\":\"new-id\",\"secret\":\"new-secret\"}]"));
        await Task.WhenAll(report, lab.Queued).WaitAsync(Until.Hang);
        Assert.Equal(["register_install", "register_install answered", "set_opted_out"], lab.Calls);
        Assert.Contains("new-id", lab.Sent["set_opted_out"]);
    }

    // A report clears the backend's opt-out mark, so an opt-out that overtook one would be lost.
    [Fact]
    public async Task AnOptOutFollowsAReportThatHadAlreadyLeft()
    {
        using var lab = new OptOut { Answer = () => 200 };
        var (asked, answer) = lab.HoldAnswerTo("report_stats");
        var report = Task.Run(() => lab.Service.ReportIfDueAsync(default));
        await asked.WaitAsync(Until.Hang);
        lab.Save(c => c.AnalyticsEnabled = false);
        answer.SetResult(IntegrationTransport.Response());
        await Task.WhenAll(report, lab.Queued).WaitAsync(Until.Hang);
        Assert.Equal(["report_stats", "report_stats answered", "set_opted_out"], lab.Calls);
    }

    [Fact]
    public async Task ACategoryTakenBackWhileAReportIsPutTogetherStaysOutOfIt()
    {
        using var lab = new OptOut { Answer = () => 200 };
        var (file, report) = await lab.ReportHeldAtAFile();
        using var _ = file;
        lab.Save(ShareNothing);
        file.Finish("{}");
        await report.WaitAsync(Until.Hang);
        AssertNothingShared(lab.Sent["report_stats"]);
    }

    [Fact]
    public async Task ACategoryTakenBackBeforeTheConnectionIsThereStaysOutOfTheReport()
    {
        using var lab = new OptOut { Answer = () => 200 };
        var (asked, connected) = lab.HoldConnectionOf("report_stats");
        var report = Task.Run(() => lab.Service.ReportIfDueAsync(default));
        await asked.WaitAsync(Until.Hang);
        lab.Save(ShareNothing);
        connected.SetResult();
        await report.WaitAsync(Until.Hang);
        Assert.Equal(["report_stats"], lab.Calls);
        AssertNothingShared(lab.Sent["report_stats"]);
    }

    // The network of the tests above asks for the text once the connection is there. So does .NET's own.
    [Fact]
    public async Task NotAByteOfAReportThatIsNoLongerWantedGoesOverTheConnection()
    {
        using var lab = new OptOut();
        var wires = new System.Collections.Concurrent.ConcurrentQueue<Wire>();
        TaskCompletionSource asked = new(TaskCreationOptions.RunContinuationsAsynchronously), connected = new(TaskCreationOptions.RunContinuationsAsynchronously);
        using var network = new HttpMessageInvoker(new SocketsHttpHandler
        {
            ConnectCallback = async (_, ct) =>
            {
                asked.TrySetResult();
                await connected.Task.WaitAsync(ct);
                var wire = new Wire();
                wires.Enqueue(wire);
                return wire;
            },
        });
        lab.Network = (request, ct) =>
        {
            request.RequestUri = new UriBuilder(request.RequestUri!) { Scheme = "http", Port = 80 }.Uri;
            return network.SendAsync(request, ct);
        };
        var report = Task.Run(() => lab.Service.ReportIfDueAsync(default));
        await asked.Task.WaitAsync(Until.Hang);
        lab.Save(ShareNothing);
        connected.SetResult();
        await report.WaitAsync(Until.Hang);
        var written = wires.Select(w => w.Written).ToArray();
        Assert.Equal(2, written.Length);
        Assert.Empty(written[0]);
        Assert.StartsWith("POST /rest/v1/rpc/report_stats ", written[1], StringComparison.Ordinal);
        AssertNothingShared(written[1][written[1].IndexOf('{', StringComparison.Ordinal)..]);
    }

    // The rest of a save reads files too, and one of them may not answer.
    [Fact]
    public async Task TheSwitchOffComesBeforeTheRestOfTheSave()
    {
        using var lab = new OptOut { Answer = () => 200 };
        var (file, report) = await lab.ReportHeldAtAFile();
        using var _ = file;
        using var pages = new HeldRead(Path.Join(lab.Plugin.Core.Root, "config", "Jellyfin.Plugin.PluginPages", "config.json"));
        var save = Task.Run(() => lab.Save(c => c.AnalyticsEnabled = false));
        await pages.Opened();
        await lab.Queued.WaitAsync(Until.Hang);
        Assert.Equal(["set_opted_out"], lab.Calls);
        Assert.False(save.IsCompleted);
        pages.Finish("{}");
        file.Finish("{}");
        await Task.WhenAll(save, report).WaitAsync(Until.Hang);
        Assert.Equal(["set_opted_out"], lab.Calls);
    }

    // The administrator does not want them any more, whether the drive has room or not. Every other change that is not saved is taken back.
    [Fact]
    public async Task ASwitchOffThatCouldNotBeWrittenIsAnOptOutToo()
    {
        using var lab = new OptOut { Answer = () => 200 };
        lab.SaveUnwritten(false);
        await lab.Queued.WaitAsync(Until.Hang);
        Assert.Equal(["set_opted_out"], lab.Calls);
        await lab.Service.ReportIfDueAsync(default);
        await lab.Save(false);
        Assert.Equal(["set_opted_out"], lab.Calls);
    }

    // The administrator was told that it is not saved. An installation that is registered while its number cannot be kept can
    // never be opted out after a restart, and JE saves a field of its own now and then, and all settings with it.
    [Fact]
    public async Task ASwitchOnThatCouldNotBeWrittenIsNoneUntilItIsSaved()
    {
        using var lab = new OptOut { Answer = () => 200 };
        var config = lab.Plugin.Plugin.Configuration;
        config.AnalyticsEnabled = false;
        config.AnalyticsInstallId = config.AnalyticsInstallSecret = string.Empty;
        var others = lab.Reply;
        lab.Reply = (call, ct) => call == "register_install"
            ? Task.FromResult(IntegrationTransport.Response("[{\"install_id\":\"new-id\",\"secret\":\"new-secret\"}]"))
            : others(call, ct);
        lab.SaveUnwritten(true);
        Assert.False(lab.Plugin.Plugin.Configuration.AnalyticsEnabled);
        Assert.True(lab.Plugin.Plugin.UpdateConfiguration(live => live, fullSave: false));
        await lab.Queued.WaitAsync(Until.Hang);
        await lab.Service.ReportIfDueAsync(default);
        Assert.Empty(lab.Calls);
        await lab.Save(true);
        Assert.Equal(["register_install", "report_stats"], lab.Calls);
        await lab.Save(true);
        Assert.Equal(["register_install", "report_stats"], lab.Calls);
    }

    // The write can take long. Reports are on when it is done.
    [Fact]
    public async Task TheDailyRunSendsNothingWhileTheSwitchOnIsBeingWritten()
    {
        using var lab = new OptOut { Answer = () => 200 };
        lab.Plugin.Plugin.Configuration.AnalyticsEnabled = false;
        string[]? meanwhile = null;
        lab.WhileWritten(() =>
        {
            Assert.False(lab.Plugin.Plugin.Configuration.AnalyticsEnabled);
            lab.RunDaily();
            meanwhile = [.. lab.Calls];
        });
        await lab.Save(true);
        Assert.NotNull(meanwhile);
        Assert.Equal([], meanwhile);
        Assert.Equal(["report_stats"], lab.Calls);
    }

    // After a restart reports are off, as the file on disk says, and the public statistics still show the installation.
    [Fact]
    public async Task ASwitchOnThatCouldNotBeWrittenKeepsTheUnsentOptOut()
    {
        using var lab = new OptOut();
        await lab.Save(false);
        lab.SaveUnwritten(true);
        await lab.Queued.WaitAsync(Until.Hang);
        lab.Plugin.Plugin.Configuration.AnalyticsEnabled = false;
        lab.Answer = () => 200;
        await lab.Start().ReportIfDueAsync(default);
        Assert.Equal(["set_opted_out", "set_opted_out"], lab.Calls);
    }

    // The folder with everybody's files is the one a report waits for, and the marker of the opt-out lies in it.
    [Fact]
    public async Task TheSwitchOffIsAnsweredAndSentBeforeItsMarkerIsOnDisk()
    {
        using var lab = new OptOut { Answer = () => 200 };
        var (file, report) = await lab.ReportHeldAtAFile();
        using var _ = file;
        using var marker = new HeldRead(lab.MarkerPath);
        var (asked, answer) = lab.HoldAnswerTo("set_opted_out");
        try
        {
            await Task.Run(() => lab.Save(c => c.AnalyticsEnabled = false)).WaitAsync(Until.Hang);
            await asked.WaitAsync(Until.Hang);
        }
        finally
        {
            marker.LetWrite();
        }

        answer.SetResult(IntegrationTransport.Response());
        file.Finish("{}");
        await Task.WhenAll(report, lab.Queued).WaitAsync(Until.Hang);
        await lab.Marker.WaitAsync(Until.Hang);
        Assert.Equal(["set_opted_out", "set_opted_out answered"], lab.Calls);
        Assert.False(File.Exists(lab.MarkerPath));
    }

    [Fact]
    public async Task NoReportAndNoSwitchWaitsForTheFileOfTheCounters()
    {
        using var lab = new OptOut { Answer = () => 200 };
        using (await lab.HoldCounters())
        {
            await Task.Run(() => lab.Service.ReportIfDueAsync(default)).WaitAsync(Until.Hang);
            await Task.Run(() => lab.Save(false)).WaitAsync(Until.Hang);
            await Task.Run(() => lab.Save(true)).WaitAsync(Until.Hang);
            Assert.Equal(["report_stats", "set_opted_out", "report_stats"], lab.Calls);
        }

        await Until.True(() => File.Exists(lab.CountersPath), "the counters of the new period");
    }

    // A new start is on disk before the report leaves. That may take for good, and the switch-off ends it like any other wait.
    [Fact]
    public async Task TheSwitchOffDoesNotWaitForTheFileOfAPeriodThatIsBegunAnew()
    {
        using var lab = new OptOut(CountersFile("2025-01-01")) { Answer = () => 200 };
        Task report;
        using (await lab.HoldCounters())
        {
            report = Task.Run(() => lab.Service.ReportIfDueAsync(default));
            await Until.True(() => report.IsCompleted || lab.Period != "2025-01-01", "the report has come to the counters");
            await Task.Run(() => lab.Save(false)).WaitAsync(Until.Hang);
            await report.WaitAsync(Until.Hang);
            Assert.Equal(["set_opted_out"], lab.Calls);
        }

        await Until.True(() => File.ReadAllText(lab.CountersPath) == CountersFile(lab.Period), "the save that was held");
        Assert.Equal(["set_opted_out"], lab.Calls);
    }

    // The settings and the lists of an account that is gone stay on disk; the report counts what the server's users have.
    [Fact]
    public void TotalsLeaveOutTheFilesOfDeletedUsers()
    {
        using var f = new ApiPluginFixture();
        Guid here = Guid.NewGuid(), gone = Guid.NewGuid();
        foreach (var id in new[] { here, gone })
            f.Core.Manager.SaveUserConfiguration(id.ToString("N"), "bookmark.json", new UserBookmark { Bookmarks = new() { ["one"] = new() } });
        var users = new Mock<MediaBrowser.Controller.Library.IUserManager>();
        users.Setup(u => u.GetUsersIds()).Returns([here]);
        using var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("Building a report must not make HTTP calls"));
        var service = ActivatorUtilities.CreateInstance<AnalyticsReportingService>(new ServiceCollection().AddSingleton(users.Object).BuildServiceProvider(), transport, f.Core.Paths.Object, Mock.Of<IServerApplicationHost>(), counters, f.Core.Manager, f.Core.Logger);
        Assert.Equal(1, service.BuildPayload(f.Plugin.Configuration, false, true, false).Events!.Single(e => e.Key == "total.bookmarks").Count);
    }
}
