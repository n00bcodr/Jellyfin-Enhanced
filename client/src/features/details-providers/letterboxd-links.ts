/** Letterboxd links for movies (via IMDb id) and people (via name slug) on item details. */
import { bridge } from './host';
import type { LetterboxdBridge } from './host';
import { hashItemId, lookupItem, sessionLease, visibleDetailPage } from './page';
import { onDetailsDrawn, onDetailsRedrawn } from '../shared/details-drawn';
import type { Undo } from '../../core/live';
import { externalLinkIconSize } from '../shared/external-link-size';
import { flatLink } from '../shared/flat-link';
import { liveFeature } from '../shared/live-feature';
import { externalLink, pathSegment, removeLinks } from './links';
import { decodeDetailsItem } from './wire';

const JE = bridge<LetterboxdBridge>('Letterboxd links');

/**
 * Letterboxd has no IMDb/TMDB lookup for people, only a name-based slug
 * (e.g. https://letterboxd.com/actor/tommy-lee-jones/), derived as Letterboxd does.
 */
function personSlug(name: string | undefined): string | null {
    if (!name) return null;
    const slug = name.toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return slug || null;
}

function startLetterboxdLinks(undo: Undo): void {
    const logPrefix = '🪼 Jellyfin Enhanced: Letterboxd Links:';
    let stopped = false;
    let isAddingLinks = false; // Lock to prevent concurrent runs
    let rescan = false; // a scan dropped by the lock runs once the lookup finishes
    // Only "unsupported" verdicts (wrong type, no IMDb id), never success:
    // Jellyfin can spawn a fresh #itemDetailPage for an already-processed
    // item, and the DOM check owns that case.
    const processedItemIds = new Set<string>();
    let lastVisibleItemId: string | null = null;
    undo(JE.session?.onUserChange('letterboxd-links', () => {
        processedItemIds.clear();
        lastVisibleItemId = null;
    }));

    const LETTERBOXD_ICON_URL = JE.cdn.selfhst('svg/letterboxd.svg');
    const styleId = 'letterboxd-links-styles';
    if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
                .letterboxd-link-icon::before {
                    content: "";
                    display: inline-block;
                    width: var(--je-icon-size, 25px);
                    height: var(--je-icon-size, 25px);
                    background-image: url(${LETTERBOXD_ICON_URL});
                    background-size: contain;
                    background-repeat: no-repeat;
                    vertical-align: middle;
                    margin-right: 5px;
                }
                ${flatLink('.letterboxd-link-icon')}
                [data-je-metadata-icons] .itemExternalLinks > .letterboxd-link-icon::before { margin-right: 0; }
            `;
        document.head.appendChild(style);
        undo(() => { style.remove(); });
    }

    function createLinkButton(label: string, url: string): HTMLAnchorElement {
        const button = externalLink(JE.helpers, url, { title: label });
        if (JE.pluginConfig?.ShowLetterboxdLinkAsText) {
            button.textContent = label;
            button.classList.add('button-link', 'emby-button', 'letterboxd-link');
        } else {
            button.classList.add('button-link', 'emby-button', 'letterboxd-link', 'letterboxd-link-icon');
            button.style.setProperty('--je-icon-size', `${externalLinkIconSize()}px`);
        }
        return button;
    }

    async function addLetterboxdLinks(): Promise<void> {
        if (isAddingLinks) {
            rescan = true;
            return;
        }
        const visiblePage = visibleDetailPage();
        if (!visiblePage) return;
        const itemId = hashItemId();
        if (!itemId) return;
        if (processedItemIds.has(itemId)) return;
        // A different item allows reprocessing.
        if (lastVisibleItemId && lastVisibleItemId !== itemId) processedItemIds.clear();
        lastVisibleItemId = itemId;

        const anchorElement = visiblePage.querySelector('.itemExternalLinks');
        // Clean up stale links on non-visible pages to prevent conflicts
        removeLinks('#itemDetailPage.hide .letterboxd-link');
        if (!anchorElement || anchorElement.querySelector('.letterboxd-link')) return;

        isAddingLinks = true;
        const session = sessionLease(JE.session);
        try {
            const item = decodeDetailsItem(await lookupItem(JE.helpers, itemId, false));
            // The SPA can reuse this detail DOM while the lookup is pending:
            // never attach the previous item's link to the new route/page.
            if (stopped || hashItemId() !== itemId || !anchorElement.isConnected || visibleDetailPage() !== visiblePage || !session()) return;
            // A cancelled shared lookup returns null. Absence is not an
            // authoritative unsupported-type verdict; a later scan can retry.
            if (!item?.Type) return;
            // Letterboxd does not support TV shows (add 'Series' if it ever does).
            if (item.Type !== 'Movie' && item.Type !== 'Person') {
                console.log(`${logPrefix} Skipping ${item.Type} - Letterboxd links not supported.`);
                processedItemIds.add(itemId);
                return;
            }
            let letterboxdUrl: string;
            if (item.Type === 'Person') {
                const slug = personSlug(item.Name);
                if (!slug) {
                    console.log(`${logPrefix} Could not derive a Letterboxd slug for ${item.Name}.`);
                    processedItemIds.add(itemId);
                    return;
                }
                letterboxdUrl = `https://letterboxd.com/actor/${slug}`;
            } else {
                const imdbId = item.ProviderIds.Imdb;
                if (!imdbId) {
                    console.log(`${logPrefix} No IMDb ID found for ${item.Type}.`);
                    processedItemIds.add(itemId);
                    return;
                }
                letterboxdUrl = `https://letterboxd.com/imdb/${pathSegment(imdbId)}`;
            }
            anchorElement.appendChild(document.createTextNode(' '));
            anchorElement.appendChild(createLinkButton('Letterboxd', letterboxdUrl));
        } catch (err) {
            console.error(`${logPrefix} Error adding Letterboxd link:`, err);
        } finally {
            isAddingLinks = false;
            if (rescan) {
                rescan = false;
                scheduleLetterboxdLinks();
            }
        }
    }

    let processingLetterboxd = false;
    // Jellyfin can draw the row of links again in place.
    function scheduleLetterboxdLinks(): void {
        if (processingLetterboxd || stopped) return;
        processingLetterboxd = true;
        const run = () => {
            processingLetterboxd = false;
            if (!stopped) void addLetterboxdLinks();
        };
        if (typeof requestIdleCallback !== 'undefined') requestIdleCallback(run, { timeout: 500 });
        else setTimeout(run, 100);
    }
    undo(onDetailsRedrawn(JE.helpers, 'letterboxd-links', scheduleLetterboxdLinks));
    undo(onDetailsDrawn(JE.helpers, () => { void addLetterboxdLinks(); }));
    undo(() => {
        stopped = true;
        removeLinks('.letterboxd-link');
    });
}

JE.initializeLetterboxdLinksScript = liveFeature(JE, {
    name: 'letterboxd-links', config: ['LetterboxdEnabled', 'ShowLetterboxdLinkAsText'],
    enabled: () => !!JE.pluginConfig?.LetterboxdEnabled,
    start: startLetterboxdLinks
});
