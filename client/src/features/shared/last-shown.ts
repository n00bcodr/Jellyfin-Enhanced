/**
 * A failure takes nothing off the screen that was right a moment ago: the rows stay, and over them stands what the page says
 * when that list cannot be read.
 */
import type { KeptPages } from '../../core/live';
import { escapeHtml } from '../../core/ui/escape-html';
import { errorStatus } from './seerr-failure';

/**
 * Whether a failed read says nothing about what is shown: no answer, a service or Jellyfin that is away. A refusal (signed
 * out, no permission, gone) does, and what it is about must not stay.
 */
export function isAway(error: unknown): boolean {
    const status = errorStatus(error);
    return status === null || status === 408 || status === 429 || status >= 500;
}
/** When something nobody answered for is asked for again by itself while its page is open (ms, each after the one before). */
export const ASK_AGAIN = [5_000, 30_000, 120_000];
/** Whether what the server said at `at` (0: nothing is shown) stays on the screen after this failure: nothing has changed since then that decides what the user may see. */
export function outlasts(kept: Pick<KeptPages, 'since'> | undefined, error: unknown, at: number): boolean {
    return at > 0 && isAway(error) && !(kept && at < kept.since);
}

const LINE = 'class="je-not-updated" role="status" style="margin: 0 0 1em; opacity: 0.8;"';
/**
 * The line over a list for that notice (plain text). It is always there, hidden while there is nothing to say: the list keeps
 * its place in the markup, and with it its elements, and a screen reader hears the notice when it comes. `again`: the button
 * (markup) that asks once more, for a page that has none of its own.
 */
export const notUpdatedHtml = (text: string | null, again = ''): string => (text === null ? `<p ${LINE} hidden></p>` : `<p ${LINE}>${escapeHtml(text)} ${again}</p>`);

/** The same line as an element. `again`: the button for a page that has none of its own. What it says already is not said twice. */
export function notUpdatedLine(again?: { readonly label: string; press(): void }): { readonly line: HTMLElement; say(text: string | null): void } {
    const holder = document.createElement('div');
    holder.innerHTML = notUpdatedHtml(null);
    const line = holder.firstElementChild as HTMLElement, sentence = document.createElement('span');
    line.append(sentence);
    if (again) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'emby-button raised';
        button.textContent = again.label;
        button.addEventListener('click', again.press);
        line.append(' ', button);
    }
    return { line, say(text) { if (sentence.textContent !== (text ?? '')) sentence.textContent = text ?? ''; line.hidden = text === null; } };
}
