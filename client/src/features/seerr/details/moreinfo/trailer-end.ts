import { PLAYER_STATE, type Playback } from './youtube-embed';

/**
 * Notices that a trailer has ended. ENDED decides, but some TV browsers (LG webOS) jump back to the start near the end
 * without ever reporting it, so a reset after steady playback up to the last two seconds counts as the end too. An
 * intentional seek inside the frame from there to the start looks the same.
 */
const SAMPLE_MS = 500;
/** Seconds of tolerance for a duration that is reported slightly differently each time. */
const DURATION_SLACK = 0.25;
/** The start and the end of the video, in seconds, that a reset jumps between. */
const EDGE = 2;
const STEADY_SAMPLES = 2;
const MAX_IDLE_SAMPLES = 6;

export interface EndDetector {
    /** Whether this sample shows the end. */
    sample(playback: Playback): boolean;
    /** Forgets the progress seen so far: the viewer paused, so what follows is not a natural end. */
    reset(): void;
}

function createEndDetector(): EndDetector {
    let lastState: number | undefined;
    let lastPosition: number | undefined;
    let referenceDuration: number | undefined;
    // Samples that moved forward (counted up to STEADY_SAMPLES), and samples since then that did not move.
    let progress = 0;
    let idle = 0;
    const reset = (): void => {
        lastPosition = undefined;
        referenceDuration = undefined;
        progress = 0;
        idle = 0;
    };
    return {
        reset,
        sample({ state, position, duration }) {
            if (state === PLAYER_STATE.ENDED) return true;
            const active = state === PLAYER_STATE.PLAYING || state === PLAYER_STATE.BUFFERING;
            const usable = active && position !== undefined && position >= 0
                && duration !== undefined && duration > EDGE && position <= duration + DURATION_SLACK;
            if (!usable) {
                reset();
                lastState = state;
                return false;
            }
            const stable = referenceDuration !== undefined && Math.abs(duration - referenceDuration) <= DURATION_SLACK;
            if (stable && lastPosition !== undefined) {
                const moved = position - lastPosition;
                if (progress >= STEADY_SAMPLES && idle <= MAX_IDLE_SAMPLES
                    && lastPosition >= duration - EDGE && position <= EDGE && moved < -1.5) return true;
                if (moved < -0.05 || moved > 1.5) {
                    progress = 0;
                    idle = 0;
                } else if (moved >= 0.05 && (state === PLAYER_STATE.PLAYING || lastState === PLAYER_STATE.PLAYING)) {
                    progress = Math.min(progress + 1, STEADY_SAMPLES);
                    idle = 0;
                } else if (++idle > MAX_IDLE_SAMPLES) {
                    progress = 0;
                }
            } else {
                progress = 0;
                idle = 0;
            }
            lastState = state;
            lastPosition = position;
            if (!stable) referenceDuration = duration;
            return false;
        },
    };
}

export interface EndWatch { reset(): void; stop(): void }

/** Samples the playback values twice a second and calls `onEnd` once. */
export function watchForEnd(playback: () => Playback, onEnd: () => void): EndWatch {
    const detector = createEndDetector();
    let stopped = false;
    const stop = (): void => {
        stopped = true;
        window.clearInterval(timer);
    };
    const timer = window.setInterval(() => {
        if (stopped || !detector.sample(playback())) return;
        stop();
        onEnd();
    }, SAMPLE_MS);
    return { reset: () => detector.reset(), stop };
}
