using System.IO;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence
{
    /// <summary>
    /// The settings are not saved, since JE has not read the ones in the file: nothing may be written over those. The message is
    /// for the administrator.
    /// </summary>
    /// <param name="message">Why, and what happens next.</param>
    internal sealed class SettingsNotReadException(string message) : IOException(message)
    {
        /// <summary>The file cannot be read yet.</summary>
        /// <param name="problem">What the system said, without its full stop.</param>
        internal static SettingsNotReadException Still(string problem)
            => new($"Jellyfin Enhanced could not read its settings file ({problem}), so nobody can tell what is set. Hidden titles and Spoiler Guard are on until it can be read, the maintenance schedule waits, and every other setting has its default. Nothing is saved before that is solved, so that the file stays as it is. It is tried again without a restart.");

        /// <summary>The settings in force are the ones JE read before, and the file has another text by now, or none JE may read.</summary>
        /// <param name="path">The file.</param>
        /// <param name="problem">What is wrong with it, without its full stop.</param>
        internal static SettingsNotReadException Meanwhile(string path, string problem)
            => new($"The settings file of Jellyfin Enhanced ({path}) cannot be read just now ({problem}). The settings from before stay in force. Nothing is saved, so that the file stays as it is. It is tried again without a restart.");

        /// <summary>There is no file: it is gone since it could not be read, or none could be made.</summary>
        /// <param name="path">Where it belongs.</param>
        internal static SettingsNotReadException Missing(string path)
            => new($"The settings file of Jellyfin Enhanced ({path}) is not there, so nobody can tell what is set. Hidden titles and Spoiler Guard are on, the maintenance schedule waits, and every other setting has its default. Nothing is saved. Put the file back, or start Jellyfin again to begin with the default settings.");

        /// <summary>It was read just now, after the settings to save had been made from others.</summary>
        internal static SettingsNotReadException UntilNow()
            => new("Jellyfin Enhanced has read its settings file again just now, so this page may still show other settings than the ones in force. Reload it, then make the change again.");
    }
}
