using System.Globalization;

namespace JE.Tests;

/// <summary>
/// Runs what follows in another language, as Jellyfin does: it takes the culture of a request from the browser's
/// languages (UseRequestLocalization in its Startup), so one German visitor is enough on an English server.
/// </summary>
internal sealed class InCulture : IDisposable
{
    private readonly CultureInfo _before = CultureInfo.CurrentCulture;

    public InCulture(string name) => CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo(name);

    public void Dispose() => CultureInfo.CurrentCulture = _before;
}
