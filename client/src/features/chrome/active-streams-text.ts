/** The words and numbers Active Streams shows for the sessions it read. */
import type { StreamSession } from './active-streams';

export type Translate = (key: string, params?: Record<string, string | number>) => string;

export function ticksToTime(ticks: number | undefined): string {
    if (!ticks) return '0:00';
    const total = Math.floor(ticks / 10000000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
}
const bitrate = (bits: number): string => {
    const kbps = Math.round(bits / 1000);
    return kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${kbps} kbps`;
};
/** Badge labels and classes for a session, in display order. */
export function sessionBadges(session: StreamSession, t: Translate): Array<{ label: string; cls: string }> {
    const badges: Array<{ label: string; cls: string }> = [];
    const ts = session.TranscodingInfo;
    const ps = session.PlayState || {};
    if (ts && ts.IsVideoDirect === false) {
        badges.push({ label: t('pi_transcoding'), cls: 'je-as-badge-transcode' });
        if (ts.VideoCodec) badges.push({ label: ts.VideoCodec.toUpperCase(), cls: 'je-as-badge-neutral' });
        if (ts.AudioCodec) badges.push({ label: ts.AudioCodec.toUpperCase(), cls: 'je-as-badge-neutral' });
        if (ts.Bitrate) badges.push({ label: bitrate(ts.Bitrate), cls: 'je-as-badge-neutral' });
        if (ts.Width && ts.Height) badges.push({ label: `${ts.Width}×${ts.Height}`, cls: 'je-as-badge-neutral' });
        if (ts.Framerate) badges.push({ label: `${Math.round(ts.Framerate)}fps`, cls: 'je-as-badge-neutral' });
    } else {
        // A direct stream (container remuxed, video copied) is not direct play (upstream 51064707).
        if (ps.PlayMethod === 'DirectStream') badges.push({ label: t('activity_direct_stream'), cls: 'je-as-badge-stream' });
        else badges.push({ label: t('activity_direct_play'), cls: 'je-as-badge-direct' });
        const stream = session.NowPlayingItem?.MediaStreams?.find(s => s.Type === 'Video');
        if (stream?.Codec) badges.push({ label: stream.Codec.toUpperCase(), cls: 'je-as-badge-neutral' });
        if (stream?.BitRate) badges.push({ label: bitrate(stream.BitRate), cls: 'je-as-badge-neutral' });
    }
    if (ps.PlayMethod === 'Transcode' && ts?.TranscodeReasons?.length) {
        const streams = session.NowPlayingItem?.MediaStreams || [];
        for (const raw of ts.TranscodeReasons) {
            badges.push({ label: raw.replace(/([A-Z])/g, ' $1').trim(), cls: 'je-as-badge-reason' });
            // A codec conversion arrow for codec-related reasons.
            const pair = raw === 'AudioCodecNotSupported' ? [streams.find(s => s.Type === 'Audio')?.Codec, ts.AudioCodec]
                : raw === 'VideoCodecNotSupported' ? [streams.find(s => s.Type === 'Video')?.Codec, ts.VideoCodec] : null;
            const [source, target] = pair ?? [];
            if (source && target && source.toLowerCase() !== target.toLowerCase()) {
                badges.push({ label: `${source.toUpperCase()} → ${target.toUpperCase()}`, cls: 'je-as-badge-reason' });
            }
        }
    }
    return badges;
}
/** Header counter state for a successful read. */
export function counterState(sessions: StreamSession[], t: Translate): { icon: string; sup: string; active: boolean; title: string } {
    const playing = sessions.filter(s => s.NowPlayingItem && !s.PlayState?.IsPaused);
    const paused = sessions.filter(s => s.NowPlayingItem && s.PlayState?.IsPaused);
    const total = playing.length + paused.length;
    if (total === 0) return { icon: 'play_circle', sup: '', active: false, title: t('active_streams_none') };
    if (playing.length === 0) return { icon: 'pause_circle', sup: `${total}`, active: true, title: t('active_streams_all_paused', { count: total }) };
    if (total === 1) return { icon: 'person', sup: '1', active: true, title: countTitle(t('active_streams_count'), 1) };
    return { icon: 'group', sup: `${total}`, active: true, title: paused.length
        ? t('active_streams_playing_paused', { playing: playing.length, paused: paused.length })
        : t('active_streams_all_playing', { count: playing.length }) };
}
/** The pluralised panel title from the `{count} Active Stream|{count} Active Streams` template. */
export function countTitle(template: string, count: number): string {
    const parts = template.split('|');
    const singular = parts[0] || '{count} Active Stream';
    const plural = parts[1] || parts[0] || '{count} Active Streams';
    return (count === 1 ? singular : plural).replace('{count}', String(count));
}
