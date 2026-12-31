import type { LoaderNamespace } from '../../host/bootstrap-pages-host';
import { FEATURE_PAGES, type FeaturePage } from './page-rules';
import { currentRoute } from './route';
import { serverAnswers } from './script-loader';

const FRAME = 'je-page-frame';
/**
 * What takes whoever presses it elsewhere, also where the address stays the same: Home in the menu, a tab of Home, JE's own
 * tabs in the header. (A link to "#" is a button: JE's Settings, or another of these pages, which takes this one's place.)
 */
const ELSEWHERE = 'a[href]:not([href="#"]), .emby-tab-button, [role="tab"], .headerHomeButton, .headerBackButton, #je-native-tabs-group button';
/** A server that is gone may leave a request without any answer for long: said after this. */
const SILENT_MS = 3000;

/** A page's name in the user's language. */
export function pageTitle(JE: LoaderNamespace, page: FeaturePage): string {
    const [, titleKey, fallbackTitle] = page.tab;
    return (titleKey && JE.t(titleKey)) || fallbackTitle || '';
}

export const TO_COME = 'je-page-wait';
/**
 * What stands for a page that is still coming: its name, an empty sentence and grey blocks where its rows will be, as the user's screen reader names them.
 * The sentence says that Jellyfin is not answering (`silent`) once it has been silent for long. On a slow line a page takes as long: it is asked meanwhile.
 */
export function pageToCome(JE: LoaderNamespace, page: FeaturePage): { content: HTMLElement; silent: () => void } {
    const content = document.createElement('div'), heading = document.createElement('h1'), sentence = document.createElement('p'), title = pageTitle(JE, page);
    content.className = `${TO_COME} padded-left padded-right`;
    heading.textContent = title;
    sentence.setAttribute('role', 'status');
    content.append(heading, sentence, JE.core.ui?.skeletonGrid?.(12, { label: title }) ?? '');
    const silent = (): void => { sentence.textContent = JE.t('page_waits_for_jellyfin'); };
    let answers = false;
    window.setTimeout(async () => { answers = content.isConnected && await serverAnswers(); }, SILENT_MS / 2);
    window.setTimeout(() => { if (!answers) silent(); }, SILENT_MS);
    return { content, silent };
}

/** The place of Jellyfin's views on the screen, below its header with all its rows. */
function placeOfViews(views: Element): string {
    const { left, right } = views.getBoundingClientRect();
    const header = Math.max(0, ...[...document.querySelectorAll('.skinHeader, header')].map(bar => bar.getBoundingClientRect().bottom));
    return `position: fixed; top: 0; bottom: 0; right: ${Math.max(0, document.documentElement.clientWidth - right)}px; left: ${Math.max(0, left)}px; overflow: auto; padding-top: ${Math.ceil(header)}px;`;
}

/** An entry of the browser's history. */
interface Entry { href: string; state: unknown }
/**
 * Writes an address with history's own methods, so nobody takes it for a navigation: the features of the view underneath
 * leave it alone while the page is still coming, and hear of the page when it shows.
 */
function writeAddress(method: 'pushState' | 'replaceState', { href, state }: Entry): void {
    Reflect.apply(History.prototype[method], window.history, [state, '', href]);
}
const navigated = (): void => { window.dispatchEvent(new Event('je:navigate')); };
const isAt = (page: FeaturePage): boolean => !!page.routes?.includes(currentRoute().path);

/**
 * What stands on the screen from the press on a page's link until the page's code has come: the page's name, blocks where
 * its rows will be and, once the server has been silent for long, a sentence. The view it covers stays as it is, made
 * invisible by a style inside the frame: taking the frame away gives it back where it was, whatever Jellyfin has done to it
 * meanwhile. The frame is no `mainAnimatedPage` itself: a page that starts hides the one it finds, and that has to be
 * Jellyfin's.
 *
 * The page has its address from the press on, in an entry of its own, so Back leads to the view underneath. A page shows
 * itself as its code runs if the address is its own then: whoever leaves before has the address of that view again.
 * @param left Whoever waited has gone elsewhere: the page is not wanted any more. The frame is gone already.
 */
export function createPageFrame(JE: LoaderNamespace, left: () => void) {
    let frame: HTMLElement | null = null;
    let standing = new AbortController();
    /** The address while the frame stands: the page's. */
    let address = '';
    /** The entry of the view underneath, while the page has one of its own on top of it. */
    let under: Entry | null = null;
    /** That entry is of a page opened by its address which was still coming itself. */
    let unseen = false;
    /** The addresses JE's navigation has told of: the last one, and the one before. */
    let present = window.location.href;
    let previous = '';
    /** Where the user was when the first of the pages that are still coming was asked for. */
    let before = '';

    function close(): void {
        standing.abort();
        frame?.remove();
        frame = null;
    }
    const pushed = (): boolean => !!under && window.location.href === address;
    /** The page gets its address: in an entry of its own, or in that of a page pressed before it which is still coming. */
    function enter(page: FeaturePage, waited = false): void {
        const instead = pushed(), [route] = page.routes ?? [];
        if (!instead) [under, unseen] = [null, waited];
        if (route && !isAt(page)) {
            under ??= { href: window.location.href, state: window.history.state as unknown };
            writeAddress(instead ? 'replaceState' : 'pushState', { href: `#/${route}`, state: { page: route } });
        }
        address = window.location.href;
    }
    /**
     * Gives the view underneath its address again. A page opened by its address has no entry on top of that view's: known is
     * where the user was before, as long as Jellyfin still shows that view and not its "Page not found".
     * @param view The entry on which the page has its own.
     */
    function giveBack(view = under): void {
        const entry = view ?? (before && !document.querySelector('#fallbackPage:not(.hide)') ? { href: before, state: null } : under);
        under = null;
        if (!entry) return;
        writeAddress('replaceState', entry);
        if (present !== window.location.href) navigated();
    }
    /** The address may have changed: whoever has gone elsewhere is not kept from it. */
    function moved(): void {
        const { href } = window.location;
        if (frame && href !== address) {
            close();
            under = null;
            left();
        }
        if (href !== present) [previous, present] = [present, href];
    }
    /** The page is there and shows itself next: it has its address already, which the rest of JE hears now. */
    function arrived(): void {
        close();
        if (pushed()) navigated();
        under = null;
    }

    return {
        moved, arrived,
        /** The page pressed has its code already. While another one is still coming, it takes that one's place. */
        instead(group: string): void {
            const page = pushed() && FEATURE_PAGES.find(candidate => candidate.group === group);
            if (page) enter(page);
            arrived();
        },
        /** The page could not be had: the view underneath is back, and with it its entry. */
        failed(): void {
            close();
            if (!pushed()) return;
            giveBack();
            window.history.back();
        },
        /** Shows the frame of a group's page; for a group without one, nothing. */
        open(group: string): void {
            const waited = !!frame;
            if (!waited) before = present === window.location.href ? previous : present;
            close();
            const page = FEATURE_PAGES.find(candidate => candidate.group === group);
            if (!page) return;
            enter(page, waited);
            const views = document.querySelector('.mainAnimatedPages') ?? document.body;
            frame = document.createElement('div');
            frame.className = FRAME;
            frame.style.cssText = placeOfViews(views);
            const style = document.createElement('style');
            // (Opacity: a part of the view that is `visible` by itself, as the column of letters in a library, shows otherwise.)
            style.textContent = '.mainAnimatedPage, #displayPreferencesPage { visibility: hidden !important; opacity: 0 !important; }';
            frame.append(style, pageToCome(JE, page).content);
            views.append(frame);
            // JE's navigation says nothing of a way back to the address it saw last: it has not heard of the page's.
            standing = new AbortController();
            const { signal } = standing;
            for (const type of ['popstate', 'hashchange']) window.addEventListener(type, moved, { signal });
            document.addEventListener('viewshow', moved, { signal });
            document.addEventListener('click', event => {
                if (signal.aborted) return; // (Browsers before Chrome 88 leave the listener.)
                // (With a key held, a link opens in another tab.)
                if (!(event.target instanceof Element) || !event.target.closest(ELSEWHERE) || event.ctrlKey || event.metaKey || event.shiftKey) return;
                // The view underneath is back with its address before what was pressed does its work, as if the page had not been asked for.
                close();
                if (window.location.href === address && isAt(page)) giveBack(unseen ? null : under);
                left();
            }, { capture: true, signal });
        }
    };
}
