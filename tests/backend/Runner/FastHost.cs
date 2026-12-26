using System.Collections.Concurrent;
using System.Net.Sockets;
using System.Runtime;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Xunit.Abstractions;
using Xunit.Sdk;

namespace JE.Tests.Runner;

/// <summary>
/// The entry point of the test assembly: an in-process xUnit host. tests/backend/fast.py starts it several times and
/// hands out the classes over a socket; `dotnet test` never calls it. Discovery, display names, fixtures and the order
/// inside a class are xUnit's own (the same xunit.execution package vstest's adapter ends up in).
///
///   JE.Tests.dll list                    every class and the name of each of its tests, as JSON lines
///   JE.Tests.dll work &lt;unix socket&gt;      run what the socket hands out; results as JSON lines
/// </summary>
internal static class FastHost
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>One piece of work: a class, or the tests of it with these display names.</summary>
    private sealed record Work(int Id, string Class, HashSet<string>? Tests);

    public static async Task<int> Main(string[] args)
    {
        if (args is ["list"]) return List();
        // A test that gave up on a thread it started without IsBackground would otherwise keep the process alive after WorkAsync closed the socket.
        if (args is ["work", var socket]) Environment.Exit(await WorkAsync(socket));
        Console.Error.WriteLine("Run the backend tests with python3 tests/backend/fast.py or dotnet test (tests/backend/README.md).");
        return 2;
    }

    /// <summary>Full discovery, exactly the one `dotnet test` does.</summary>
    private static int List()
    {
        var host = new XunitHost();
        foreach (var group in host.Discover(null, preEnumerate: true).GroupBy(c => c.TestMethod.TestClass.Class.Name).OrderBy(g => g.Key, StringComparer.Ordinal))
        {
            Console.WriteLine(JsonSerializer.Serialize(new
            {
                name = group.Key,
                alone = XunitHost.RunsAlone(group.First()),
                collection = group.First().TestMethod.TestClass.TestCollection.DisplayName,
                tests = group.Select(c => c.DisplayName),
            }, Json));
        }
        foreach (var problem in host.Problems) Console.Error.WriteLine(problem);
        return host.Problems.IsEmpty ? 0 : 1;
    }

    private static async Task<int> WorkAsync(string path)
    {
        using var socket = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified);
        socket.Connect(new UnixDomainSocketEndPoint(path));
        await using var stream = new NetworkStream(socket);
        using var reader = new StreamReader(stream, new UTF8Encoding(false));
        var writing = new object();
        void Send(object message)
        {
            var line = JsonSerializer.SerializeToUtf8Bytes(message, Json);
            lock (writing)
            {
                stream.Write(line);
                stream.WriteByte((byte)'\n');
            }
        }
        // A test that blocks its thread must not hold up the continuations of the others.
        ThreadPool.GetMinThreads(out var workers, out var io);
        ThreadPool.SetMinThreads(Math.Max(32, workers * 2), io);
        var host = new XunitHost();
        Send(new { type = "ready" });
        var running = new List<Task>();
        while (await reader.ReadLineAsync() is { } line)
        {
            var work = JsonSerializer.Deserialize<Work>(line, Json)!;
            running.RemoveAll(t => t.IsCompletedSuccessfully);
            running.Add(Task.Run(async () =>
            {
                var clock = System.Diagnostics.Stopwatch.StartNew();
                var sink = new ResultSink(work.Id, Send);
                try
                {
                    await host.RunAsync(work.Class, work.Tests, sink);
                }
                catch (Exception error)
                {
                    sink.Error("running the class", error.ToString(), null);
                }
                while (host.Problems.TryDequeue(out var problem)) sink.Error("xUnit", problem, null);
                Send(new { type = "done", id = work.Id, seconds = clock.Elapsed.TotalSeconds });
            }));
        }
        await Task.WhenAll(running);
        Send(new
        {
            type = "stats",
            jit = JitInfo.GetCompilationTime().TotalSeconds,
            methods = JitInfo.GetCompiledMethodCount(),
            pause = GC.GetTotalPauseDuration().TotalSeconds,
            allocated = GC.GetTotalAllocatedBytes() >> 20,
        });
        return 0;
    }
}

/// <summary>xUnit's discoverer and assembly runner over this assembly.</summary>
internal sealed class XunitHost
{
    private readonly Sink diagnostics;
    private readonly XunitTestFrameworkDiscoverer discoverer;
    private readonly TestAssembly testAssembly;

    /// <summary>xUnit reports trouble with discovery only as a diagnostic, and then runs fewer tests: never ignore one.</summary>
    public ConcurrentQueue<string> Problems { get; } = new();

    public XunitHost()
    {
        var assembly = new ReflectionAssemblyInfo(typeof(XunitHost).Assembly);
        diagnostics = new Sink(message => { if (message is IDiagnosticMessage diagnostic) Problems.Enqueue(diagnostic.Message); });
        discoverer = new XunitTestFrameworkDiscoverer(assembly, new NoSourceInformation(), diagnostics);
        testAssembly = new TestAssembly(assembly);
    }

    public static bool RunsAlone(ITestCase test) => test.TestMethod.TestClass.TestCollection.CollectionDefinition?
        .GetCustomAttributes(typeof(CollectionDefinitionAttribute)).SingleOrDefault()?.GetNamedArgument<bool>("DisableParallelization") == true;

    public List<IXunitTestCase> Discover(string? className, bool preEnumerate)
    {
        var found = new List<IXunitTestCase>();
        using var finished = new ManualResetEventSlim();
        var sink = new Sink(message =>
        {
            if (message is ITestCaseDiscoveryMessage discovered) found.Add((IXunitTestCase)discovered.TestCase);
            else if (message is IDiscoveryCompleteMessage) finished.Set();
        });
        var options = new Options();
        options.SetValue("xunit.discovery.PreEnumerateTheories", preEnumerate);
        options.SetValue("xunit.execution.SynchronousMessageReporting", true);
        // One discovery at a time: the discoverer's caches are plain dictionaries, and a race there loses test cases.
        lock (discoverer)
        {
            if (className == null) discoverer.Find(false, sink, options);
            else discoverer.Find(className, false, sink, options);
            finished.Wait();
        }
        return found;
    }

    public async Task RunAsync(string className, HashSet<string>? names, IMessageSink sink)
    {
        // The rows of a theory are only told apart when some of them are wanted; it costs a serialization of each.
        var tests = Discover(className, preEnumerate: names != null).Where(c => names == null || names.Contains(c.DisplayName));
        var options = new Options();
        options.SetValue("xunit.execution.DisableParallelization", true);
        options.SetValue("xunit.execution.SynchronousMessageReporting", true);
        using var runner = new XunitTestAssemblyRunner(testAssembly, tests, diagnostics, sink, options);
        await runner.RunAsync();
    }

    private sealed class Sink(Action<IMessageSinkMessage> receive) : LongLivedMarshalByRefObject, IMessageSink
    {
        public bool OnMessage(IMessageSinkMessage message)
        {
            receive(message);
            return true;
        }
    }

    private sealed class NoSourceInformation : LongLivedMarshalByRefObject, ISourceInformationProvider
    {
        public ISourceInformation GetSourceInformation(ITestCase testCase) => new SourceInformation();
        public void Dispose() { }
    }

    private sealed class Options : ITestFrameworkDiscoveryOptions, ITestFrameworkExecutionOptions
    {
        private readonly Dictionary<string, object?> values = [];
        public TValue GetValue<TValue>(string name) => values.TryGetValue(name, out var value) ? (TValue)value! : default!;
        public void SetValue<TValue>(string name, TValue value) => values[name] = value;
    }
}

/// <summary>Turns xUnit's messages into result lines. Everything vstest reports as an error fails the run here too.</summary>
internal sealed class ResultSink(int id, Action<object> send) : LongLivedMarshalByRefObject, IMessageSink
{
    public bool OnMessage(IMessageSinkMessage message)
    {
        switch (message)
        {
            case ITestPassed passed: Result(passed, "PASS", null); break;
            case ITestSkipped skipped: Result(skipped, "SKIP", skipped.Reason); break;
            case ITestFailed failed: Result(failed, "FAIL", ExceptionUtility.CombineMessages(failed), ExceptionUtility.CombineStackTraces(failed)); break;
            case IErrorMessage error: Error("xUnit", error); break;
            case ITestAssemblyCleanupFailure failure: Error("test assembly cleanup", failure); break;
            case ITestCollectionCleanupFailure failure: Error("test collection cleanup", failure); break;
            case ITestClassCleanupFailure failure: Error("test class cleanup", failure); break;
            case ITestMethodCleanupFailure failure: Error("cleanup of " + failure.TestMethod.Method.Name, failure); break;
            case ITestCaseCleanupFailure failure: Error("cleanup of " + failure.TestCase.DisplayName, failure); break;
            case ITestCleanupFailure failure: Error("cleanup of " + failure.Test.DisplayName, failure); break;
        }
        return true;
    }

    public void Error(string where, string message, string? stack) => send(new { type = "error", id, where, message, stack });

    private void Error(string where, IFailureInformation failure) => Error(where, ExceptionUtility.CombineMessages(failure), ExceptionUtility.CombineStackTraces(failure));

    private void Result(ITestResultMessage result, string outcome, string? message, string? stack = null) => send(new
    {
        type = "result",
        id,
        method = result.TestMethod.Method.Name,
        test = result.Test.DisplayName,
        outcome,
        seconds = result.ExecutionTime,
        message,
        stack,
        output = result.Output,
    });
}
