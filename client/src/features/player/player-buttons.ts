import type { PlayerContext } from './context';
import { createCustomElement } from '../shared/dom';
import { osdElement } from '../shared/osd-playback';

/**
 * Optional Picture-in-Picture and Jump to Last Position buttons in the player controls (upstream e9f24edd, #1127):
 * touch devices have no shortcut keys, so each action can get a button next to Settings. Off by default, per user.
 */
export function installPlayerButtons(context: PlayerContext) {
    const { JE, getVideo, tWithFallback } = context;

    interface PlayerButton {
        id: string;
        setting: 'pipButtonEnabled' | 'jumpBackButtonEnabled';
        icon: string;
        label(): string;
        available(): boolean;
        press(): void;
    }

    const PLAYER_BUTTONS: PlayerButton[] = [
        {
            id: 'je-pip-button', setting: 'pipButtonEnabled', icon: 'picture_in_picture_alt',
            label: () => tWithFallback('player_pip_button', 'Picture-in-Picture'),
            available: () => {
                const video = getVideo();
                // jellyfin-web has its own button on some devices; never show two.
                return !!video && document.pictureInPictureEnabled && !video.disablePictureInPicture
                    && !osdElement('.videoOsdBottom .btnPip:not(.hide)');
            },
            press: () => {
                const request = document.pictureInPictureElement
                    ? document.exitPictureInPicture()
                    : getVideo()?.requestPictureInPicture();
                request?.catch(err => console.error('🪼 Jellyfin Enhanced: PiP Error:', err));
            },
        },
        {
            id: 'je-jump-back-button', setting: 'jumpBackButtonEnabled', icon: 'undo',
            label: () => tWithFallback('shortcut_JumpToLastPosition', 'Jump to Last Position'),
            available: () => true,
            press: () => JE.jumpToLastPosition(),
        },
    ];

    /**
     * On touch devices, adds the enabled buttons before the player's Settings button and removes the others.
     * Called on every video-page DOM update.
     */
    JE.addPlayerButtons = () => {
        const settingsButton = osdElement('.videoOsdBottom .btnVideoOsdSettings');
        // Touch devices only: a mouse and keyboard already have the shortcut and the browser's PiP.
        const touch = window.matchMedia?.('(pointer: coarse)').matches === true;
        for (const spec of PLAYER_BUTTONS) {
            const existing = document.getElementById(spec.id);
            if (!touch || JE.currentSettings?.[spec.setting] !== true || !spec.available()) {
                existing?.remove();
                continue;
            }
            if (!settingsButton || existing?.parentElement === settingsButton.parentElement) continue;
            existing?.remove();
            const label = spec.label();
            const button = createCustomElement('button', 'paper-icon-button-light');
            button.id = spec.id;
            button.type = 'button';
            button.classList.add('autoSize', 'paper-icon-button-light');
            button.title = label;
            button.setAttribute('aria-label', label);
            const icon = document.createElement('span');
            icon.className = `xlargePaperIconButton material-icons ${spec.icon}`;
            icon.setAttribute('aria-hidden', 'true');
            button.appendChild(icon);
            button.addEventListener('click', (e) => {
                e.stopPropagation();
                spec.press();
            });
            settingsButton.insertAdjacentElement('beforebegin', button);
        }
    };
    JE.live?.feature({
        name: 'player-buttons', settings: ['pipButtonEnabled', 'jumpBackButtonEnabled'], words: true,
        apply({ words }) {
            if (words) for (const spec of PLAYER_BUTTONS) document.getElementById(spec.id)?.remove();
            JE.addPlayerButtons();
        }
    });
}
