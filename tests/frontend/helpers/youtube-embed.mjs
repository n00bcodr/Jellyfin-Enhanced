/** The origin of YouTube's embed page, the only one the player may listen to and talk to. */
export const EMBED_ORIGIN = 'https://www.youtube-nocookie.com';

/**
 * Plays YouTube's side of the postMessage protocol for every frame a page creates (jsdom loads none of them). Each
 * entry of the returned list is one frame, oldest first, shaped like the arguments of upstream's YT.Player stub:
 * `opts.videoId`, `opts.playerVars` (the address's parameters) and `opts.events`, each of which makes the frame send
 * that event. `plays` and `pauses` count the commands it received, `sent` holds every message and its target origin.
 */
export function stubYouTubeEmbeds(window) {
    const { document } = window;
    const createElement = document.createElement.bind(document);
    const frames = [];
    document.createElement = (tag, ...rest) => {
        const element = createElement(tag, ...rest);
        if (String(tag).toLowerCase() === 'iframe') frames.push(embed(window, element));
        return element;
    };
    return frames;
}

function embed(window, frame) {
    const sent = [];
    // Kept from the time the frame was in the page: a removed frame has no window, but its last messages can still arrive.
    let source = null;
    const connect = () => {
        if (source) return;
        source = frame.contentWindow;
        source.postMessage = (data, targetOrigin) => {
            sent.push({ message: JSON.parse(data), targetOrigin });
        };
        frame.dispatchEvent(new window.Event('load'));
    };
    const commands = name => sent.filter(({ message }) => message.event === 'command' && message.func === name).length;
    const post = (data, { origin = EMBED_ORIGIN, from = source } = {}) =>
        window.dispatchEvent(new window.MessageEvent('message', { data, origin, source: from }));
    const send = (event, info = null) => { connect(); post(JSON.stringify({ event, info })); };
    const url = () => new URL(frame.src);
    return {
        frame, sent, connect, post, send,
        get connected() { return frame.isConnected; },
        get plays() { return commands('playVideo'); },
        get pauses() { return commands('pauseVideo'); },
        /** The playback values the frame reports about four times a second. */
        report: (playerState, currentTime, duration) => send('infoDelivery', { playerState, currentTime, duration }),
        opts: {
            get videoId() { return url().pathname.replace('/embed/', ''); },
            get playerVars() { return Object.fromEntries(url().searchParams); },
            events: {
                onReady: () => send('onReady'),
                onStateChange: ({ data }) => send('onStateChange', data),
                onError: ({ data }) => send('onError', data),
                onAutoplayBlocked: () => send('onAutoplayBlocked')
            }
        }
    };
}
