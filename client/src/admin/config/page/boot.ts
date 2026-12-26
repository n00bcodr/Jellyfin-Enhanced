import { engine, hostDashboard, apiClient, startup } from '../../../host/admin-config-host';
import type { AdminEngine } from '../engine/api';
import { MountLifecycle } from '../engine/lifecycle';
import type { PageContext } from './context';
import { PAGE_PARKED } from '../page-copy';
import { PLUGIN_ID } from '../plugin-id';
import { tabToOpen } from './links';
import { createFrame, startFrame, startPage } from './page';
import { shortenDescriptions } from './short-descriptions';
import { inSlices } from './slices';
import { keepRoom, ROOM } from '../whats-new-room';

/** One copy of the page. */
interface View {
    readonly page: HTMLElement;
    /** Its content as it came from the server, before anything was built into it. */
    readonly pristine: Node | null;
    /** What the running mount registered; null until it starts. */
    lifecycle: MountLifecycle | null;
    /** Its content is set aside: another copy of the page is the live one, and lookups by id reach that. */
    parked: boolean;
    /** Whether it was shown since it was opened or last started anew. */
    shown: boolean;
}

const contentOf = (page: HTMLElement): HTMLElement | null => page.querySelector<HTMLElement>('[data-role="content"]');
/** The empty What's New card. */
const roomOf = (page: HTMLElement): HTMLElement | null => page.querySelector<HTMLElement>(ROOM);

/** Show a tab, as the page's own script does once it runs. */
function showTab(page: HTMLElement, id: string): void {
    page.querySelectorAll<HTMLElement>('.jellyfin-tab-button').forEach(button => button.classList.toggle('active', button.dataset.tab === id));
    page.querySelectorAll('.jellyfin-tab-content').forEach(tab => tab.classList.toggle('active', tab.id === id));
}

/**
 * Put the page together: at once its frame and the cards of the tab it opens with, which the browser can then paint,
 * and the rest in short tasks after that. Settings stay out of sight until they have their values (je-filling).
 */
function start(admin: AdminEngine, view: View): void {
    const { page } = view;
    const lifecycle = new MountLifecycle();
    view.lifecycle = lifecycle;
    const form = document.querySelector('#JellyfinEnhancedForm');
    if (!(form instanceof HTMLFormElement)) throw new Error('The Jellyfin Enhanced settings form is missing');
    // jellyfin-web fires this when it drops a view from its cache.
    page.addEventListener('viewdestroy', () => lifecycle.dispose(), { once: true, signal: lifecycle.signal });
    const context: PageContext = {
        pluginId: PLUGIN_ID,
        ApiClient: apiClient(),
        Dashboard: admin.dashboardShim(hostDashboard()),
        JEAdmin: admin,
        page,
        form,
        lifecycle,
    };
    const frame = createFrame(context);
    const content = contentOf(page);
    if (content) content.style.display = '';
    const first = tabToOpen();
    page.classList.add('je-filling');
    page.setAttribute('aria-busy', 'true');
    showTab(page, first);
    const [drawFirst, ...others] = admin.mountInParts(lifecycle, first);
    drawFirst?.();
    startFrame(frame, document.getElementById(first));
    /** Whether the page was shown before its listeners were there to hear it. */
    let missedShow = false;
    inSlices(page, lifecycle, [
        ...others,
        () => {
            startPage(context, frame);
            missedShow = view.shown;
        },
        () => {
            page.removeAttribute('aria-busy');
            if (missedShow) page.dispatchEvent(new Event('pageshow'));
        },
        ...Array.from(form.children, tab => () => shortenDescriptions(tab)),
    ], error => showLoadFailure(view, error));
}

/** Say in the page that the settings could not load, with Retry. */
function showLoadFailure(view: View, error: unknown): void {
    const { page } = view;
    const content = contentOf(page);
    console.error('🪼 Jellyfin Enhanced: the settings page could not load', error);
    const old = page.querySelector('.je-admin-load-error');
    if (old) old.remove();
    if (content) content.style.display = '';
    // Nothing takes its place now.
    roomOf(page)?.style.setProperty('display', 'none');
    page.removeAttribute('aria-busy');
    page.classList.remove('je-filling');
    const banner = document.createElement('div');
    banner.className = 'je-note-banner je-admin-load-error';
    banner.setAttribute('role', 'alert');
    const text = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = 'The Jellyfin Enhanced settings could not load.';
    const hint = document.createElement('span');
    hint.textContent = ' Saved settings are not affected. Retry, and if this stays, check that the plugin is active and see the browser console.';
    const actions = document.createElement('div');
    actions.style.marginTop = '8px';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'jea-btn';
    retry.textContent = 'Retry';
    retry.addEventListener('click', () => {
        banner.remove();
        if (view.lifecycle) reset(view);
        else keepRoom(roomOf(page));
        waitForEngine(view, startup()?.retry());
    }, { once: true });
    actions.appendChild(retry);
    text.append(title, hint, actions);
    banner.appendChild(text);
    (page.querySelector('.content-primary') ?? page).prepend(banner);
}

function waitForEngine(view: View, loading: Promise<AdminEngine> | undefined): void {
    const { page } = view;
    const content = contentOf(page);
    page.setAttribute('aria-busy', 'true');
    // Nothing is drawn yet: the sections, sidebar and controls arrive with the engine. Not laid out either, for nobody to see.
    if (content) content.style.display = 'none';
    const pending = loading ?? Promise.reject(new Error('the page startup script did not run'));
    pending.then(admin => {
        // The view may have been dropped during the wait, or set aside and even started anew since.
        if (!page.isConnected || content?.isConnected === false) return;
        start(admin, view);
    }).catch(error => {
        if (content?.isConnected !== false) showLoadFailure(view, error);
    });
}

/** Put back the content the server sent. What was built into it is of no use to a new start. */
function reset(view: View): void {
    view.lifecycle?.dispose();
    view.lifecycle = null;
    if (view.pristine) contentOf(view.page)?.replaceWith(view.pristine.cloneNode(true));
    keepRoom(roomOf(view.page));
}

/**
 * Start a copy whose content was set aside. Its mount ended then, and the controls it had built are of no use without
 * one, so it starts from the content the server sent and reads the settings again.
 */
function startAnew(view: View): void {
    const { page } = view;
    view.parked = false;
    view.shown = false;
    reset(view);
    page.removeAttribute('aria-busy');
    const running = engine();
    if (!running || !Object.keys(running.sections).length) {
        waitForEngine(view, startup()?.engine);
        return;
    }
    // Started at once, so that its listeners hear the pageshow that follows.
    try {
        start(running, view);
    } catch (error) {
        showLoadFailure(view, error);
    }
}

/**
 * The page's main script: start as soon as the startup script's engine is there. An engine already in memory may be
 * from before a plugin update (#1150), so only the startup, which knows the running build's key, says it can be used;
 * without a startup script one in memory starts at once.
 */
export function bootPage(): void {
    const page = document.querySelector('#JellyfinEnhancedPage');
    if (!(page instanceof HTMLElement)) return;
    const loading = startup();
    const running = engine();
    const view: View = { page, pristine: contentOf(page)?.cloneNode(true) ?? null, lifecycle: null, parked: false, shown: loading?.pageShown === true };
    page.addEventListener('pageshow', () => { view.shown = true; });
    page.addEventListener(PAGE_PARKED, () => {
        view.parked = true;
        view.lifecycle?.dispose();
    });
    // The startup script's own listener, added before this one, has put the content back by now.
    page.addEventListener('viewbeforeshow', () => { if (view.parked) startAnew(view); });
    if (!loading && running && Object.keys(running.sections).length > 0) start(running, view);
    else waitForEngine(view, loading?.engine);
}
