/** Color-coded backgrounds for official media ratings on the item details page. */
import { bridge } from './host';
import type { ColoredRatingsBridge } from './host';
import type { Undo } from '../../core/live';
import { liveFeature } from '../shared/live-feature';
import { normalizeRating } from './rating-domain';

const JE = bridge<ColoredRatingsBridge>('Colored ratings');
const CONFIG = {
    targetSelector: '.mediaInfoOfficialRating',
    attributeName: 'rating',
    debounceDelay: 100,
    cssUrl: JE.cdn.url('je-css', 'ratings.css'),
    cssId: 'jellyfin-ratings-style'
};

/** What Jellyfin had written on a rating before it was coloured. */
interface Before { text: string; label: boolean; title: boolean }
const before = new WeakMap<Element, Before>();
let debounceTimer: number | null = null;
let running = false;

function injectCSS(): void {
    if (document.getElementById(CONFIG.cssId)) return;
    try {
        const linkElement = document.createElement('link');
        linkElement.id = CONFIG.cssId;
        linkElement.rel = 'stylesheet';
        linkElement.type = 'text/css';
        linkElement.href = CONFIG.cssUrl;
        document.head.appendChild(linkElement);
    } catch (error) {
        console.error('🪼 Jellyfin Enhanced: Failed to inject ratings CSS', error);
    }
}

function processRatingElements(): void {
    if (!running) return;
    try {
        document.querySelectorAll(CONFIG.targetSelector).forEach(element => {
            const ratingText = element.textContent?.trim();
            if (!ratingText) return;
            const normalizedRating = normalizeRating(ratingText);
            if (element.getAttribute(CONFIG.attributeName) === normalizedRating) return;
            const was = before.get(element);
            const label = was?.label ?? !!element.getAttribute('aria-label'), title = was?.title ?? !!element.getAttribute('title');
            before.set(element, { text: ratingText, label, title });
            element.setAttribute(CONFIG.attributeName, normalizedRating);
            if (normalizedRating.startsWith('FSK-')) element.textContent = normalizedRating;
            if (!label) element.setAttribute('aria-label', JE.t('age_rating_label', { rating: normalizedRating }));
            if (!title) element.setAttribute('title', JE.t('age_rating_tooltip', { rating: normalizedRating }));
        });
    } catch (error) {
        console.error('🪼 Jellyfin Enhanced: Error processing rating elements', error);
    }
}
/** The ratings as Jellyfin wrote them. */
function restoreRatingElements(): void {
    document.querySelectorAll(`${CONFIG.targetSelector}[${CONFIG.attributeName}]`).forEach(element => {
        const was = before.get(element);
        if (was && element.textContent?.trim() === element.getAttribute(CONFIG.attributeName)) element.textContent = was.text;
        if (!was?.label) element.removeAttribute('aria-label');
        if (!was?.title) element.removeAttribute('title');
        element.removeAttribute(CONFIG.attributeName);
        before.delete(element);
    });
}

function debouncedProcess(): void {
    if (!running) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(processRatingElements, CONFIG.debounceDelay);
}

function setupMutationObserver(undo: Undo): void {
    if (!window.MutationObserver) return;
    // Any added element may be (or contain) a rating box, so the cheap,
    // idempotent pass runs for any of them. Jellyfin writes the rating via
    // textContent: a childList mutation on the element itself.
    const callback = (mutations: MutationRecord[]) => {
        for (const mutation of mutations) {
            if (mutation.type !== 'childList') continue;
            for (const added of mutation.addedNodes) {
                if (added.nodeType === Node.ELEMENT_NODE) {
                    debouncedProcess();
                    return;
                }
            }
            const target = mutation.target;
            if (target instanceof Element && (target.matches(CONFIG.targetSelector) || target.closest(CONFIG.targetSelector))) {
                debouncedProcess();
                return;
            }
        }
    };
    // Jellyfin writes them on item pages and in list rows, never in a card.
    const helpers = JE.helpers;
    if (helpers?.onBodyMutation) {
        const watching = helpers.onBodyMutation('colored-ratings', callback, { outsideCards: true });
        undo(() => { watching?.unsubscribe(); });
    } else {
        const native = new MutationObserver(callback);
        native.observe(document.body, { childList: true, subtree: true });
        undo(native);
    }
}

/**
 * Re-check after navigation and view show: a cached detail page re-shown by
 * a class toggle alone produces no childList mutation.
 */
function watchNavigation(undo: Undo): void {
    const helpers = JE.helpers;
    if (!helpers?.onNavigate) return;
    undo(helpers.onNavigate(() => { setTimeout(processRatingElements, 500); }));
    undo(helpers.onViewPage?.(debouncedProcess));
    const shown = () => { if (document.visibilityState === 'visible') setTimeout(processRatingElements, 100); };
    document.addEventListener('visibilitychange', shown);
    undo(() => { document.removeEventListener('visibilitychange', shown); });
}

JE.initializeColoredRatings = liveFeature(JE, {
    name: 'colored-ratings', config: ['ColoredRatingsEnabled'], words: true,
    enabled: () => Boolean(JE.pluginConfig?.ColoredRatingsEnabled),
    start(undo) {
        running = true;
        injectCSS();
        undo(() => {
            running = false;
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = null;
            restoreRatingElements();
            document.getElementById(CONFIG.cssId)?.remove();
        });
        processRatingElements();
        setupMutationObserver(undo);
        watchNavigation(undo);
    }
});
// Shared with poster age-rating badges, so they pick the same [rating=...] colour key.
JE.normalizeOfficialRating = normalizeRating;
// For the pause screen, which pauses and resumes the (removed) polling: a resume checks again.
JE.pauseRatingsPolling = () => {};
JE.resumeRatingsPolling = debouncedProcess;
