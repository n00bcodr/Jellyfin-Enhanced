/**
 * @file The settings panel's list of sections and its search. The list is built FROM the panes, so the two can never
 * drift: every .je-pane's title becomes an entry (icon included).
 */
import type { PanelContext, SearchHit, SearchProvider } from './context';
import { closestTarget, queryButton, queryElement, queryElements, queryInput, querySelect } from '../shared/dom';
import { paneSlug } from './panel-refresh';
import { MEDIA_TAGS_PANE, PHONE_QUERY, PHONE_WIDTH } from './media-tags-section';

const MAX_RESULTS = 8;
/** Lists arrive one after the other, and a slider writes its number at every step: they are searched when it is quiet again. */
const QUIET_MS = 100;

export interface SectionNavOptions {
    ctx: PanelContext;
    /** Each section that wants its controls found by name registers { search(query) → [{ label, path, run }] }. */
    providers: readonly SearchProvider[];
    /** Somebody goes for this section: points at it, presses it or has it open. */
    wanted(slug: string): void;
    /** The section somebody chose, for the next opening. */
    remember(slug: string): void;
}
export interface SectionNav {
    /** Show the section somebody was in. A phone starts with the list, unless one was open (`paneOpen`). */
    start(section: unknown, paneOpen: boolean): void;
    /** Empty the search: every section is listed again. */
    clearSearch(): void;
    /** End the search: what it lists lies over the sections. Whether there was one. */
    leaveSearch(): boolean;
    /** On a phone, from the open section to the list of sections, as the arrow above it does. Whether one was open. */
    leaveSection(): boolean;
    /** How many of these two there are to leave, also once a phone held sideways is turned upright: a section covers the list then. */
    levels(): number;
    dispose(): void;
}

/**
 * A title without its icon, for an <option>, which is plain text: an emoji there has no font named for it (shared/icons.ts), so on a
 * phone the first section chosen waited for the browser to go through every font, and of an icon font the icon's word stood there.
 */
const wordsOf = (title: Element | null): string => Array.from(title?.childNodes ?? []).filter(part => part.nodeType === Node.TEXT_NODE).map(part => part.nodeValue).join('').trim();

export function buildSectionNav({ ctx, providers, wanted, remember }: SectionNavOptions): SectionNav | null {
    const { help, resetAutoCloseTimer } = ctx;
    const navHost = queryElement(help, '.je-panel-nav-items');
    const body = queryElement(help, '.je-panel-body');
    const panes = queryElements(help, '.je-pane');
    if (!navHost || !body || panes.length === 0) return null;

    const items: HTMLButtonElement[] = [];

    // Phone-mode focus ownership: the list and the detail pane are stacked
    // layers, so exactly one of them may own focus at a time. `inert`
    // removes the hidden layer from the tab order and the a11y tree;
    // desktop shows both columns side by side, so neither is inert there.
    const navColumn = queryElement(help, '.je-panel-nav');
    const mainColumn = queryElement(help, '.je-panel-main');
    const phoneMedia = window.matchMedia(PHONE_QUERY);
    const dock = queryElement(help, '.je-panel-dock');
    const sectionSelect = querySelect(help, '#jePanelSection');
    const search = queryInput(help, '#jePanelSearch');
    const results = queryElement(help, '#jePanelSearchResults');
    const syncLayerFocus = (moveFocus: boolean) => {
        if (!navColumn || !mainColumn) return;
        const searchHost = phoneMedia.matches ? dock : navColumn;
        // Only when it is in the other place: putting it where it is takes the focus from it.
        if (dock && searchHost && search && results && search.parentElement !== searchHost) {
            if (searchHost === dock) dock.append(search, results);
            else searchHost.prepend(search, results);
        }
        if (phoneMedia.matches) {
            const detailOpen = body.classList.contains('je-pane-open');
            navColumn.inert = detailOpen;
            mainColumn.inert = !detailOpen;
            if (moveFocus) {
                const target = detailOpen
                    ? queryElement(help, '#jePanelBack')
                    : (items.find(b => b.classList.contains('active')) || items[0]);
                if (target) target.focus();
            }
        } else {
            navColumn.inert = false;
            mainColumn.inert = false;
        }
    };
    /** Whether a section covers the list of sections. */
    const coversList = () => phoneMedia.matches && body.classList.contains('je-pane-open');
    const handlePhoneMediaChange = () => syncLayerFocus(false);
    phoneMedia.addEventListener('change', handlePhoneMediaChange);

    const activate = (pane: HTMLElement, chosen: boolean) => {
        const slug = pane.dataset.pane ?? '';
        panes.forEach(p => p.classList.toggle('active', p === pane));
        items.forEach(b => b.classList.toggle('active', b.dataset.tab === slug));
        if (sectionSelect) sectionSelect.value = slug;
        body.classList.add('je-pane-open');
        wanted(slug);
        if (slug === MEDIA_TAGS_PANE) ctx.mediaTagsShown?.();
        syncLayerFocus(chosen);
        if (chosen) remember(slug);
        resetAutoCloseTimer();
    };

    panes.forEach((pane, index) => {
        const title = pane.querySelector('.je-pane-title');
        const label = (pane.dataset.paneLabel || (title && title.textContent) || '').trim();
        const slug = pane.dataset.pane ||= paneSlug(label) || `pane-${index}`;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tab-button';
        button.dataset.tab = slug;
        // Title markup is template-authored (same document, already rendered),
        // duplicated verbatim so the nav item carries the pane heading's icon;
        // the fallback label is plain text.
        if (title) {
            button.innerHTML = title.innerHTML;
        } else {
            button.textContent = label;
        }
        button.addEventListener('click', () => activate(pane, true));
        // Pointing at it comes a moment before choosing it.
        for (const type of ['pointerover', 'pointerdown', 'focusin'] as const) button.addEventListener(type, () => wanted(slug), { passive: true });
        navHost.appendChild(button);
        items.push(button);
        if (sectionSelect) {
            const option = document.createElement('option');
            option.value = slug;
            option.textContent = pane.dataset.paneLabel || wordsOf(title);
            sectionSelect.appendChild(option);
        }
    });

    sectionSelect?.addEventListener('change', () => ctx.openPane(sectionSelect.value));
    ctx.openPane = (slug) => {
        const pane = panes.find(p => p.dataset.pane === slug);
        if (pane) activate(pane, true);
        return !!pane;
    };
    // "Open Media Tags" (and any other pointer) buttons in a pane.
    help.addEventListener('click', (e) => {
        const pointer = closestTarget(e, '[data-je-open-pane]');
        if (!pointer) return;
        const slug = pointer.dataset.jeOpenPane ?? '';
        ctx.openPane(slug);
        const pane = panes.find(p => p.dataset.pane === slug);
        const heading = (pane && (queryElement(pane, '[role="tab"][aria-selected="true"]') || queryElement(pane, '.je-pane-title'))) || null;
        if (heading) {
            if (!heading.matches('button')) heading.tabIndex = -1;
            heading.focus();
        }
    });

    // Mobile back button returns to the section list.
    const showList = () => {
        body.classList.remove('je-pane-open');
        syncLayerFocus(true);
        resetAutoCloseTimer();
    };
    help.querySelector('#jePanelBack')?.addEventListener('click', showList);

    // Search filters the section list by each pane's full text, and
    // lists the controls registered sections match by name: choosing
    // one opens its pane and lets the section reveal and focus it.
    /** Every section's text, in lower case. Read once for the letters that stand in the box: a panel has a thousand elements. */
    let texts: Map<string, string> | null = null;
    const readTexts = () => {
        providers.forEach(provider => provider.begin?.());
        return new Map(panes.map(pane => [pane.dataset.pane ?? '', (pane.textContent || '').toLowerCase()] as const));
    };
    /**
     * Something in a section came or changed while letters stand in the box, a list that has arrived mostly: it is searched
     * too, wherever the focus is. On a phone and with a remote the box is left before one reads what was found.
     */
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const late = new MutationObserver(() => {
        clearTimeout(quiet);
        quiet = setTimeout(() => { ctx.refreshSearch(); }, QUIET_MS);
    });
    const forgetTexts = () => {
        late.disconnect();
        clearTimeout(quiet);
        if (texts) providers.forEach(provider => provider.end?.());
        texts = null;
    };
    const renderResults = (query: string) => {
        if (!results) return;
        const found: Array<SearchHit & { pane: string }> = [];
        if (query) {
            for (const provider of providers) {
                try {
                    for (const hit of provider.search(query) || []) found.push({ label: hit.label, path: hit.path, run: () => hit.run(), pane: provider.pane });
                } catch (err) {
                    console.warn('🪼 Jellyfin Enhanced: settings search provider failed', err);
                }
            }
        }
        const shown = found.slice(0, MAX_RESULTS);
        results.replaceChildren(...shown.map((hit) => {
            const li = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'je-panel-search-result';
            button.textContent = hit.label;
            const where = document.createElement('span');
            where.textContent = hit.path;
            button.appendChild(where);
            button.addEventListener('click', () => {
                if (hit.pane) ctx.openPane(hit.pane);
                hit.run();
                resetAutoCloseTimer();
            });
            li.appendChild(button);
            return li;
        }));
        results.hidden = shown.length === 0;
    };
    /** The search goes through every section, so what a section asks for only once somebody goes for it is asked for now. */
    const wantEvery = () => { for (const pane of panes) wanted(pane.dataset.pane ?? ''); };
    /** Filter the section list by the search text and list the matching controls. */
    const applySearch = () => {
        const query = search?.value.trim().toLowerCase() ?? '';
        if (query) wantEvery();
        else forgetTexts();
        if (query && !texts) {
            texts = readTexts();
            for (const pane of panes) late.observe(pane, { subtree: true, childList: true, characterData: true, attributeFilter: ['aria-label', 'hidden'] });
        }
        items.forEach((button) => {
            const hit = !query || !!texts?.get(button.dataset.tab ?? '')?.includes(query);
            button.style.display = hit ? '' : 'none';
        });
        renderResults(query);
    };
    if (search) {
        search.addEventListener('input', () => {
            applySearch();
            resetAutoCloseTimer();
        });
        search.addEventListener('focus', wantEvery);
        ctx.onHide?.(forgetTexts);
        ctx.refreshSearch = () => {
            forgetTexts();
            if (!search.value.trim()) return;
            const resultButtons = () => results ? queryElements(results, 'button') : [];
            const at = resultButtons().findIndex(button => button === document.activeElement);
            applySearch();
            if (at < 0) return;
            // The same result: the providers list in the same order, the late section's last.
            const buttons = resultButtons();
            (buttons[Math.min(at, buttons.length - 1)] ?? search).focus();
        };
        // Enter runs the first match; Down moves into the list.
        search.addEventListener('keydown', (e) => {
            const first = results ? queryButton(results, 'button') : null;
            if (!first) return;
            if (e.key === 'Enter') { e.preventDefault(); first.click(); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); first.focus(); }
        });
        results?.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            const buttons = queryElements(results, 'button');
            const at = buttons.findIndex(button => button === document.activeElement);
            if (at < 0) return;
            e.preventDefault();
            const next = at + (e.key === 'ArrowDown' ? 1 : -1);
            (next < 0 ? search : buttons[Math.min(next, buttons.length - 1)])?.focus();
        });
    }

    return {
        start(section, paneOpen) {
            const initial = panes.find(p => p.dataset.pane === section) || panes[0];
            if (phoneMedia.matches && !paneOpen) {
                panes.forEach(p => p.classList.remove('active'));
                body.classList.remove('je-pane-open');
                // As in a new panel: the section used last can be chosen here again.
                if (sectionSelect) sectionSelect.selectedIndex = 0;
                syncLayerFocus(false);
            } else if (initial) {
                activate(initial, false);
            }
        },
        clearSearch() {
            forgetTexts();
            if (!search?.value) return;
            search.value = '';
            applySearch();
        },
        leaveSearch() {
            if (!search?.value) return false;
            const listed = results?.contains(document.activeElement);
            search.value = '';
            applySearch();
            // What had the focus is gone. (Not to the field: a TV would open its keyboard.)
            if (listed) (items.find(b => b.classList.contains('active')) ?? search).focus();
            return true;
        },
        leaveSection() {
            if (!coversList()) return false;
            showList();
            return true;
        },
        levels: () => Number(!!search?.value) + Number(coversList() || (body.classList.contains('je-pane-open')
            && document.documentElement.classList.contains('layout-mobile') && Math.min(window.screen.width, window.screen.height) <= PHONE_WIDTH)),
        // The panel goes by removal, so the media listener has to be dropped with it or it outlives every one.
        dispose() {
            forgetTexts();
            phoneMedia.removeEventListener('change', handlePhoneMediaChange);
        },
    };
}
