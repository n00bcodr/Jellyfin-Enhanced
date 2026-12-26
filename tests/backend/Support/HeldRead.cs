using System.Runtime.InteropServices;

namespace JE.Tests;

/// <summary>
/// Stops the code under test between opening a file and having its text. The file is a named pipe, so the read waits
/// for a writer: <see cref="Opened"/> returns once the reader has it open, and moves it away so that what the test does
/// meanwhile finds no file and writes its own; <see cref="Finish"/> gives the reader the text the file had.
/// </summary>
internal sealed class HeldRead : IDisposable
{
    private readonly string path;
    private FileStream? writer;

    public HeldRead(string path)
    {
        this.path = path;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        Assert.True(MakeFifo(path, Convert.ToUInt32("600", 8)) == 0, "mkfifo failed: " + Marshal.GetLastPInvokeErrorMessage());
    }

    public async Task Opened()
    {
        // Opening the write end waits for a reader; a reader that never comes is a hang, not a pass.
        writer = await Task.Run(() => new FileStream(path, FileMode.Open, FileAccess.Write, FileShare.ReadWrite, 1)).WaitAsync(Until.Hang);
        File.Move(path, path + ".held");
    }

    public void Finish(string text)
    {
        writer!.Write(System.Text.Encoding.UTF8.GetBytes(text));
        writer.Dispose();
    }

    /// <summary>For a file the code under test writes: it waits as well, until this lets it through. What it writes is lost.</summary>
    public void LetWrite() => writer = new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite, 1);

    public void Dispose() => writer?.Dispose();

    [DllImport("libc", EntryPoint = "mkfifo", SetLastError = true, CharSet = CharSet.Ansi)]
    private static extern int MakeFifo(string path, uint mode);
}
