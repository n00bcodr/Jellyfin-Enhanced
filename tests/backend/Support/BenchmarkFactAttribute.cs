namespace JE.Tests;

/// <summary>
/// A measurement, not a test: it checks nothing, and runs only with <c>dotnet test</c> while the variable it names
/// is set (fast.py never passes JE_BENCH_* on). Everywhere else it is reported as skipped, never as passed.
/// </summary>
[AttributeUsage(AttributeTargets.Method)]
public sealed class BenchmarkFactAttribute : FactAttribute
{
    public BenchmarkFactAttribute(string variable)
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(variable))) Skip = $"a benchmark: set {variable} and run it with dotnet test";
    }
}
