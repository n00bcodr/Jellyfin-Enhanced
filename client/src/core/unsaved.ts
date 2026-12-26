/**
 * "Is something on this page not saved?": sent to the window before JE loads the page again; whoever has something prevents
 * the default. Not `beforeunload`: Jellyfin takes that for the end of the page, stops its notices to the administrator and
 * reports what plays on another device as stopped.
 */
export const UNSAVED_QUESTION = 'je:unsaved';

/** Left on the window by pages that answer UNSAVED_QUESTION: those of an older build know only `beforeunload`. */
type Answering = Window & { jeAnswersUnsaved?: boolean };

/** The question for a page whose settings pages can be of an older build than this file. */
export const questionTheyKnow = (): string => (window as Answering).jeAnswersUnsaved ? UNSAVED_QUESTION : 'beforeunload';

/** While `unsaved` says so, the browser asks before it leaves the page, and JE does not load it again. Without a signal: as long as the document lives. */
export function warnWhileUnsaved(unsaved: () => boolean, signal: AbortSignal = new AbortController().signal): void {
    const answer = (event: Event): void => {
        if (!unsaved()) return;
        event.preventDefault();
        (event as BeforeUnloadEvent).returnValue = '';
    };
    (window as Answering).jeAnswersUnsaved = true;
    window.addEventListener('beforeunload', answer, { signal });
    window.addEventListener(UNSAVED_QUESTION, answer, { signal });
}
