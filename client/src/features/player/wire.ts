/** Untrusted Jellyfin 12 wire values are projected into this player's narrow view. */
export function record(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
}
const text = (v: unknown): string | undefined => typeof v === 'string' ? v : undefined;
const number = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter((s: unknown): s is string => typeof s === 'string') : [];
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
export interface Stream { Type?: string | undefined; Index?: number | undefined; ReferenceFrameRate?: number | string | undefined; RealFrameRate?: number | string | undefined; AverageFrameRate?: number | string | undefined; DisplayTitle?: string | undefined; Title?: string | undefined; Language?: string | undefined; Codec?: string | undefined; IsTextSubtitleStream?: boolean | undefined; IsExternal?: boolean | undefined; DeliveryMethod?: string | undefined }
function stream(v: unknown): Stream {
    const r = record(v);
    const fps = (v: unknown) => typeof v === 'string' ? v : number(v);
    return { Type: text(r.Type), Index: number(r.Index), ReferenceFrameRate: fps(r.ReferenceFrameRate), RealFrameRate: fps(r.RealFrameRate), AverageFrameRate: fps(r.AverageFrameRate), DisplayTitle: text(r.DisplayTitle), Title: text(r.Title), Language: text(r.Language), Codec: text(r.Codec), IsTextSubtitleStream: typeof r.IsTextSubtitleStream === 'boolean' ? r.IsTextSubtitleStream : undefined, IsExternal: r.IsExternal === true, DeliveryMethod: text(r.DeliveryMethod) };
}
/** The tracks of a media source. */
export const decodeStreams = (source: unknown): Stream[] => list(record(source).MediaStreams).map(stream);
export interface Item {
    Id?: string | undefined; Type?: string | undefined; SeriesId?: string | undefined; ParentId?: string | undefined; RunTimeTicks?: number | undefined; ProductionYear?: number | undefined;
    CommunityRating?: number | undefined; CriticRating?: number | undefined; OfficialRating?: string | undefined; Overview?: string | undefined; Container?: string | undefined;
    Genres: string[]; Tags: string[]; ImageTags: { Logo?: string | undefined; Disc?: string | undefined }; BackdropImageTags: string[];
    ParentLogoItemId?: string | undefined; ParentLogoImageTag?: string | undefined; ParentBackdropItemId?: string | undefined; ParentBackdropImageTags: string[];
    MediaStreams: Stream[]; MediaSources: { Id?: string | undefined; MediaStreams: Stream[] }[];
}
export function decodeItem(v: unknown): Item {
    const r = record(v);
    return { Id: text(r.Id), Type: text(r.Type), SeriesId: text(r.SeriesId), ParentId: text(r.ParentId), RunTimeTicks: number(r.RunTimeTicks), ProductionYear: number(r.ProductionYear), CommunityRating: number(r.CommunityRating), CriticRating: number(r.CriticRating), OfficialRating: text(r.OfficialRating), Overview: text(r.Overview), Container: text(r.Container), Genres: strings(r.Genres), Tags: strings(r.Tags), ImageTags: { Logo: text(record(r.ImageTags).Logo), Disc: text(record(r.ImageTags).Disc) }, BackdropImageTags: strings(r.BackdropImageTags), ParentLogoItemId: text(r.ParentLogoItemId), ParentLogoImageTag: text(r.ParentLogoImageTag), ParentBackdropItemId: text(r.ParentBackdropItemId), ParentBackdropImageTags: strings(r.ParentBackdropImageTags), MediaStreams: list(r.MediaStreams).map(stream), MediaSources: list(r.MediaSources).map(v => { const s = record(v); return { Id: text(s.Id), MediaStreams: list(s.MediaStreams).map(stream) }; }) };
}
export const decodeItems = (v: unknown): Item[] => list(record(v).Items).map(decodeItem);
export interface PlayingSession {
    Id?: string | undefined; DeviceId?: string | undefined; NowPlayingItem: Item;
    /** When the client last reported its playback state (it does on pause, and at least every ten seconds). */
    LastPlaybackCheckIn?: string | undefined;
    PlayState: { PlayMethod?: string | undefined; MediaSourceId?: string | undefined; AudioStreamIndex?: number | undefined; SubtitleStreamIndex?: number | undefined; IsPaused?: boolean | undefined; PositionTicks?: number | undefined };
    TranscodingInfo: { CompletionPercentage?: number | undefined; Container?: string | undefined; VideoCodec?: string | undefined; AudioCodec?: string | undefined; Bitrate?: number | undefined; TranscodeReasons: string[] } | null;
}
function decodeSessions(v: unknown): PlayingSession[] {
    return list(v).map(v => {
        const r = record(v), p = record(r.PlayState), t = record(r.TranscodingInfo);
        return { Id: text(r.Id), DeviceId: text(r.DeviceId), NowPlayingItem: decodeItem(r.NowPlayingItem), LastPlaybackCheckIn: text(r.LastPlaybackCheckIn), PlayState: { PlayMethod: text(p.PlayMethod), MediaSourceId: text(p.MediaSourceId), AudioStreamIndex: number(p.AudioStreamIndex), SubtitleStreamIndex: number(p.SubtitleStreamIndex), IsPaused: typeof p.IsPaused === 'boolean' ? p.IsPaused : undefined, PositionTicks: number(p.PositionTicks) }, TranscodingInfo: r.TranscodingInfo ? { CompletionPercentage: number(t.CompletionPercentage), Container: text(t.Container), VideoCodec: text(t.VideoCodec), AudioCodec: text(t.AudioCodec), Bitrate: number(t.Bitrate), TranscodeReasons: typeof t.TranscodeReasons === 'string' ? [t.TranscodeReasons] : strings(t.TranscodeReasons) } : null };
    });
}
const DURATION_TOLERANCE_SECONDS = 2;
/**
 * The one session on this device that plays something. None when several do: tabs of one browser share a device id,
 * so which of them asks is unknown. None either when what it plays is not as long as the video (`seconds`, once known):
 * the server keeps the film of an app that was killed for some minutes.
 */
export function ownPlayingSession(sessions: unknown, deviceId: string, seconds?: number): PlayingSession | null {
    const [session, another] = decodeSessions(sessions).filter(session => session.DeviceId === deviceId && session.NowPlayingItem.Id);
    if (!session || another) return null;
    const ticks = session.NowPlayingItem.RunTimeTicks;
    return ticks && seconds !== undefined && Number.isFinite(seconds) && Math.abs(ticks / 10_000_000 - seconds) > DURATION_TOLERANCE_SECONDS ? null : session;
}
export interface MediaSegment { Id?: string | undefined; Type?: string | undefined; StartTicks?: number | undefined; EndTicks?: number | undefined }
export function decodeSegments(v: unknown): MediaSegment[] {
    return list(record(v).Items).map(v => { const r = record(v); return { Id: text(r.Id), Type: text(r.Type), StartTicks: number(r.StartTicks), EndTicks: number(r.EndTicks) }; });
}
