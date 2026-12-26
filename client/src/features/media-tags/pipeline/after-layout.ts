/**
 * Makes a function that calls back once the browser has laid out what is on the page by now, and before it paints it:
 * there the boxes of new elements are read without a layout of their own, and what is written still shows in the same
 * frame. All that is asked for until then shares it. A ResizeObserver is the only way to that moment: one that starts to
 * watch an element reports it right after the next layout. Where there is no such moment (a hidden tab, an old browser)
 * it calls back at once. The callback hears whether the paint comes next: the frame's own callbacks have run by then, so
 * what is asked for with requestAnimationFrame there shows one picture later.
 */
export function createAfterLayout(): (callback: (paintIsNext: boolean) => void) => void {
    let waiting: Array<(paintIsNext: boolean) => void> = [];
    /** From the first callback until what the callbacks changed was heard: asked for then, it is for the next frame. */
    let running = false;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') observer = new ResizeObserver(run);

    function run(): void {
        observer?.disconnect();
        const batch = waiting;
        waiting = [];
        running = true;
        for (const callback of batch) try { callback(true); } catch (err) { console.warn('🪼 Jellyfin Enhanced [TagPipeline]: something to do after a layout failed:', err); }
        queueMicrotask(() => { running = false; });
    }

    return (callback) => {
        if (!observer || (document.hidden && waiting.length === 0)) {
            callback(false);
            return;
        }
        waiting.push(callback);
        if (waiting.length > 1) return;
        const watch = (): void => { observer?.observe(document.documentElement); };
        if (running) requestAnimationFrame(watch);
        else watch();
    };
}
