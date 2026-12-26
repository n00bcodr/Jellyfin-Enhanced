import { readExport } from './features';
import type { LoaderNamespace } from '../../host/bootstrap-pages-host';
import type { GroupLoader } from './group-loader';
import { createPageFrame } from './page-frame';
import { FEATURE_PAGES } from './page-rules';

/**
 * Opens JE's pages that load on demand (page-rules.ts isEntryDelivered): `JE.loader.openPage` and
 * `JE.loader.prefetch`, called by the pages' entry modules.
 */
export function createPageOpener(JE: LoaderNamespace, loader: GroupLoader, isOpen: (group: string) => boolean) {
    /** Counts the pages opened, so only the latest one shows. */
    let latest = 0;
    const frame = createPageFrame(JE, () => { latest++; });
    /** Pages opened since they were approached: they read their data as they are shown. */
    const shown = new Set<string>();
    /**
     * Has reads that can wait give the page their connections: while its code is on its way and, when they add nothing to
     * the page, until it has what it shows. Called once its code is asked for.
     */
    function makeWay(id: string, loading: Promise<void> | null): void {
        const opened = FEATURE_PAGES.find(page => page.group === id);
        let ready = !loading || loader.state(id) === 'ready';
        if (!opened || (ready && !opened.cardless)) return;
        const done = (): void => { ready = true; };
        if (!ready) void loading?.then(done, done);
        JE.core.api?.pageOpens?.(() => (!ready ? 'loading' : opened.cardless && isOpen(id) ? 'shown' : 'left'));
    }

    return {
        /** To be called when the address has changed. */
        moved: frame.moved,
        /**
         * Opens a page as its sidebar link or its address asked for it: calls the page's own show function at
         * once when the page has loaded, otherwise loads its group first and then calls it, unless the user
         * has moved on meanwhile (another page was opened this way since, or the address changed from the page's). A load
         * already under way (a prefetch, the address rule) stops waiting for idle time: someone is waiting
         * for it. Until then the page's frame stands on the screen (page-frame.ts). `resolveShow` returns the page's show
         * function once its modules have run.
         * @returns Whether the page was asked to show; null when the user has moved on.
         */
        async openPage(id: string, resolveShow: () => (() => unknown) | null | undefined): Promise<boolean | null> {
            const turn = ++latest;
            shown.add(id);
            const ready = resolveShow();
            if (typeof ready === 'function') {
                makeWay(id, null);
                frame.instead(id);
                ready();
                return true;
            }
            loader.setUrgent(id, true);
            frame.open(id);
            const address = window.location.href;
            try {
                const loading = loader.ensure([id], { page: true });
                makeWay(id, loading);
                await loading;
                if (turn !== latest || window.location.href !== address) return null;
                const show = resolveShow();
                if (typeof show !== 'function') {
                    console.warn(`🪼 Jellyfin Enhanced: The page in component group '${id}' could not be loaded.`);
                    return false;
                }
                frame.arrived();
                show();
                return true;
            } catch (error) {
                console.error(`🪼 Jellyfin Enhanced: Could not open the page in component group '${id}'.`, error);
                return turn === latest ? false : null;
            } finally {
                if (turn === latest) frame.failed();
                loader.setUrgent(id, false);
            }
        },
        /**
         * Gets a page the user is likely to open ready (the pointer or focus reached its link): loads its group
         * in idle time, unless its last load failed and the retry pause has not passed (so an unreachable server
         * is not asked again on every hover), and then has the page start reading what it shows. `opened`: its link
         * was pressed, so the modules no longer wait for idle time; the page reads its data as it is shown.
         */
        prefetch(id: string, opened = false): void {
            if (!loader.groups() || (!loader.state(id) && loader.retryAt(id) > Date.now())) return;
            if (opened) { shown.add(id); loader.setUrgent(id, true); } else shown.delete(id);
            const loading = loader.ensure([id], { pace: 'background', page: true });
            if (opened) makeWay(id, loading);
            void loading.then(() => {
                if (opened) loader.setUrgent(id, false);
                if (shown.has(id)) return;
                const path = FEATURE_PAGES.find(page => page.group === id)?.prepare;
                const { owner, value } = readExport(JE, path ?? '');
                if (typeof value === 'function') Reflect.apply(value, owner, []);
            });
        }
    };
}
