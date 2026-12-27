import type { Dom } from '../core/dom/runtime';
import type { PaintClock } from '../core/dom/scheduling';
import { isPageChange } from '../core/dom/own-insides';

export interface DomHost extends PaintClock {
    document: Document;
    createObserver(callback: MutationCallback): MutationObserver;
    isStructuralChange(record: MutationRecord): boolean;
    /** Whether a structural change is about cards alone: inside one, in what has left the page meanwhile, or cards added to or removed from a row. */
    isCardChange(record: MutationRecord): boolean;
    isBodyTarget(node: Node): boolean;
    warn(context: string, error?: unknown): void;
}
export interface DomBridge {
    core?: { dom?: Dom; navigation?: { onNavigate(callback: () => void): () => void } };
    loader?: { ensure(groups: readonly string[]): Promise<void> };
}
/** Narrow legacy boundary; does not replace or enumerate other core members. */
export function domBridge(): DomBridge {
    const host: Window & { JellyfinEnhanced?: DomBridge } = window;
    if (!host.JellyfinEnhanced) throw new Error('Jellyfin Enhanced must be initialized before DOM core');
    return host.JellyfinEnhanced;
}
export function browserDomHost(): DomHost {
    return {
        document,
        createObserver: callback => new MutationObserver(callback),
        isStructuralChange: isPageChange,
        isCardChange(record) {
            // (A tag being redrawn has left its card, and the page, before this is asked; what took it away has its own record.)
            if (!record.target.isConnected || (record.target instanceof Element && record.target.closest('.card'))) return true;
            let cards = false;
            for (const nodes of [record.addedNodes, record.removedNodes]) {
                for (const node of nodes) {
                    if (!(node instanceof Element)) continue;
                    if (!node.classList.contains('card')) return false;
                    cards = true;
                }
            }
            return cards;
        },
        isBodyTarget: node => node === document.body || node === document.documentElement || node === document,
        setTimeout: (callback, delay) => window.setTimeout(callback, delay),
        clearTimeout: id => window.clearTimeout(id),
        requestFrame: callback => window.requestAnimationFrame(callback),
        cancelFrame: id => window.cancelAnimationFrame(id),
        report: (context, error) => console.error(`🪼 Jellyfin Enhanced: ${context}`, error),
        warn: (context, error) => console.warn(`🪼 Jellyfin Enhanced: ${context}`, error)
    };
}
