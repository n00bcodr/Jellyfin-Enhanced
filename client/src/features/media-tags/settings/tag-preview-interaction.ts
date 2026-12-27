/** @file How a preview's sample cards answer the pointer, the keyboard focus and the Resting/Hover buttons (the hub, the administrator's page and the item editor share it). */
import { closestTarget, queryElement } from '../../shared/dom';
import type { PanelBridge } from './host';

export interface PreviewInteraction { sync(): void; dispose(): void }
export interface PreviewInteractionOptions {
    change?: (active: boolean) => void;
    touch?: (() => void) | undefined;
    /** Whether "Hide tags on hover" is on. */
    hides?: () => boolean;
}

export function previewInteraction(JE: Pick<PanelBridge, 'core'>) {
    /**
     * Share per-card pointer/focus reveal and the touch pin across all previews.
     * A card whose tags "Hide tags on hover" would only fade stays as it is
     * under the pointer or focus, so it can be looked at: the Hover view shows that.
     * The returned disposer removes every listener owned by this interaction.
     * `view` holds the Resting/Hover buttons, identified by data-view.
     */
    return function bindTagPreviewInteraction(cards: readonly HTMLElement[], view: HTMLElement, options: PreviewInteractionOptions = {}): PreviewInteraction {
        let pinned = false;
        const pointed = new Set<HTMLElement>();
        const focused = new Set<HTMLElement>();
        const listeners: Array<() => void> = [];
        /** Whether hovering this card would only take its tags away (Summary and Minimal show their full chips instead). */
        const onlyHides = (card: HTMLElement): boolean => {
            const layout = queryElement(card, '.je-tag-host')?.dataset.jeLayout;
            return !!layout && layout !== 'summary' && layout !== 'minimal' && !!options.hides?.();
        };
        /** Apply the preview hook without changing any library card selectors. */
        const sync = () => {
            let active = pinned;
            for (const card of cards) {
                const reveal = pinned || ((pointed.has(card) || focused.has(card)) && !onlyHides(card));
                active ||= reveal;
                card.classList.toggle('je-tag-reveal', reveal);
                // The names a reveal floats out stay beside their icons, clear of other chips (core/tag-layout.js).
                if (reveal) JE.core?.tagLayout?.fitReveal?.(queryElement(card, '.je-tag-host'));
            }
            options.change?.(active);
        };
        /** Register a listener with this preview's lifetime. */
        const listen = <K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, fn: (event: HTMLElementEventMap[K]) => void) => {
            el.addEventListener(type, fn);
            listeners.push(() => el.removeEventListener(type, fn));
        };
        for (const card of cards) {
            listen(card, 'pointerenter', event => {
                if (event.pointerType === 'touch') return;
                pointed.add(card); sync();
            });
            listen(card, 'pointerleave', () => { pointed.delete(card); sync(); });
            listen(card, 'focusin', () => { focused.add(card); sync(); });
            listen(card, 'focusout', event => {
                if (event.relatedTarget instanceof Node && card.contains(event.relatedTarget)) return;
                focused.delete(card); sync();
            });
        }
        listen(view, 'click', event => {
            const button = closestTarget(event, '[data-view]');
            if (!button) return;
            pinned = button.dataset.view === 'hover';
            view.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
            sync();
            options.touch?.();
        });
        return { sync, dispose() {
            for (const remove of listeners) remove();
            pointed.clear(); focused.clear(); pinned = false;
            sync();
        } };
    };
}
