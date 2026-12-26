import { pressOnce } from '../../../core/ui/held-key';
import { LOG, type ArrSearchHost } from '../host';
import { errorList } from '../error-list';
import type { ArrSearchRuntime, InteractiveTiming } from '../runtime';
import type { ArrRelease, DialogHandle, InstanceError } from '../types';
import { createGrabs, type Listing } from './grabs';
import { releaseDetails } from './release-details';
import { selectReleases } from './select-releases';
import { buildToolbar } from './toolbar';

export interface ReleaseViewOptions {
    itemId: string;
    /** The instances that track the item; the first one's releases are shown first. */
    instances: readonly [string, ...string[]];
    /** What went wrong with other instances, shown above the list. */
    errors: readonly InstanceError[];
    timing: InteractiveTiming;
}

/** One instance's releases in the dialog: toolbar, count and list. It starts loading at once. */
export function mountReleaseView(JE: ArrSearchHost, runtime: ArrSearchRuntime, handle: DialogHandle, options: ReleaseViewOptions): void {
    const { el } = runtime;
    const { itemId, timing } = options;
    let [instance] = options.instances;
    /** What the list shows; null while an instance's releases load. */
    let listing: Listing | null = null;
    let request: AbortController | null = null;
    /** How many rows are drawn at most; "Show more" adds a chunk. */
    let shown = timing.chunk;
    let slowTimer: number | undefined;

    const toolbar = buildToolbar(JE, runtime, {
        instances: options.instances, filterMs: timing.filterMs,
        onInstance(name) { instance = name; void load(); },
        onChange() { shown = timing.chunk; render(); },
    });
    /** The server listed only part of what the indexers found: stays over a filter or sort, goes with the listing. */
    const partial = el('div', 'je-as-truncated');
    partial.setAttribute('role', 'note');
    partial.hidden = true;
    const count = el('div', 'je-as-count');
    count.setAttribute('aria-live', 'polite');
    const list = el('div', 'je-as-list');
    list.setAttribute('role', 'list');
    const more = el('div', 'je-as-more');
    more.hidden = true;
    const grabs = createGrabs(JE, runtime, handle, { itemId, current: () => listing, searchAgain() { void load(); } });

    function clearMore(): void {
        more.hidden = true;
        more.replaceChildren();
    }
    /** A spinner; after a while also why it takes so long, and a way out. */
    function showLoading(): void {
        const loading = runtime.spinner();
        loading.classList.add('je-as-loading');
        list.replaceChildren(loading);
        clearMore();
        slowTimer = window.setTimeout(() => {
            const slow = el('div', 'je-as-slow');
            slow.append(el('p', 'je-as-hint', JE.t('arr_search_slow_hint')), runtime.button({ text: JE.t('arr_search_cancel'), onClick: () => { void handle.close(); } }));
            loading.append(slow);
        }, timing.slowMs);
    }

    /** Read the chosen instance's releases. The old list and its keys go first, so nothing of it can be grabbed meanwhile. */
    async function load(): Promise<void> {
        if (!handle.isActive()) return;
        request?.abort();
        window.clearTimeout(slowTimer);
        const mine = new AbortController();
        request = mine;
        const name = instance;
        listing = null;
        grabs.clear();
        shown = timing.chunk;
        count.textContent = '';
        partial.hidden = true;
        handle.clearStatus();
        showLoading();
        const isCurrent = (): boolean => request === mine && handle.isActive();
        try {
            const answer = await runtime.fetchReleases(itemId, name, mine.signal);
            if (!isCurrent()) return;
            window.clearTimeout(slowTimer);
            if (answer.error) { list.replaceChildren(runtime.message('error', answer.error)); return; }
            listing = { instance: name, releases: answer.releases, truncated: answer.truncated, expired: false, grabs: new Map() };
            if (answer.truncated) {
                partial.replaceChildren(runtime.icon('info'), el('span', '', JE.t('arr_search_releases_truncated', { total: answer.releases.length })));
                partial.hidden = false;
            }
            render();
        } catch (error) {
            if (!isCurrent() || runtime.isAbort(error, mine.signal)) return;
            window.clearTimeout(slowTimer);
            console.warn(LOG, 'releases failed:', runtime.failureKind(error));
            list.replaceChildren(runtime.message('error', runtime.errorMessage(error)));
        }
    }

    function row(release: ArrRelease, own: Listing): HTMLElement {
        const node = el('div', release.rejections.length ? 'je-as-rel je-as-rejected' : 'je-as-rel');
        node.setAttribute('role', 'listitem');
        node.append(releaseDetails(JE, runtime, release), grabs.button(release, own));
        return node;
    }
    /** Every match is hidden for being rejected: say so, with a way to see them. */
    function hiddenNote(hidden: number): HTMLElement {
        const note = el('div', 'je-as-hidden-note');
        note.append(el('div', 'je-as-msg', JE.t('arr_search_rejected_hidden', { n: hidden })),
            runtime.button({ text: JE.t('arr_search_show_rejected'), onClick: () => { toolbar.showRejected(); } }));
        const wrap = el('div', 'je-as-center');
        wrap.append(note);
        return wrap;
    }
    /** Draw the count and the first rows for the toolbar's choices. A partial list's words are about the listed releases only. */
    function render(): void {
        const own = listing;
        if (!own || !handle.isActive()) return;
        const total = own.releases.length;
        const { visible, hiddenRejected } = selectReleases(own.releases, toolbar.view);
        count.textContent = JE.t(own.truncated ? 'arr_search_release_count_partial' : 'arr_search_release_count', { shown: visible.length, total });
        grabs.clear();
        clearMore();
        if (visible.length) {
            list.replaceChildren(...visible.slice(0, shown).map(release => row(release, own)));
            offerMore(visible, own);
        } else if (total && hiddenRejected) list.replaceChildren(hiddenNote(hiddenRejected));
        else {
            list.replaceChildren(runtime.message('info', !total ? JE.t('arr_search_no_releases')
                : own.truncated ? JE.t('arr_search_no_matches_partial', { total }) : JE.t('arr_search_no_matches')));
        }
    }
    /** "Show more" while rows are left; the focus goes on to the first new release that can be grabbed. */
    function offerMore(visible: readonly ArrRelease[], own: Listing): void {
        clearMore();
        if (visible.length <= shown) return;
        more.hidden = false;
        more.append(runtime.button({
            text: JE.t('arr_search_show_more'),
            onClick: () => {
                const added = visible.slice(shown, shown + timing.chunk).map(release => row(release, own));
                shown += timing.chunk;
                list.append(...added);
                offerMore(visible, own);
                const next = added.map(node => node.querySelector<HTMLElement>('.je-as-grab:not([disabled])')).find(Boolean);
                // Held a moment too long, the key would grab that release.
                pressOnce();
                (next ?? more.querySelector('button') ?? toolbar.firstControl).focus();
            },
        }));
    }

    handle.body.replaceChildren(...errorList(runtime, options.errors), toolbar.element, partial, count, list, more);
    handle.onClose(() => {
        toolbar.dispose();
        window.clearTimeout(slowTimer);
        request?.abort();
    });
    if (document.activeElement === handle.dialog) toolbar.firstControl.focus();
    void load();
}
