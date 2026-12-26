using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

internal static class ArrInstanceConfiguration
{
    internal const string ConfigurationChanged = "instance configuration changed; try again";
    private static readonly object Gate = new();
    private static string? _fingerprint;
    private static long _generation;

    public static long Generation => Interlocked.Read(ref _generation);

    public static void Invalidate()
    {
        lock (Gate)
        {
            _fingerprint = null;
            Interlocked.Increment(ref _generation);
        }
    }

    /// <summary>
    /// A configuration is about to replace the stored one. Only a save that changes the switches or the instances starts
    /// a new generation: a search, grab or add under way and the release lists already shown survive every other save.
    /// </summary>
    /// <param name="configuration">What is about to be stored.</param>
    public static void Saving(BasePluginConfiguration configuration)
    {
        if (configuration is PluginConfiguration config) Capture(config);
        else Invalidate();
    }

    public static ArrSearchConfiguration Capture(PluginConfiguration config)
    {
        lock (Gate)
        {
            var sonarr = config.GetSonarrInstances();
            var radarr = config.GetRadarrInstances();
            var badSonarr = config.IsSonarrInstancesCorrupt();
            var badRadarr = config.IsRadarrInstancesCorrupt();
            var enabled = config.ArrSearchEnabled;
            var manageEnabled = config.ArrSearchManageEnabled;
            var fingerprint = Hash(JsonSerializer.Serialize(new { sonarr, radarr, badSonarr, badRadarr, enabled, manageEnabled,
                config.ArrStatusArtworkProgressEnabled, config.ArrArrivalEnabled,
                config.ArrBridgeStableSeconds, config.ArrBridgeMetadataWaitMinutes }));
            if (_fingerprint != fingerprint)
            {
                _fingerprint = fingerprint;
                Interlocked.Increment(ref _generation);
            }

            return new ArrSearchConfiguration(enabled, manageEnabled, Generation,
                BuildPool(Generation, "Sonarr", sonarr, badSonarr), BuildPool(Generation, "Radarr", radarr, badRadarr));
        }
    }

    private static ArrInstancePool BuildPool(long generation, string service, List<ArrInstance> configured, bool corrupt)
    {
        var enabled = configured.Where(instance => instance.Enabled).ToList();
        var errors = new List<ArrErrorDto>();
        var instances = new List<ArrInstance>();
        if (corrupt)
            errors.Add(Error(service, "config corrupt — see server logs"));
        else if (enabled.Count == 0 && configured.Count > 0)
            errors.Add(Error(service, $"all {service} instances are disabled"));

        if (enabled.Any(instance => string.IsNullOrWhiteSpace(instance.Name)))
            errors.Add(Error(service, "an instance has no name; name it in the *arr settings"));

        foreach (var group in enabled.Where(instance => !string.IsNullOrWhiteSpace(instance.Name)).GroupBy(instance => instance.Name, StringComparer.Ordinal))
        {
            if (group.Skip(1).Any())
                errors.Add(Error(group.Key, "two instances share this name; rename one in the *arr settings"));
            else
                instances.Add(group.First());
        }

        return new ArrInstancePool(generation, enabled.Count > 0, instances, errors);
    }

    /// <summary>Normalizes equivalent URL spellings, including trailing DNS dots, while preserving base path case.</summary>
    internal static string Destination(string url)
    {
        var trimmed = url.Trim().TrimEnd('/');
        return Uri.TryCreate(trimmed, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https"
            ? string.Create(CultureInfo.InvariantCulture, $"{uri.Scheme.ToLowerInvariant()}://{uri.Host.TrimEnd('.').ToLowerInvariant()}:{uri.Port}{uri.AbsolutePath.TrimEnd('/')}")
            : trimmed;
    }

    /// <summary>Identifies the configured destination without including credentials.</summary>
    internal static string Revision(string service, ArrInstance instance) =>
        Hash($"{service}\n{instance.Name}\n{Destination(instance.Url)}")[..16].ToLowerInvariant();

    internal static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    /// <summary>Reports a read error, with the destination revision when one instance is known.</summary>
    internal static ArrErrorDto Error(string instance, string reason, string? revision = null) =>
        new() { InstanceName = instance, Reason = reason, Revision = revision };
}

internal sealed record ArrSearchConfiguration(bool Enabled, bool ManageEnabled, long Generation, ArrInstancePool Sonarr, ArrInstancePool Radarr)
{
    public ArrInstancePool For(ArrResolvedItem item) => item.IsRadarr ? Radarr : Sonarr;
}

internal sealed record ArrInstancePool(long Generation, bool ServiceConfigured, List<ArrInstance> Instances, List<ArrErrorDto> Errors)
{
    public ArrInstance? Find(string? name) => Instances.Find(instance => string.Equals(instance.Name, name, StringComparison.Ordinal));
    public string NameError(string name) => Errors.Find(error => error.InstanceName == name)?.Reason ?? "instance not found";
}
