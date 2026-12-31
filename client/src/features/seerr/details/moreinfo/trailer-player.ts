import type { MoreInfoModalElement, MoreInfoRegistry, SeerrDetailsBridge } from '../../host-details';
import { isYouTubeVideoId } from '../domain/links';
import { canOpenChildDialog, isActivateKey, openChildDialog } from './child-dialog';
import { watchForEnd, type EndWatch } from './trailer-end';
import { autoNextPreference } from './trailer-preference';
import { createTrailerView } from './trailer-view';
import { createYouTubeEmbed, PLAYER_STATE, type YouTubeEmbed } from './youtube-embed';

/** How long a player may take to answer or to start before the trailer counts as unavailable. */
const START_TIMEOUT_MS = 15000;
/** Smaller than this, YouTube's smallest player (200 px) does not fit beside the controls. */
const MIN_WIDTH = 240;
const MIN_HEIGHT = 380;
/** YouTube's error codes for "the owner does not allow embedded playback". */
const EMBEDDING_DENIED: readonly (number | undefined)[] = [101, 150];

/** Whether Jellyfin's own YouTube player, or any other audio or video, is playing. */
function isSomethingPlaying(): boolean {
    return document.querySelector('.youtubePlayerContainer') !== null
        || Array.from(document.querySelectorAll<HTMLMediaElement>('video, audio')).some(media => !media.paused && !media.ended);
}

/**
 * Plays a trailer over the More Info modal on the TV layout, where a trailer's page would replace Jellyfin. The other
 * trailers of the title are one press away, and the next one follows by itself unless the user turned that off.
 */
export function openTrailer(JE: SeerrDetailsBridge, internal: MoreInfoRegistry, modal: MoreInfoModalElement, tile: HTMLElement): void {
    if (!canOpenChildDialog(JE, internal, modal)) return;
    const trailers = Array.from(modal.querySelectorAll<HTMLElement>('button.trailer-item'))
        .flatMap(element => isYouTubeVideoId(element.dataset.video) ? [{ element, videoId: element.dataset.video, title: element.title || 'YouTube' }] : []);
    let index = trailers.findIndex(trailer => trailer.element === tile);
    if (index < 0) return;

    const t = (key: string): string => JE.t?.(key) ?? '';
    const autoNext = autoNextPreference(JE);
    const view = createTrailerView(t, trailers.length > 1);

    let player: YouTubeEmbed | null = null;
    let endWatch: EndWatch | null = null;
    let startTimer: number | undefined;
    let blurTimer: number | undefined;
    // `started`: playback was asked for once, so a repeated ready does not restart it. `completed`: the trailer ended
    // and its player is gone; Play begins it again. `closed`: dismissed or failed, nothing plays any more.
    let started = false;
    let playing = false;
    let completed = false;
    let closed = false;

    const stop = (): void => {
        window.clearTimeout(startTimer);
        endWatch?.stop();
        endWatch = null;
        player?.destroy();
        player = null;
    };
    const close = (): void => {
        closed = true;
        window.clearTimeout(blurTimer);
        window.removeEventListener('blur', reclaimFocus);
        stop();
    };
    const fail = (key: string): void => {
        if (closed) return;
        close();
        const other = trailers.find((_, at) => at !== index);
        view.showFailure(t(key), other ? { label: t('tv_clip_other'), run: () => dialog.dismiss(other.element) } : null);
    };
    const expectStart = (): void => {
        window.clearTimeout(startTimer);
        startTimer = window.setTimeout(() => fail('tv_clip_unavailable'), START_TIMEOUT_MS);
    };
    /** The player is under the viewer's control: playing, paused, or waiting for Play. */
    const settle = (isPlaying: boolean, status = ''): void => {
        window.clearTimeout(startTimer);
        playing = isPlaying;
        view.play.disabled = false;
        view.setStatus(status);
        view.setPlaying(playing);
    };
    const play = (): void => {
        expectStart();
        player?.play();
    };
    const finish = (): void => {
        completed = true;
        stop();
        settle(false);
        if (view.navigation?.autoNext.checked && index + 1 < trailers.length) show(index + 1);
    };

    function onReady(): void {
        const current = player;
        if (!current) return;
        endWatch ??= watchForEnd(current.playback, finish);
        if (started) return;
        // Something may have begun to play while YouTube loaded.
        if (isSomethingPlaying()) {
            fail('tv_clip_busy');
            return;
        }
        started = true;
        view.play.disabled = false;
        play();
    }
    function onState(state: number): void {
        if (state === PLAYER_STATE.ENDED) {
            finish();
        } else if (state === PLAYER_STATE.PLAYING) {
            started = true;
            settle(true);
        } else if (state === PLAYER_STATE.PAUSED) {
            endWatch?.reset();
            settle(false);
        }
    }

    /** Loads and plays the trailer at `to`, in place of the current one. */
    function show(to: number): void {
        const trailer = trailers[to];
        if (closed || !trailer) return;
        stop();
        index = to;
        started = playing = completed = false;
        if (document.activeElement === view.play) view.close.focus();
        view.play.disabled = true;
        view.setTitle(trailer.title);
        view.setStatus(t('tv_clip_loading'));
        view.setPlaying(false);
        view.setPosition(to === 0, to === trailers.length - 1);
        if (isSomethingPlaying()) {
            fail('tv_clip_busy');
            return;
        }
        if (window.innerWidth < MIN_WIDTH || window.innerHeight < MIN_HEIGHT) {
            fail('tv_clip_unavailable');
            return;
        }
        expectStart();
        player = createYouTubeEmbed(view.screen, trailer.videoId, trailer.title, {
            onReady,
            onState,
            onError: code => fail(EMBEDDING_DENIED.includes(code) ? 'tv_clip_denied' : 'tv_clip_unavailable'),
            onAutoplayBlocked: () => settle(false, t('tv_clip_blocked')),
        });
    }

    /** A press inside the frame takes the keyboard there, where Back cannot reach the dialog: take it back. */
    function reclaimFocus(): void {
        window.clearTimeout(blurTimer);
        blurTimer = window.setTimeout(view.leaveScreen, 0);
    }
    function onKey(event: KeyboardEvent): void {
        const key: unknown = event.key;
        if (isActivateKey(event)) {
            event.preventDefault();
            if (!event.repeat) view.activateFocused();
        } else if (key === 'Tab' || (typeof key === 'string' && key.startsWith('Arrow'))) {
            event.preventDefault();
            view.moveFocus((key === 'Tab' && event.shiftKey) || key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1);
        }
    }

    view.play.addEventListener('click', () => {
        if (completed) {
            show(index);
        } else if (playing) {
            endWatch?.reset();
            player?.pause();
        } else {
            play();
        }
    });
    view.close.addEventListener('click', () => dialog.dismiss());
    if (view.navigation) {
        const { previous, next, autoNext: checkbox } = view.navigation;
        previous.addEventListener('click', () => show(index - 1));
        next.addEventListener('click', () => show(index + 1));
        checkbox.checked = autoNext.get();
        checkbox.addEventListener('change', () => autoNext.set(checkbox.checked));
    }
    const dialog = openChildDialog(JE, { modal, panel: view.panel, opener: tile, onKey, onDismiss: close });
    window.addEventListener('blur', reclaimFocus);
    view.close.focus();
    show(index);
}
