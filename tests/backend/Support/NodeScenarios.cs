using System.Diagnostics;
using System.Text.Json;

namespace JE.Tests;

/// <summary>
/// Runs a JavaScript scenario from <c>tests/frontend</c> in the process every such test shares
/// (<c>tests/frontend/helpers/scenario-host.mjs</c>): Node and jsdom start once, and each scenario gets browser realms of
/// its own. The module exports <c>run(args, input)</c>; a rejection fails the test with its stack.
/// </summary>
internal static class NodeScenarios
{
    // Only a hang guard: a scenario that never settles must not hang the suite.
    private static readonly TimeSpan Hang = TimeSpan.FromMinutes(2);
    private static readonly SemaphoreSlim Turn = new(1, 1);
    private static readonly System.Text.StringBuilder Errors = new();
    private static Process? node;
    private static int requests;

    /// <summary>Runs <paramref name="module"/> (repository-relative) and returns what it logged.</summary>
    public static async Task<string> Run(string module, string[] args, string? input = null)
    {
        await Turn.WaitAsync();
        try
        {
            node ??= Start();
            var id = ++requests;
            await node.StandardInput.WriteLineAsync(JsonSerializer.Serialize(new { id, module, args, input }));
            await node.StandardInput.FlushAsync();
            using var guard = new CancellationTokenSource(Hang);
            string? line;
            try { line = await node.StandardOutput.ReadLineAsync(guard.Token); }
            catch (OperationCanceledException) { Stop(); throw new TimeoutException($"{module} [{string.Join(", ", args)}] did not settle."); }
            if (line == null) { Stop(); throw new InvalidOperationException($"{module}: Node ended. {ErrorText()}"); }
            using var answer = JsonDocument.Parse(line);
            Assert.Equal(id, answer.RootElement.GetProperty("id").GetInt32());
            var error = answer.RootElement.GetProperty("error").GetString();
            Assert.True(error == null, $"{module} [{string.Join(", ", args)}]: {error}");
            return answer.RootElement.GetProperty("log").GetString()!;
        }
        finally { Turn.Release(); }
    }

    private static Process Start()
    {
        var start = new ProcessStartInfo("node")
        {
            WorkingDirectory = Architecture.Arch.RepoRoot,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
        };
        if (Environment.GetEnvironmentVariable("JE_NODE_COMPILE_CACHE") != "0" && string.IsNullOrEmpty(Environment.GetEnvironmentVariable("NODE_COMPILE_CACHE")))
        {
            var nodeModules = Path.Combine(Architecture.Arch.RepoRoot, "node_modules");
            if (Directory.Exists(nodeModules)) start.Environment["NODE_COMPILE_CACHE"] = Path.Combine(nodeModules, ".cache", "node-compile-cache");
        }
        start.ArgumentList.Add("tests/frontend/helpers/scenario-host.mjs");
        var process = Process.Start(start)!;
        lock (Errors) Errors.Clear();
        process.ErrorDataReceived += (_, e) => { if (e.Data != null) lock (Errors) Errors.AppendLine(e.Data); };
        process.BeginErrorReadLine();
        // It ends with its stdin; waiting for that also counts its CPU time towards this process. A scenario still running is killed.
        AppDomain.CurrentDomain.ProcessExit += (_, _) =>
        {
            try { process.StandardInput.Close(); }
            catch (IOException) { }
            if (!process.WaitForExit(2000)) Kill(process);
        };
        return process;
    }

    private static string ErrorText() { lock (Errors) return Errors.ToString(); }

    private static void Stop()
    {
        if (node is { } process) Kill(process);
        node = null;
    }

    private static void Kill(Process process)
    {
        try { process.Kill(entireProcessTree: true); }
        catch (InvalidOperationException) { }
    }
}
