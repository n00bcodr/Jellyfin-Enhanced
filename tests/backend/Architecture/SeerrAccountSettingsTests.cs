using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Common.Plugins;
using Xunit.Abstractions;

namespace JE.Tests.Architecture;

/// <summary>
/// The accounts of every Seerr are numbered from one: a number looked up with the settings of one Seerr is somebody else's at
/// another. Settings can be saved between any two reads of them, so a method that looks up an account has the settings from
/// one place, read once or given to it, and hands them on. <see cref="SeerrUserLookup"/> takes them as an argument for that.
/// </summary>
public class SeerrAccountSettingsTests(ITestOutputHelper output)
{
    private static readonly MethodInfo Read = typeof(BasePlugin<PluginConfiguration>).GetProperty("Configuration")!.GetMethod!;

    /// <summary>Looks at the kept accounts or asks Seerr for them, not only at the settings.</summary>
    private static bool IsLookup(MemberInfo member) => member is MethodInfo method && method.DeclaringType == typeof(SeerrUserLookup)
        && method.Name != nameof(SeerrUserLookup.IsJellyseerrImportBlocked);

    /// <summary>Reads the settings, itself or through a method that gives them out.</summary>
    private static bool IsRead(MemberInfo member) => member is MethodInfo method
        && ((method.DeclaringType == Read.DeclaringType && method.Name == Read.Name)
            || (method.DeclaringType?.Assembly == Arch.Plugin && (method.ReturnType == typeof(PluginConfiguration) || method.ReturnType.GenericTypeArguments.Contains(typeof(PluginConfiguration)))));

    [Fact]
    public void WhoLooksUpASeerrAccountHasTheSettingsFromOnePlace()
    {
        var lookups = 0;
        List<string> found = [];
        foreach (var type in Arch.PluginTypes().Where(type => type.DeclaringType == null && type != typeof(SeerrUserLookup)))
        {
            foreach (var method in type.GetMethods(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly))
            {
                var used = Arch.BodyOf(method).SelectMany(Arch.IlReferences).ToList();
                if (!used.Any(IsLookup)) continue;
                lookups++;
                var places = used.Count(IsRead) + method.GetParameters().Count(parameter => parameter.ParameterType == typeof(PluginConfiguration));
                if (places > 1) found.Add($"{type.Name}.{method.Name}: {places}");
            }
        }

        output.WriteLine($"methods that look up an account: {lookups}");
        Assert.True(lookups > 5, "The lookups are not found any more: has SeerrUserLookup another name?");
        Assert.True(found.Count == 0, "These look up a Seerr account and have the settings from more than one place. Read them once and pass them on:\n" + string.Join("\n", found));
    }
}
