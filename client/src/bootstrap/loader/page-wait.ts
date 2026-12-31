import type { LoaderNamespace } from '../../host/bootstrap-pages-host';
import type { GroupLoader } from './group-loader';
import { pageTitle, pageToCome, TO_COME } from './page-frame';
import { FEATURE_PAGES, type FeaturePage } from './page-rules';
import { currentRoute } from './route';

/** Jellyfin's "Page not found": what its router shows at an address it does not know, and it knows none of JE's pages. */
const NOT_FOUND = 'fallbackPage';

/**
 * One of JE's pages opened by its address while JE is still starting, or while Jellyfin does not answer (it is starting again): the
 * page's name, blocks where its rows will be, and a sentence once it could not be loaded, stand where Jellyfin says "Page not found"
 * until the page is there.
 */
export function createPageWait(JE: LoaderNamespace, loader: Pick<GroupLoader, 'groups' | 'state' | 'retryAt'>, opensAtAddress: (page: FeaturePage) => boolean) {
    /** The page the address opens. */
    function addressed(): FeaturePage | undefined {
        const { path } = currentRoute();
        return FEATURE_PAGES.find(page => page.routes?.includes(path) && opensAtAddress(page));
    }
    /** That page while it is still to come. */
    function waited(): FeaturePage | undefined {
        const page = addressed();
        return page && loader.groups()?.byId[page.group] && !(begun && loader.state(page.group) === 'ready') ? page : undefined;
    }

    /** The title of Jellyfin's view, put back with the rest of it. */
    let ownTitle = '';
    let silent = (): void => {};
    /** Whether the features of the start have begun. Until then none of these pages shows itself, whatever of its code has run. */
    let begun = false;
    /** Keeps Jellyfin's words out of sight from the moment its view is there: the event that says so comes after they have been painted. */
    const cover = document.createElement('style');
    cover.textContent = `#${NOT_FOUND}>:not(.${TO_COME}){display:none}`;

    function shown(event: Event): void {
        if (event.target instanceof Element && event.target.id === NOT_FOUND) update();
    }

    /** Has Jellyfin read the title of its view again for its header and the browser's tab, as it does when one is shown. */
    const announce = (view: Element): void => {
        view.dispatchEvent(new CustomEvent('pageshow', { bubbles: true, detail: { type: 'custom', isRestored: true, options: {} } }));
    };

    /** To be called when the address has changed, when a page has loaded or could not be, and once the features of the start have begun (`started`). */
    function update(started?: boolean): void {
        begun ||= !!started;
        const page = waited();
        // Jellyfin's view can come after the change of the address that brings it.
        if (page) {
            document.addEventListener('viewshow', shown, true);
            document.head.append(cover);
        } else {
            document.removeEventListener('viewshow', shown, true);
            cover.remove();
        }
        const view = document.getElementById(NOT_FOUND);
        if (!view) return;
        // Jellyfin keeps a view it has left, out of sight: what is shown is another one, whose title stays.
        const hidden = view.classList.contains('hide');
        let note = view.querySelector(`.${TO_COME}`);
        if (!page || hidden) {
            if (!note) return;
            note.remove();
            view.setAttribute('data-title', ownTitle);
            // Jellyfin says nothing when it keeps the view for another address it does not know. A page that has come has its own title.
            if (!hidden && !addressed()) announce(view);
            return;
        }
        if (!note) {
            ownTitle = view.getAttribute('data-title') ?? '';
            ({ content: note, silent } = pageToCome(JE, page));
            view.append(note);
        }
        const [heading] = note.children;
        const title = pageTitle(JE, page);
        if (heading) heading.textContent = title;
        if (loader.retryAt(page.group)) silent();
        if (view.getAttribute('data-title') === title) return;
        view.setAttribute('data-title', title);
        announce(view);
    }

    return {
        update,
        /** The group of the page whose address the user is at and which has not loaded. */
        group: (): string | undefined => waited()?.group
    };
}
