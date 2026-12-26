/** Switching a feature on, off and on again on an open page (docs/rewrite/live.md). */
import type { Live, SwitchedFeature } from '../../core/live';

/**
 * Declares the feature and returns its start, for stage 6 (or to call at once). A start while it runs does nothing; a
 * change that concerns it starts, stops or refreshes it. Without `JE.live` (a page of its own, a test) it starts once.
 */
export function liveFeature(JE: { live?: Live | undefined }, feature: SwitchedFeature): () => void {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
        if (started || !feature.enabled()) return;
        started = true;
        feature.start(() => undefined);
    });
}
