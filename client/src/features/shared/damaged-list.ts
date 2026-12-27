/**
 * @file A list of the person whose file on the server is damaged (Hidden Content, Spoiler Guard): the server leaves it where
 * it is and refuses it until it is repaired, or until its owner starts it anew from here.
 */
import { setIdle } from './idle-control';
import { errorStateHtml } from './page-chrome';
import { ask, holdHere, type HoldWindow } from './question';

interface DamagedAnswer { damaged: true; readable?: unknown }
/** Whether the body of a refusal says so: asking again is no help then. */
export const saysDamaged = (body: unknown): body is DamagedAnswer => typeof body === 'object' && body !== null && 'damaged' in body && body.damaged === true;

/** The body of a refusal: JE's own requests carry it, Jellyfin's ApiClient hands out the whole answer. */
export async function refusalBody(error: unknown): Promise<unknown> {
    const refusal = Object(error) as { responseJSON?: unknown; json?: unknown; clone?(): unknown };
    if (typeof refusal.json !== 'function') return refusal.responseJSON;
    // A body can be read once, and a save and the removal that waited for it can have the same refusal: each reads a copy.
    try { return await ((refusal.clone?.() ?? refusal) as { json(): Promise<unknown> }).json(); } catch { return undefined; }
}

type NoticeHost = Parameters<typeof holdHere>[0] & { toast?(message: string, duration?: number, options?: { failed?: boolean }): unknown };
/**
 * The way out. The person is asked first: what cannot be read any more is not on the new list.
 * @param startAnew Does it; false when it could not.
 * @param why What is wrong, already translated, where nothing else on the page says it.
 * @returns Whether the list was started anew.
 */
export async function offerAnew(JE: NoticeHost, startAnew: () => Promise<boolean>, hold: HoldWindow = holdHere(JE), why = ''): Promise<boolean> {
    if (!await ask(JE, { text: `${why} ${JE.t('start_anew_confirm')}`.trim(), accept: JE.t('start_anew') }, hold)) return false;
    const done = await startAnew();
    if (!done) JE.toast?.(JE.t('start_anew_failed'), 5000, { failed: true });
    return done;
}

/**
 * What stands in place of the list, with the way out.
 * @param text What is wrong, already translated.
 */
export function damagedNotice(JE: NoticeHost, text: string, startAnew: () => Promise<boolean>, hold?: HoldWindow): HTMLElement {
    const notice = document.createElement('div');
    notice.className = 'je-damaged-list';
    notice.innerHTML = errorStateHtml(text, JE.t('start_anew'));
    notice.querySelector('button')?.addEventListener('click', event => { void press(event.currentTarget as HTMLButtonElement); });
    async function press(button: HTMLButtonElement): Promise<void> {
        await offerAnew(JE, () => { setIdle(button, true); return startAnew(); }, hold);
        setIdle(button, false);
    }
    return notice;
}
