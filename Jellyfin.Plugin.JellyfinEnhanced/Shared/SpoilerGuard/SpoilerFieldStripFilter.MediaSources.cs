using System.Collections.Generic;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // What a file says about itself, on an item's DTO and in the answer to a playback request alike: its path, the
    // titles and comments ffprobe found in it (users mux the episode's title into both) and its attachments' names.
    public sealed partial class SpoilerFieldStripFilter
    {
        // A source's name is its version label ("Director's Cut"). An episode's comes from the file's name, which can
        // carry the title; a film keeps it, so the version selector shows real names, not "undefined".
        private static void ScrubMediaSource(MediaSourceInfo? source, bool keepName)
        {
            if (source == null) return;
            source.Path = null;
            if (!keepName) source.Name = null;
            ScrubMediaStreams(source.MediaStreams);
            if (source.MediaAttachments == null) return;
            foreach (var attachment in source.MediaAttachments)
            {
                if (attachment == null) continue;
                attachment.FileName = null;
                attachment.Comment = null;
            }
        }

        // DisplayTitle is read-only and made from Title, so it goes with it. A subtitle in a file of its own is named
        // after the episode too: its path goes. Its DeliveryUrl stays while it is Jellyfin's own route
        // (/Videos/{id}/{source}/Subtitles/{index}/0/Stream.{codec}), which names nothing and is all the web client
        // can load it by; for a .strm or remote source it is the raw path (IsExternalUrl) and goes. An embedded
        // stream's always stays: web playback fails without it.
        private static void ScrubMediaStreams(IReadOnlyList<MediaStream>? streams)
        {
            if (streams == null) return;
            foreach (var stream in streams)
            {
                if (stream == null) continue;
                stream.Title = null;
                stream.Comment = null;
                if (!stream.IsExternal) continue;
                stream.Path = null;
                if (stream.IsExternalUrl == true) stream.DeliveryUrl = null;
            }
        }
    }
}
