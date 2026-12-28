import { setIdle } from '../../shared/idle-control';
import { LOG, type ArrSearchHost } from '../host';
import { errorList } from '../error-list';
import type { ArrSearchRuntime } from '../runtime';
import type { AddOptions, ArrContext, ArrTarget, DialogHandle, StatusAnswer } from '../types';
import { buildAddForm } from './add-form';
import { hasContextChanged, haveTargetsMoved, isPartial, isUnresolved } from './context-changes';
import { addableRow, targetRow } from './instance-rows';
import manageCss from './manage.css';
import { writeMonitored } from './monitor-write';
import { createPoller } from './poller';
import { createQueueView, emptyQueue } from './queue-view';
import { inlineMessage, section } from './view-parts';

const CONTROLS = 'input:not([disabled]), select:not([disabled]), button:not([disabled])';

/** Why the item cannot be managed at all, or ''. */
function refusal(JE: ArrSearchHost, context: ArrContext): string {
    if (context.kind === 'unknown' || !context.service) return JE.t('arr_search_not_arr_item');
    if (!context.hasIdentity) return JE.t('arr_search_no_identity');
    return context.serviceConfigured ? '' : JE.t('arr_search_service_not_configured');
}

/**
 * The Manage dialog: which instances track an item, a Monitored switch for each, adding it to the others, searching
 * for it, and its live rows in their download queues. A write goes on when the dialog is closed, and its result is
 * then a toast; only reads are aborted.
 */
export function createManage(JE: ArrSearchHost, runtime: ArrSearchRuntime): (itemId: string, opener?: HTMLElement | null) => DialogHandle {
    return (itemId, opener = null) => {
        const handle = runtime.openDialog({ title: JE.t('arr_search_manage'), icon: 'dns', opener, className: 'je-as-manage', allowed: runtime.manageEnabled });
        JE.core.ui?.injectCss?.('je-arr-search-manage', manageCss);
        const queueView = createQueueView(JE, runtime);
        let context: ArrContext | null = null;
        let queue = emptyQueue();
        /** Where the queue is drawn; null while the main view is not shown. */
        let queueBlock: HTMLElement | null = null;
        /** Counts what the body shows: every load and add form takes the next number, and older answers are ignored. */
        let generation = 0;
        let inAddForm = false;
        /** The reads of the current view. The poller has its own. */
        let reads: { all: AbortController; status: AbortController } | null = null;
        let searching = false;
        const switches = new Map<string, HTMLInputElement>();
        /** The instances a monitoring change is on its way to: their switch stays off, also in a view drawn meanwhile. */
        const monitorPending = new Set<string>();

        const poller = createPoller({
            timing: () => runtime.timing,
            canPoll: () => handle.isActive() && !inAddForm && context !== null && !refusal(JE, context)
                && (context.targets.length > 0 || isUnresolved(context)),
            poll,
            // An instance that comes and goes must not keep the polling going for ever, so the reads left stay as they are.
            reload() { void load({ focus: focusedSwitch(), keepReadsLeft: true }); },
        });
        const focusedSwitch = (): string | null => [...switches].find(([, input]) => input === document.activeElement)?.[0] ?? null;

        /** Abort the current view's reads and start a new view. */
        function beginView(addForm: boolean): { mine: number; all: AbortController; status: AbortController } {
            poller.stop();
            reads?.all.abort();
            reads?.status.abort();
            reads = { all: new AbortController(), status: new AbortController() };
            inAddForm = addForm;
            queueBlock = null;
            switches.clear();
            handle.body.replaceChildren(runtime.spinner());
            handle.foot.replaceChildren();
            return { mine: ++generation, ...reads };
        }
        const isShown = (mine: number): boolean => mine === generation && handle.isActive();

        // ── The queue ─────────────────────────────────────────────────────────

        /** Draw the queue again. The controls below it are not touched, so the focus stays where it is. */
        function drawQueue(): void {
            if (context && handle.isActive()) queueBlock?.replaceChildren(...queueView.render(context, queue));
        }
        function setQueue(next: typeof queue): void {
            const hadRows = queue.rows.length > 0;
            queue = next;
            drawQueue();
            if (hadRows !== queue.rows.length > 0) drawFooter();
        }
        /** Read the context again for an instance that did not answer; null when it still cannot be read. */
        async function readContextAgain(signal: AbortSignal): Promise<ArrContext | null> {
            try { return await runtime.fetchContext(itemId, signal); } catch (error) {
                if (!runtime.isAbort(error, signal)) console.warn(LOG, 'context read again failed:', runtime.failureKind(error));
                return null;
            }
        }
        /**
         * One poll: the queue rows, and the context too while an instance has not answered. True when the view must be
         * loaded again, because other instances track the item now or one of the names stands for another server.
         */
        async function poll(signal: AbortSignal): Promise<boolean> {
            const shown = context;
            if (!shown) return false;
            if (isUnresolved(shown)) {
                const next = await readContextAgain(signal);
                return next !== null && !isUnresolved(next);
            }
            // The view's own first read is older than this one.
            reads?.status.abort();
            const contextRead = isPartial(shown) ? readContextAgain(signal) : Promise.resolve(null);
            let moved = false;
            try {
                const answer = await runtime.fetchStatus(itemId, signal);
                if (signal.aborted) return false;
                moved = haveTargetsMoved(shown, answer);
                setQueue(queueView.countRead(queueView.afterAnswer(queue, answer)));
            } catch (error) {
                if (signal.aborted) return false;
                console.warn(LOG, 'status refresh failed:', runtime.failureKind(error));
                setQueue(queueView.countRead(queueView.afterFailure(queue)));
            }
            const next = await contextRead;
            return moved || (next !== null && hasContextChanged(shown, next));
        }

        // ── The main view ─────────────────────────────────────────────────────

        const search = runtime.button({ text: JE.t('arr_search_search_now'), icon: 'search', primary: true, onClick: () => { void searchNow(); } });
        const tryAgain = runtime.button({ text: JE.t('arr_search_try_again'), icon: 'refresh', onClick: () => { void load(); } });
        const viewDownloads = runtime.button({ text: JE.t('arr_search_view_downloads'), icon: 'download', className: 'je-as-to-downloads', onClick: () => { void runtime.openDownloads(handle); } });
        /** A button that stays is the same one, with the focus it had: a download coming in must not take it away. */
        function drawFooter(): void {
            if (!context || inAddForm || !handle.isActive()) return;
            const buttons: HTMLButtonElement[] = [];
            if (context.targets.length) buttons.push(search);
            if (isPartial(context) || isUnresolved(context)) buttons.push(tryAgain);
            if (queue.rows.length) buttons.push(viewDownloads);
            const focused = buttons.find(button => button === document.activeElement);
            handle.foot.replaceChildren(...buttons);
            handle.followDownloads();
            focused?.focus();
        }
        /** Focus a control of what was just drawn, unless the user is in one already. */
        function focusFirst(preferred?: HTMLInputElement): void {
            const active = document.activeElement;
            if (active !== handle.dialog && handle.dialog.contains(active)) return;
            const usable = preferred && !preferred.disabled ? preferred : null;
            (usable ?? handle.body.querySelector<HTMLElement>(CONTROLS) ?? handle.foot.querySelector<HTMLElement>(CONTROLS))?.focus();
        }
        function drawTarget(shown: ArrContext, target: ArrTarget): HTMLElement {
            const { row, input } = targetRow(JE, runtime, shown, target, wanted => { void toggleMonitor(target, wanted, input); });
            // The server refuses a change once Manage is switched off.
            input.disabled = !shown.canManage;
            setIdle(input, monitorPending.has(target.instanceName));
            switches.set(target.instanceName, input);
            return row;
        }
        function drawMain(shown: ArrContext, focus: string | null): void {
            handle.setSubtitle(runtime.subtitle(shown));
            const refused = refusal(JE, shown);
            if (refused) {
                // With no instance configured, the errors say why (none enabled, or a list that cannot be read).
                handle.body.replaceChildren(runtime.message('info', refused), ...(shown.serviceConfigured ? [] : errorList(runtime, shown.errors)));
                return;
            }
            const parts: HTMLElement[] = [queueBlock = runtime.el('div', 'je-as-progress')];
            if (shown.targets.length) parts.push(section(runtime, JE.t('arr_search_tracked_in'), shown.targets.map(target => drawTarget(shown, target))));
            else if (isUnresolved(shown)) parts.push(inlineMessage(runtime, 'error', JE.t('arr_search_tracking_unknown')));
            else {
                parts.push(inlineMessage(runtime, 'info', JE.t('arr_search_not_tracked')));
                const hint = runtime.addSeriesHint(shown.kind);
                if (hint) parts.push(runtime.el('p', 'je-as-hint', hint));
            }
            parts.push(...errorList(runtime, shown.errors));
            if (shown.canManage && shown.addableInstances.length) {
                parts.push(section(runtime, JE.t('arr_search_add_to'),
                    shown.addableInstances.map(name => addableRow(JE, runtime, name, () => { void openAddForm(name); }))));
            }
            handle.body.replaceChildren(...parts);
            drawQueue();
            drawFooter();
            focusFirst(focus === null ? undefined : switches.get(focus));
        }

        /** The view's first status read. Resolves null when it failed, and undefined when it was cancelled. */
        async function readStatus(read: ArrSearchRuntime['fetchStatus'], signal: AbortSignal): Promise<StatusAnswer | null | undefined> {
            try {
                const answer = await read(itemId, signal);
                // What was asked for on the way here is not ended with the view's reads, and can come after a newer answer.
                return signal.aborted ? undefined : answer;
            } catch (error) {
                if (runtime.isAbort(error, signal)) return undefined;
                console.warn(LOG, 'status read failed:', runtime.failureKind(error));
                return null;
            }
        }
        /**
         * Read the context and the queue side by side. The view is drawn once the context is in; the queue follows. `opening`:
         * with what was asked for on the way here.
         */
        async function load({ focus = null, keepReadsLeft = false, opening = false }: { focus?: string | null; keepReadsLeft?: boolean; opening?: boolean } = {}): Promise<void> {
            if (!handle.isActive()) return;
            const { mine, all, status } = beginView(false);
            if (!opening) runtime.forgetOpening();
            if (!keepReadsLeft) poller.refill();
            queue = { ...queue, pending: true };
            const statusRead = readStatus(opening ? runtime.openingStatus : runtime.fetchStatus, status.signal);
            let next: ArrContext;
            try {
                next = await (opening ? runtime.openingContext : runtime.fetchContext)(itemId, all.signal);
            } catch (error) {
                status.abort();
                if (!isShown(mine) || runtime.isAbort(error, all.signal)) return;
                console.warn(LOG, 'Manage context failed:', runtime.failureKind(error));
                handle.setSubtitle('');
                handle.body.replaceChildren(runtime.message('error', runtime.errorMessage(error)));
                return;
            }
            if (!isShown(mine)) return;
            context = next;
            drawMain(next, focus);
            const answer = await statusRead;
            // Cancelled: a poll has read the queue since.
            if (!isShown(mine) || answer === undefined) return;
            // Without one answer for this view, not even an empty queue is known.
            setQueue(answer ? queueView.afterAnswer(queue, answer) : { ...queueView.afterFailure(queue), complete: false });
            poller.start();
        }

        // ── Writes ────────────────────────────────────────────────────────────

        /**
         * Change an instance's monitoring. When the result comes back the view may have been drawn again, from a context
         * older than the change: then, and when the outcome is unknown, what the instance says now is read.
         */
        async function toggleMonitor(target: ArrTarget, wanted: boolean, input: HTMLInputElement): Promise<void> {
            if (!handle.isActive()) return;
            const { instanceName } = target;
            const mine = generation;
            monitorPending.add(instanceName);
            setIdle(input, true);
            const outcome = await writeMonitored(JE, runtime, itemId, target, wanted);
            monitorPending.delete(instanceName);
            runtime.report(handle, outcome.text, outcome.tone);
            // Leaving the add form loads the context anyway.
            if (!handle.isActive() || inAddForm) return;
            const redrawn = mine !== generation;
            if (outcome.kind === 'unknown' || outcome.kind === 'changed' || (outcome.kind === 'done' && redrawn)) {
                void load({ focus: instanceName });
                return;
            }
            if (outcome.kind === 'done') target.monitored = wanted;
            else if (!redrawn) input.checked = !wanted;
            const shown = switches.get(instanceName);
            if (shown) setIdle(shown, false);
        }
        /** Search on every instance that tracks the item, and look for the download that may come of it. */
        async function searchNow(): Promise<void> {
            if (searching || !handle.isActive()) return;
            searching = true;
            setIdle(search, true);
            const result = await runtime.runAutoSearch(itemId, handle);
            searching = false;
            setIdle(search, false);
            if (!result?.dispatched.length || !handle.isActive()) return;
            queue = queueView.expectDownload(queue);
            drawQueue();
            poller.expectNews();
        }

        // ── The add form ──────────────────────────────────────────────────────

        const back = (text: string): HTMLButtonElement => runtime.button({ text, icon: 'arrow_back', onClick: () => { void load(); } });
        /** Replace the view with the form for adding the item to one instance, from what the instance offers now. */
        async function openAddForm(instanceName: string): Promise<void> {
            if (!handle.isActive()) return;
            const { mine, all } = beginView(true);
            let options: AddOptions;
            try {
                options = await runtime.fetchAddOptions(itemId, instanceName, all.signal);
            } catch (error) {
                if (isShown(mine) && !runtime.isAbort(error, all.signal)) showAddError(runtime.errorMessage(error));
                return;
            }
            if (!isShown(mine)) return;
            if (options.error) { showAddError(options.error); return; }
            const form = buildAddForm(JE, runtime, instanceName, options.service ?? context?.service ?? null, options);
            const submit = runtime.button({
                text: JE.t('arr_search_add'), icon: 'add', primary: true,
                onClick: () => { void add(instanceName, options, form.values(), submit, mine); },
            });
            handle.body.replaceChildren(form.element);
            handle.foot.replaceChildren(back(JE.t('arr_search_cancel')), submit);
            focusFirst();
        }
        function showAddError(text: string): void {
            handle.body.replaceChildren(runtime.message('error', text));
            handle.foot.replaceChildren(back(JE.t('arr_search_back')));
            focusFirst();
        }
        /**
         * Send the add. Added, or perhaps added: the main view shows what the instance has now, unless another add form
         * was opened meanwhile. Refused: the form stays to be corrected.
         */
        async function add(instanceName: string, options: AddOptions, values: ReturnType<ReturnType<typeof buildAddForm>['values']>,
            submit: HTMLButtonElement, mine: number): Promise<void> {
            if (!handle.isActive()) return;
            if (!values.qualityProfileId || !values.rootFolderPath) { runtime.report(handle, JE.t('arr_search_add_missing_fields'), 'error'); return; }
            setIdle(submit, true);
            const showMain = (): void => { if (mine === generation || !inAddForm) void load(); };
            try {
                await runtime.addItem({ itemId, instanceName, revision: options.revision, ...values });
                runtime.report(handle, JE.t('arr_search_add_success', { name: instanceName }), 'success');
                if (values.searchOnAdd) queue = queueView.expectDownload(queue);
                showMain();
            } catch (error) {
                if (runtime.isConfigurationChanged(error)) {
                    // The name stands for another server than the one the choices came from, and nothing was added.
                    runtime.report(handle, JE.t('arr_search_add_config_changed', { name: instanceName }), 'warning');
                    if (isShown(mine)) void openAddForm(instanceName);
                    return;
                }
                const failure = runtime.describeWriteError(error);
                runtime.report(handle, failure.text, failure.tone);
                if (failure.unknown) showMain(); else setIdle(submit, false);
            }
        }

        handle.onClose(() => {
            poller.dispose();
            reads?.all.abort();
            reads?.status.abort();
            queueBlock = null;
        });
        handle.setSubtitle(JE.t('arr_search_loading'));
        void load({ opening: true });
        return handle;
    };
}
