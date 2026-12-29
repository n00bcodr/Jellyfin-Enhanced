/** Links for the *arr-synced item tags ("JE Arr Tag: …") on item details. */
import { bridge, serverId } from './host';
import type { ArrTagLinksBridge } from './host';
import type { Undo } from '../../core/live';
import { flatLink } from '../shared/flat-link';
import { liveFeature } from '../shared/live-feature';
import { hashItemId, lookupDetailsItem, sessionLease, visibleDetailPage } from './page';
import { onDetailsDrawn, onDetailsRedrawn } from '../shared/details-drawn';
import { navigateRoute, placeLinks, removeLinks, tagListRoute } from './links';
import { relevantArrTags, slugifyTagName } from './arr-domain';
import { createCustomElement } from '../shared/dom';

const JE = bridge<ArrTagLinksBridge>('Arr tag links');

const LINKS = '.arr-tag-link';

function initializeArrTagLinksScript(undo: Undo): () => void {
    const logPrefix = '🪼 Jellyfin Enhanced: Arr Tag Links:';
    let stopped = false;
    /** The links on the page are from before a change of the settings: they stay until the new ones take their place. */
    let outdated = false;
    let isAddingLinks = false;
    // A scan that arrived while another was running runs once it finishes.
    let rescan = false;
    // Items known to have no relevant tags, for the signed-in account. Links
    // that were rendered are found in the DOM instead, so a re-rendered
    // external-links row (revisiting the item) gets them back.
    const withoutTags = new Set<string>();
    undo(JE.session?.onUserChange('arr-tag-links', () => withoutTags.clear()));
    const style = document.head.appendChild(Object.assign(document.createElement('style'), { textContent: flatLink(LINKS) }));
    undo(() => { style.remove(); });

    async function addTagLinks(itemId: string, externalLinksContainer: Element): Promise<void> {
        if (isAddingLinks) {
            rescan = true;
            return;
        }
        // Already rendered for this item
        const existing = externalLinksContainer.querySelector<HTMLElement>(LINKS);
        if (existing && existing.dataset.itemId === itemId && !outdated) return;
        // Another item's links (the view was reused)
        if (existing?.dataset.itemId !== itemId) removeLinks(LINKS, externalLinksContainer);
        if (withoutTags.has(itemId)) return;

        isAddingLinks = true;
        const session = sessionLease(JE.session);
        // The lookup is asynchronous: apply only to the same item, row and account.
        const stillValid = () => !stopped && session() && hashItemId() === itemId && externalLinksContainer.isConnected
            && visibleDetailPage()?.contains(externalLinksContainer) === true;
        try {
            const item = await lookupDetailsItem(JE.helpers, itemId, false);
            if (!stillValid()) return;
            const tags = item?.Tags ?? [];
            const tagPrefix = JE.pluginConfig?.ArrTagsPrefix || 'JE Arr Tag: ';
            const relevantTags = tags.length === 0 ? [] : relevantArrTags(tags, tagPrefix,
                JE.pluginConfig?.ArrTagsLinksFilter || '', JE.pluginConfig?.ArrTagsLinksHideFilter || '');
            // Remember the verdict: don't keep checking
            if (relevantTags.length === 0) withoutTags.add(itemId);
            const server = serverId(), row = document.createDocumentFragment();
            for (const tag of relevantTags) {
                const tagName = tag.slice(tagPrefix.length).trim();
                const slug = slugifyTagName(tagName);
                const route = tagListRoute(tag, server);
                const link = createCustomElement('a', 'emby-linkbutton');
                link.classList.add('button-link', 'emby-button', 'arr-tag-link');
                link.href = `#!/${route}`;
                link.title = JE.t('arr_tag_links_tooltip', { tag });
                link.addEventListener('click', event => {
                    event.preventDefault();
                    navigateRoute(route);
                });
                link.dataset.itemId = itemId;
                link.dataset.id = slug;
                link.dataset.tag = tag;
                link.dataset.tagName = tagName;
                link.dataset.tagPrefix = tagPrefix;

                const icon = document.createElement('span');
                icon.className = 'arr-tag-link-icon';
                icon.setAttribute('aria-hidden', 'true');
                icon.innerHTML = JE.icon(JE.IconName.TAG);
                icon.style.marginRight = '5px';

                const label = document.createElement('span');
                label.className = 'arr-tag-link-text';
                label.dataset.id = slug;
                label.dataset.tag = tag;
                label.dataset.tagName = tagName;
                label.dataset.tagPrefix = tagPrefix;
                label.textContent = tag;

                link.append(icon, label);
                row.append(' ', link);
            }
            placeLinks(externalLinksContainer, LINKS, row);
            outdated = false;
        } catch (err) {
            console.error(`${logPrefix} Error adding tag links:`, err);
        } finally {
            isAddingLinks = false;
            if (rescan) {
                rescan = false;
                scheduleCheck();
            }
        }
    }

    function checkAndAddLinks(): void {
        const externalLinksContainer = stopped ? null : visibleDetailPage()?.querySelector('.itemExternalLinks');
        if (!externalLinksContainer) return;
        const itemId = hashItemId();
        if (itemId) void addTagLinks(itemId, externalLinksContainer);
    }

    // For the row of links drawn again in place, and for another item in the same view.
    const scheduleCheck = JE.helpers.debounce(checkAndAddLinks, 100);
    undo(onDetailsRedrawn(JE.helpers, 'arr-tag-links', scheduleCheck));
    undo(JE.core.navigation.onNavigate(scheduleCheck));
    undo(onDetailsDrawn(JE.core.navigation, checkAndAddLinks));
    undo(() => {
        stopped = true;
        removeLinks(LINKS);
    });
    return () => {
        withoutTags.clear();
        outdated = true;
        removeLinks(`#itemDetailPage.hide ${LINKS}`);
        checkAndAddLinks();
    };
}

JE.initializeArrTagLinksScript = liveFeature(JE, {
    name: 'arr-tag-links', config: ['ArrTagsShowAsLinks', 'ArrTagsPrefix', 'ArrTagsLinksFilter', 'ArrTagsLinksHideFilter'], words: true,
    enabled: () => !!JE.pluginConfig?.ArrTagsShowAsLinks,
    start: initializeArrTagLinksScript
});
