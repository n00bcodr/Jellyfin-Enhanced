using Microsoft.Extensions.Logging;

namespace JE.Tests;

/// <summary>Hands over each line the plugin logs, on the thread that logs it.</summary>
internal sealed class LogCallback(Action<string> onLine) : ILoggerFactory, ILogger
{
    public ILogger CreateLogger(string categoryName) => this;
    public void AddProvider(ILoggerProvider provider) { }
    public void Dispose() { }
    public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
    public bool IsEnabled(LogLevel logLevel) => true;
    public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        => onLine(formatter(state, exception));
}
