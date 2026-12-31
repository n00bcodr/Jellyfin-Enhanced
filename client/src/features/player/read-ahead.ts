import type { PlayerContext } from './context';

/** The start of a video is left alone: it has the network and the processor to itself. */
const AFTER_START_MS = 2000;

/**
 * What the keys need of the title that plays is looked up before one is pressed: once for each source, a moment after it
 * plays, when the page has nothing else to do. Not for a finger or a remote control, which have none of these keys.
 */
export function installReadAhead({ JE, lifetime, getVideo }: Pick<PlayerContext, 'JE' | 'lifetime' | 'getVideo'>, readAhead: (video: HTMLVideoElement) => void): void {
    let source = '', timer: number | null = null;
    const sourceOf = (video: HTMLVideoElement): string => video.currentSrc || video.src;
    const hasKeys = (): boolean => !JE.pluginConfig?.DisableAllShortcuts && !JE.core.ui.isTvLayout() && window.matchMedia?.('(any-pointer: fine)').matches === true;
    const whenIdle = (run: () => void): unknown => typeof requestIdleCallback === 'function' ? requestIdleCallback(run, { timeout: 5000 }) : run();

    const plan = (video: EventTarget | null): void => {
        if (!(video instanceof HTMLVideoElement) || sourceOf(video) === source || !JE.isVideoPage() || !hasKeys()) return;
        source = sourceOf(video);
        lifetime.cancel(timer);
        const { current } = lifetime.lease(video);
        timer = lifetime.timeout(() => whenIdle(() => { if (current() && getVideo() === video) readAhead(video); }), AFTER_START_MS);
    };
    // For as long as this page is shown; the next one begins anew.
    const listen = (): void => { document.addEventListener('playing', event => plan(event.target), { capture: true, signal: lifetime.lease().signal }); };
    listen();
    lifetime.onReset(() => {
        source = '';
        listen();
        // Jellyfin opens the player page when the video plays already. A moment later: the reset still ends the timers there are.
        queueMicrotask(() => { const video = getVideo(); if (video && !video.paused) plan(video); });
    });
}
