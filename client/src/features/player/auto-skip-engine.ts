import type { MediaSegment } from './wire';
import type { AutoSkipDependencies, ResolverOptions } from './host';
/** 1 tick = 100 ns; 10,000,000 ticks per second. */
    export const TICKS_PER_SECOND = 10000000;

    /** Mirror the native client: never skip a segment shorter than this (avoids churn). */
    export const MIN_SEGMENT_TICKS = TICKS_PER_SECOND; // 1 second

    /**
     * How many times a single media source may be probed for its item id before
     * we give up on it, each after RETRY_MS more than the one before: at 0, 1, 3, 6,
     * 10 and 15 s. A server that clears up after the last film can forget the new one
     * with it, and hears of it again with the next progress report, ten seconds later.
     */
    const MAX_PROBE_ATTEMPTS = 6;
    const RETRY_MS = 1000;
    /** A server that is told of the end of a converted film still names it while it clears up: up to 5 s for ffmpeg, then 1.5 s. */
    const SETTLED_MS = 7000;

    /**
     * @typedef {Object} MediaSegment
     * @property {string} [Id]
     * @property {string} [Type] - 'Intro' | 'Outro' | 'Recap' | 'Preview' | 'Commercial' | 'Unknown'
     * @property {number} [StartTicks]
     * @property {number} [EndTicks]
     */

    /**
     * Stable identity for a segment, used by the acted/ignored state machine.
     * Falls back to the boundary triple when the provider omits an Id.
     * @param {MediaSegment} seg
     * @returns {string}
     */
    function segmentKey(seg: MediaSegment) {
        return seg.Id || `${seg.Type || 'Unknown'}:${seg.StartTicks != null ? seg.StartTicks : ''}:${seg.EndTicks != null ? seg.EndTicks : ''}`;
    }

    /** Whether a position lies in a segment. `== null` (not truthiness) so a segment starting at 0 ticks works. */
    function contains(seg: MediaSegment, ticks: number): seg is MediaSegment & { StartTicks: number; EndTicks: number } {
        return seg.StartTicks != null && seg.EndTicks != null && seg.StartTicks <= ticks && seg.EndTicks > ticks;
    }

    /**
     * Item-identity resolver with a server-session fallback for sources whose URL
     * carries no item id (hls.js MSE playback exposes a blob: URL). Order:
     * direct src parse → page fallback → one async now-playing probe per DISTINCT
     * source (single-flight, cached until the source changes, so there is no
     * polling — the probe fires only on a source change).
     *
     * Caveat: the probe reads the SERVER's idea of what this device is playing, and
     * after "next episode" that is still the previous one for a moment. So nothing is
     * asked before the new video has a length to compare with, and an answer that names
     * what the source before this one played, or any answer when nobody found out what
     * that was, counts only once this one is SETTLED_MS old: by then it is the same
     * film again, in another quality.
     * @param {{parseFromSrc: (src: string) => (string|null), fallbackId: () => (string|null), probeNowPlayingId: (video: HTMLVideoElement) => Promise<string|null>}} opts
     * @returns {(video: HTMLVideoElement) => (string|null)}
     */
    export function createSessionItemResolver(opts: ResolverOptions) {
        let probedSrc: string | null = null;
        let probedId: string | null = null;
        let probeAttempts = 0;
        let inFlight = false;
        /** What the source before this one played, and whether that is not known. */
        let before: string | null = null;
        let isUnsure = false;
        let changedAt = 0, askAt = 0;
        return (video: HTMLVideoElement) => {
            const src = video.currentSrc || '';
            const direct = src ? opts.parseFromSrc(src) : null;
            if (direct) { before = direct; isUnsure = false; probedSrc = probedId = null; return direct; }
            const fromPage = opts.fallbackId();
            if (fromPage) return fromPage;
            if (src !== probedSrc) {
                // (An empty source in between says nothing about what played.)
                if (probedId) { before = probedId; isUnsure = false; } else if (probedSrc) isUnsure = true;
                probedSrc = src;
                probedId = null;
                probeAttempts = 0;
                changedAt = askAt = performance.now();
            }
            // An UNRESOLVED probe is retried a little later: the first tick of a
            // new source can beat the client's own playback-start report, and the
            // server would then have no NowPlayingItem to match. Caching that miss
            // for the life of the source would silently disable auto-skip for the
            // whole episode. Bounded so an item that genuinely cannot be resolved
            // (ambiguous device match) costs a handful of requests, not a poll.
            if (src && !probedId && !inFlight && probeAttempts < MAX_PROBE_ATTEMPTS && video.duration > 0 && performance.now() >= askAt) {
                probeAttempts++;
                inFlight = true;
                opts.probeNowPlayingId(video)
                    .then((id) => {
                        if (probedSrc !== src) return;
                        if (id && ((id !== before && !isUnsure) || performance.now() - changedAt >= SETTLED_MS)) probedId = id;
                        else askAt = performance.now() + RETRY_MS * probeAttempts;
                    })
                    .catch(() => undefined)
                    .finally(() => {
                        inFlight = false;
                    });
            }
            return src && src === probedSrc ? probedId : null;
        };
    }

    /**
     * Create an auto-skip engine. Stateful controller: `attach(video)` begins
     * driving off the element's `timeupdate`; `detach()` tears everything down.
     * Both are idempotent and safe to call repeatedly (events.js re-invokes
     * attach on every video-page tick).
     * @param {{shouldSkipType: (type: string|undefined) => boolean, fetchSegments: (itemId: string) => Promise<MediaSegment[]>, resolveItemId: (video: HTMLVideoElement) => (string|null), onSkipped: (seg: MediaSegment) => void, getPositionOffsetTicks: (video: HTMLVideoElement) => number}} deps
     */
    export function createAutoSkipEngine(deps: AutoSkipDependencies) {
        let video: HTMLVideoElement | null = null;
        let listener: (() => void) | null = null;
        let itemId: string | null = null;
        /** @type {MediaSegment[]} */
        let segments: MediaSegment[] = [];
        let fetchToken = 0;
        // Previous evaluated ABSOLUTE position, in ticks — native's `lastTime`.
        // The backward-entry guard compares the PREVIOUS position against a
        // segment's start to tell "played forward into the segment" apart from
        // "seeked back into it".
        let lastTimeTicks = -1;
        // Native-parity state machine (mirrors MediaSegmentManager's
        // lastSegmentIndex + isLastSegmentIgnored, keyed by segment identity):
        //  - a segment IGNORED (backward entry / sub-second) stays inert while it
        //    remains the last-touched segment, so seeking back INTO a segment
        //    never insta-re-skips;
        //  - a LEGITIMATE REPLAY (seek to before StartTicks, then play forward
        //    through it) skips again, exactly like the native Skip action — there
        //    is deliberately NO permanent per-item once-set.
        let lastKey: string | null = null;
        let lastIgnored = false;
        // The segment a SyncPlay group was asked to leave. Playback goes on inside it until the server moves everybody:
        // that is neither a seek back into it nor a reason to ask again.
        let asked: MediaSegment | null = null;

        /**
         * Fetch and sort this item's segments. Stale responses (item changed
         * while in flight) are dropped via the fetch token.
         * @param {string} id
         */
        async function loadSegments(id: string) {
            const token = ++fetchToken;
            let result: MediaSegment[] = [];
            try {
                result = await deps.fetchSegments(id);
            } catch (err) {
                // A transient failure disables auto-skip only for this item view;
                // a later item change re-fetches. The failure is never cached.
                console.warn('🪼 Jellyfin Enhanced: media-segments fetch failed', err);
                result = [];
            }
            if (token !== fetchToken) return; // stale — item changed while in flight
            segments = (Array.isArray(result) ? result : [])
                .filter(s => s && s.StartTicks != null)
                .slice()
                .sort((a, b) => (a.StartTicks || 0) - (b.StartTicks || 0));
        }

        /**
         * Re-resolve the playing item and reset per-item state when it changes.
         */
        function reinitIfItemChanged() {
            if (!video) return;
            const id = deps.resolveItemId(video);
            if (id === itemId) return;
            if (!id) {
                // Source transition (empty/unparseable currentSrc, e.g. between
                // episodes): the OLD item's segments must not act on ticks from
                // the incoming one. Drop all per-item state until identity is
                // known — the next resolvable tick re-fetches, even for the same
                // item.
                itemId = null;
                segments = [];
                lastTimeTicks = -1;
                lastKey = null;
                lastIgnored = false;
                fetchToken++; // invalidate any in-flight fetch
                return;
            }
            // New item (next episode / new playback). Reset every per-item guard.
            itemId = id;
            segments = [];
            lastTimeTicks = -1;
            lastKey = null;
            lastIgnored = false;
            loadSegments(id);
        }

        /**
         * One evaluation pass: skip at most one segment for the current position.
         */
        function evaluate() {
            if (!video) return;
            const t = video.currentTime;
            if (!Number.isFinite(t)) return;
            // Absolute item position = element clock + transcode offset (native
            // getCurrentTicks parity). On a non-CopyTimestamps progressive
            // transcode the element clock restarts at the transcode start
            // position, so the raw currentTime would desync every comparison.
            const offsetTicks = deps.getPositionOffsetTicks(video);
            const timeTicks = t * TICKS_PER_SECOND + offsetTicks;

            if (!segments.length) return;
            if (asked && !contains(asked, timeTicks)) asked = null;

            for (const seg of segments) {
                if (!contains(seg, timeTicks)) continue;
                if (!deps.shouldSkipType(seg.Type)) continue;
                if (seg === asked) break;

                const key = segmentKey(seg);
                // Native parity: an ignored segment stays inert while it is the
                // last-touched one; anything else (first touch, replay after a
                // successful skip, a different segment) is evaluated afresh.
                if (lastIgnored && lastKey === key) break;
                lastKey = key;

                // Backward-entry guard (native parity): the PREVIOUS position
                // being past the segment start means the user seeked back INTO it
                // (or the native Skip already jumped it) — ignore, never
                // insta-re-skip.
                if (lastTimeTicks > seg.StartTicks) {
                    lastIgnored = true;
                    break;
                }

                // Ignore sub-second segments (native parity — avoids churn).
                if (seg.EndTicks - seg.StartTicks < MIN_SEGMENT_TICKS) {
                    lastIgnored = true;
                    break;
                }

                lastIgnored = false;
                // Element-clock seek target for the ABSOLUTE EndTicks boundary.
                const endSeconds = (seg.EndTicks - offsetTicks) / TICKS_PER_SECOND;
                // duration can read 0/NaN before metadata loads — treat that as
                // unknown (Infinity) so we still seek to the exact end; only a
                // genuine finite duration clamps a segment that runs to the item
                // end.
                const duration = Number.isFinite(video.duration) && video.duration > 0
                    ? video.duration
                    : Infinity;
                const target = Math.min(endSeconds, duration);
                // Only ever seek forward, and only toast when we actually jumped.
                if (target > t) {
                    if (deps.seekGroup?.(video, target)) asked = seg;
                    else video.currentTime = target;
                    deps.onSkipped(seg);
                }
                break; // one skip per tick
            }
            // Native parity: `lastTime` advances only once segments exist — ticks
            // during a pending fetch must not make the backward-entry guard
            // misread ordinary forward playback as a seek-back when the fetch
            // lands mid-segment.
            lastTimeTicks = timeTicks;
        }

        function onTick() {
            reinitIfItemChanged();
            evaluate();
        }

        return {
            /**
             * Begin driving auto-skip off `v`'s timeupdate. Idempotent.
             * @param {HTMLVideoElement} v
             */
            attach(v: HTMLVideoElement) {
                if (v === video) {
                    reinitIfItemChanged(); // same element, possibly a new source (next episode)
                    return;
                }
                this.detach();
                video = v;
                listener = onTick;
                v.addEventListener('timeupdate', listener);
                reinitIfItemChanged(); // kick off the initial fetch
            },
            /** Stop and reset all state. Idempotent. */
            detach() {
                if (video && listener) video.removeEventListener('timeupdate', listener);
                video = null;
                listener = null;
                itemId = null;
                segments = [];
                lastTimeTicks = -1;
                lastKey = null;
                lastIgnored = false;
                fetchToken++; // invalidate any in-flight fetch
            }
        };
    }

