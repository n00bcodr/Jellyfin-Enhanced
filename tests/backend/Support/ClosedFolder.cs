namespace JE.Tests;

/// <summary>
/// A folder that nobody may open for a while, like one on a network drive that is away: whether a file is in it cannot be told.
/// </summary>
[System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
internal sealed class ClosedFolder : IDisposable
{
    private readonly string path;
    private readonly UnixFileMode rights;

    /// <summary>Closes a folder.</summary>
    /// <param name="path">The folder.</param>
    /// <param name="listed">Its names can still be seen, but nothing in it can be opened.</param>
    public ClosedFolder(string path, bool listed = false)
    {
        this.path = path;
        rights = File.GetUnixFileMode(path);
        File.SetUnixFileMode(path, listed ? UnixFileMode.UserRead : UnixFileMode.None);
    }

    /// <summary>Whether root runs the tests, who opens every folder: there is nothing to see then.</summary>
    public static bool OpensAnyway => Environment.IsPrivilegedProcess;

    public void Dispose() => File.SetUnixFileMode(path, rights);
}
