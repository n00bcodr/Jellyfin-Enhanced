import { apiClient, bridge, identityLease, SEERR_LOG, translator, type MediaType } from '../host-details';
import { record } from './domain/json';
import { seerrPage } from './domain/links';
import { onDetailsDrawn, onDetailsRedrawn, visibleDetailPage } from '../../shared/details-drawn';
import { createCustomElement } from '../../shared/dom';
import { externalLinkIconSize } from '../../shared/external-link-size';
import { flatLink } from '../../shared/flat-link';
import { liveFeature } from '../../shared/live-feature';
import type { Undo } from '../../../core/live';

const JE = bridge();
const t = translator(JE);
const logPrefix = `${SEERR_LOG} Seerr Detail Link:`;
const STYLE_ID = 'seerr-detail-link-styles';

function injectStyles(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
                .seerr-link-img {
                    width: 25px;
                    height: 25px;
                    display: block;
                    object-fit: contain;
                }
                ${flatLink('.seerr-link')}
            `;
    document.head.appendChild(style);
}

/** The id Jellyfin already renders in its themoviedb.org external link, without a lookup of our own. */
function tmdbIdFromLinks(context: Element): string | null {
    for (const link of context.querySelectorAll<HTMLAnchorElement>('.itemExternalLinks a, .externalIdLinks a')) {
        const { href } = link;
        if (href.includes('themoviedb.org/movie/')) return /\/movie\/(\d+)/.exec(href)?.[1] ?? null;
        if (href.includes('themoviedb.org/tv/')) return /\/tv\/(\d+)/.exec(href)?.[1] ?? null;
    }
    return null;
}

/** The text form, except with Druidblack's metadata icons: their style sheet writes the row of links in black, icons only. */
const linkAsText = (): boolean => !!JE.pluginConfig?.JellyseerrShowDetailPageLinkAsText && !JE.pluginConfig.MetadataIconsEnabled;

/** What a press leads to: JE's own window or Seerr's page. Neither: not configured, or not signed in to Seerr. */
function linkTarget(): { useMoreInfoModal: boolean; base: string } | null {
    const useMoreInfoModal = !!JE.pluginConfig?.JellyseerrUseMoreInfoModal || !!JE.core?.ui?.isTvLayout?.();
    const base = JE.jellyseerrAPI?.resolveJellyseerrBaseUrl?.() ?? '';
    return useMoreInfoModal || base ? { useMoreInfoModal, base } : null;
}

function createSeerrLink(tmdbId: string, mediaType: MediaType, iconUrl: string): HTMLAnchorElement | null {
    const target = linkTarget();
    if (!target) return null;
    const { useMoreInfoModal, base } = target;
    const button = createCustomElement('a', 'emby-linkbutton');
    button.classList.add('button-link', 'emby-button', 'seerr-link');
    if (linkAsText()) {
        button.textContent = 'Seerr';
    } else {
        const image = document.createElement('img');
        image.src = iconUrl;
        image.alt = 'Seerr';
        image.className = 'seerr-link-img';
        const size = externalLinkIconSize();
        image.style.width = `${size}px`;
        image.style.height = `${size}px`;
        button.appendChild(image);
    }
    const title = t('jellyseerr_card_view_on_jellyseerr', 'View on Seerr');
    if (useMoreInfoModal) {
        // The modal has its own "View on Seerr" link for anyone who wants the real page.
        button.href = '#';
        button.title = title;
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            if (typeof JE.jellyseerrMoreInfo?.open === 'function') void JE.jellyseerrMoreInfo.open(tmdbId, mediaType);
            else console.warn(`${logPrefix} more-info modal not available`);
        });
        return button;
    }
    button.href = seerrPage(base, mediaType, tmdbId);
    button.target = '_blank';
    button.rel = 'noopener noreferrer';
    button.title = title;
    return button;
}

/** A link and the separator before it. */
function removeLink(link: Element): void {
    if (link.previousSibling?.nodeType === Node.TEXT_NODE) link.previousSibling.remove();
    link.remove();
}
const removeLinks = (within: string): void => { document.querySelectorAll(`${within}.seerr-link`).forEach(removeLink); };

function startDetailLink(undo: Undo): () => void {
    console.log(`${logPrefix} Initializing...`);

    const iconUrl = JE.cdn?.selfhst('svg/seerr.svg') ?? '';
    /** What each link leads to, to make it again as the settings of now say. */
    const titles = new WeakMap<Element, { tmdbId: string; mediaType: MediaType }>();
    let stopped = false;
    let adding = false;
    // A page that needed the link while an earlier page's lookup held the lock.
    let wanted = false;
    let debounceTimer: number | undefined;
    // The item last seen to be neither a film nor a show. An open page that changes does not ask Jellyfin for it again.
    let noTitle: string | null = null;
    injectStyles();

    async function addSeerrLink(): Promise<void> {
        if (adding) {
            wanted = true;
            return;
        }
        const visiblePage = visibleDetailPage();
        if (!visiblePage) return;
        const anchor = visiblePage.querySelector('.itemExternalLinks');
        // Links left on views that are no longer shown.
        removeLinks('#itemDetailPage.hide ');
        if (!anchor || anchor.querySelector('.seerr-link')) return;

        const hashAtStart = window.location.hash;
        const sameAccount = identityLease(JE);
        const stillValid = () => !stopped && document.contains(anchor) && !anchor.closest('#itemDetailPage.hide')
            && window.location.hash === hashAtStart && sameAccount();

        adding = true;
        try {
            const itemId = new URLSearchParams(window.location.hash.split('?')[1]).get('id');
            if (!itemId || itemId === noTitle || !tmdbIdFromLinks(visiblePage) || !linkTarget()) return;
            const client = apiClient();
            const item = record(JE.helpers?.getItemCached
                ? await JE.helpers.getItemCached(itemId)
                : await client.getItem(client.getCurrentUserId() ?? '', itemId));
            if (!stillValid() || anchor.querySelector('.seerr-link')) return;
            if (item?.Type !== 'Movie' && item?.Type !== 'Series') {
                if (item) noTitle = itemId;
                return;
            }
            const tmdbId = tmdbIdFromLinks(visiblePage);
            if (!tmdbId) return;
            const mediaType = item.Type === 'Movie' ? 'movie' : 'tv';
            const link = createSeerrLink(tmdbId, mediaType, iconUrl);
            if (!link) return;
            titles.set(link, { tmdbId, mediaType });
            anchor.appendChild(document.createTextNode(linkAsText() ? ', ' : ' '));
            anchor.appendChild(link);
        } finally {
            adding = false;
            if (wanted) {
                wanted = false;
                if (!stopped) place();
            }
        }
    }

    const place = () => {
        addSeerrLink().catch(error => console.warn(`${logPrefix} Could not add the link:`, error));
    };
    // Jellyfin can draw the row of links again in place.
    if (JE.helpers) undo(onDetailsRedrawn(JE.helpers, 'seerr-detail-link', () => {
        clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(place, 100);
    }));
    if (JE.core?.navigation) undo(onDetailsDrawn(JE.core.navigation, place));
    undo(() => {
        stopped = true;
        clearTimeout(debounceTimer);
        removeLinks('');
        document.getElementById(STYLE_ID)?.remove();
    });

    console.log(`${logPrefix} Initialized successfully`);
    return () => {
        for (const link of document.querySelectorAll('.seerr-link')) {
            const title = titles.get(link);
            if (!title) continue;
            const now = createSeerrLink(title.tmdbId, title.mediaType, iconUrl);
            if (!now) {
                removeLink(link);
                continue;
            }
            titles.set(now, title);
            if (link.previousSibling?.nodeType === Node.TEXT_NODE) link.previousSibling.nodeValue = linkAsText() ? ', ' : ' ';
            const focused = document.activeElement === link;
            link.replaceWith(now);
            if (focused) now.focus();
        }
        place();
    };
}

JE.initializeSeerrDetailLinkScript = liveFeature(JE, {
    name: 'seerr-detail-link', answers: true, words: true,
    config: ['JellyseerrEnabled', 'JellyseerrShowDetailPageLink', 'JellyseerrShowDetailPageLinkAsText', 'JellyseerrUseMoreInfoModal', 'JellyseerrUrlMappings', 'MetadataIconsEnabled'],
    enabled: () => !!JE.pluginConfig?.JellyseerrEnabled && !!JE.pluginConfig.JellyseerrShowDetailPageLink,
    start: startDetailLink
});
