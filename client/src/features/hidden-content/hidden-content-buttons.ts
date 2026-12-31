import { installOnce } from './host';
import { lease, withTimeout } from './host';
import { decodeLibraryItem, tmdbKinds, type HiddenItem, type LibraryItem } from './model';
import { host, registry, type HiddenHost } from './host';
import { answerFirst } from '../../core/answer-first';
import { hidingKey } from './home-model';
import { isUnseenTap } from '../shared/unseen-tap';
import { hideCard } from './hide-card';
/**
 * @file Hidden Content — hide/unhide toggle buttons injected on native
 * library cards, including the scoped (Next Up / Continue Watching) flow.
 * Split from hidden-content.js (code motion; bodies verbatim).
 */
(function (JE: HiddenHost) {
    if(!installOnce(JE,'hidden-content-buttons'))return;
    'use strict';
    const internal = registry(JE, 'hiddenContent');

    const { hiddenIdSet, getSettings, hideItem, unhideTitle, getCardSurface, getCardItemId, getCardShow, askForCardShow, onShowsLearnt, confirmAndHide } = internal;

    // ============================================================
    // Library hide buttons
    // ============================================================

    /**
     * What brings each card's button in line with the list, however that changed: its own press, Undo, another page's
     * Unhide. `ask`: the server is asked for a show that the page does not name.
     */
    const syncs = new WeakMap<Element, (ask: boolean) => void>();
    const syncAll = (ask: boolean) => { for (const btn of document.querySelectorAll('.je-hide-btn')) syncs.get(btn)?.(ask); };
    window.addEventListener('je-hidden-content-changed', () => { syncAll(true); });

    /**
     * Creates and attaches a hide/unhide toggle button to a single library card.
     * Captures per-card references in a closure for state management.
     * @param {HTMLElement} cardBox The `.cardBox` element to attach the button to.
     * @param {HTMLElement} card The parent `.card` element.
     * @param {string} itemId The Jellyfin item ID.
     */
    function createLibraryHideButton(cardBox: HTMLElement, card: HTMLElement, itemId: string, isPerson: boolean) {
        cardBox.style.position = 'relative';
        const btn = document.createElement('button');

        const hideLabel = JE.t('hidden_content_hide_button') !== 'hidden_content_hide_button' ? JE.t('hidden_content_hide_button') : 'Hide';
        const hiddenLabel = JE.t('hidden_content_already_hidden') !== 'hidden_content_already_hidden' ? JE.t('hidden_content_already_hidden') : 'Hidden';
        const unhideLabel = JE.t('hidden_content_unhide') !== 'hidden_content_unhide' ? JE.t('hidden_content_unhide') : 'Unhide';

        /**
         * Renders a material icon inside the button.
         * @param {string} iconName Material icon name.
         */
        function renderIcon(iconName: string) {
            btn.replaceChildren();
            const icon = document.createElement('span');
            icon.className = 'material-icons';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = iconName || 'visibility';
            btn.appendChild(icon);
        }

        /** A finger on a corner that shows no button yet opens the card, as anywhere else on it. */
        function openedInstead(event: MouseEvent): boolean {
            event.preventDefault();
            event.stopPropagation();
            const unseen = isUnseenTap(event, btn);
            if (unseen) card.querySelector<HTMLElement>('.cardImageContainer')?.click();
            return unseen;
        }

        /** Configures the button for "already hidden" state — click to unhide `hiddenId`, what the list has: this title or its show. */
        function setHiddenState(hiddenId: string) {
            btn.className = 'je-hide-btn je-already-hidden';
            btn.title = hiddenLabel;
            renderIcon('visibility_off');
            btn.onmouseenter = () => { btn.title = unhideLabel; };
            btn.onmouseleave = () => { btn.title = hiddenLabel; };
            btn.onclick = (e) => {
                if (openedInstead(e)) return;
                unhideTitle({ itemId: hiddenId });
            };
        }

        /** Configures the button for "visible" state — click to hide. */
        function setHideState() {
            btn.className = 'je-hide-btn';
            btn.title = hideLabel;
            renderIcon('visibility');
            btn.onmouseenter = null;
            btn.onmouseleave = null;
            btn.onclick = (e) => {
                if (openedInstead(e)) return;

                const surface = getCardSurface(card);
                handleCardHide(card, itemId, isPerson, surface === 'nextup' || surface === 'continuewatching' ? surface : null);
            };
        }

        /** What the button shows as hidden, null for nothing. */
        let hiddenAs: string | null | undefined;
        const sync = (ask: boolean) => {
            const show = getCardShow(card, itemId);
            if (show === undefined && ask) askForCardShow(card, itemId);
            // Hidden itself, else with its show: as on the title's own page.
            const now = [itemId, show].find(id => id && hiddenIdSet.has(id)) ?? null;
            if (now === hiddenAs) return;
            hiddenAs = now;
            if (now) setHiddenState(now);
            else setHideState();
        };
        sync(true);
        syncs.set(btn, sync);
        cardBox.appendChild(btn);
    }

    /** Reads an item for the hidden list. */
    async function readItem(itemId: string): Promise<LibraryItem> {
        const api=lease(JE).api, userId = api.getCurrentUserId();
        return decodeLibraryItem(await withTimeout(JE.helpers?.getItemCached ? JE.helpers.getItemCached(itemId, { userId }) : api.getItem(userId, itemId)));
    }

    /**
     * Handles the hide flow for a card. The card says whether it is an episode, so the question is there in the press, and
     * the card goes with the answer. What the list keeps of the title is read behind both: the calendar goes by the names on
     * the list, Discover by the numbers and the server by the types, so it waits for them.
     * @param {HTMLElement} card The card element to hide.
     * @param {string} itemId The Jellyfin item ID.
     * @param {boolean} isPerson Whether it is the card of a person.
     * @param {string|null} surface The row it is in ('nextup' or 'continuewatching'), where one can hide it from that row alone.
     */
    function handleCardHide(card: HTMLElement, itemId: string, isPerson: boolean, surface: string | null) {
        const cardName = card.querySelector('.cardText')?.textContent || '', cardType = card.dataset.type || (isPerson ? 'Person' : '');
        const ofShow = surface !== null && (cardType === 'Episode' || cardType === 'Season');
        const reading = readItem(itemId);
        void reading.catch(() => undefined);
        /** What the list keeps. Asked once more if it cannot be read. */
        const item = () => reading.catch(() => readItem(itemId));
        /** The title of the card. One that cannot be read is kept with what the card says: of an episode its show comes first. */
        const title = (): Promise<HiddenItem> => item().then((read): HiddenItem => ({
            itemId,
            type: read.Type || cardType,
            name: read.Name || cardName,
            seriesId: read.SeriesId || '',
            seriesName: read.SeriesName || '',
            seasonNumber: read.ParentIndexNumber ?? null,
            episodeNumber: read.IndexNumber ?? null,
            // (A number that could be a film's or a show's would hide both in Discover: a collection has one of its own.)
            tmdbId: tmdbKinds(read.Type).length > 1 ? '' : read.ProviderIds?.Tmdb || ''
        }), (err: unknown): HiddenItem => {
            console.warn('🪼 Jellyfin Enhanced: Failed to fetch item data for a hide', err);
            const names = ofShow ? { seriesName: cardName, name: card.querySelectorAll('.cardText')[1]?.textContent || '' } : { name: cardName };
            return { itemId, ...(cardType && { type: cardType }), ...names };
        });
        /** The show of the card's episode or season. One that stays unknown is not hidden: without its number it would stay in Discover. */
        const show = async (): Promise<HiddenItem> => {
            const { SeriesId, SeriesName } = await item();
            if (!SeriesId) throw new Error('No show is known of the item');
            const read = await readItem(SeriesId).catch(() => readItem(SeriesId));
            internal.rememberShow(itemId, SeriesId);
            return { itemId: SeriesId, name: SeriesName || read.Name || cardName, type: 'Series', tmdbId: read.ProviderIds?.Tmdb || '' };
        };
        /** The card goes now, and what `entry` brings onto the list once it is there; if that fails the card comes back with one sentence. */
        const hide = (choice: string, entry: () => Promise<HiddenItem>) => {
            const token=lease(JE);
            answerFirst(JE).press({
                // The filter keeps the card away meanwhile, also when the row is drawn anew.
                key: hidingKey(surface ?? 'library', itemId),
                state: choice,
                own: true,
                show() {
                    hideCard(card);
                    return () => { card.classList.remove('je-hidden'); internal.refreshNativeCardVisibility(); };
                },
                async send() {
                    const known = await entry();
                    if (token.current()) hideItem(known);
                },
                failed: () => JE.t('discovery_filter_profile_error')
            });
        };
        confirmAndHide({ itemId, name: cardName }, undefined, {
            onChooseEverywhere() { hide('everywhere', title); },
            ...(surface !== null && {
                surface, showEpisodeChoice: ofShow,
                // Bound to the row the user clicked.
                onChooseScoped() { hide('row', async () => ({ ...await title(), hideScope: surface })); },
                onChooseShow() { hide('show', show); }
            })
        });
    }

    const CARD_BOXES = '.card[data-id] .cardBox, .card[data-itemid] .cardBox';
    /** How many cards one idle step looks at whatever the time, and how long a step may be waited for. */
    const IDLE_CARDS = 10;
    const IDLE_WAIT_MS = 1000;
    /** What tells that a card is reached (an old TV knows no `signal` to end a listener with). */
    const REACHING = ['pointerover', 'focusin'];

    /** Whether cards of the library, of the cast or both are to have a button. */
    function wantsButtons(): boolean {
        const s = getSettings();
        return s.enabled && s.showHideButtons && (s.showButtonLibrary || s.showButtonCast);
    }

    /** Gives a card its button, unless it has one or is none that gets one. */
    function addHideButton(cardBox: HTMLElement): void {
        const s = getSettings();
        if (cardBox.querySelector('.je-hide-btn')) return;

        const card = cardBox.closest<HTMLElement>('.card');
        if (!card) return;

        // Skip image editor cards and cards inside dialogs/admin pages
        if (card.hasAttribute('data-imagetype') || card.closest('.formDialog, .editPageInnerContent')) return;

        // Skip chapter/scene cards on detail pages
        if (card.closest('#itemDetailPage') && card.querySelector('.chapterCardImageContainer')) return;

        const itemId = getCardItemId(card);
        if (!itemId) return;

        const cardType = (card.dataset.type || '').toLowerCase();
        const isPerson = cardType === 'person' || card.classList.contains('personCard');

        // Skip Person cards unless showButtonCast is enabled
        if (isPerson && !s.showButtonCast) return;
        // Skip non-Person cards unless showButtonLibrary is enabled
        if (!isPerson && !s.showButtonLibrary) return;

        if (!s.experimentalHideCollections && !isPerson) {
            if (cardType === 'collectionfolder' || cardType === 'userview' || cardType === 'boxset' || cardType === 'playlist' || cardType === 'channel') return;
            const section = card.closest('.section, .verticalSection, .homeSection');
            if (section) {
                const sTitle = (section.querySelector('.sectionTitle, h2, .headerText, .sectionTitle-sectionTitle')?.textContent || '').toLowerCase();
                if (sTitle.includes('my media') || sTitle.includes('collections')) return;
            }
        }

        createLibraryHideButton(cardBox, card, itemId, isPerson);
    }

    /**
     * Adds hide/unhide toggle buttons to native Jellyfin library cards.
     * Only runs when the `showButtonLibrary` setting is enabled.
     * Skips cards that already have a `.je-hide-btn` to avoid duplicates.
     */
    function addLibraryHideButtons() {
        if (!wantsButtons()) return;
        for (const cardBox of document.querySelectorAll<HTMLElement>(CARD_BOXES)) addHideButton(cardBox);
    }

    /** Whether cards came since the page was last looked through, and whether that is still to be done or going on. */
    let cameSince = false;
    let building = false;

    /**
     * The same for cards that have just come, once the browser has nothing else to do: a card shows its button only while
     * it is hovered or the button has the focus, so building them all before the page may paint shows nothing sooner. A
     * card that is pointed at or reached with the keys before that gets its button there and then.
     */
    function addLibraryHideButtonsSoon(): void {
        if (!wantsButtons()) return;
        cameSince = true;
        if (building) return;
        building = true;
        for (const type of REACHING) document.addEventListener(type, reached, { capture: true, passive: true });
        let boxes: HTMLElement[] = [], next = 0;
        const step = (deadline?: IdleDeadline): void => {
            if (cameSince) {
                cameSince = false;
                boxes = [...document.querySelectorAll<HTMLElement>(CARD_BOXES)];
                next = 0;
            }
            const wanted = wantsButtons();
            for (let looked = 0; wanted && next < boxes.length; looked++) {
                if (looked >= IDLE_CARDS && (deadline?.timeRemaining() ?? 0) < 1) break;
                const box = boxes[next++];
                if (box?.isConnected) addHideButton(box);
            }
            if (wanted && (next < boxes.length || cameSince)) whenIdle(step);
            else {
                building = false;
                for (const type of REACHING) document.removeEventListener(type, reached, { capture: true });
            }
        };
        whenIdle(step);
    }

    function whenIdle(run: (deadline?: IdleDeadline) => void): void {
        if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: IDLE_WAIT_MS });
        else setTimeout(run, 50);
    }

    /**
     * A card is reached whose button may still be to come. The keys go from card to card: the ones beside it get theirs too.
     * Not under a finger: it cannot see the button, and a phone may take what appears during a tap for a menu and drop the tap.
     */
    function reached(event: Event): void {
        if ((event as Partial<PointerEvent>).pointerType === 'touch') return;
        const card = event.target instanceof Element ? event.target.closest('.card') : null;
        if (!card || !wantsButtons()) return;
        for (const near of [card, card.previousElementSibling, card.nextElementSibling]) {
            const box = near?.querySelector<HTMLElement>('.cardBox');
            if (box?.matches(CARD_BOXES)) addHideButton(box);
        }
    }

    /**
     * Removes all hide buttons from native Jellyfin library cards.
     * Called when the `showButtonLibrary` setting is toggled off.
     */
    function removeLibraryHideButtons() {
        const btns = document.querySelectorAll<HTMLElement>('.card[data-id] .je-hide-btn, .card[data-itemid] .je-hide-btn');
        for (const btn of btns) {
            btn.remove();
        }
    }

    // (An answer asks for nothing: a server that fails would be asked again and again.)
    Object.assign(internal, { addLibraryHideButtons, addLibraryHideButtonsSoon, removeLibraryHideButtons });
    onShowsLearnt(() => { syncAll(false); });

})(host.JellyfinEnhanced);
