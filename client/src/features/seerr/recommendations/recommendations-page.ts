// /js/jellyseerr/recommendations/recommendations-page.js
// Recommendations Page: the standalone (sidebar-link) page container and its show/hide lifecycle.
import { opensAtAddress, restoreView, shownView, viewBehind } from '../../shared/standalone-page';
import { translate } from '../host-discovery';
import { CATEGORY_PAGE_ID, isPageHash, LOG_PREFIX, PAGE_ID, part, recommendationsHost } from './stage';
import { recommendationsStandalone } from './standalone';

const HASH = '#/recommendations';
const CONTAINER_ID = 'je-recommendations-container';

(function () {
    'use strict';
    const { JE, P } = recommendationsHost();
    const title = () => translate(JE, 'recommendations_title');
    const address = recommendationsStandalone(JE);
    // Whether the page, hidden behind a category it opened, still has its rows.
    let rowsKept = false;
    // Where it stood then. (Not every browser brings it back there by itself.)
    let place = 0;
    // On a TV: gives the focus back to the link or tile that opened the category, or the next arrow starts in the header.
    let focusAgain: (() => void) | undefined;

    function createPageContainer(): HTMLElement {
        const existing = document.getElementById(PAGE_ID);
        if (existing) return existing;
        const page = document.createElement('div');
        page.id = PAGE_ID;
        page.className = 'page type-interior mainAnimatedPage hide';
        page.setAttribute('data-title', title());
        page.setAttribute('data-backbutton', 'true');
        page.setAttribute('data-url', HASH);
        page.setAttribute('data-type', 'custom');
        page.innerHTML = `
        <div data-role="content">
          <div class="content-primary je-recommendations-page">
            <div id="${CONTAINER_ID}"></div>
          </div>
        </div>
      `;
        (document.querySelector('.mainAnimatedPages') ?? document.body).appendChild(page);
        return page;
    }
    function showPage(): void {
        const state = part(P, 'state');
        if (state.categoryPageVisible) part(P, 'hideCategoryPage')();
        if (state.pageVisible) return;
        if (!opensAtAddress(address)) return;
        // (Its address may carry the page's filters: see discovery/address.ts.) Another of JE's pages closes at this and gives
        // back the view behind it, which would close this one if it counted as open already.
        if (!isPageHash(window.location.hash)) history.pushState({ page: 'recommendations' }, title(), HASH);
        if (state.pageVisible) return; // Opened by that change of address.
        state.pageVisible = true;
        const page = createPageContainer();
        const activePage = shownView(PAGE_ID);
        if (activePage) {
            state.previousPage = viewBehind(page, activePage);
            activePage.classList.add('hide');
            activePage.dispatchEvent(new CustomEvent('viewhide', { bubbles: true, detail: { type: 'interior' } }));
        }
        page.classList.remove('hide');
        page.dispatchEvent(new CustomEvent('viewshow', { bubbles: true, detail: { type: 'custom', isRestored: false, options: {} } }));
        page.dispatchEvent(new CustomEvent('pageshow', { bubbles: true, detail: {} }));
        // (After that: Jellyfin scrolls each page it hears of to its top.)
        if (rowsKept) {
            focusAgain?.();
            window.scrollTo(0, place);
        }
        // Plugin Pages use the same id; this page's container is the one inside it.
        const container = page.querySelector<HTMLElement>(`#${CONTAINER_ID}`);
        if (container) {
            const show = rowsKept ? part(P, 'showRows') : part(P, 'renderInto');
            rowsKept = false;
            Promise.resolve(show(container))
                .catch(error => console.error(`${LOG_PREFIX} Failed to render`, error));
        }
    }
    /** `keepRows`: a category opens over it, and Back shows them again as they are. (Those still coming end: the category goes first, and Back asks for them.) */
    function hidePage(keepRows = false): void {
        const state = part(P, 'state');
        if (!state.pageVisible) return;
        // Cleared first: restoring the previous page below announces a viewshow.
        state.pageVisible = false;
        const page = document.getElementById(PAGE_ID);
        place = window.scrollY;
        focusAgain = JE.core?.ui?.isTvLayout?.() ? JE.core.ui.rememberFocus?.() : undefined;
        if (page) {
            page.classList.add('hide');
            page.dispatchEvent(new CustomEvent('viewhide', { bubbles: true, detail: { type: 'custom' } }));
        }
        const previous = state.previousPage;
        state.previousPage = null;
        if (previous && !shownView(PAGE_ID, CATEGORY_PAGE_ID)) {
            restoreView(previous, page);
        }
        const container = page?.querySelector<HTMLElement>(`#${CONTAINER_ID}`);
        rowsKept = keepRows && !!container && !!P.holdRows?.(container);
        if (rowsKept) return;
        state.currentAbortController?.abort();
        if (container) P.disposeRender?.(container);
    }
    /** The rows kept behind a category that was left for another page. */
    function dropRows(): void {
        const container = rowsKept && document.querySelector<HTMLElement>(`#${PAGE_ID} #${CONTAINER_ID}`);
        rowsKept = false;
        if (container) P.disposeRender?.(container);
    }
    P.isPageHash = isPageHash;
    P.createPageContainer = createPageContainer;
    P.showPage = showPage;
    P.hidePage = hidePage;
    P.dropRows = dropRows;
})();
