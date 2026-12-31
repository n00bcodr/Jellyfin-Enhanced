import { mediaTagsSurface } from '../../../host/admin-config-host';
import type { PageModules } from './modules';
import { asHtml, needHtml, needInput, plainLabel } from './dom';
import { createSearchIndex } from './search-index';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type SearchDeps = Pick<PageModules, 'context' | 'links' | 'mediaTagsTab' | 'tabs'>;

/** How long the search waits for the next letter: at least, and on the slowest device. */
const SHORTEST_WAIT_MS = 50;
const LONGEST_WAIT_MS = 300;

export function createSearch(m: SearchDeps) {
    const { form, lifecycle } = m.context;

            // === Settings Search ===
            const searchInput = needInput(document.getElementById('settingsSearchInput'));

            const searchClear = needHtml(document.getElementById('settingsSearchClear'));

            const searchCount = needHtml(document.getElementById('settingsSearchCount'));

            const tabButtonsContainer = m.tabs.tabs[0] ? m.tabs.tabs[0].parentElement : null;

            let isSearchMode = false;

            const savedDetailsStates = new Map<HTMLDetailsElement, boolean>();

            const SKIP_TAGS = new Set(['INPUT', 'SELECT', 'TEXTAREA', 'OPTION', 'SCRIPT', 'STYLE']);

            let currentMatchIdx = -1;

            /** How often the query is in the settings found. */
            let matchCount = 0;

            /** The marks, once every one of them is there. */
            let allMatches: HTMLElement[] = [];

            /** The texts to mark, by the section they are in, for the sections whose texts are not marked yet. */
            const unmarked = new Map<Element, Text[]>();

            let marked = '';

            /** Told of the sections that come on screen, or within a screen of it. Null where the browser cannot tell. */
            const onScreen = typeof IntersectionObserver !== 'function' ? null : lifecycle.track(new IntersectionObserver(entries => {
                markTexts(entries.filter(entry => entry.isIntersecting).map(entry => entry.target));
            }, { rootMargin: '100% 0px' }));

            let searchDebounce: ReturnType<typeof setTimeout> | undefined;

            /** How long the page was busy with the last search, until it was painted. Somebody typing gets as long for the next letters. */
            let busyMs = SHORTEST_WAIT_MS;

            const index = createSearchIndex(form, lifecycle);

            /**
             * Removes all search highlight marks and restores original text nodes.
             */
            function clearHighlights() : void {
                unmarked.clear();
                onScreen?.disconnect();
                index.marking(removeMarks);
                allMatches = [];
                matchCount = 0;
                currentMatchIdx = -1;
            }

            function removeMarks() : void {
                form.querySelectorAll<HTMLElement>('.je-search-match').forEach(mark => {
                    const parent = mark.parentNode;
                    if (!parent) return;
                    parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark);
                    parent.normalize();
                });
                // Unwrap the flex/grid protection spans added by
                // highlightTextIn. After the marks above were unwrapped,
                // the wrapper contains only text nodes — move them up to
                // the parent and drop the wrapper, so normalize() can
                // merge back into a single text node identical to before
                // the search.
                form.querySelectorAll<HTMLElement>('.je-search-wrap').forEach(wrap => {
                    const parent = wrap.parentNode;
                    if (!parent) return;
                    while (wrap.firstChild) parent.insertBefore(wrap.firstChild, wrap);
                    parent.removeChild(wrap);
                    parent.normalize();
                });
            }

            /** A text with the query in it, and whether the marks need one box around them. */
            interface Match { node: Text; boxed: boolean }

            /** The texts of a section that contain the query. Only reads. */
            function matchesIn(element: Element, query: string) : Text[] {
                return index.texts(element).filter(({ node, lower }) => {
                    const owner = lower.includes(query) ? node.parentElement : null;
                    return owner && !SKIP_TAGS.has(owner.tagName)
                        && !owner.closest('.je-search-tab-label, .dep-hint-text, .dep-required-icon, .je-dep-banner, [class*="parent-hint-"]');
                }).map(({ node }) => node);
            }

            /**
             * Which texts lie directly in a flex or grid container: split into marks and text, each part would become an
             * item of its own there and be moved apart (a <summary> with space-between would draw "Auto Sea" and "son
             * Requests" at its two ends), so those get one box around them. Every style is read here, before the first
             * mark is written: read between two marks, each one costs a style and layout pass of the whole page. In a
             * section that is not on screen, whose style the browser has not worked out, reading one costs that too.
             */
            function withBoxes(nodes: readonly Text[]) : Match[] {
                const flexible = new Map<Element, boolean>();
                return nodes.map(node => {
                    const parent = node.parentElement;
                    if (!parent) return { node, boxed: false };
                    let boxed = flexible.get(parent);
                    if (boxed === undefined) {
                        boxed = /(flex|grid)$/.test(getComputedStyle(parent).display);
                        flexible.set(parent, boxed);
                    }
                    return { node, boxed };
                });
            }

            /** Wraps every occurrence of the query in a text in a highlight mark. Only writes. */
            function highlight({ node, boxed }: Match, query: string) : void {
                const text = node.data;
                const lower = text.toLowerCase();
                const frag = document.createDocumentFragment();
                let last = 0;
                for (let at = lower.indexOf(query); at !== -1; at = lower.indexOf(query, last)) {
                    if (at > last) frag.append(text.substring(last, at));
                    const mark = document.createElement('mark');
                    mark.className = 'je-search-match';
                    mark.textContent = text.substring(at, at + query.length);
                    frag.append(mark);
                    last = at + query.length;
                }
                if (last < text.length) frag.append(text.substring(last));
                if (boxed && frag.childNodes.length > 1) {
                    const box = document.createElement('span');
                    box.className = 'je-search-wrap';
                    box.append(frag);
                    node.replaceWith(box);
                } else {
                    node.replaceWith(frag);
                }
            }

            /** Marks what was found in these sections. */
            function markTexts(sections: readonly Element[]) : void {
                const matches = withBoxes(sections.flatMap(section => unmarked.get(section) ?? []));
                sections.forEach(section => unmarked.delete(section));
                index.marking(() => matches.forEach(match => highlight(match, marked)));
            }

            /**
             * Navigates to a specific search match by index and scrolls it into view.
             * @param {number} index - Zero-based index of the match to navigate to
             */
            function goToMatch(index: number) : void {
                markTexts([...unmarked.keys()]);
                if (allMatches.length === 0) allMatches = Array.from(form.querySelectorAll<HTMLElement>('.je-search-match'));
                if (allMatches.length === 0) return;
                if (currentMatchIdx >= 0 && currentMatchIdx < allMatches.length) {
                    allMatches[currentMatchIdx]?.classList.remove('je-search-match-active');
                }
                if (index >= allMatches.length) index = 0;
                if (index < 0) index = allMatches.length - 1;
                currentMatchIdx = index;
                const match = allMatches[currentMatchIdx];
                match?.classList.add('je-search-match-active');
                match?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                searchCount.textContent = (currentMatchIdx + 1) + ' of ' + allMatches.length;
            }

            /**
             * Enters search mode: saves detail open/closed states, hides tab buttons, and adds tab labels.
             */
            function enterSearchMode() : void {
                if (isSearchMode) return;
                isSearchMode = true;
                form.classList.add('je-search-mode');
                form.querySelectorAll<HTMLDetailsElement>('details').forEach(d => {
                    savedDetailsStates.set(d, d.open);
                });
                if (tabButtonsContainer) tabButtonsContainer.style.display = 'none';
                m.tabs.tabContents.forEach(tc => {
                    const btn = asHtml(document.querySelector('.jellyfin-tab-button[data-tab="' + tc.id + '"]'));
                    // btn.textContent would include Material Icons font
                    // ligature names ("dashboard", "view_list", …) which
                    // render as glyphs but read as raw strings in
                    // textContent. That leaked into tab headers like
                    // "dashboardOverview" / "view_listPages". Clone the
                    // button, strip out the icon elements, then read.
                    let label = tc.id;
                    if (btn) {
                        label = plainLabel(btn) || tc.id;
                    }
                    const labelEl = document.createElement('div');
                    labelEl.className = 'je-search-tab-label';
                    labelEl.textContent = label;
                    tc.insertBefore(labelEl, tc.firstChild);
                });
            }

            /**
             * Exits search mode: restores tab visibility, detail states, and clears highlights.
             */
            function exitSearchMode() : void {
                isSearchMode = false;
                form.classList.remove('je-search-mode');
                form.querySelectorAll<HTMLElement>('.je-tab-name-match').forEach(tc => tc.classList.remove('je-tab-name-match'));
                clearHighlights();
                // tabContents, not the form: the Media Tags tab sits after the form and gets a label and inline display too.
                m.tabs.tabContents.forEach(tc => tc.querySelectorAll<HTMLElement>(':scope > .je-search-tab-label').forEach(el => el.remove()));
                if (tabButtonsContainer) tabButtonsContainer.style.display = '';
                // Clear inline display from every tab content. performSearch sets
                // `style.display = 'block'|'none'` per tab; without this reset the
                // inline value wins over `.jellyfin-tab-content.active { display: grid }`,
                // collapsing matched tabs to single-column or hiding tabs that had no
                // match the next time the user clicks them. The .active class alone
                // owns visibility outside of search mode.
                m.tabs.tabContents.forEach(tc => { tc.style.display = ''; });
                form.querySelectorAll<HTMLElement>('.je-search-hidden').forEach(el => el.classList.remove('je-search-hidden'));
                form.querySelectorAll<HTMLDetailsElement>('details').forEach(d => {
                    const open = savedDetailsStates.get(d);
                if (open !== undefined) d.open = open;
                });
                savedDetailsStates.clear();
                let savedTab = 'overview';
                try {
                    savedTab = sessionStorage.getItem('jellyfinEnhancedActiveTab') || 'overview';
                    savedTab = m.links.LEGACY_TAB_MAP[savedTab] ?? savedTab;
                    if (!asHtml(document.getElementById(savedTab))) savedTab = 'overview';
                } catch (e) {
                    // Ignore if sessionStorage is not available
                }
                m.tabs.activateTab(savedTab);
                searchCount.style.display = 'none';
                searchClear.style.display = 'none';
                const mtBox = asHtml(document.getElementById('jeMtSearchResults'));
                if (mtBox) mtBox.hidden = true;
            }

            /**
             * Filters visible sections by query, highlights matches, and updates the match counter.
             * @param {string} query - The search term entered by the user
             * @returns Whether it searched: not without a word, or for one or two letters.
             */
            function performSearch(query: string) : boolean {
                query = query.toLowerCase().trim();

                if (!query) {
                    if (isSearchMode) exitSearchMode();
                    // One or two letters show both without a search.
                    searchCount.style.display = 'none';
                    searchClear.style.display = 'none';
                    return false;
                }

                // Short queries match thousands of text nodes across the
                // whole settings page, each a DOM mutation: "a" costs 3–6 s,
                // and two characters ("re") still froze typing, so the search
                // starts at 3 (upstream 1952fa31). If the user is mid-edit
                // (backspaced a longer query below that), exit search mode
                // and clear stale highlights, then surface a hint via the
                // counter so the search UI doesn't look broken.
                if (query.length < 3) {
                    if (isSearchMode) exitSearchMode();
                    searchCount.textContent = 'Type 3+ characters to search';
                    searchCount.style.display = 'block';
                    searchClear.style.display = 'block';
                    return false;
                }

                if (!isSearchMode) enterSearchMode();

                clearHighlights();
                // Everything is looked up first and written after, so the page is styled and laid out once.
                const sections = Array.from(m.tabs.tabContents).flatMap(tabContent => Array.from(tabContent.querySelectorAll<HTMLElement>(':scope > fieldset'), fieldset => {
                    const { all, boxes } = index.words(fieldset);
                    const found = all.includes(query);
                    return { tabContent, fieldset, found, details: found ? boxes.map(box => ({ detail: box.detail, found: box.all.includes(query) })) : [] };
                }));
                const found = sections.filter(section => section.found);
                const sectionCount = found.length;
                marked = query;
                found.forEach(({ fieldset }) => {
                    const texts = matchesIn(fieldset, query);
                    if (texts.length) unmarked.set(fieldset, texts);
                    texts.forEach(text => { matchCount += text.data.toLowerCase().split(query).length - 1; });
                });

                sections.forEach(({ fieldset, found: shown, details }) => {
                    fieldset.classList.toggle('je-search-hidden', !shown);
                    details.forEach(({ detail, found: open }) => {
                        detail.classList.toggle('je-search-hidden', !open);
                        if (open) detail.open = true;
                    });
                });
                m.tabs.tabContents.forEach(tabContent => {
                    const tabHasMatch = found.some(section => section.tabContent === tabContent);
                    tabContent.style.display = tabHasMatch ? 'block' : 'none';

                    // Rank tab-contents whose tab button's label itself
                    // contains the query above tabs that matched only by
                    // buried content. Searching "elsewhere" now surfaces
                    // the Elsewhere tab first even though other tabs
                    // (Overview service-status, Seerr) reference it too.
                    // The CSS .je-tab-name-match rule (flex order: -1)
                    // does the actual reordering in the form container.
                    const btn = asHtml(document.querySelector('.jellyfin-tab-button[data-tab="' + tabContent.id + '"]'));
                    const tabLabel = (btn ? plainLabel(btn) : tabContent.id).toLowerCase();
                    tabContent.classList.toggle('je-tab-name-match', tabHasMatch && tabLabel.includes(query));
                });

                // Only what the administrator comes to is marked: a word can be in hundreds of texts on all the tabs.
                if (onScreen) unmarked.forEach((_texts, section) => { onScreen.observe(section); });
                else markTexts([...unmarked.keys()]);

                if (matchCount > 0) {
                    searchCount.textContent = '0 of ' + matchCount;
                } else {
                    searchCount.textContent = sectionCount > 0
                        ? sectionCount + ' section' + (sectionCount !== 1 ? 's' : '') + ' found'
                        : 'No results';
                }
                searchCount.style.display = 'block';
                searchClear.style.display = 'block';
                searchMediaTags(query);
                return true;
            }

            /** A line of the list under the form: a press ends the search and opens the Media Tags tab, at the setting when it names one. */
            function mediaTagsLine(label: string, below: string, setting?: { tab: string; group: string | null; id: string }) : HTMLButtonElement {
                const line = document.createElement('button');
                line.type = 'button';
                line.className = 'je-mt-search-hit';
                const title = document.createElement('strong');
                title.textContent = label;
                const sub = document.createElement('span');
                sub.textContent = below;
                line.append(title, sub);
                line.addEventListener('click', function () {
                    clearTimeout(searchDebounce);
                    searchInput.value = '';
                    performSearch('');
                    void m.mediaTagsTab.jeOpenMediaTags(setting?.tab, setting?.group, false).then(function () {
                        if (setting) lifecycle.timeout(function () {
                            // Found by its data, not by a selector built from the id.
                            const row = Array.from(document.querySelectorAll<HTMLElement>('#media-tags [data-field-row]')).find(r => r.dataset.fieldRow === setting.id);
                            if (!row) return;
                            row.scrollIntoView({ block: 'center' });
                            const ctl = row.querySelector<HTMLElement>('input, select, textarea');
                            if (ctl) ctl.focus({ preventScroll: true });
                        }, 150);
                    });
                });
                return line;
            }

            /**
             * The Media Tags tab is drawn on demand outside this form, so the loop above never sees it: search its
             * sections' declared titles, labels and descriptions instead, and list the matches under the form.
             * @param {string} query - Lowercase search term.
             */
            function searchMediaTags(query: string) : void {
                const box = asHtml(document.getElementById('jeMtSearchResults'));
                if (!box) return;
                // Nothing in the form: what the count says depends on this search, which may have to wait for the tab's files.
                const onlyHere = searchCount.textContent === 'No results';
                const count = (text: string): void => { if (onlyHere) searchCount.textContent = text; };
                count('Searching\u2026');
                box.hidden = true; // What it lists is of the search before.
                void m.mediaTagsTab.jeDeclareMediaTags().then(function (declared) {
                    // A newer query replaced this one, or the view is gone.
                    if (lifecycle.disposed || searchInput.value.toLowerCase().trim() !== query) return;
                    const at = mediaTagsSurface()?.adminTags;
                    const sections = at?.sections;
                    if (!declared || !at || !sections) {
                        // Their files did not arrive, or are of another version. The tab says which, and has the way on.
                        box.replaceChildren(mediaTagsLine('The Media Tags settings were not searched', 'Their files did not load. Open Media Tags to see why.'));
                        box.hidden = false;
                        count('Not all searched');
                        return;
                    }
                    const t = function (text: string | undefined, params?: Readonly<Record<string, unknown>>) : string {
                        try { return String(at.fmt ? at.fmt(text ?? '', params) : text ?? ''); } catch (e) { return String(text ?? ''); }
                    };
                    const tabName = new Map(m.mediaTagsTab.JE_MT_SECTIONS);
                    const hits: Array<{ tab: string; group: string | null; where: string; label: string; id: string }> = [];
                    sections.forEach(function (sec) {
                        const secTitle = t(sec.title);
                        const where = (tabName.get(sec.tab) ?? sec.tab) + (secTitle ? ' \u203a ' + secTitle : '');
                        const sectionHit = (secTitle + ' ' + t(sec.hint)).toLowerCase().includes(query);
                        (sec.fields ?? []).forEach(function (f) {
                            if (!f.label) return;
                            const label = t(f.label);
                            const desc = f.desc ? t(f.desc, f.descParams) : '';
                            if (sectionHit || (label + ' ' + desc + ' ' + f.id).toLowerCase().includes(query)) {
                                hits.push({ tab: sec.tab, group: sec.group?.id ?? null, where: where, label: label, id: f.id });
                            }
                        });
                    });
                    box.textContent = '';
                    if (!hits.length) { box.hidden = true; count('No results'); return; }
                    const head = document.createElement('div');
                    head.className = 'je-search-tab-label';
                    head.textContent = 'Media Tags';
                    box.appendChild(head);
                    hits.slice(0, 40).forEach(function (h) {
                        box.appendChild(mediaTagsLine(h.label, h.where, h));
                    });
                    box.hidden = false;
                    count(hits.length + ' in Media Tags');
                });
            }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
            searchInput.addEventListener('focus', () => index.readAhead(Array.from(m.tabs.tabContents).flatMap(tab => Array.from(tab.querySelectorAll(':scope > fieldset')))));

            searchInput.addEventListener('input', () => {
                clearTimeout(searchDebounce);
                searchDebounce = setTimeout(() => {
                    const began = performance.now();
                    if (!performSearch(searchInput.value)) return;
                    lifecycle.frame(() => lifecycle.timeout(() => { busyMs = Math.min(LONGEST_WAIT_MS, Math.max(SHORTEST_WAIT_MS, performance.now() - began)); }, 0));
                }, busyMs);
            });

            searchInput.addEventListener('keydown', (e) => {
                if (e.keyCode === 229) return; // an input method has the key: it ends the word being written
                if (e.key === 'Escape') {
                    clearTimeout(searchDebounce);  // kill the debounce so a stale non-empty query can't re-enter search mode after we exit
                    searchInput.value = '';
                    performSearch('');
                    searchInput.blur();
                } else if (e.key === 'Enter') {
                    e.preventDefault();
                    if (matchCount > 0) {
                        goToMatch(currentMatchIdx + (e.shiftKey ? -1 : 1));
                    }
                }
            });

            searchClear.addEventListener('click', () => {
                clearTimeout(searchDebounce);  // kill the debounce — see Escape handler
                searchInput.value = '';
                performSearch('');
                searchInput.focus();
            });
    }

    return {
        wire,

    };
}
