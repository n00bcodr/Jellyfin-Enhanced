using System;
using System.Collections.Generic;
using System.Data.Common;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

/// <summary>
/// Writes a line when one database read of JE returns more rows than any page or task needs. A query that joins too much
/// answers with a row for every combination (once 1,131,452 rows for 12,000 titles, and gigabytes of memory), and nothing
/// but a count shows it: the titles that come back are as few as expected.
/// <para>
/// The database layer announces each finished read with its number of rows. That is all this looks at, for every read of
/// the server; only for one over the limit does it ask who made it, and Jellyfin's own reads are none of its business.
/// The line names the place in the code and the table. Never the statement or its values: they can hold titles and ids.
/// </para>
/// </summary>
internal static partial class LargeReadLog
{
    internal const long MostRows = 200_000;

    /// <summary>The same kind of read is reported once in this time.</summary>
    internal static readonly TimeSpan Repeat = TimeSpan.FromHours(1);

    private const int MaxKinds = 200;
    private const int MaxPlaces = 4;

    private static readonly Dictionary<string, long> _reported = new(StringComparer.Ordinal);
    private static int _listening;
    private static Logger? _logger;

    // How long the statement took until its first row, which for a sorted read is most of the time. The rows are read right
    // after it by the same thread; where they are not, only the reading counts.
    [ThreadStatic]
    private static (Guid Command, TimeSpan Took) _answered;

    /// <summary>The clock (tests have their own).</summary>
    internal static TimeProvider Clock { get; set; } = TimeProvider.System;

    /// <summary>Starts to look, once per server; a second call only changes where the lines go.</summary>
    /// <param name="logger">JE's log.</param>
    internal static void Start(Logger logger)
    {
        _logger = logger;
        if (Interlocked.Exchange(ref _listening, 1) == 0) DiagnosticListener.AllListeners.Subscribe(new Listeners());
    }

    /// <summary>Forgets what was reported (tests).</summary>
    internal static void Reset()
    {
        lock (_reported) _reported.Clear();
    }

    private static void Finished(DataReaderDisposingEventData read)
    {
        // Reading to the end asks once more than there are rows.
        var rows = (long)read.ReadCount - 1;
        if (rows <= MostRows || Places(new StackTrace(1, false)) is not { } places) return;

        var table = TableName().Match(read.Command?.CommandText ?? string.Empty) is { Success: true } match ? match.Groups[1].Value : "unknown";
        var kind = $"{places} (table {table})";
        var now = Clock.GetTimestamp();
        lock (_reported)
        {
            if (_reported.TryGetValue(kind, out var last) && Clock.GetElapsedTime(last, now) < Repeat) return;
            if (_reported.Count >= MaxKinds) _reported.Clear();
            _reported[kind] = now;
        }

        var took = read.Duration + (_answered.Command == read.CommandId ? _answered.Took : TimeSpan.Zero);
        _logger?.Warning(string.Create(CultureInfo.InvariantCulture, $"[Library] One database read returned {rows:N0} rows in {took.TotalSeconds:F1} s: {kind}. Such a read costs the server much memory. It is normal only where the library holds that many titles; otherwise please report this line."));
    }

    /// <summary>The places in JE that asked for the read, the nearest first; null when Jellyfin or another plugin did.</summary>
    internal static string? Places(StackTrace stack)
    {
        var places = new List<string>();
        foreach (var method in stack.GetFrames().Select(frame => frame.GetMethod()))
        {
            if (method?.DeclaringType is not { } type || type == typeof(LargeReadLog) || type.DeclaringType == typeof(LargeReadLog)) continue;
            if (type.Assembly != typeof(LargeReadLog).Assembly)
            {
                // A filter of JE stands around every answer of Jellyfin's: what the answer reads is not JE's read.
                if (places.Count == 0 && type.Namespace?.StartsWith("Microsoft.AspNetCore", StringComparison.Ordinal) == true) return null;
                continue;
            }

            var place = Place(type, method);
            if (places.Count == 0 || places[^1] != place) places.Add(place);
            if (places.Count == MaxPlaces) break;
        }

        return places.Count == 0 ? null : string.Join(" < ", places);
    }

    /// <summary>Class and method as they are written: the compiler moves async methods, iterators and lambdas to classes of its own.</summary>
    private static string Place(Type type, MethodBase method)
    {
        var name = method.Name;
        while (type.DeclaringType is { } outer && type.Name.StartsWith('<'))
        {
            if (Written().Match(type.Name) is { Success: true } moved) name = moved.Groups[1].Value;
            type = outer;
        }

        if (Written().Match(name) is { Success: true } inner) name = inner.Groups[1].Value;
        return type.Name.Split('`')[0] + "." + name;
    }

    [GeneratedRegex("<(\\w+)>")]
    private static partial Regex Written();

    [GeneratedRegex("FROM\\s+[\"`\\[](\\w+)", RegexOptions.IgnoreCase)]
    private static partial Regex TableName();

    /// <summary>Waits for the database layer's own source of events: it may start after JE.</summary>
    private sealed class Listeners : IObserver<DiagnosticListener>
    {
        public void OnNext(DiagnosticListener value)
        {
            if (value.Name == DbLoggerCategory) value.Subscribe(new Reads(), Reads.Wanted);
        }

        public void OnCompleted()
        {
        }

        public void OnError(Exception error)
        {
        }

        private const string DbLoggerCategory = "Microsoft.EntityFrameworkCore";
    }

    private sealed class Reads : IObserver<KeyValuePair<string, object?>>
    {
        private static readonly string Executed = RelationalEventId.CommandExecuted.Name!;
        private static readonly string Disposing = RelationalEventId.DataReaderDisposing.Name!;

        internal static bool Wanted(string name) => name == Disposing || name == Executed;

        public void OnNext(KeyValuePair<string, object?> value)
        {
            // Inside somebody's read: nothing here may make it fail.
            try
            {
                if (value.Value is CommandExecutedEventData { ExecuteMethod: DbCommandMethod.ExecuteReader } executed) _answered = (executed.CommandId, executed.Duration);
                else if (value.Value is DataReaderDisposingEventData read) Finished(read);
            }
            catch (Exception ex)
            {
                _logger?.Warning($"[Library] Could not look at the size of a database read: {ex.Message}");
            }
        }

        public void OnCompleted()
        {
        }

        public void OnError(Exception error)
        {
        }
    }
}
