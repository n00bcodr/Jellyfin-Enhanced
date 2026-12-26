/**
 * @file The sections' own content, below their declared fields. A section draws it when its tab is first opened: nobody
 * waits for what is in the other tabs, and a changed setting redraws nothing there.
 */
import { find } from './dom';
import type { PageContext, SectionDef } from './types';

/** Creates the bodies of one page's sections. */
export function createSectionBodies(root: HTMLElement, sections: readonly SectionDef[]) {
    /** The sections not drawn yet. */
    const waiting = new Set(sections);
    const drawn = (): SectionDef[] => sections.filter((s) => !waiting.has(s));

    /** The section's custom-content element. */
    const bodyOf = (s: SectionDef): HTMLElement | null => find(root, `[data-section="${s.id}"] .je-ta-section-body`);

    /** A tab is opened: draw its sections if they are not, and tell each that it is shown. */
    function open(ctx: PageContext, tab: string): void {
        const here = sections.filter((s) => s.tab === tab), fresh = here.filter((s) => waiting.delete(s));
        for (const s of fresh) {
            const body = bodyOf(s);
            if (s.render && body) s.render(ctx, body);
        }
        for (const s of fresh) s.refresh?.(ctx, bodyOf(s));
        for (const s of here) s.show?.(ctx, bodyOf(s));
    }

    return {
        bodyOf,
        open,
        /** The configuration was read again. */
        load(ctx: PageContext): void { for (const s of drawn()) s.load?.(ctx, bodyOf(s)); },
        refresh(ctx: PageContext): void { for (const s of drawn()) s.refresh?.(ctx, bodyOf(s)); },
        dispose(ctx: PageContext): void { for (const s of drawn()) s.dispose?.(ctx); },
    };
}
