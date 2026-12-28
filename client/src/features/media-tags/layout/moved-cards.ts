import type { LayoutHost } from './layout-runtime-types';
import { childrenOf, type LayoutFns, type LayoutState } from './state';

/** A finished tag host between two cards: what `lift` hands out and `land` takes back. */
export interface LiftedHost {
    readonly host: HTMLElement;
    /** The settings and the answers about the page's CSS it was laid out under (state.ts settingsRevision, flowEpoch). */
    readonly settings: number;
    readonly css: number;
}

/**
 * Hosts that move from card to card. jellyfin-web builds a page anew each time it is opened, so the cards of a page
 * gone back to are other elements for the same items. A finished host is lifted off the old card, slots, chips and
 * controller, and landed in the new one: nothing is built or fitted again. Who keeps
 * it meanwhile, and whether it still says what the item is, is the tag pipeline's (pipeline/kept-cards.ts).
 * @param s - The layout's shared mutable state (state.ts).
 * @param JE - The layout host (tag-layout-entry.ts).
 * @param deps - The other layout modules' functions, filled in by createTagLayout.
 */
export function createMovedCards(s: LayoutState, JE: LayoutHost, deps: LayoutFns) {
    /**
     * Take the finished host off a card that has left the page. Only for the corners layout: the others put parts of a
     * card outside its host (a caption strip, a description on the card's link) or fit them to its size first.
     * @returns Null when the card is not finished, or not of that layout; it is then left as it is.
     */
    function lift(host: HTMLElement): LiftedHost | null {
        const ctrl = s.controllers.get(host);
        if (!ctrl || ctrl.layout !== 'corners' || ctrl.groups.size === 0 || ctrl.outlet || ctrl.pill || ctrl.moreTip || ctrl.described
            || ctrl.pendingPresentation || host.isConnected || s.pendingFit.has(ctrl) || deps.isAwaiting(host)) return null;
        deps.currentSettings();
        // Nothing of the old card stays with the host: not its state under the pointer or focus, nor what watches it.
        const due = s.restTimers.get(host);
        if (due !== undefined) { clearTimeout(due); s.restTimers.delete(host); }
        if (s.lingering === host) s.lingering = null;
        delete host.dataset.jeLive;
        delete host.dataset.jeGenreBound;
        ctrl.refit = false;
        for (const queue of [s.pendingAlike, s.pendingFreed, s.pendingSnap]) queue.delete(ctrl);
        deps.endImageWait(ctrl);
        deps.unwatchSize(host);
        deps.endSnapWait(host);
        host.remove();
        JE.tagPosterColours?.release(host);
        JE.statusTagBackdrop?.release?.(host);
        return { host, settings: s.settingsRevision, css: s.flowEpoch };
    }

    /**
     * Put a lifted host into another card of its item, at the place a new one would have (pipeline/scan.ts resolveRenderTarget).
     * @param scalable - The new card's image block; it must have no host yet.
     * @returns Whether it is there. Not when the settings changed since it was laid out, or the card shows another item.
     */
    function land({ host, settings, css }: LiftedHost, scalable: HTMLElement): boolean {
        const ctrl = s.controllers.get(host);
        // (A phone's and a TV's cards have none.)
        const overlay = childrenOf(scalable).find((child) => child.classList.contains('cardOverlayContainer')) ?? null;
        deps.currentSettings();
        if (!ctrl || host.isConnected || settings !== s.settingsRevision || deps.findHost(scalable) || deps.cardIdentity(scalable) !== ctrl.itemId) return false;
        scalable.insertBefore(host, overlay);
        const conf = deps.resolveLayout(ctrl);
        if (conf.layout !== ctrl.layout || conf.lookKey !== ctrl.lookKey) deps.presentAll(ctrl);
        else {
            if (css !== s.flowEpoch) ctrl.layered.clear();
            deps.syncFlow(ctrl, conf);
            deps.scheduleFit(ctrl);
            deps.scheduleSnap(ctrl);
            deps.revealDrawn(ctrl);
            JE.tagPosterColours?.track(host);
        }
        JE.statusTagBackdrop?.resume?.(host);
        return true;
    }

    return { lift, land };
}
