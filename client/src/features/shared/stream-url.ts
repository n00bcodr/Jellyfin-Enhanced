/** The item a stream URL plays (`/Videos/{id}/…`), or null: an hls.js source is a `blob:` URL that names none. */
export function parseItemIdFromVideosSrc(src: string): string | null {
    const m = (src || '').match(/\/[Vv]ideos\/([0-9a-fA-F-]{32,36})\b/);
    return m?.[1] ?? null;
}

/**
 * Derive the transcode position offset (ticks) from a media element source URL
 * — the plugin-observable equivalent of native `streamInfo.transcodingOffsetTicks`
 * (jellyfin-web playbackmanager.js getCurrentTicks/createStreamInfo):
 *   - a non-HLS progressive transcode WITHOUT CopyTimestamps starts the stream
 *     at the transcode's start position and the element clock restarts at 0;
 *     the server-built TranscodingUrl carries that position as `StartTimeTicks=`
 *     (MediaBrowser.Model/Dlna/StreamInfo.ToUrl) → return it;
 *   - a CopyTimestamps=true progressive transcode keeps an absolute clock → 0;
 *   - Static=true direct play/stream has an absolute clock → 0;
 *   - HLS via hls.js exposes a `blob:` src with no query → 0, correct because the
 *     HLS playlist spans the full item (native sets transcodingOffsetTicks=0 for hls).
 * A mid-transcode seek restarts the stream with a NEW TranscodingUrl (new
 * StartTimeTicks) and currentSrc reflects it, so the offset stays in sync.
 * @param {string} src
 * @returns {number} Ticks to ADD to the element clock to get the absolute position.
 */
export function parseTranscodeOffsetTicksFromSrc(src: string) {
    try {
        const q = src.indexOf('?');
        if (q === -1) return 0;
        // HLS playlists (Safari's native HLS exposes the real .m3u8 URL as
        // currentSrc; hls.js/MSE yields blob: and never reaches here) carry an
        // ABSOLUTE timeline — their StartTimeTicks is a server seek hint, not a
        // clock offset. Treating it as one would shift every boundary.
        if (src.substring(0, q).toLowerCase().endsWith('.m3u8')) return 0;
        // Param casing varies across producers (server ToUrl vs client-built
        // urls), so compare case-insensitively like the native client does.
        let startTimeTicks = 0;
        for (const [name, value] of new URLSearchParams(src.substring(q + 1))) {
            const lower = name.toLowerCase();
            if ((lower === 'static' || lower === 'copytimestamps') && String(value).toLowerCase() === 'true') {
                return 0; // absolute element clock
            }
            if (lower === 'starttimeticks') {
                const n = parseInt(value, 10);
                if (Number.isFinite(n) && n > 0) startTimeTicks = n;
            }
        }
        return startTimeTicks;
    } catch (err) {
        console.warn('🪼 Jellyfin Enhanced: auto-skip offset parse failed', err);
        return 0;
    }
}
