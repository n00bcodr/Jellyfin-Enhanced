using System;
using System.Globalization;
using System.IO;
using System.Text;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Logging;
using MediaBrowser.Common.Configuration;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.JellyfinEnhanced
{
    public class Logger
    {
        private readonly IApplicationPaths _appPaths;
        private readonly Microsoft.Extensions.Logging.ILogger _jfLogger;
        private static readonly object _writeLock = new object();
        private const int LogRetentionDays = 3; // How many days of logs to keep
        private const string LogFilePrefix = "JellyfinEnhanced_";
        private DateOnly _cleanedOn;
        private string? _saidFullIn; // the day's file that ends with the sentence below; one may be full already when JE starts

        /// <summary>The time; tests move it.</summary>
        internal TimeProvider Clock { get; init; } = TimeProvider.System;

        /// <summary>The size at which one day's file ends; Jellyfin's own log goes on, with debug lines only if it is set to keep them.</summary>
        internal long MostFileBytes { get; init; } = 50L * 1024 * 1024;

        internal const string FileIsFull = "This file is full. The rest of the day is in Jellyfin's own log, debug lines only if it is set to keep them.";

        public Logger(IApplicationPaths appPaths, ILoggerFactory loggerFactory)
        {
            _appPaths = appPaths;
            // Category chosen so lines are discoverable in Jellyfin's main log
            _jfLogger = loggerFactory.CreateLogger("Jellyfin.Plugin.JellyfinEnhanced");
            _cleanedOn = DateOnly.FromDateTime(DateTime.Now);
            RotateLogs(_cleanedOn); // Clean up old logs on startup
        }

        public string CurrentLogFilePath => PathOf(Clock.GetLocalNow());

        // A request runs in its browser's language, and some write the year in a calendar of their own.
        private string PathOf(DateTimeOffset day) => Path.Combine(_appPaths.LogDirectoryPath, LogFilePrefix + day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + ".log");

        public void Info(string msg)
        {
            Log(msg, "INFO");
        }

        public void Debug(string msg)
        {
            Log(msg, "DEBUG");
        }

        public void Error(string msg)
        {
            Log(msg, "ERROR");
        }

        public void Warning(string msg)
        {
            Log(msg, "WARN");
        }

        private void Log(string msg, string level)
        {
            try
            {
                var now = Clock.GetLocalNow();
                var logFilePath = PathOf(now);
                var sanitizedMessage = LogText.Safe(msg);
                var logMessage = $"[{now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture)}] [{level}] {sanitizedMessage}{Environment.NewLine}";

                // Write to dedicated plugin log file
                lock (_writeLock)
                {
                    // A server runs for months: the first line of a new day takes the old files away.
                    var today = DateOnly.FromDateTime(now.DateTime);
                    if (today != _cleanedOn)
                    {
                        _cleanedOn = today;
                        RotateLogs(today);
                    }

                    using var file = new FileStream(logFilePath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
                    var bytes = Encoding.UTF8.GetBytes(logMessage);
                    var full = file.Length >= MostFileBytes;
                    if (!full) file.Write(bytes);
                    if (file.Length >= MostFileBytes && (!full || _saidFullIn != logFilePath))
                    {
                        _saidFullIn = logFilePath;
                        file.Write(Encoding.UTF8.GetBytes(FileIsFull + Environment.NewLine));
                    }
                }

                // Also forward to Jellyfin's main logger for visibility
                switch (level)
                {
                    case "DEBUG":
                        _jfLogger.LogDebug("{Message}", sanitizedMessage);
                        break;
                    case "ERROR":
                        _jfLogger.LogError("{Message}", sanitizedMessage);
                        break;
                    case "WARN":
                        _jfLogger.LogWarning("{Message}", sanitizedMessage);
                        break;
                    default:
                        _jfLogger.LogInformation("{Message}", sanitizedMessage);
                        break;
                }
            }
            catch (Exception ex)
            {
                // Fallback to console if file logging fails
                Console.WriteLine($"Failed to write to JellyfinEnhanced log file: {ex.Message}");
            }
        }

        // By the day in the name: a file system may not know when a file was made, or say the day it was copied. A name
        // with an impossible year is from before all names were written in one calendar: it goes by its last line.
        private void RotateLogs(DateOnly today)
        {
            try
            {
                var oldest = today.AddDays(-LogRetentionDays);
                foreach (var path in Directory.GetFiles(_appPaths.LogDirectoryPath, $"{LogFilePrefix}*.log"))
                {
                    var name = Path.GetFileNameWithoutExtension(path)[LogFilePrefix.Length..];
                    var day = DateOnly.TryParseExact(name, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var named)
                        && named.Year >= 2000 && named <= today.AddDays(1)
                        ? named : DateOnly.FromDateTime(File.GetLastWriteTime(path));
                    if (day >= oldest) continue;
                    File.Delete(path);
                    Console.WriteLine($"Deleted old log file: {Path.GetFileName(path)}");
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Error during log rotation: {ex.Message}");
            }
        }
    }
}
