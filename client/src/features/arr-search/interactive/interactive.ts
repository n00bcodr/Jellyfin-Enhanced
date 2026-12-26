import { LOG, type ArrSearchHost } from '../host';
import { errorList } from '../error-list';
import type { ArrSearchRuntime } from '../runtime';
import type { ArrContext, DialogHandle } from '../types';
import interactiveCss from './interactive.css';
import { mountReleaseView } from './release-view';

/** Why an item has no releases to choose from, or null when it may have some. */
function refusal(JE: ArrSearchHost, context: ArrContext): string | null {
    if (context.kind === 'unknown' || !context.service) return JE.t('arr_search_not_arr_item');
    if (!context.hasIdentity) return JE.t('arr_search_no_identity');
    if (!context.supportsInteractive || context.kind === 'series') return JE.t('arr_search_interactive_unsupported');
    if (!context.serviceConfigured) return JE.t('arr_search_service_not_configured');
    // With an instance that did not answer, "not tracked" is not known: the caller says that instead.
    if (!context.targets.length && context.resolutionComplete) return JE.t('arr_search_not_tracked');
    return null;
}

/** The Interactive Search dialog: choose and grab one of the releases an instance's indexers return for an item. */
export function createInteractive(JE: ArrSearchHost, runtime: ArrSearchRuntime) {
    const timing = runtime.interactiveTiming ??= { slowMs: 5000, filterMs: 150, chunk: 100 };

    /** Resolves once the item's context has been read, or could not be. */
    return async function openInteractive(itemId: string, opener: HTMLElement | null = null): Promise<DialogHandle> {
        const handle = runtime.openDialog({ title: JE.t('arr_search_interactive'), icon: 'travel_explore', opener, className: 'je-as-interactive' });
        JE.core.ui?.injectCss?.('je-arr-search-interactive', interactiveCss);
        let request: AbortController | null = null;
        handle.onClose(() => { request?.abort(); });

        /** Read the context, then show its releases, why there are none, or that not every instance could be checked. */
        async function load(opening = false): Promise<void> {
            if (!handle.isActive()) return;
            if (!opening) runtime.forgetOpening();
            const mine = new AbortController();
            request = mine;
            // "Try again" is about to go: the focus waits on the dialog for the next control.
            if (handle.dialog.contains(document.activeElement)) handle.dialog.focus();
            handle.setSubtitle(JE.t('arr_search_loading'));
            handle.body.replaceChildren(runtime.spinner());
            handle.foot.replaceChildren();
            try {
                const context = await (opening ? runtime.openingContext : runtime.fetchContext)(itemId, mine.signal);
                if (handle.isActive()) show(context);
            } catch (error) {
                if (!handle.isActive() || runtime.isAbort(error, mine.signal)) return;
                console.warn(LOG, 'context failed:', runtime.failureKind(error));
                handle.setSubtitle('');
                handle.body.replaceChildren(runtime.message('error', runtime.errorMessage(error)));
            }
        }
        function show(context: ArrContext): void {
            handle.setSubtitle(runtime.subtitle(context));
            const refused = refusal(JE, context);
            if (refused) {
                // Whatever the refusal, an error in the server's instance list may be why there is no target.
                const explained = !context.targets.length || !context.serviceConfigured;
                handle.body.replaceChildren(runtime.message('info', refused), ...(explained ? errorList(runtime, context.errors) : []));
                return;
            }
            const [first, ...others] = new Set(context.targets.map(target => target.instanceName).filter(name => name.trim()));
            if (first) {
                mountReleaseView(JE, runtime, handle, { itemId, instances: [first, ...others], errors: context.errors, timing });
                return;
            }
            handle.body.replaceChildren(runtime.message('error', JE.t('arr_search_tracking_unknown')), ...errorList(runtime, context.errors));
            const retry = runtime.button({ text: JE.t('arr_search_try_again'), icon: 'refresh', onClick: () => { void load(); } });
            handle.foot.replaceChildren(retry);
            if (document.activeElement === handle.dialog) retry.focus();
        }
        // With what was asked for on the way here: the indexers are searched at once.
        await load(true);
        return handle;
    };
}
