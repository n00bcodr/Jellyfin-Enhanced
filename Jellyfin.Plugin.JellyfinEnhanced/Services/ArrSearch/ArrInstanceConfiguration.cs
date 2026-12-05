using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;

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

    public static ArrInstancePool Capture(ArrResolvedItem item, PluginConfiguration config)
    {
        lock (Gate)
        {
            var sonarr = config.GetSonarrInstances();
            var radarr = config.GetRadarrInstances();
            var badSonarr = config.IsSonarrInstancesCorrupt();
            var badRadarr = config.IsRadarrInstancesCorrupt();
            var fingerprint = Hash(JsonSerializer.Serialize(new { sonarr, radarr, badSonarr, badRadarr }));
            if (_fingerprint != fingerprint)
            {
                _fingerprint = fingerprint;
                Interlocked.Increment(ref _generation);
            }

            var configured = item.IsRadarr ? radarr : sonarr;
            var enabled = configured.Where(instance => instance.Enabled).ToList();
            var errors = new List<ArrErrorDto>();
            var instances = new List<ArrInstance>();
            if (item.IsRadarr ? badRadarr : badSonarr)
                errors.Add(Error(item.ServiceLabel, "config corrupt — see server logs"));
            else if (enabled.Count == 0 && configured.Count > 0)
                errors.Add(Error(item.ServiceLabel, $"all {item.ServiceLabel} instances are disabled"));

            if (enabled.Any(instance => string.IsNullOrWhiteSpace(instance.Name)))
                errors.Add(Error(item.ServiceLabel, "an instance has no name; name it in the *arr settings"));

            foreach (var group in enabled.Where(instance => !string.IsNullOrWhiteSpace(instance.Name)).GroupBy(instance => instance.Name, StringComparer.Ordinal))
            {
                if (group.Skip(1).Any())
                    errors.Add(Error(group.Key, "two instances share this name; rename one in the *arr settings"));
                else
                    instances.Add(group.First());
            }

            return new ArrInstancePool(Generation, enabled.Count > 0, instances, errors);
        }
    }

    internal static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    internal static ArrErrorDto Error(string instance, string reason) => new() { InstanceName = instance, Reason = reason };
}

internal sealed record ArrInstancePool(long Generation, bool ServiceConfigured, List<ArrInstance> Instances, List<ArrErrorDto> Errors)
{
    public ArrInstance? Find(string? name) => Instances.Find(instance => string.Equals(instance.Name, name, StringComparison.Ordinal));
    public string NameError(string name) => Errors.Find(error => error.InstanceName == name)?.Reason ?? "instance not found";
}
