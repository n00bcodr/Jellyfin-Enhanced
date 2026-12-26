import { num, record, str, type JsonRecord } from '../domain/json';
import { isYouTubeVideoId } from '../domain/links';

/**
 * YouTube's own embed page in a sandboxed frame, driven over postMessage: the protocol behind YouTube's iframe API,
 * without loading that script into Jellyfin's page (CONTRIBUTING R6). Nothing is requested before a frame is created.
 *
 * To the frame: `{event:'listening'}` until it answers, then `{event:'command', func, args}`. From it, as JSON text:
 * `onReady`, `onStateChange` / `onError` / `onAutoplayBlocked` once subscribed to, and `initialDelivery` /
 * `infoDelivery` with the playback values that changed, about four times a second while playing.
 */
const EMBED_ORIGIN = 'https://www.youtube-nocookie.com';
/** The frame runs its own scripts on its own origin; it can open no window, submit no form and not navigate Jellyfin. */
const SANDBOX = 'allow-scripts allow-same-origin';
const LISTEN_RETRY_MS = 250;
/** Two minutes; the player gives up on a silent frame long before (trailer-player.ts). */
const MAX_LISTEN_ATTEMPTS = 480;
const SUBSCRIPTIONS = ['onStateChange', 'onError', 'onAutoplayBlocked'] as const;

/** YouTube's player states that matter here. */
export const PLAYER_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 } as const;

/** The last playback values the frame reported; undefined until it has reported one. */
export interface Playback { state: number | undefined; position: number | undefined; duration: number | undefined }

export interface EmbedEvents {
    /** The player takes commands. It can come more than once. */
    onReady(): void;
    onState(state: number): void;
    /** YouTube's error code, or undefined when the frame sent none. */
    onError(code: number | undefined): void;
    onAutoplayBlocked(): void;
}
export interface YouTubeEmbed {
    play(): void;
    pause(): void;
    playback(): Playback;
    /** Removes the frame. No event is reported after it. */
    destroy(): void;
}

function embedUrl(videoId: string): string {
    const params = new URLSearchParams({ enablejsapi: '1', controls: '1', playsinline: '1', fs: '0', loop: '0' });
    // The only origin the frame then answers to. A page without a web origin (a local file) has none to give.
    if (/^https?:/.test(location.origin)) params.set('origin', location.origin);
    return `${EMBED_ORIGIN}/embed/${videoId}?${params.toString()}`;
}

function createFrame(videoId: string, title: string): HTMLIFrameElement {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', SANDBOX);
    frame.setAttribute('allow', 'autoplay; encrypted-media');
    // YouTube refuses to play (error 153) for a page that sends no referrer; this sends the origin alone.
    frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    frame.title = title;
    // Remote focus stays on the dialog's own buttons.
    frame.tabIndex = -1;
    frame.src = embedUrl(videoId);
    return frame;
}

/** One message of the protocol, or null for anything else. */
function decodeMessage(data: unknown): JsonRecord | null {
    if (typeof data !== 'string') return null;
    try {
        return record(JSON.parse(data));
    } catch {
        return null;
    }
}

/** Puts a player for `videoId` into `host`. Throws for anything but an 11-character YouTube id. */
export function createYouTubeEmbed(host: HTMLElement, videoId: string, title: string, events: EmbedEvents): YouTubeEmbed {
    if (!isYouTubeVideoId(videoId)) throw new Error('Not a YouTube video id');
    const frame = createFrame(videoId, title);
    const playback: Playback = { state: undefined, position: undefined, duration: undefined };
    let answered = false;
    let attempts = 0;
    let retry: number | undefined;

    const send = (message: JsonRecord): void => frame.contentWindow?.postMessage(JSON.stringify(message), EMBED_ORIGIN);
    const command = (func: string, args: readonly unknown[] = []): void => send({ event: 'command', func, args });
    const listen = (): void => {
        window.clearTimeout(retry);
        if (answered || attempts >= MAX_LISTEN_ATTEMPTS) return;
        attempts++;
        send({ event: 'listening' });
        retry = window.setTimeout(listen, LISTEN_RETRY_MS);
    };
    const reportState = (state: number | undefined): void => {
        if (state === undefined) return;
        playback.state = state;
        events.onState(state);
    };
    const readPlayback = (info: JsonRecord | null): void => {
        playback.position = num(info?.currentTime) ?? playback.position;
        playback.duration = num(info?.duration) ?? playback.duration;
        reportState(num(info?.playerState));
    };
    const onMessage = (event: MessageEvent<unknown>): void => {
        if (event.origin !== EMBED_ORIGIN || !event.source || event.source !== frame.contentWindow) return;
        const message = decodeMessage(event.data);
        if (!message) return;
        if (!answered) {
            answered = true;
            window.clearTimeout(retry);
            for (const name of SUBSCRIPTIONS) command('addEventListener', [name]);
        }
        switch (str(message.event)) {
            case 'onReady': events.onReady(); break;
            case 'onStateChange': reportState(num(message.info)); break;
            case 'onError': events.onError(num(message.info)); break;
            case 'onAutoplayBlocked': events.onAutoplayBlocked(); break;
            case 'initialDelivery':
            case 'infoDelivery': readPlayback(record(message.info)); break;
        }
    };

    window.addEventListener('message', onMessage);
    // Until it has loaded, the frame is still a blank page of our own origin, which the target origin would refuse.
    frame.addEventListener('load', listen);
    host.appendChild(frame);

    return {
        play: () => command('playVideo'),
        pause: () => command('pauseVideo'),
        playback: () => ({ ...playback }),
        destroy() {
            window.clearTimeout(retry);
            window.removeEventListener('message', onMessage);
            frame.removeEventListener('load', listen);
            frame.remove();
        },
    };
}
