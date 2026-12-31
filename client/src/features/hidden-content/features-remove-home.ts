import { installOnce, enqueueWrite, withTimeout } from './host';
import { lease } from './host';
import { readSaved } from '../shared/saved-answer';
import { isHomeSurface, errorMessage, REMOVED_FROM, removalKey, type HomeSurface, type SurfaceConfig, type Told } from './home-model';
import { refusalBody, saysDamaged } from '../shared/damaged-list';
import { decodeItem, normalizeId, record } from './model';
import { answerFirst } from '../../core/answer-first';
import { pressOnce } from '../../core/ui/held-key';
import { fitMenu, noteMenu } from '../shared/item-menu';
import { hiddenContentContext, homeRemovalFacade, host, registry, type HiddenHost } from './host';
import { hideCard, putStyle } from './hide-card';
/**
 * @file Remove from Continue Watching / Next Up: surface detection, the server
 * POST + optimistic hide, and the per-item action-sheet Remove button.
 * Split from features.js (code motion; bodies verbatim).
 */
(function(JE: HiddenHost) {
    if(!installOnce(JE,'features-remove-home'))return;
    'use strict';
    const internal = registry(JE, 'features');
    const featureCtx = hiddenContentContext(JE);

    /**
     * Shows a message in Jellyfin's own box. A screen reader is told by JE: that box has nothing for it.
     * @param {string} message The message to display.
     * @param {string} [type='info'] The type of notification ('info', 'error', 'success').
     */
    const showNotification = (message: string, type = 'info') => {
        try {
            JE.toast?.(JE.escapeHtml(message), 3000, { failed: type === 'error', unseen: true });
            host.Dashboard?.alert(message);
        } catch (e) {
            console.error("🪼 Jellyfin Enhanced: Failed to show notification", e);
        }
    };

    // The two home-screen surfaces the Remove feature can act on. Each maps to a server
    // hide endpoint, the action-sheet label, and the HideScope persisted in hidden-content.json.
    const REMOVE_SURFACES: Record<HomeSurface, SurfaceConfig> = {
        continuewatching: { path: 'continue-watching', labelKey: 'remove_from_continue_watching', nameKey: 'remove_surface_continue_watching', successKey: 'remove_continue_watching_success' },
        nextup: { path: 'next-up', labelKey: 'remove_from_next_up', nameKey: 'remove_surface_next_up', successKey: 'remove_next_up_success' }
    };

    /**
     * Builds a menu item that matches the native action-sheet items in the given sheet. It
     * copies a sibling item's class list (so font size, borders and focus scaling match the
     * current sheet and device — Jellyfin adds `actionsheet-xlargeFont` on mobile, etc.) and
     * uses Jellyfin's own item structure: a class-based Material icon on an empty span plus
     * `listItemBody`/`actionSheetItemText`. It is parsed via innerHTML so the `is="emby-button"`
     * custom element upgrades (ripple) exactly like a native item.
     * @param {HTMLElement} scroller The `.actionSheetScroller` the item will live in.
     * @param {{dataId: string, icon: string, text: string}} opts
     * @returns {HTMLElement}
     */
    function buildNativeActionSheetItem(scroller: HTMLElement, opts: {dataId:string;icon:string;text:string}) {
        const ref = scroller.querySelector('.actionSheetMenuItem');
        // Mirror a real item's classes (minus any transient selection state) so sizing is identical.
        const itemClass = (ref ? (ref.getAttribute('class') || '') : 'listItem listItem-button actionSheetMenuItem')
            .replace(/\bselected\b/g, '').replace(/\s+/g, ' ').trim();
        const tmp = document.createElement('div');
        tmp.innerHTML =
            `<button is="emby-button" type="button" class="${itemClass}" data-id="${opts.dataId}">`
            + `<span class="actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons ${opts.icon}" aria-hidden="true"></span>`
            + `<div class="listItemBody actionsheetListItemBody"><div class="listItemBodyText actionSheetItemText"></div></div>`
            + `</button>`;
        const button = tmp.firstElementChild;
        if (!(button instanceof HTMLButtonElement)) throw new Error('Invalid action sheet button');
        // textContent (never innerHTML) for the label — matches native escapeHtml and is injection-safe.
        button.querySelector<HTMLElement>('.actionSheetItemText')!.textContent = opts.text;
        return button;
    }

    /**
     * Keeps the Remove item one line and on-screen. Our "Remove from …" label is wider than the
     * sheet's native items, but Jellyfin sized + positioned the sheet (a `position:fixed` dialog
     * with an inline `left`) for its content BEFORE we added our item, so the now-wider sheet can
     * spill past the right edge. We re-run Jellyfin's own overflow correction: if the sheet still
     * fits the viewport, nudge it left so the whole one-line label shows; only if the label is
     * wider than the entire screen do we wrap it. Reads offsetWidth / inline left (both unaffected
     * by the open animation's transform). Call AFTER inserting the item.
     * @param {HTMLElement} button The already-inserted item.
     * @param {HTMLElement} scroller The action-sheet scroller.
     */
    function fitRemoveItemToMenu(button: HTMLElement, scroller: HTMLElement) {
        try {
            const dlg = scroller.closest<HTMLElement>('.dialog, .actionSheet');
            const viewportW = document.documentElement.clientWidth || window.innerWidth || 0;
            if (!dlg || !viewportW) return;

            const left = parseFloat(dlg.style.left);
            // Only positioned (corner-anchored) sheets have an inline left; centered / full-width
            // sheets need no help — a long label just wraps within their width.
            if (!Number.isFinite(left)) return;

            const width = dlg.offsetWidth;
            if (width <= viewportW - 20) {
                // Fits on screen at one line — shift it left if it currently spills past the edge.
                if (left + width > viewportW - 10) {
                    dlg.style.left = Math.max(10, viewportW - width - 10) + 'px';
                }
            } else {
                // Too wide for the screen even pinned to the edge → wrap the label to fit.
                dlg.style.left = '10px';
                button.style.maxWidth = (viewportW - 24) + 'px';
                const text = button.querySelector<HTMLElement>('.actionSheetItemText');
                if (text) text.style.whiteSpace = 'normal';
            }
        } catch (e) { /* leave native sizing */ }
    }

    // How long a captured menu context stays valid. The action-sheet observer fires within
    // ~150ms of a menu opening; this bounds how stale a context can be before we ignore it.
    const REMOVE_CONTEXT_TTL_MS = 5000;
    /** Rows of an item's own menu; none is in the menu of several chosen items. */
    const ITEM_MENU_ROW = '[data-id="playallfromhere"], [data-id="resume"], [data-id="play"], [data-id="multiSelect"]';
    // (The rows of hidden cards: hide-card.ts.)
    putStyle('je-home-hidden-style','.je-hidden{display:none!important}');

    // Section-level surface verdict, cached per section element so a full-page card scan does
    // not re-query the same row's title/link once per card. Keyed weakly, so a re-rendered
    // section is re-evaluated rather than keeping a stale entry alive. Replaced wholesale when the
    // home-section configuration arrives, since verdicts reached without it may have been guesses.
    let sectionSurfaceCache = new WeakMap<Element,HomeSurface|"both"|null>();

    // Home Screen Sections stamps its section id onto the row element as a class, which is a
    // locale-independent identifier for the rows JE cares about. 'both' means the row renders
    // resume items and next-up items together, so only the card itself can say which it is.
    const HSS_ROW_CLASS_SURFACE: Record<string, HomeSurface | "both"> = {
        continuewatching: 'continuewatching',
        nextup: 'nextup',
        continuewatchingnextup: 'both',
    };

    // jellyfin-web builds the home screen by reading the user's own `homesection{N}` preferences and
    // rendering one `sectionN` slot per entry, so that config states outright what each row is. Mirrors
    // homesections.js: the same defaults, the same 'folders' alias, and the same TV-layout behaviour of
    // prepending a library row (which shifts every index) when none is configured.
    const HOME_SECTION_DEFAULTS = Object.freeze([
        'smalllibrarytiles', 'resume', 'resumeaudio', 'resumebook',
        'livetv', 'nextup', 'latestmedia', 'none',
    ]);
    const HOME_SECTION_SLOTS = 10;
    // Video, audio and book resume rows are all "continue" rows and all carry playback positions.
    const RESUME_SECTION_TYPES = new Set(['resume', 'resumeaudio', 'resumebook']);

    /** CustomPrefs of the current user's `usersettings` display preferences, or null until fetched. */
    let homeSectionPrefs: Record<string, unknown> | null = null;
    /** User the snapshot belongs to, so a user switch cannot be answered from the previous user's config. */
    let homeSectionPrefsUserId: string | null = null;
    let homeSectionPrefsInFlight = false;
    /** Per-container memo of the resolved slot list, rebuilt whenever the snapshot changes. */
    let configuredSectionsCache = new WeakMap<Element,readonly string[]>();

    /**
     * Fetches the current user's home-section configuration once, in the background.
     *
     * Deliberately fire-and-forget: until it lands, classifyRow falls through to the markup signals,
     * which are correct on their own — this only replaces inference with the actual configuration.
     * A failed fetch is not retried; the fallbacks stay in charge.
     */
    function primeHomeSectionPrefs() {
        const token=lease(JE), api=token.api;
        let userId = null;
        try { userId = api.getCurrentUserId() || null; } catch (e) { return; }
        if (!userId) return;
        if (homeSectionPrefsUserId === userId && (homeSectionPrefs || homeSectionPrefsInFlight)) return;

        homeSectionPrefsUserId = userId;
        homeSectionPrefs = null;
        homeSectionPrefsInFlight = true;
        configuredSectionsCache = new WeakMap();

        Promise.resolve()
            .then(() => {if(!token.current())throw new Error('Stale home preference request');return api.getDisplayPreferences('usersettings', userId, 'emby');})
            .then((prefs) => {
                if (!token.current() || homeSectionPrefsUserId !== userId) return;
                homeSectionPrefs = record(record(prefs).CustomPrefs);
                // Verdicts cached from the fallback path were reached without this config — drop them
                // so every row is re-read against it.
                configuredSectionsCache = new WeakMap();
                sectionSurfaceCache = new WeakMap();
            })
            .catch((e) => {
                console.warn('🪼 Jellyfin Enhanced: home-section preferences unavailable, falling back to row markup', e);
            })
            .then(() => {
                if (token.current() && homeSectionPrefsUserId === userId) homeSectionPrefsInFlight = false;
            });
    }

    /** The `N` of a `sectionN` class, or null when the element carries none. */
    function sectionSlotIndex(section: Element) {
        for (const cls of section.classList) {
            const match = /^section(\d+)$/.exec(cls);
            if (match) return Number.parseInt(match[1] || "", 10);
        }
        return null;
    }

    /** Resolves the container's slot list from the user's config, memoised per container element. */
    function configuredSectionTypes(container: Element) {
        if (!homeSectionPrefs) return null;
        const cached = configuredSectionsCache.get(container);
        if (cached) return cached;

        const types = [];
        for (let i = 0; i < HOME_SECTION_SLOTS; i++) {
            let type = homeSectionPrefs[`homesection${i}`] || HOME_SECTION_DEFAULTS[i] || '';
            if (type === 'folders') type = HOME_SECTION_DEFAULTS[0] || '';
            types.push(String(type).toLowerCase());
        }
        // An 11th slot only exists on the TV layout, where a library row was prepended.
        if (container.querySelector(':scope > .section10')
            && !types.includes('smalllibrarytiles') && !types.includes('librarybuttons')) {
            types.unshift('smalllibrarytiles');
        }

        const frozen = Object.freeze(types);
        configuredSectionsCache.set(container, frozen);
        return frozen;
    }

    /**
     * Identifies a native home row from the user's home-section configuration.
     * @param {Element} section The row element.
     * @returns {'continuewatching'|'nextup'|'other'|null} 'other' means the config positively says this
     *   slot is something else; null means the config cannot answer and the caller should fall back.
     */
    function nativeRowKindFromPreferences(section: Element) {
        const container = section.closest('.homeSectionsContainer');
        if (!container) return null;
        const index = sectionSlotIndex(section);
        if (index === null) return null;

        primeHomeSectionPrefs();
        const types = configuredSectionTypes(container);
        const type = types ? types[index] : null;
        if (!type || type === 'none') return null;

        if (RESUME_SECTION_TYPES.has(type)) return 'continuewatching';
        if (type === 'nextup') return 'nextup';
        return 'other';
    }

    /**
     * Classifies a home row as Continue Watching, Next Up, both, or neither — using the row's
     * own markup rather than its (translated) heading wherever possible.
     * @param {Element} section A `.section` / `.verticalSection` / `.homeSection` element.
     * @returns {'continuewatching'|'nextup'|'both'|null}
     */
    function classifyRow(section: Element) {
        for (const cls of section.classList) {
            const hit = HSS_ROW_CLASS_SURFACE[cls.toLowerCase()];
            if (hit) return hit;
        }

        // A Home Screen Sections row is fully described by the class checked above, and it is
        // the ONLY thing that describes it: HSS stamps jellyfin-web's playback-monitor marker
        // onto every row it renders, including Recently Added, so the native test below would
        // read those as resume rows. Its rows are identifiable by the page index it tags them
        // with, so stop here rather than fall through to a marker it overloads.
        if (section.hasAttribute('data-page')) return null;

        // What the user actually configured this slot to be. Exact when available, and authoritative
        // in both directions: 'other' ends the search rather than letting a weaker signal override it.
        const configured = nativeRowKindFromPreferences(section);
        if (configured === 'continuewatching' || configured === 'nextup') return configured;
        if (configured === 'other') return null;

        // Native Next Up: its heading links to the Next Up list. Absent on the TV layout,
        // which renders a bare <h2> — that case is caught by the data-monitor test below.
        if (section.querySelector('a[href*="type=nextup"]')) return 'nextup';

        // Resume and Next Up are the only home rows jellyfin-web asks to re-render on playback
        // events, so a monitored row is one of the two. Both carry the same marker, so the
        // caller's per-card playback position decides which.
        const monitored = section.querySelector('.itemsContainer[data-monitor]');
        if (monitored && /playback/i.test(monitored.getAttribute('data-monitor') || '')) return 'both';

        // Last resort for themes/markup with none of the above: the (English) heading text.
        const title = (section.querySelector('.sectionTitle, h2, .headerText, .sectionTitle-sectionTitle')?.textContent || '')
            .toLowerCase().trim();
        if (title.includes('next up')) return 'nextup';
        if (title.includes('continue watching')) return 'continuewatching';
        return null;
    }

    /** The card an element is in or stands for, and whether somebody has begun to watch what it shows. */
    const cardOf = (el: Element): Element => el.closest('.card') ?? el;
    const isBegun = (el: Element): boolean => [cardOf(el), el].some(each => each.getAttribute('data-positionticks'));

    /**
     * Determines the home surface a card is being *displayed on*, or null when it is not in a
     * Continue Watching / Next Up row at all.
     *
     * Strict by design: a resume item also appears in rows like "Recently Added", and those
     * cards carry a playback position too, so treating the position alone as proof of surface
     * would let a Continue-Watching-scoped hide blank the item everywhere it shows up. The row
     * decides the kind; the card's playback position only disambiguates a combined row (Home
     * Screen Sections renders one "Continue Watching / Next Up" section holding both).
     * @param {Element} el A `.card` element, or any element inside/representing one.
     * @returns {'continuewatching'|'nextup'|null}
     */
    JE.detectCardRowSurface = function(el: Element) {
        if (!el) return null;
        const section = cardOf(el).closest('.section, .verticalSection, .homeSection');
        if (!section) return null;

        // Only the row-level verdict is cached — the per-card test below always runs, so a
        // resume card in a combined row is never served a stale "nextup".
        let kind;
        if (sectionSurfaceCache.has(section)) {
            kind = sectionSurfaceCache.get(section);
        } else {
            kind = classifyRow(section);
            sectionSurfaceCache.set(section, kind);
        }
        if (!kind) return null;
        if (kind !== 'both') return kind;
        return isBegun(el) ? 'continuewatching' : 'nextup';
    };

    /**
     * Which surface a Remove action on this card should be scoped to.
     *
     * Deliberately more generous than {@link JE.detectCardRowSurface}: when the row cannot be
     * identified (a custom theme, an unrecognised layout) a card that carries a playback
     * position is still a Continue Watching item, and offering Remove there is useful — the
     * worst case is writing a scope for a surface the user was not looking at, which hides
     * nothing extra. Filtering cannot afford the same guess, which is why it is a separate call.
     * @param {Element} el A `.card` element, or any element inside/representing one.
     * @returns {'continuewatching'|'nextup'|null}
     */
    JE.detectCardSurface = function(el: Element | null) {
        if (!el) return null;
        return JE.detectCardRowSurface(el) ?? (isBegun(el) ? 'continuewatching' : null);
    };

    /**
     * Takes the just-removed card off the page. Prefers the exact card the user acted on (so the same item shown in
     * another row is never blanked); if that element is gone, the cards whose detected surface matches the one removed from.
     * @param {string} itemId Jellyfin item ID.
     * @param {string} surface 'continuewatching' | 'nextup'.
     * @param {Element} [card] The specific card element the action was triggered from.
     * @returns What brings it back.
     */
    function hideRemovedCard(itemId: string, surface: string, card?: HTMLElement | null): () => void {
        const cards = card?.isConnected ? [card] : [...document.querySelectorAll<HTMLElement>('.card[data-id]')]
            .filter(each => normalizeId(each.dataset.id) === normalizeId(itemId) && JE.detectCardSurface(each) === surface);
        for (const each of cards) {
            hideCard(each);
            each.setAttribute('data-je-hidden-direct','1');
            each.setAttribute(REMOVED_FROM, surface);
        }
        return () => {
            for (const each of cards) {
                each.classList.remove('je-hidden');
                each.removeAttribute('data-je-hidden-direct');
                each.removeAttribute(REMOVED_FROM);
            }
            // The row may have been drawn anew meanwhile, and something else may hide the title. (With the list or all of
            // Hidden Content switched off a look at the cards shows them all, also the others taken off.)
            if (JE.hiddenContent && JE.hiddenContent.getSettings?.().enabled !== false) featureCtx.own.hiddenContent?.refreshNativeCardVisibility?.();
        };
    }

    /** Not sent: the item was hidden or unhidden another way meanwhile. That is what the page shows then. */
    const NOT_SENT = new Error('Removal no longer wanted');

    /**
     * Tells the server, after what is not saved yet, so that a later save cannot write over the new entry. Resolves with
     * whether the item was unhidden or hidden another way meanwhile: then the list decides again.
     */
    async function sendRemoval(itemId: string, surface: string, path: string): Promise<boolean> {
        const token=lease(JE), intent=featureCtx.own.hiddenContent?.captureItemIntent?.(itemId);
        await JE.hiddenContent?.flushPendingSave?.();
        if(!token.current())throw NOT_SENT;
        const tell=async(api: Parameters<Parameters<typeof enqueueWrite>[1]>[0])=>{
            if(intent?.current()===false)throw NOT_SENT;
            const answer=await withTimeout(readSaved(await withTimeout(api.ajax({
                type: 'POST',
                url: api.getUrl(`/JellyfinEnhanced/${path}/hide/${itemId}`),
                data: '{}',
                contentType: 'application/json',
                headers: { 'Content-Type': 'application/json' }
            }))));
            const response=record(answer.body);
            if(response.success!==true) throw new Error('Invalid scoped hide response');
            if(!token.current())return false; // Sent write succeeded for its original account.
            const newerLocalIntent=intent?.current()===false;
            // Local-cache mirror only — server already wrote the canonical entry; a refetch would risk a clobber.
            try {
                // A newer local intent keeps this session's list as it is; the entry is still recorded as stored.
                // Its entry names the item: without it the list would show "Unknown" until it is read again.
                const { entry }=response;
                JE.hiddenContent?.markScopedHidden?.(itemId, surface, newerLocalIntent, entry==null?undefined:decodeItem(entry));
                const written=JE.hiddenContent && featureCtx.own.hiddenContent?.storedList?.();
                if(written)JE.live?.saved({ document:'hiddenContent', written, stamp:answer.stamp, onlyHides:true });
            } catch (e) {
                console.warn('🪼 Jellyfin Enhanced: markScopedHidden mirror failed', e);
            }
            return newerLocalIntent;
        };
        // A refusal does not reach what waits behind this in the queue: the next removal is asked for all the same.
        const write=enqueueWrite(JE,async(api): Promise<{ changed: boolean } | { error: unknown }>=>{
            try { return { changed: await tell(api) }; } catch (error) { return { error }; }
        });
        const outcome=await (JE.live?.wrote(write) ?? write);
        if('error' in outcome)throw outcome.error;
        const { changed }=outcome;
        // A user's first removal turns filtering on when it, or that of the row, was off by default: only the stored list says so.
        if(token.current() && featureCtx.own.hiddenContent?.shouldFilterSurface?.(surface)===false) void JE.hiddenContent?.refresh();
        return changed;
    }

    /** The question of somebody whose removal was refused, while it is open. */
    let offer: Promise<boolean | undefined> | null = null;
    /**
     * Whether a removal was refused because the stored list is damaged and the person has it started anew now. They are asked
     * where they stand, once for all that are refused together. The code for it is loaded then: with Hidden Content off
     * it is not on the page.
     */
    async function startedAnew(error: unknown, told: Told): Promise<boolean> {
        if (!saysDamaged(await refusalBody(error))) return false;
        const token = lease(JE);
        const ask = async (): Promise<boolean | undefined> => {
            await JE.loader?.ensure(['hidden-content']);
            return token.current() ? featureCtx.own.hiddenContent?.offerAnew?.(JE.t('removed_list_damaged')) : undefined;
        };
        const anew = await (told.anew ??= offer ??= ask().catch(() => undefined).finally(() => { offer = null; }));
        // The question has said why.
        if (anew === false) told.failure = true;
        return !!anew && token.current();
    }

    /** The removals under way: whoever asks for one again waits for it. */
    const removals = new Map<string, Promise<boolean>>();

    /**
     * Non-destructive removal from a home surface (Continue Watching / Next Up): the card goes in the press, the server
     * is told behind it, and the card comes back when it refuses. Playback position is always preserved.
     * @param {string} itemId Jellyfin item ID.
     * @param {string} surface 'continuewatching' | 'nextup'.
     * @param {Element} [card] The specific card element the action was triggered from.
     * @returns {Promise<boolean>} Whether the server has it.
     */
    function removeFromHomeSurface(itemId: string, surface: string, card?: HTMLElement | null, told: Told = { failure: false }): Promise<boolean> {
        const config = isHomeSurface(surface) ? REMOVE_SURFACES[surface] : undefined;
        if (!lease(JE).api.getCurrentUserId() || !itemId || !config) {
            showNotification(JE.t('remove_continue_watching_error'), "error");
            return Promise.resolve(false);
        }
        const key = removalKey(surface, itemId), running = removals.get(key);
        if (running) return running;
        const removal = new Promise<boolean>(resolve => {
            answerFirst(JE).press({
                key,
                state: true,
                own: true,
                show: () => hideRemovedCard(itemId, surface, card),
                send() {
                    const send = () => sendRemoval(itemId, surface, config.path);
                    const sent = send().catch(async (error: unknown) => {
                        if (!await startedAnew(error, told)) throw error;
                        return send();
                    });
                    sent.then(() => { resolve(true); }, () => { resolve(false); });
                    return sent;
                },
                done(changed) { if (changed) featureCtx.own.hiddenContent?.refreshNativeCardVisibility?.(); },
                failed(error) {
                    if (error === NOT_SENT) return '';
                    if (told.failure) return null;
                    told.failure = true;
                    return JE.t('remove_continue_watching_error_api', { error: errorMessage(error, JE.t('unknown_error')) });
                }
            });
        });
        removals.set(key, removal);
        const ended = () => { if (removals.get(key) === removal) removals.delete(key); };
        void removal.then(ended);
        return removal;
    }

    /** The newest match on the screen, else the newest: Jellyfin leaves sheets that were closed in the page. */
    const newestShown = (selector: string): HTMLElement | null => {
        const all = [...document.querySelectorAll<HTMLElement>(selector)].reverse();
        return all.find(each => each.offsetParent !== null) ?? all[0] ?? null;
    };

    /**
     * Creates the surface-specific "Remove from …" button for the per-item action sheet,
     * rendered to match the sheet's native items. The bound item + surface are stamped onto
     * the element so a reused action sheet can tell whether an existing button still matches.
     * @param {HTMLElement} scroller The action-sheet scroller it will be inserted into.
     * @param {string} itemId The ID of the item.
     * @param {string} surface 'continuewatching' | 'nextup'.
     * @param {Element} [card] The source card element, for a precise optimistic hide.
     * @returns {HTMLElement} The created button element.
     */
    function createRemoveButton(scroller: HTMLElement, itemId: string, surface: HomeSurface, card?: HTMLElement) {
        const config = REMOVE_SURFACES[surface] || REMOVE_SURFACES.continuewatching;
        const button = buildNativeActionSheetItem(scroller, {
            dataId: 'remove-continue-watching',
            icon: 'visibility_off',
            text: JE.t(config.labelKey)
        });
        button.dataset.jeItemId = itemId;
        button.dataset.jeSurface = surface;

        // Let jellyfin-web's actionSheet.ts close the sheet rather than trying to handle it ourselves.
        const buttonToken=lease(JE,true);
        button.addEventListener('click', async () => {
            if(!buttonToken.current())return;
            pressOnce(); // On a TV the card beside the one that goes has the focus next.
            const success = await removeFromHomeSurface(itemId, surface, card);
            if (success && buttonToken.current()) {
                showNotification(JE.t(config.successKey), "success");
            }
        });

        return button;
    }

    /** The scroller of the action sheet that is actually on screen. */
    const getActiveActionSheetScroller = () => newestShown('.actionSheetScroller');

    /** The item menus that have come, each counted once. */
    const menusCame = new WeakSet<Element>();
    /**
     * Whether what has just come can only be the menu of `itemId`: Jellyfin waits up to 20 seconds for its server
     * before it opens one, and no menu says whose it is. With several that can have come it is not known which it was: the
     * newest press is struck off, and what is left can be any of them.
     */
    const isMenuOf = (itemId: string | undefined): boolean => {
        const now = Date.now();
        let presses = (JE.state.removePresses ?? []).filter(({ ts }) => now - ts < 30000), known = true;
        for (const menu of document.querySelectorAll('.actionSheetScroller')) {
            if (menusCame.has(menu) || !menu.querySelector(ITEM_MENU_ROW)) continue;
            menusCame.add(menu);
            const ready = presses.filter(({ ts }) => ts <= now);
            known &&= ready.length ? ready.every(press => press.itemId === itemId) : !presses.length;
            const done = ready.pop();
            if (!known) for (const press of ready) press.itemId = null;
            presses = presses.filter(press => press !== done && !press.read);
        }
        JE.state.removePresses = presses;
        return known;
    };

    /**
     * Adds the Remove button to the per-item action sheet for the item whose menu was just
     * opened. The action sheet content element is reused across opens, so a Remove button
     * from a previous item can linger; this reconciles the button against the freshly-captured
     * context (set on the menu mousedown / right-click) and removes any stale one.
     *
     * Two guards keep the button from leaking onto an unrelated sheet:
     *   • it only acts on a recent trigger (REMOVE_CONTEXT_TTL_MS), and
     *   • it only injects into a sheet that carries a media-item action (resume/play), so
     *     non-item sheets (sort menus, OSD audio/subtitle pickers, multi-select) are skipped.
     * The context is consumed once handled so a later sheet can't reuse it.
     */
    JE.addRemoveButton = () => {
        if (!JE.currentSettings.removeContinueWatchingEnabled) return;

        const scroller = getActiveActionSheetScroller();
        if (!scroller) return;

        noteMenu(scroller);
        const ctx = JE.state.removeContext;
        if (!isMenuOf(ctx?.itemId) && ctx) ctx.surface = null;
        const existing = scroller.querySelector<HTMLElement>('[data-id="remove-continue-watching"]');
        // Only a media-item action sheet exposes play/resume; anything else isn't an item menu.
        const insertionPoint = scroller.querySelector('[data-id="playallfromhere"]')
            || scroller.querySelector('[data-id="resume"]')
            || scroller.querySelector('[data-id="play"]');

        // Non-item sheet (sort/OSD/multi-select). It must never host the per-item Remove button,
        // so strip one that leaked in via a reused scroller — even with no fresh context — then bail.
        if (!insertionPoint) { if (existing) existing.remove(); return; }

        // Media-item sheet but no recent trigger: leave any existing button untouched (don't strip
        // a still-valid button while its sheet is open; a fresh trigger reconciles it).
        if (!ctx || !ctx.itemId || (Date.now() - (ctx.ts || 0)) > REMOVE_CONTEXT_TTL_MS) return;

        const wantSurface = isHomeSurface(ctx.surface) ? ctx.surface : null;
        if (existing) {
            // Keep an already-correct button (avoids flicker on repeated observer fires).
            if (wantSurface && existing.dataset.jeItemId === ctx.itemId && existing.dataset.jeSurface === wantSurface) {
                JE.state.removeContext = null;
                return;
            }
            existing.remove();
        }
        if (!wantSurface) { JE.state.removeContext = null; return; }

        const removeButton = createRemoveButton(scroller, ctx.itemId, wantSurface, ctx.card);
        insertionPoint.after(removeButton);
        fitRemoveItemToMenu(removeButton, scroller);
        fitMenu(scroller);
        // Consume the context: one menu-open yields one button; later observer fires (or an
        // unrelated sheet opened within the TTL) must not re-inject from this same context.
        JE.state.removeContext = null;
    };

    JE.session?.onUserChange('hidden-content-home',()=>{homeSectionPrefs=null;homeSectionPrefsUserId=null;homeSectionPrefsInFlight=false;configuredSectionsCache=new WeakMap();sectionSurfaceCache=new WeakMap();if(JE.state)JE.state.removeContext=null;document.querySelectorAll('[data-id="remove-continue-watching"],[data-id="je-multiselect-remove"]').forEach(el=>el.remove());});
    // Shared with the multi-select Remove menu (features-remove-multiselect.js).
    internal.showNotification = showNotification;
    internal.REMOVE_SURFACES = REMOVE_SURFACES;
    internal.buildNativeActionSheetItem = buildNativeActionSheetItem;
    // And for Media Tags' item-menu row (tags/tag-item-menu.js), through hidden-content's facade (step C4).
    JE.homeRemoval = homeRemovalFacade(JE);
    internal.fitRemoveItemToMenu = fitRemoveItemToMenu;
    internal.removeFromHomeSurface = removeFromHomeSurface;
    internal.getActiveActionSheetScroller = getActiveActionSheetScroller;

})(host.JellyfinEnhanced);
