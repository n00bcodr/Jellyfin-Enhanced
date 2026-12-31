import { seerrCoreContext, type SeerrCoreHost } from '../../host-core';
import { groupInternals } from '../runtime';
import type { SeerrMediaItem } from '../types';
import { liveFeature } from '../../../shared/live-feature';
import { measureAgain } from '../../../shared/scroller';

export interface CardChange {
    /** The streaming services' icons are other ones, or not wanted any more. */
    readonly icons: boolean;
    readonly words: boolean;
}
interface Cards {
    /** Each open overview, and beside it (on no page) how it would be drawn now. */
    eachOpen(update: (overview: HTMLElement, drawnNow: HTMLElement, poster: HTMLElement) => void): void;
    redraw(change: CardChange): void;
    hiddenContentChanged(shows: (card: HTMLElement, item: SeerrMediaItem) => boolean): void;
}

/** The part of a page a card is on, as Hidden Content calls it. */
const surfaceOf = (card: HTMLElement): string =>
    card.closest('.jellyseerr-section') ? 'search' : card.closest('.jellyseerr-details-section') ? 'recommendations' : 'discovery';

const buttonOf = (overview: HTMLElement) => overview.querySelector<HTMLElement>('.jellyseerr-button-group, .jellyseerr-request-button');

/**
 * Seerr said what the account may do: an open card gets the button it has by now. One that would look the same stays, so a press
 * that is held on it is not lost, and so does the rest of the card: Chromium does not say that the pointer left what is gone.
 */
function followRights(JE: SeerrCoreHost['JE'], cards: Cards): void {
    const internals = groupInternals(JE);
    internals.rightsChanged = () => {
        // The 4K button under a card stays open when the pointer goes from the card to it.
        const popup = internals.state.active4KPopup, item = popup && internals.fourKSources?.get(popup)?.item;
        if (item && JE.jellyseerrAPI?.mayRequest?.(item.mediaType, true) === false) internals.hide4KPopup?.();
        cards.eachOpen((overview, drawnNow, poster) => {
            const old = buttonOf(overview), button = buttonOf(drawnNow);
            if (old?.outerHTML === button?.outerHTML) return;
            internals.hide4KPopup?.();
            const held = old?.contains(document.activeElement);
            old?.remove();
            if (button) overview.append(button);
            if (held) (overview.querySelector<HTMLElement>('button:not(:disabled)') ?? poster).focus();
        });
    };
}

/**
 * Each card takes a change over where it is: nothing scrolls, and Seerr is asked for nothing but the account. What Seerr
 * answers, whoever drew the cards follows.
 */
export function followCardSettings({ JE, window }: Pick<SeerrCoreHost, 'JE' | 'window'>, cards: Cards): void {
    followRights(JE, cards);
    liveFeature(JE, {
        // (`answers`: Seerr's own address, which the links have, is not a setting pages are told.)
        name: 'seerr-cards', answers: true, words: true,
        config: ['JellyseerrEnabled', 'JellyseerrUseMoreInfoModal', 'JellyseerrAvailablePosterLinksToJellyfin', 'JellyseerrEnable4K*', 'JellyseerrUrlMappings',
            'ShowElsewhereOnJellyseerr', 'ElsewhereUseSeerrRegion', 'DEFAULT_REGION', 'DEFAULT_PROVIDERS', 'IGNORE_PROVIDERS', 'HiddenContentEnabled'],
        enabled: () => !!JE.pluginConfig?.JellyseerrEnabled,
        start(undo) {
            // A title hidden or shown again, here or on another device, and Hidden Content's own settings.
            const changed = (): void => {
                const hiddenContent = seerrCoreContext(JE).peer('hiddenContent');
                cards.hiddenContentChanged((card, item) => hiddenContent?.filterJellyseerrResults?.([item], surfaceOf(card)).length !== 0);
                // In the next frame: the card whose own button was pressed goes right after this.
                window.requestAnimationFrame(() => {
                    for (const row of new Set(Array.from(window.document.querySelectorAll('.jellyseerr-card'), card => card.closest('.emby-scroller')))) measureAgain(row);
                });
            };
            window.addEventListener('je-hidden-content-changed', changed);
            undo(() => { window.removeEventListener('je-hidden-content-changed', changed); });
            return ({ config, words }) => { cards.redraw({ icons: [...config].some(name => /PROVIDERS|REGION|Elsewhere/.test(name)), words }); };
        }
    })();
}
