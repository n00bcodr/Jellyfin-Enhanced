import type { BootstrapResponse } from '../../contracts/generated';
import type { LoaderNamespace } from '../../host/bootstrap-pages-host';
import { pagesHost } from './first-view';
import { plainId } from './keys';
import { currentRoute } from './route';

/**
 * Takes the titles this user has hidden off the page until Hidden Content itself has started, which goes over every card again
 * (features/hidden-content/hidden-content-filter.ts). The server leaves them out of what it answers, but a row that Jellyfin kept, or one of another
 * plugin, can hold them, and the scripts of Hidden Content come a good while after the list. Each card is looked at as it comes, before it is drawn.
 */
export function hideEarly(JE: LoaderNamespace, { PublicConfig, UserSettings }: BootstrapResponse, current: () => boolean): void {
    const { Items, Settings } = UserSettings.HiddenContent ?? {};
    const hidden = new Set(Object.values(Items ?? {}).map(item => `${(item.HideScope || 'global').toLowerCase()} ${plainId(item.ItemId)}`));
    const pages = pagesHost();
    if (!pages || !hidden.size || !PublicConfig.HiddenContentEnabled || !Settings?.Enabled) return;
    const looked = new WeakSet<Element>();
    const hides = (card: HTMLElement): boolean => {
        // A row of Home Screen Sections (it has a data-page) says by its class what it shows. Of its own rows Jellyfin has only Continue Watching and Next Up follow what is played.
        const section = card.closest('[data-page]'), both = card.closest(section ? '.ContinueWatchingNextUp' : '[data-monitor*="playback"]');
        const row = section?.matches('.ContinueWatching') || (both && card.dataset.positionticks) ? 'ContinueWatching' : both || section?.matches('.NextUp') ? 'NextUp' : 'Library';
        const has = (scope: string, element: HTMLElement | null = card): boolean => !!element && hidden.has(`${scope} ${plainId(element.dataset.id)}`);
        return Settings[`Filter${row}`] && (has('global') || has('global', card.querySelector<HTMLElement>('[data-type="Series"][data-id]'))
            || (row !== 'Library' && (has('homesections') || has(row.toLowerCase()))));
    };
    const look = (): void => {
        if (JE.hiddenContent || !current()) { observer.disconnect(); return; }
        // There other filters of the user's count, or what is hidden is still listed (a hidden show's own episodes).
        if (/^(details|search|upcoming)$/.test(currentRoute().path)) return;
        for (const card of pages.querySelectorAll<HTMLElement>('.card[data-id], .listItem[data-id]')) {
            if (looked.has(card)) continue;
            looked.add(card);
            if (hides(card)) card.classList.add('je-hidden');
        }
        // On a TV the highlight is on a card: the next one of its row takes it, or the last before it, else one of the page. (Elsewhere a card is no control and takes none.)
        const lost = document.activeElement?.closest<HTMLElement>('.card.je-hidden');
        if (lost) [lost.parentElement!, pages].some(place => {
            const cards = [...place.querySelectorAll<HTMLElement>('.card')], before = cards.splice(0, cards.indexOf(lost)).reverse();
            return [...cards, ...before].some(card => !card.matches('.je-hidden') && (card.focus(), card === document.activeElement));
        });
    };
    const observer = new MutationObserver(look);
    // The rule of features-remove-home.ts, which finds it there.
    const id = 'je-home-hidden-style';
    if (!document.getElementById(id)) document.head.appendChild(Object.assign(document.createElement('style'), { id, textContent: '.je-hidden{display:none!important}' }));
    observer.observe(pages, { childList: true, subtree: true });
    look();
}
