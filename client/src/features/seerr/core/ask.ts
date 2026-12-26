/**
 * A title asked for from Seerr: the cards, the windows and More Info show it as requested with the press, and as it was again
 * when Seerr did not take it (core/answer-first.ts). They hear of each step from the event below, and find what is on its way
 * in `asked`: a card or a window that is drawn meanwhile shows it too.
 */
import { answerFirst, type AnswerFirstHost } from '../../../core/answer-first';
import { pressOnce } from '../../../core/ui/held-key';
import type { Origin } from '../origin';
import { classifyFailure, hasRequestReason, isIdentityChange, requestErrorText, uncertainMessage } from './runtime';
import { MEDIA, REQUEST } from './status';

/** `asked`: pressed. `sent`: its turn has come (of one that waited). `made`: Seerr has it. `undone`: it has not, and everything is as before. `unsure`: `undone`, and nobody knows. */
export type AskStep = 'asked' | 'sent' | 'made' | 'undone' | 'unsure';
export const MEDIA_ASKED = 'jellyseerr-media-asked';

/** A request on its way. */
export interface Asked {
    readonly mediaType: 'movie' | 'tv';
    readonly tmdbId: string;
    readonly is4k: boolean;
    /** Others are sent before it: it does not say yet that it was requested, only that it is being requested. */
    waits?: boolean;
}
/** `status`: what the title is in Seerr by now (only with `made`). */
export interface AskedDetail extends Omit<Asked, 'waits'> { readonly step: AskStep; readonly status?: number | undefined }

export interface AskPage {
    readonly JE: AnswerFirstHost & {
        t?(key: string, params?: Readonly<Record<string, string | number>>): string;
        jellyseerrUI?: {
            isQuotaError?(error: unknown): boolean;
            showQuotaErrorDialog?(error: unknown, mediaType: 'movie' | 'tv'): Promise<unknown>;
        } | undefined;
    };
    /** Seerr's own slot, the same for all its scripts. */
    readonly own: { seerrAsked?: Asked[] };
    /** The account of now. */
    lease(): Pick<Origin, 'current'>;
}
export interface Ask extends Omit<Asked, 'tmdbId' | 'waits'> {
    readonly tmdbId: number | string;
    readonly title: string;
    send(): Promise<unknown>;
    /** Until this is over others are sent before it. */
    readonly turn?: Promise<unknown> | undefined;
    /** Seerr has it, and the page shows it. `status`: Seerr's word for the title now. */
    done?(status: number, answer: unknown): void;
    /** In the place of the sentence (many at once are told of together). */
    failed?(error: unknown): void;
    /** It is over. `made`: Seerr is known to have it. Not told when somebody else has signed in. */
    settled?(made: boolean): void;
}

/** What Seerr made of a request: waiting for somebody's yes, or on its way. */
export function statusAfter(answer: unknown, is4k: boolean): number {
    const { status, media } = (answer ?? {}) as { status?: unknown; media?: { status?: unknown; status4k?: unknown } | null };
    // The request's own word first: the title in the same answer can be from before an approval that came at once.
    if (status === REQUEST.PENDING) return MEDIA.PENDING;
    if (status === REQUEST.APPROVED) return MEDIA.PROCESSING;
    return Number(is4k ? media?.status4k : media?.status) || MEDIA.PROCESSING;
}

const askedOf = (own: AskPage['own'], mediaType: string, tmdbId: unknown, is4k: boolean): Asked | undefined =>
    own.seerrAsked?.find(asked => asked.mediaType === mediaType && asked.is4k === is4k && asked.tmdbId === String(tmdbId));
export const isAsked = (...title: Parameters<typeof askedOf>): boolean => !!askedOf(...title);
/** Asked for, and not sent yet. */
export const isWaiting = (...title: Parameters<typeof askedOf>): boolean => askedOf(...title)?.waits === true;

const isUnsure = (error: unknown): boolean => classifyFailure(error, true) === 'uncertain';

function tell(asked: Asked, step: AskStep, status?: number): void {
    const { mediaType, tmdbId, is4k } = asked;
    document.dispatchEvent(new CustomEvent<AskedDetail>(MEDIA_ASKED, { detail: { mediaType, tmdbId, is4k, step, status } }));
}

/** What the person is told when it was not made; null when a dialog says it, or it is not theirs to know. */
function sentence({ JE }: AskPage, { title, mediaType, is4k }: Ask, error: unknown): string | null {
    const t = JE.t ?? ((key: string) => key);
    const name = is4k ? `${title} (4K)` : title;
    if (JE.jellyseerrUI?.isQuotaError?.(error)) {
        void JE.jellyseerrUI.showQuotaErrorDialog?.(error, mediaType);
        return null;
    }
    if (isUnsure(error)) return `${name}: ${uncertainMessage({ t })}`;
    const what = t('jellyseerr_not_requested', { title: name });
    return hasRequestReason(error) ? `${what} ${requestErrorText({ t }, error)}` : what;
}

/** The list of what is on its way, emptied for the next account. */
function follow({ JE, own }: AskPage): Asked[] {
    const all = own.seerrAsked = [] as Asked[];
    JE.session?.onUserChange?.('seerr-asked', () => { for (const former of all.splice(0)) tell(former, 'undone'); });
    return all;
}

export function askAtOnce(page: AskPage, ask: Ask): void {
    const { JE, own } = page;
    const { mediaType, is4k } = ask, tmdbId = String(ask.tmdbId);
    const asked: Asked = { mediaType, tmdbId, is4k, waits: !!ask.turn };
    const account = page.lease();
    const all = own.seerrAsked ?? follow(page);
    const over = () => { const at = all.indexOf(asked); if (at >= 0) all.splice(at, 1); };
    const end = (step: AskStep, status?: number) => { over(); tell(asked, step, status); };
    // The pressed button goes, or can no longer be pressed: something else has the focus then.
    pressOnce();
    answerFirst(JE).press({
        key: `seerr:${mediaType}:${tmdbId}:${is4k ? '4k' : 'hd'}`,
        // (A film is asked for once; of a show each press can mean other seasons.)
        ...(mediaType === 'movie' && { state: true }),
        show() {
            all.push(asked);
            tell(asked, 'asked');
            return () => { if (all.includes(asked)) end('undone'); };
        },
        send: () => ask.send(),
        done(answer) {
            if (!account.current()) { end('undone'); return; }
            const status = statusAfter(answer, is4k);
            end('made', status);
            ask.done?.(status, answer);
            ask.settled?.(true);
        },
        failed(error) {
            if (!account.current() || isIdentityChange(error)) return null;
            ask.settled?.(false);
            if (isUnsure(error)) tell(asked, 'unsure');
            if (!ask.failed) return sentence(page, ask, error);
            ask.failed(error);
            return null;
        }
    });
    void ask.turn?.then(() => {
        asked.waits = false;
        if (all.includes(asked)) tell(asked, 'sent');
    });
}
