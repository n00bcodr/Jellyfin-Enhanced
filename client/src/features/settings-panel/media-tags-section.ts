/**
 * @file The panel's Media Tags section, whose code is a component group of its own ("settings-media-tags", which
 * brings every tag group). The panel opens without it, with a placeholder section (ui-panel-template.ts). Its code is
 * fetched as soon as the panel stands on the screen (where poster tags are on), and run in idle time; the hub is built into that section, and what
 * it shows asked for, once somebody goes for it: the section, what points to it, or the search.
 */
import type { PanelBridge } from './host';
import type { PanelContext } from './context';
import type { EnhancedUi } from './registry';
import { queryElement } from '../shared/dom';

const MEDIA_TAGS_GROUP = 'settings-media-tags';
/** The section's pane slug (data-pane, and the stored lastOpenedTab). */
export const MEDIA_TAGS_PANE = 'media-tags';
/** The panel stylesheet's phone layout, where the panel opens on its section list. */
export const PHONE_WIDTH = 760;
export const PHONE_QUERY = `(max-width: ${PHONE_WIDTH}px)`;

type Deps = Pick<PanelBridge, 'core' | 'loader' | 't' | 'currentSettings'>;

export interface MediaTagsSection {
    /** Whether the panel is built with the placeholder: always, except without a loader (the modules loaded directly). */
    pending(): boolean;
    /**
     * Build the section in once it is wanted, while `isCurrent()` still holds.
     * @returns Whether it was asked for and is not there: such a panel is not kept for the next opening, which asks again.
     */
    buildWhenWanted(ctx: PanelContext, isCurrent: () => boolean): () => boolean;
}

/** Focus a heading (made focusable) or a tab without moving the page. */
function focusQuietly(target: HTMLElement | null): void {
    if (!target) return;
    if (!target.matches('button')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
}

const sectionOf = (ctx: PanelContext) => queryElement(ctx.help, `.je-pane[data-pane="${MEDIA_TAGS_PANE}"]`);

export function createMediaTagsSection(JE: Deps, internal: EnhancedUi): MediaTagsSection {
    /** The hub's builder and wiring, once its code has run. */
    const hub = () => {
        const { buildMediaTagsHub: build, wireMediaTagsHub: wire } = internal;
        return build && wire ? { build, wire } : null;
    };
    /** Resolves when the group has run or could not be loaded: `hub()` tells which. */
    const load = async (): Promise<void> => {
        try {
            await JE.loader?.ensure([MEDIA_TAGS_GROUP]);
        } catch (err) {
            console.error('🪼 Jellyfin Enhanced: Could not load the Media Tags settings:', err);
        }
    };
    /** Whether this person has a kind of poster tag on (ages on actors are none), and its code came with the page. The code alone does not say so: a server with removal actions loads it for everybody. */
    const tagsInUse = (): boolean => JE.loader?.state?.().tags === 'ready' && Object.entries(JE.currentSettings).some(([name, on]) => on === true && /^(?!people).*TagsEnabled$/.test(name));
    /**
     * Fetch the group though nobody has gone for it: a finger goes up some 70 ms after it came down, which is no time to
     * fetch and run it all. Not where the user saves data, nor for somebody with every poster tag off: the group brings
     * all of the tags' code, which is on the page already for everybody else. (A failure is met again, and told, by `load`.)
     */
    const fetchAhead = (): void => {
        if (!tagsInUse() || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
        JE.loader?.ensure([MEDIA_TAGS_GROUP], { pace: 'background', prefetch: true }).catch(() => undefined);
    };
    /** The hub's pane, built apart from the page; null when its code is missing or a tag module it reads is. */
    const buildSection = (ctx: PanelContext): HTMLElement | null => {
        try {
            return hub()?.build(ctx) ?? null;
        } catch (err) {
            console.error('🪼 Jellyfin Enhanced: Could not build the Media Tags settings:', err);
            return null;
        }
    };

    /**
     * The placeholder says the section could not be loaded. When nothing of the group ran, the loader asks for it
     * again, so a button does that; when part of it ran, the loader counts it as loaded and only a page reload helps.
     */
    const showLoadFailed = (ctx: PanelContext, section: HTMLElement, tryAgain: () => void) => {
        console.warn('🪼 Jellyfin Enhanced: The Media Tags settings did not load.');
        const status = queryElement(section, '.je-pane-loading');
        if (!status) return;
        const hadFocus = section.contains(document.activeElement);
        const loadingText = status.textContent;
        const retryable = JE.loader?.state?.()[MEDIA_TAGS_GROUP] !== 'ready';
        section.removeAttribute('aria-busy');
        status.textContent = JE.t(retryable ? 'panel_media_tags_load_failed' : 'panel_media_tags_load_failed_reload');
        if (!retryable) return;
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'je-pane-loading-retry';
        retry.textContent = JE.t('panel_media_tags_retry');
        retry.addEventListener('click', () => {
            // Focus stays in the section as the button goes, so it moves on to the hub when that arrives.
            if (section.contains(document.activeElement)) focusQuietly(queryElement(section, '.je-pane-title'));
            retry.remove();
            status.textContent = loadingText;
            section.setAttribute('aria-busy', 'true');
            ctx.resetAutoCloseTimer();
            tryAgain();
        });
        section.appendChild(retry);
        if (hadFocus) retry.focus({ preventScroll: true });
    };

    /**
     * Build the hub into the placeholder and wire it as an open with the code loaded does: the same element, so the
     * section nav and its pointers still find it, and the same wiring order. A step at a time: whoever goes through all
     * of them at once has it at once, and between two of them the page can answer.
     */
    function* attach(ctx: PanelContext, tryAgain: () => void): Generator<undefined, void> {
        const section = sectionOf(ctx);
        if (!section) return;
        const built = buildSection(ctx);
        if (!built) {
            showLoadFailed(ctx, section, tryAgain);
            return;
        }
        // From here on a change of what it is made from builds the panel anew.
        ctx.mediaTagsPending = false;
        yield;
        const hadFocus = section.contains(document.activeElement);
        section.removeAttribute('aria-busy');
        section.replaceChildren(...built.childNodes);
        internal.wireMediaTagsSettings?.(ctx);
        yield;
        internal.wireTagLooks?.(ctx);
        yield;
        internal.wireTagGroupEditor?.(ctx);
        yield;
        internal.wireMediaTagsHub?.(ctx);
        ctx.refreshSearch();
        // Where a pointer to the section puts focus (ui-panel.ts, the section nav).
        if (hadFocus) focusQuietly(queryElement(section, '[role="tab"][aria-selected="true"]') ?? queryElement(section, '.je-pane-title'));
    }

    return {
        pending: () => typeof JE.loader?.ensure === 'function',
        buildWhenWanted(ctx, isCurrent) {
            /** `atOnce`: somebody goes to the section itself, not only to the search. */
            let asked = false, atOnce = false, soon = false;
            /** What is left of the building, once it has begun. */
            let steps: ReturnType<typeof attach> | null = null;
            /** Once the browser has shown what was just done, and has nothing else to do. */
            const whenIdle = (run: () => void) => JE.core.dom.afterNextPaint(() => {
                if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 500 });
                else run();
            });
            const goOn = () => {
                while (steps && (atOnce || isCurrent())) {
                    if (steps.next().done) steps = null;
                    else if (!atOnce) { whenIdle(goOn); return; }
                }
            };
            const build = () => { steps = attach(ctx, loadAndBuild); goOn(); };
            const loadAndBuild = () => {
                // The code loads even when the panel has closed meanwhile: the next open finds it.
                load().then(() => { if (isCurrent()) build(); })
                    .catch((err) => console.error('🪼 Jellyfin Enhanced: Could not show the Media Tags settings:', err));
            };
            const ask = () => {
                asked = true;
                if (hub()) build(); else loadAndBuild();
            };
            const want = () => {
                atOnce = true;
                if (asked) goOn(); else ask();
            };
            const wantSoon = () => {
                if (asked || soon) return;
                soon = true;
                whenIdle(() => { soon = false; if (!asked && isCurrent()) ask(); });
            };
            // Pointing at it comes a moment before choosing it, so the section is often there when it is shown.
            const pointers = `.je-panel-nav-items [data-tab="${MEDIA_TAGS_PANE}"], [data-je-open-pane="${MEDIA_TAGS_PANE}"]`;
            for (const type of ['pointerover', 'pointerdown', 'focusin', 'input']) {
                ctx.help.addEventListener(type, ({ target }) => {
                    if (!(target instanceof Element)) return;
                    if (target.closest(pointers)) want();
                    // The search has the other sections' hits at once; this one's join them.
                    else if (target.closest('#jePanelSearch')) wantSoon();
                }, { passive: true });
            }
            ctx.mediaTagsShown = want;
            if (!hub()) JE.core.dom.afterNextPaint(() => { if (!asked && isCurrent()) fetchAhead(); });
            return () => asked && (ctx.mediaTagsPending || !!steps) && !!sectionOf(ctx);
        }
    };
}
