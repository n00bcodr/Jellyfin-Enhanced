import type { PipelineFns, PipelineState } from './state';

/** What the server could not be asked is asked again after the first pause; each question that fails then makes the next one longer. */
const RETRY_MS = [30_000, 60_000, 120_000, 300_000];

/**
 * When the server could not be asked for tags: the next question. That it failed says nothing of any title, so the cards keep
 * what they show, and as long as one near the screen waits for an answer the next question is planned, for when the first of
 * them is due. One timer for the page, and no question while the browser tab is out of sight: one that is due by then is
 * asked when it is shown.
 * @param s - The pipeline's shared mutable state (state.ts).
 * @param deps - The other pipeline modules' functions, filled in by createTagPipeline before any of them runs.
 */
export function createAskAgain(s: PipelineState, deps: PipelineFns) {
    /** The end of the pause (performance.now()). */
    let pausedUntil = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    /**
     * A question failed.
     * @param cards - The ones that waited for tag data. (Of an entry it is noted with the item, held-entries.ts.)
     */
    function askLater(cards: Iterable<HTMLElement>): void {
        const now = performance.now();
        for (const el of cards) s.failed.add(el);
        if (pausedUntil <= now) pausedUntil = now + (RETRY_MS[Math.min(s.failures++, RETRY_MS.length - 1)] ?? 0);
        planQuestion(now);
    }

    /**
     * Set the timer for the card near the screen that is due first, one that was due before now (always, if its tags are of the
     * last visit) as soon as the pause is over; none when no card waits.
     * @param asked - When all that was due by then was asked for: what still is has no card to be seen, and is asked for as one comes.
     */
    function planQuestion(now = performance.now(), asked?: number): void {
        if (timer) clearTimeout(timer);
        timer = null;
        if (document.hidden) {
            document.addEventListener('visibilitychange', onShown, { once: true });
            return;
        }
        const due = s.failed.size > 0 ? now : Math.min(...deps.idsNearScreen().map(deps.unansweredDueAt).filter((at) => asked === undefined || at > asked));
        if (due < Infinity) timer = setTimeout(ask, Math.max(0, Math.ceil(Math.max(due, pausedUntil) - now)));
    }

    const onShown = (): void => { planQuestion(); };

    function ask(): void {
        if (document.hidden) {
            planQuestion();
            return;
        }
        timer = null;
        pausedUntil = 0;
        const now = performance.now(), cards = new Set(s.failed);
        s.failed.clear();
        deps.lookAgain(cards, now);
        planQuestion(now, now);
    }

    return { askLater, planQuestion };
}
