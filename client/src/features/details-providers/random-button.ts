/**
 * Random-item header button: navigates to a random movie/series. One question to Jellyfin gives up to 100 of them; they
 * are asked for when somebody points at the button, and each press takes the next one without asking again.
 *
 * Two per-user settings narrow where the pick comes from:
 *   - randomScopeCurrentContainer: on a Playlist/BoxSet details page, pick
 *     from that container's items.
 *   - randomSourceId: a pinned playlist/collection to pick from on every page.
 * Either falls back to the whole library (with a toast) when it yields nothing.
 */
import { api, bridge, currentUserId, dashboard, detailsContext, embyPage, serverId } from './host';
import type { RandomBridge } from './host';
import { hashItemId, lookupDetailsItem, sessionLease } from './page';
import { decodeItems, errorMessage } from './wire';
import type { DetailsItem } from './wire';
import { DICE_FACES, candidatesPath, detailsRoute, filterUnwatched, isContainer, randomDiceFace, shuffled } from './random-domain';
import { prepare as prepareItemPage } from './item-ahead';
import { createCustomElement } from '../shared/dom';
import { headerButton } from '../shared/header-button';
import { isIdle, setIdle } from '../shared/idle-control';
import { openTitle } from '../shared/open-title';
import { onUserData } from '../shared/user-data';

const JE = bridge<RandomBridge>('Random button');
const ctx = detailsContext(JE);
const random = () => Math.random();

/** How long drawn titles are good for: one of them can be watched or removed meanwhile. */
const DRAWN_MS = 5 * 60_000;
/** Titles that stand in for those of the chosen source: it can be filled or be readable again by the next press. */
const STAND_IN_MS = 5000;
/** A press so soon after a title has opened is the second half of a double click, or a key held down on a device that does not say so. */
const AGAIN_MS = 300;
/** A pointer or a focus that only crosses the button on its way through the header asks for nothing. */
const REST_MS = 90;
/** After a press with the pointer still on the button: when the page after next is asked for, behind the one just opened. */
const NEXT_PAGE_MS = 1000;

/** The titles of the next presses. They come from the whole library when the chosen source is `missing`, or is the `empty` one (its name). */
interface Drawn { from: string; live(): boolean; ids: string[]; missing: boolean; empty: string | null }
let drawn: Drawn | null = null;
let openedAt = 0;
let drawing: { from: string; live(): boolean; done: Promise<Drawn> } | null = null;
/** Ends listening for titles that are watched meanwhile. Not to be called when one is: the other tabs are told after this one. */
let stopListening: (() => void) | null = null;

/** null when the item cannot be read (deleted, no access). */
async function fetchItem(itemId: string): Promise<DetailsItem | null> {
    try {
        return await lookupDetailsItem(JE.helpers, itemId, true);
    } catch {
        return null;
    }
}

/**
 * The playlist or collection to draw from: the one open on screen when "scope
 * to current playlist/collection" is on, else the pinned source, else null.
 */
async function resolveSourceContainer(): Promise<{ item: DetailsItem | null; missing?: boolean }> {
    const settings = JE.currentSettings;
    if (settings.randomScopeCurrentContainer && /details/.test(window.location.hash)) {
        const itemId = hashItemId();
        const item = itemId ? await fetchItem(itemId) : null;
        if (isContainer(item)) return { item };
    }
    const pinnedId = settings.randomSourceId;
    if (pinnedId) {
        // Validate by type rather than by "did the request succeed": a deleted
        // id 404s, but the all-zero id answers with the user's root folder.
        const item = await fetchItem(pinnedId);
        return isContainer(item) ? { item } : { item: null, missing: true };
    }
    return { item: null };
}

/** Up to 100 candidates in random order (a container's children, or the library). */
async function fetchCandidates(userId: string, parentId: string | null): Promise<DetailsItem[]> {
    const client = api();
    const url = client.getUrl(candidatesPath(userId, JE.currentSettings, parentId));
    return decodeItems(await client.ajax({ type: 'GET', url, dataType: 'json' }));
}

/** What decides about the titles: the settings, and the page when the button can be scoped to it. */
function source(): string {
    const { randomScopeCurrentContainer: scoped, randomSourceId, randomIncludeMovies, randomIncludeShows, randomUnwatchedOnly } = JE.currentSettings;
    return JSON.stringify([scoped && /details/.test(window.location.hash) ? hashItemId() : '', randomSourceId, randomIncludeMovies, randomIncludeShows, randomUnwatchedOnly]);
}
const usable = (of: { from: string; live(): boolean } | null): boolean => !!of && of.live() && of.from === source();

async function draw(from: string, current: () => boolean): Promise<Drawn> {
    const userId = currentUserId();
    if (!userId) throw new Error('User not logged in.');
    const { item: container, missing = false } = await resolveSourceContainer();
    let items = container ? filterUnwatched(JE.currentSettings, await fetchCandidates(userId, container.Id ?? null)) : [];
    const empty = container && items.length === 0 ? container.Name ?? '' : null;
    if (items.length === 0) {
        const libraryItems = await fetchCandidates(userId, null);
        if (libraryItems.length === 0) throw new Error(JE.t('random_none_in_libraries'));
        items = filterUnwatched(JE.currentSettings, libraryItems);
        if (items.length === 0) throw new Error(JE.t('random_none_unwatched'));
    }
    const until = Date.now() + (missing || empty !== null ? STAND_IN_MS : DRAWN_MS);
    return { from, missing, empty, ids: shuffled(items.flatMap(item => item.Id ?? []), random), live: () => current() && Date.now() < until };
}

/** Titles for the next presses, asked for once. They count only while nothing they came from has changed (forget). */
function drawAhead(): Promise<Drawn> {
    if (drawing && usable(drawing)) return drawing.done;
    const from = source(), live = sessionLease(JE.session), done = draw(from, live), mine = drawing = { from, live, done };
    window.addEventListener('je-hidden-content-changed', forget, { once: true });
    if (JE.currentSettings.randomUnwatchedOnly) {
        try { stopListening ??= onUserData('random', api(), () => { drawn = drawing = null; }); } catch { /* no messages: the titles are let go of after DRAWN_MS */ }
    }
    done.then(titles => { if (drawing === mine) drawn = titles; }, () => {}).finally(() => { if (drawing === mine) drawing = null; });
    return done;
}
function forget(): void {
    drawn = drawing = null;
    stopListening?.();
    stopListening = null;
}

/** The title that is next. One hidden since the titles were drawn is not: the list here knows it before the server does. */
function first({ ids }: Drawn): string | undefined {
    const list = ctx.peer('hiddenContent');
    while (ids[0] && list?.getSettings().filterLibrary && list.isHidden(ids[0])) ids.shift();
    return ids[0];
}

/** Neither movies nor shows are chosen. Asked for titles of no kind, Jellyfin gives any item: an episode, an album, a folder. */
const noKind = (): boolean => !JE.currentSettings.randomIncludeMovies && !JE.currentSettings.randomIncludeShows;

/** Somebody is about to press: the titles, and the page of the first of them. */
function getReady(): void {
    if (noKind()) return;
    const ahead = drawn && usable(drawn) && first(drawn) ? Promise.resolve(drawn) : drawAhead();
    ahead.then(titles => {
        const itemId = titles === drawn ? first(titles) : undefined;
        if (itemId) void prepareItemPage(itemId);
    }, () => {}); // the press says what is wrong
}

/** Opens the next title. The reason for a fallback stands in place of the plain "loaded" (toasts share one place). */
function openNext(titles: Drawn): void {
    const itemId = first(titles);
    if (!itemId) throw new Error(JE.t('random_none_in_libraries'));
    titles.ids.shift();
    openedAt = Date.now();
    if (titles.missing || titles.empty !== null) forget(); // the next press asks for the chosen source again
    const page = embyPage(), host = dashboard();
    // Its page is open already: it is loaded anew in its own place, so one press of Back leaves it.
    if (/details/.test(window.location.hash) && hashItemId() === itemId) window.location.replace(window.location.href.replace('#/', '#!/'));
    else if (typeof page?.show === 'function') openTitle(`#${detailsRoute(itemId, serverId())}`);
    else if (typeof host?.navigate === 'function') host.navigate(`details.html?id=${itemId}`);
    else window.location.hash = `#!${detailsRoute(itemId, serverId())}`;
    if (titles.missing) JE.toast(JE.t('toast_random_source_missing'), 3000);
    else if (titles.empty !== null) JE.toast(JE.t('toast_random_source_empty', { name: JE.escapeHtml(titles.empty) }), 3000);
    else JE.toast(JE.t('toast_random_item_loaded'), 2000);
}

/** Creates and injects the "Random" button into the page header if enabled. */
JE.addRandomButton = () => {
    if (!JE.currentSettings.randomButtonEnabled) {
        headerButton(JE, 'randomItemButtonContainer')?.remove();
        return;
    }
    if (document.getElementById('randomItemButton')) return;

    // Getting the tray also reconnects its existing buttons after a native
    // header remount; check the ID only after that reconciliation.
    const headerRight = JE.helpers.getHeaderButtonTray();
    if (!headerRight || document.getElementById('randomItemButton')) return;

    const buttonContainer = document.createElement('div');
    buttonContainer.id = 'randomItemButtonContainer';

    const randomButton = createCustomElement('button', 'paper-icon-button-light');
    randomButton.id = 'randomItemButton';
    randomButton.classList.add('headerButton', 'headerButtonRight', 'paper-icon-button-light');
    randomButton.title = JE.t('random_button_tooltip');
    const headerLabel = JE.t('header_random_item');
    randomButton.dataset.headerLabel = headerLabel === 'header_random_item' ? 'Random item' : headerLabel;
    const spin = document.createElement('span');
    spin.className = 'je-dice-spin';
    const diceFace = document.createElement('span');
    diceFace.className = 'je-dice-face';
    spin.appendChild(diceFace);
    randomButton.appendChild(spin);
    let currentFace = randomDiceFace(random);
    diceFace.innerHTML = DICE_FACES[currentFace] ?? '';

    const rollDice = () => {
        currentFace = randomDiceFace(random, currentFace);
        diceFace.innerHTML = DICE_FACES[currentFace] ?? '';
    };
    let resting: ReturnType<typeof setTimeout> | undefined, pointing = false;
    const leave = () => clearTimeout(resting), rest = () => { leave(); resting = setTimeout(getReady, REST_MS); };
    for (const type of ['pointerenter', 'focus']) randomButton.addEventListener(type, rest);
    for (const type of ['pointerleave', 'blur']) randomButton.addEventListener(type, leave);
    // Not `:hover`, which stays on after a tap: a finger that is gone points at nothing.
    for (const type of ['pointerenter', 'pointerleave']) randomButton.addEventListener(type, () => { pointing = type === 'pointerenter'; });
    // One press, one title, however long Enter is held: the browser makes a click of each repeat.
    randomButton.addEventListener('keydown', event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); });
    randomButton.addEventListener('pointerdown', () => { leave(); getReady(); }, { passive: true });
    randomButton.addEventListener('click', async () => {
        if (isIdle(randomButton) || Math.abs(Date.now() - openedAt) < AGAIN_MS) return;
        if (noKind()) { JE.toast(JE.t('toast_at_least_one_item_type')); return; }
        const current = sessionLease(JE.session), from = source(), { hash } = window.location;
        if (drawn && usable(drawn) && first(drawn)) {
            rollDice();
            openNext(drawn);
        } else {
            setIdle(randomButton, true);
            randomButton.classList.add('loading');
            const rollInterval = setInterval(rollDice, 120);
            try {
                const titles = await drawAhead();
                // A pick made for the previous account is not opened for the next, nor for whoever went on meanwhile: to another page, or to the button's settings.
                if (current() && JE.currentSettings.randomButtonEnabled && from === source() && hash === window.location.hash) openNext(titles);
            } catch (error) {
                console.error('🪼 Jellyfin Enhanced: Error fetching random item:', error);
                // Toasts render HTML; an error message is text.
                if (current()) JE.toast(`${JE.icon(JE.IconName.ERROR)} ${JE.escapeHtml(errorMessage(error) || JE.t('unknown_error'))}`, 2000, { failed: true });
            } finally {
                clearInterval(rollInterval);
                setIdle(randomButton, false);
                randomButton.classList.remove('loading');
                rollDice();
            }
        }
        setTimeout(() => { if (current() && pointing) getReady(); }, NEXT_PAGE_MS);
    });

    buttonContainer.appendChild(randomButton);
    // Active Streams puts its button in front of this one when the page starts; a button that comes later goes behind it too.
    const streams = headerRight.querySelector(':scope > #je-active-streams');
    if (streams) streams.after(buttonContainer);
    else headerRight.prepend(buttonContainer);
};

JE.session?.onUserChange('random-button', forget);
JE.live?.feature({
    name: 'random-button', settings: ['random*'], words: true, answers: true,
    apply(change) {
        forget();
        if (change.words) headerButton(JE, 'randomItemButtonContainer')?.remove();
        JE.addRandomButton?.();
    }
});
