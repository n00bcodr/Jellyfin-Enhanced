import type { MountLifecycle } from '../engine/lifecycle';

/**
 * Runs `work` once `element` is on screen, or less than a screen below it: with everything else at once, the lists of
 * all users were read, twice, each time the page opened, and most visits never look at one.
 *
 * Where the browser cannot tell, it runs at once.
 * @returns Stops waiting, for a caller that has newer work for the same place.
 */
export function whenSeen(element: Element, lifecycle: MountLifecycle, work: () => void): () => void {
    if (typeof IntersectionObserver !== 'function') {
        work();
        return () => { /* it has run */ };
    }
    const observer = lifecycle.track(new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        observer.disconnect();
        work();
    }, { rootMargin: '0px 0px 100% 0px' }));
    observer.observe(element);
    return () => observer.disconnect();
}
