import { seerrCoreContext, type SeerrCoreHost } from '../../host-core';
import type { SeerrMediaItem } from '../types';
import { liveFeature } from '../../../shared/live-feature';
import { measureAgain } from '../../../shared/scroller';

export interface CardChange {
    /** The streaming services' icons are other ones, or not wanted any more. */
    readonly icons: boolean;
    readonly words: boolean;
}
interface Cards {
    redraw(change: CardChange): void;
    hiddenContentChanged(shows: (card: HTMLElement, item: SeerrMediaItem) => boolean): void;
}

/** The part of a page a card is on, as Hidden Content calls it. */
const surfaceOf = (card: HTMLElement): string =>
    card.closest('.jellyseerr-section') ? 'search' : card.closest('.jellyseerr-details-section') ? 'recommendations' : 'discovery';

/**
 * Each card takes a change over where it is: nothing scrolls, and Seerr is asked for nothing. What Seerr answers, whoever
 * drew the cards follows.
 */
export function followCardSettings({ JE, window }: Pick<SeerrCoreHost, 'JE' | 'window'>, cards: Cards): void {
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
