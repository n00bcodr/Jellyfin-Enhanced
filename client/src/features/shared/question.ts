/**
 * @file The question before something that cannot be undone, in a window of JE's own. The browser's `confirm` never appears
 * in many TV apps, so that the answer there is always no, and elsewhere it stops the page.
 */
import { holdFocus, type FocusUi } from './modal-focus';
import questionCss from './question.css';

interface QuestionHost { t(key: string): string; core?: { ui?: FocusUi | undefined } | undefined }
/** Puts the focus into a window on the page and says when it is closed. @returns Closes it. */
export type HoldWindow = (element: HTMLElement, closed: () => void) => () => void;

/** For an owner without windows of its own to look after. */
export const holdHere = (JE: QuestionHost): HoldWindow => (element, closed) => {
    const close = (): void => {
        if (!element.isConnected) return;
        element.remove();
        release();
        closed();
    };
    const release = holdFocus(JE, element, close);
    element.querySelector('button')?.focus();
    return close;
};

/**
 * Asks. The focus is on "Cancel" first, and closing the window in any way is a no.
 * @param accept What the button that does it says, and the window's heading.
 * @returns Whether the person said yes.
 */
export function ask(JE: QuestionHost, { text, accept }: { text: string; accept: string }, hold: HoldWindow = holdHere(JE)): Promise<boolean> {
    return new Promise(resolve => {
        const element = document.createElement('div'), box = document.createElement('div');
        element.className = 'je-question';
        box.className = 'je-question-box';
        const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, words: string): HTMLElementTagNameMap[K] =>
            Object.assign(document.createElement(tag), { className, textContent: words });
        const answers = make('div', 'je-question-answers', '');
        const no = make('button', 'je-question-no', JE.t('remove_confirm_cancel')), yes = make('button', 'je-question-yes', accept);
        no.type = yes.type = 'button';
        answers.append(no, yes);
        box.append(make('h2', 'je-question-title', accept), make('p', 'je-question-text', text), answers);
        element.append(make('style', '', questionCss), box);
        document.body.appendChild(element);

        let answer = false;
        const close = hold(element, () => { resolve(answer); });
        no.addEventListener('click', close);
        // The second click of the double click that asked is no answer.
        const isAnswer = (event: MouseEvent): boolean => event.detail < 2;
        yes.addEventListener('click', event => { if (isAnswer(event)) { answer = true; close(); } });
        element.addEventListener('click', event => { if (event.target === element && isAnswer(event)) close(); });
    });
}
