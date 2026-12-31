/** The trailer player's dialog: its elements and where the remote's focus goes. trailer-player.ts decides what happens. */
export type Label = (key: string) => string;

const PREVIOUS_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 5h2v14H6zm3 7 9-7v14z"/></svg>';
const NEXT_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M16 5h2v14h-2zM6 5l9 7-9 7z"/></svg>';

export interface TrailerView {
    readonly panel: HTMLElement;
    /** Where the player goes. */
    readonly screen: HTMLElement;
    readonly play: HTMLButtonElement;
    readonly close: HTMLButtonElement;
    /** Missing when there is only one trailer. */
    readonly navigation: { readonly previous: HTMLButtonElement; readonly next: HTMLButtonElement; readonly autoNext: HTMLInputElement } | null;
    setTitle(title: string): void;
    setStatus(text: string): void;
    setPlaying(playing: boolean): void;
    /** Disables Previous on the first trailer and Next on the last, without losing the focus. */
    setPosition(first: boolean, last: boolean): void;
    /** Moves the focus back to the dialog when a pointer put it inside the player's frame. */
    leaveScreen(): void;
    /** Moves the focus to the next (1) or previous (-1) control that can be used. */
    moveFocus(step: 1 | -1): void;
    /** Presses the focused control. */
    activateFocused(): void;
    /** Replaces the player with a message, Close, and an optional way on, which takes the focus. */
    showFailure(message: string, other: { label: string; run(): void } | null): void;
}

function button(className: string): HTMLButtonElement {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    return element;
}

function iconButton(className: string, label: string, icon: string): HTMLButtonElement {
    const element = button(className);
    element.title = label;
    element.setAttribute('aria-label', label);
    element.innerHTML = icon;
    return element;
}

export function createTrailerView(t: Label, withNavigation: boolean): TrailerView {
    const panel = document.createElement('section');
    panel.className = 'je-tv-clip';
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    const screen = document.createElement('div');
    screen.className = 'je-clip-screen';
    const controls = document.createElement('div');
    controls.className = 'je-clip-controls';
    const play = button('je-clip-play');
    const close = button('je-clip-close');
    close.textContent = t('awards_close') || 'Close';

    let navigation: TrailerView['navigation'] = null;
    if (withNavigation) {
        const previous = iconButton('je-clip-prev', t('tv_clip_previous'), PREVIOUS_ICON);
        const next = iconButton('je-clip-next', t('tv_clip_next'), NEXT_ICON);
        const autoNext = document.createElement('input');
        autoNext.type = 'checkbox';
        const label = document.createElement('label');
        label.append(autoNext, document.createTextNode(t('tv_clip_auto_next')));
        controls.append(previous, play, next, label, close);
        navigation = { previous, next, autoNext };
    } else {
        controls.append(play, close);
    }
    panel.append(status, screen, controls);

    const focused = (): HTMLElement | null => {
        const active = document.activeElement;
        return active instanceof HTMLElement && controls.contains(active) ? active : null;
    };
    const view: TrailerView = {
        panel, screen, play, close, navigation,
        setTitle: title => panel.setAttribute('aria-label', title),
        setStatus: text => { status.textContent = text; },
        setPlaying: playing => { play.textContent = t(playing ? 'tv_clip_pause' : 'tv_clip_play'); },
        setPosition(first, last) {
            if (!navigation) return;
            const active = focused();
            navigation.previous.disabled = first;
            navigation.next.disabled = last;
            if ((active === navigation.previous && first) || (active === navigation.next && last)) close.focus();
        },
        leaveScreen() {
            if (screen.contains(document.activeElement)) close.focus();
        },
        moveFocus(step) {
            const items = Array.from(controls.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)'));
            const active = focused();
            const from = active ? items.indexOf(active) : -1;
            const to = from < 0 ? (step > 0 ? 0 : items.length - 1) : (from + step + items.length) % items.length;
            items[to]?.focus();
        },
        activateFocused: () => focused()?.click(),
        showFailure(message, other) {
            screen.hidden = true;
            status.textContent = message;
            controls.textContent = '';
            controls.appendChild(close);
            close.focus();
            if (!other) return;
            const action = button('je-clip-other');
            action.textContent = other.label;
            action.addEventListener('click', () => other.run());
            controls.prepend(action);
            action.focus();
        },
    };
    view.setPlaying(false);
    return view;
}
