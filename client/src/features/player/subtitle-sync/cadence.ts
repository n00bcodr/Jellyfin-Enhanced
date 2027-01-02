import type { Stream } from '../wire';
import { syncOffsetFor, type SubtitleLine } from './lines';
import { rendererOf, sameRenderer, videoSrc, type Renderer } from './watch';

const PAL_FPS = 25;
const PAL_FRAME_MS = 1000 / PAL_FPS;
const FILM_RATES = [24000 / 1001, 24];
const MAX_RESIDUAL_SECONDS = 5;

/** Match Jellyfin's numeric and fractional strings to the exact film rates. */
export function filmFrameRate(streams: readonly Stream[]): number | null {
    const video = streams.find(stream => stream.Type === 'Video');
    for (const value of [video?.RealFrameRate, video?.AverageFrameRate, video?.ReferenceFrameRate]) {
        if (value === undefined) continue;
        const [numerator, denominator = '1', extra] = String(value).split('/');
        const fps = Number(numerator) / Number(denominator);
        if (extra === undefined && Number.isFinite(fps) && fps > 0) {
            return FILM_RATES.find(rate => Math.abs(fps - rate) < 0.002) ?? null;
        }
    }
    return null;
}

function gcd(a: number, b: number): number {
    while (b) [a, b] = [b, a % b];
    return a;
}

/** Require a 40 ms grid, allowing a constant phase. A whole-second grid alone proves nothing. */
function hasPalGrid(lines: readonly SubtitleLine[]): boolean {
    const first = lines[0]?.start, last = lines[lines.length - 1]?.start;
    if (first === undefined || last === undefined || last - first < 60) return false;
    let distinct = 0, previous = -1, step = 0;
    for (const line of lines) {
        const start = Math.round(line.start * 1000);
        if (start === previous) continue;
        if (previous >= 0) {
            step = gcd(step, start - previous);
            if (step % PAL_FRAME_MS !== 0) return false;
        }
        previous = start;
        distinct++;
    }
    return distinct >= 12 && step === PAL_FRAME_MS;
}

export function palCorrection(lines: readonly SubtitleLine[], start: number, anchor: number, videoFps: number | null) {
    if (!videoFps || Math.abs(syncOffsetFor(start, anchor)) <= MAX_RESIDUAL_SECONDS) return null;
    const factor = PAL_FPS / videoFps;
    const offset = syncOffsetFor(start * factor, anchor);
    return Math.abs(offset) <= MAX_RESIDUAL_SECONDS && hasPalGrid(lines) ? { factor, offset } : null;
}

export const scaleLines = (lines: readonly SubtitleLine[], factor: number): SubtitleLine[] =>
    lines.map(line => ({ ...line, start: line.start * factor, end: line.end * factor }));

/** Change cue times in place so Jellyfin keeps their styling, identity and native offset controls. */
function scaleCues(track: TextTrack, factor: number, offset: number): boolean {
    const cues = Array.from(track.cues ?? []);
    if (!cues.length || !cues.every(cue => Number.isFinite(cue.startTime) && Number.isFinite(cue.endTime))) return false;
    const scale = (time: number): number => (time + offset) * factor - offset;
    for (const cue of cues) {
        const start = scale(cue.startTime), end = scale(cue.endTime);
        if (start > cue.endTime) {
            cue.endTime = end;
            cue.startTime = start;
        } else {
            cue.startTime = start;
            cue.endTime = end;
        }
    }
    return true;
}

type Active = {
    video: HTMLVideoElement; src: string; renderer: Renderer; factor: number;
    intact(): boolean; undo(offset: number): void;
};

/** Keep the correction with the renderer that owns this track, until reset or a track/source change. */
export function createCadencePlayback() {
    let active: Active | null = null;
    const current = (video: HTMLVideoElement, renderer: Renderer): Active | null =>
        active?.video === video && videoSrc(video) === active.src && active.intact() && sameRenderer(active.renderer, renderer) ? active : null;

    function release(offset: number): void {
        const correction = active;
        active = null;
        correction?.undo(offset);
    }

    function discard(): void {
        const correction = active;
        active = null;
        // A replaced native renderer has already lost its cues. Remove our method from a custom player.
        if (correction?.renderer.kind === 'drawn') correction.undo(0);
    }

    function sweep(video: HTMLVideoElement | null): void {
        if (!active) return;
        if (!video || video !== active.video || videoSrc(video) !== active.src || !active.intact()) {
            discard();
            return;
        }
        const showing = rendererOf(video);
        // Firefox briefly hides its cue track when changing the native subtitle offset.
        if (showing.kind !== 'none' && !sameRenderer(active.renderer, showing)) discard();
    }

    function apply(video: HTMLVideoElement, renderer: Renderer, factor: number, offset: number, player: Record<string, unknown> | undefined): boolean {
        sweep(video);
        if (active && current(video, renderer)) return false;
        const src = videoSrc(video);
        if (renderer.kind === 'cues') {
            if (!scaleCues(renderer.track, factor, offset)) return false;
            active = {
                video, src, renderer, factor, intact: () => true,
                undo: value => { scaleCues(renderer.track, 1 / factor, value); },
            };
            return true;
        }
        if (renderer.kind !== 'drawn' || !renderer.el.matches('.videoSubtitlesInner') || !player) return false;
        const original = player['updateSubtitleText'], readOffset = player['getSubtitleOffset'];
        if (typeof original !== 'function' || typeof readOffset !== 'function') return false;
        // Jellyfin passes media milliseconds to this renderer. With an offset O already applied
        // to its events, the equivalent lookup time is (time + O) / factor - O.
        // The same lookup also drives a secondary subtitle, which must keep its own clock.
        const available = (): boolean => renderer.el.isConnected && videoSrc(video) === src
            && !renderer.el.parentElement?.querySelector('.videoSecondarySubtitlesInner');
        if (!available()) return false;
        const wasOwn = Object.prototype.hasOwnProperty.call(player, 'updateSubtitleText');
        const restore = (): void => {
            if (player['updateSubtitleText'] !== update) return;
            if (wasOwn) player['updateSubtitleText'] = original;
            else Reflect.deleteProperty(player, 'updateSubtitleText');
        };
        const update = function (this: unknown, time: number): unknown {
            if (!available()) {
                restore();
                return Reflect.apply(original, this, [time]);
            }
            const offset = Number(Reflect.apply(readOffset, this, []));
            const applied = Number.isFinite(offset) ? offset * 1000 : 0;
            return Reflect.apply(original, this, [(time + applied) / factor - applied]);
        };
        player['updateSubtitleText'] = update;
        active = { video, src, renderer, factor, intact: () => player['updateSubtitleText'] === update && available(), undo: restore };
        return true;
    }

    return { current, apply, release, sweep };
}
