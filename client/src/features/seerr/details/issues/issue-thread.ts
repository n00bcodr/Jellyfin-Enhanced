// An existing issue's card in the report dialog: its thread with pictures, and where Seerr accepts one, a comment box
// with Comment and (administrators only) Close or Reopen, as on Seerr's own issue page (upstream 5421beaa).
import { apiClient, bridge, SEERR_LOG, translator } from '../../host-details';
import { filled, idText, record, records, str, type JsonRecord } from '../domain/json';
import { avatarSource } from '../../../shared/url-domain';
import { isResolved, issueDate, personName } from './issue-model';
import { answerFirst } from '../../../../core/answer-first';
import { mayHaveGoneThrough, seerrHasChanged } from '../../../shared/seerr-failure';
import { hideBrokenPictures } from '../../../../core/ui/broken-pictures';
import { escapeHtml } from '../../../../core/ui/escape-html';
import { dateLocale } from '../../../shared/date-locale';
import { isAltGr } from '../../../shared/alt-gr';

const JE = bridge();
const t = translator(JE);
const logPrefix = `${SEERR_LOG} Issue Reporter:`;

type IssueStatus = 'open' | 'resolved';
/** Whoever pressed has gone on, and is not looking at this any more. */
const FAILURE_MS = 6000;
const userName = (user: unknown): string => personName(user) || t('jellyseerr_issue_someone', 'Someone');

/** Seerr's own picture comes through the plugin; the initial stays when there is none or it fails to load. */
function avatarHtml(user: unknown): string {
    const source = avatarSource(str(record(user)?.avatar));
    const image = source ? `<img class="je-request-avatar" data-avatar-src="${escapeHtml(source)}" alt="" style="display:none" data-je-hide-broken>` : '';
    return `<span class="jellyseerr-issue-avatar" aria-hidden="true">${escapeHtml(userName(user).charAt(0).toUpperCase())}${image}</span>`;
}

const UNITS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
let relative: Intl.RelativeTimeFormat | null = null;

/** "3 hours ago", in the viewer's language. */
function timeAgo(value: unknown, now = Date.now()): string {
    const seconds = (new Date(String(value ?? '')).getTime() - now) / 1000;
    if (!Number.isFinite(seconds)) return '';
    const [unit, size] = UNITS.find(([, length]) => Math.abs(seconds) >= length) ?? ['second', 1];
    relative ??= new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'always' });
    return relative.format(Math.round(seconds / size), unit);
}

function commentHtml(comment: JsonRecord): string {
    // "Posted {time} by {name}" with the name in bold: the translation is split around it, each part escaped.
    const [before = '', after = ''] = t('jellyseerr_issue_posted', '', { time: timeAgo(comment.createdAt), name: '%NAME%' }).split('%NAME%');
    return `
                    <div class="jellyseerr-issue-comment">
                        ${avatarHtml(comment.user)}
                        <div class="jellyseerr-issue-comment-main">
                            <div class="jellyseerr-issue-comment-body">${escapeHtml(str(comment.message) ?? '')}</div>
                            <div class="jellyseerr-issue-comment-meta" title="${escapeHtml(issueDate(comment.createdAt))}">${escapeHtml(before)}<strong>${escapeHtml(userName(comment.user))}</strong>${escapeHtml(after)}</div>
                        </div>
                    </div>`;
}

/** As in Seerr, the close or reopen button says when the typed comment goes with it. */
function statusButtonLabel(next: string | undefined, withComment: boolean): string {
    return t(next === 'resolved'
        ? (withComment ? 'jellyseerr_issue_close_comment' : 'jellyseerr_issue_close')
        : (withComment ? 'jellyseerr_issue_reopen_comment' : 'jellyseerr_issue_reopen'));
}

function buttonHtml(style: 'primary' | 'secondary' | 'danger', icon: 'chat_bubble_outline' | 'refresh' | 'check_circle_outline', label: string, action: 'comment' | IssueStatus): string {
    const data = action === 'comment' ? 'data-comment disabled' : `data-status="${action}"`;
    return `<button type="button" class="jellyseerr-modal-button jellyseerr-modal-button-${style}" ${data}><span class="material-icons" aria-hidden="true">${icon}</span><span class="jellyseerr-issue-button-label">${escapeHtml(label)}</span></button>`;
}

/** One issue's card. The comment box shows only where Seerr would accept it (the server's canComment). */
function issueCardHtml(issue: JsonRecord, canSetStatus: boolean): string {
    const statusLabels: Readonly<Record<string, string>> = { 1: t('jellyseerr_issue_open', 'Open'), 2: t('jellyseerr_issue_resolved', 'Resolved') };
    const createdAt = issueDate(issue.createdAt);
    // The first comment is the description of an issue with no message of its own.
    const [first, ...rest] = records(issue.comments);
    const comments = rest.map(commentHtml).join('');
    const message = escapeHtml(filled(issue.message) ?? filled(first?.message) ?? t('jellyseerr_issue_no_description'));
    const resolved = isResolved(issue.status);
    const statusText = statusLabels[String(issue.status)] || statusLabels[resolved ? 2 : 1] || '';
    const suffix = resolved ? 'resolved' : 'open';
    const id = escapeHtml(idText(issue.id));
    const summary = `<span class="jellyseerr-pill pill-number-${suffix}">#${id}</span><span class="jellyseerr-pill pill-status-${suffix}">${escapeHtml(statusText)}</span>${createdAt ? ` <span class="jellyseerr-issue-date">${escapeHtml(createdAt)}</span>` : ''}`;
    const statusButton = !canSetStatus ? ''
        : resolved ? buttonHtml('secondary', 'refresh', statusButtonLabel('open', false), 'open')
            : buttonHtml('danger', 'check_circle_outline', statusButtonLabel('resolved', false), 'resolved');
    const placeholder = escapeHtml(t('jellyseerr_issue_add_comment'));
    const reply = issue.canComment === true ? `
                        <div class="jellyseerr-issue-reply">
                            <textarea class="jellyseerr-issue-textarea" rows="3" placeholder="${placeholder}" aria-label="${placeholder} #${id}"></textarea>
                            ${statusButton}
                            ${buttonHtml('primary', 'chat_bubble_outline', t('jellyseerr_issue_comment'), 'comment')}
                        </div>` : '';
    return `
                                    <div class="jellyseerr-issue-card" data-issue-id="${id}" data-issue-key="${escapeHtml(issueKey(issue))}">
                                        <div class="jellyseerr-issue-summary">${summary}${avatarHtml(issue.createdBy)}<span class="jellyseerr-issue-reporter">${escapeHtml(userName(issue.createdBy))}</span></div>
                                        <div class="jellyseerr-issue-message">${message}</div>
                                        ${comments ? `<div class="jellyseerr-issue-comments">${comments}</div>` : ''}
                                        ${reply}
                                    </div>
                                `;
}

/** An issue is known by its number and the database of Seerr's it is from: with another one the same number is another issue. */
export const issueKey = (issue: JsonRecord): string => [idText(issue.id) ?? '', str(issue.seerrDatabase)].filter(Boolean).join('@');
const numberIn = (id: string): number => Number(id.split('@')[0]);
const databaseIn = (id: string): string | undefined => id.split('@')[1];

/** What is on its way to Seerr, by issue: every card of it shows that besides what Seerr says. */
interface Comment { readonly key: string; readonly text: JsonRecord }
const sending = new Map<string, Comment[]>();
let comments = 0;
/** Text that Seerr did not take, by issue: it is in the box again, also in a dialog opened later. */
const unsent = new Map<string, string>();
/** Issues of a former database with such text, by title, when no dialog was open to show it: Seerr does not list them any more. */
const leftOver = new Map<string, readonly JsonRecord[]>();
/** The comments in there of which nobody knows whether Seerr took them, and how many like each there were before. */
const unsure = new Map<string, ReadonlyArray<{ readonly message: string; readonly before: number }>>();
/** What Seerr has of an issue whose status is on its way to it. */
const confirmed = new Map<string, IssueStatus>();
/** How many changes of an issue Seerr has answered, by its number alone: what was read meanwhile can be the issue from before one. */
const answered = new Map<number, number>();
JE.session?.onUserChange?.('issue-thread', () => { sending.clear(); unsent.clear(); leftOver.clear(); unsure.clear(); confirmed.clear(); answered.clear(); });
export const answersTo = (id: number): number => answered.get(id) ?? 0;
const hasAnswered = (id: string): void => { answered.set(numberIn(id), answersTo(numberIn(id)) + 1); };

const lineOf = (id: string): string => `seerr-issue:${id}`;
const cardsOf = (id: string): NodeListOf<HTMLElement> => document.querySelectorAll<HTMLElement>(`.jellyseerr-issue-card[data-issue-key="${id}"]`);
const keyOf = (card: HTMLElement): string => card.dataset.issueKey ?? '';

function elementsOf(html: string): Element[] {
    const template = document.createElement('template');
    template.innerHTML = html;
    return [...template.content.children];
}

/** Comment needs text; the status button's label follows it. */
function syncReply(card: Element): void {
    const hasText = !!card.querySelector('textarea')?.value.trim();
    const comment = card.querySelector<HTMLButtonElement>('[data-comment]');
    if (comment) {
        // Switched off, it would lose the focus to nobody: while it has it, it only says that there is nothing to send.
        const keeps = !hasText && comment === document.activeElement;
        comment.disabled = !hasText && !keeps;
        if (keeps) comment.setAttribute('aria-disabled', 'true');
        else comment.removeAttribute('aria-disabled');
    }
    const statusButton = card.querySelector<HTMLElement>('[data-status]');
    const label = statusButton?.querySelector('.jellyseerr-issue-button-label');
    if (label) label.textContent = statusButtonLabel(statusButton?.dataset.status, hasText);
}

/** Makes the card say another status. Its button stays the same one, for the focus on it. */
function showStatus(card: Element, status: IssueStatus): void {
    const resolved = status === 'resolved', former = resolved ? 'open' : 'resolved';
    for (const pill of card.querySelectorAll(`.pill-number-${former}, .pill-status-${former}`)) {
        const isStatus = pill.classList.contains(`pill-status-${former}`);
        pill.className = `jellyseerr-pill pill-${isStatus ? 'status' : 'number'}-${status}`;
        if (isStatus) pill.textContent = resolved ? t('jellyseerr_issue_resolved', 'Resolved') : t('jellyseerr_issue_open', 'Open');
    }
    const button = card.querySelector<HTMLElement>('[data-status]');
    if (!button) return;
    button.dataset.status = former;
    button.classList.toggle('jellyseerr-modal-button-secondary', resolved);
    button.classList.toggle('jellyseerr-modal-button-danger', !resolved);
    const icon = button.querySelector('.material-icons');
    if (icon) icon.textContent = resolved ? 'refresh' : 'check_circle_outline';
    syncReply(card);
}

const saysOf = (comment: Element | undefined): string => ['-body', '-meta strong'].map(part => comment?.querySelector(`.jellyseerr-issue-comment${part}`)?.textContent ?? '').join('\n');

/** Draws the comments: those Seerr has (`issue`; left out, they stay as they are), then those on their way to it. */
function showComments(card: HTMLElement, issue?: JsonRecord): void {
    let thread = card.querySelector('.jellyseerr-issue-comments');
    const own = thread ? [...thread.querySelectorAll('[data-sending]')] : [];
    const waiting = (sending.get(keyOf(card)) ?? []).flatMap(({ key, text }) => {
        const drawn = elementsOf(commentHtml(text));
        for (const comment of drawn) comment.setAttribute('data-sending', key);
        return drawn;
    });
    if (!thread && (waiting.length || issue)) {
        thread = document.createElement('div');
        thread.className = 'jellyseerr-issue-comments';
        card.insertBefore(thread, card.querySelector('.jellyseerr-issue-reply'));
    }
    if (issue) {
        // One that is there already stays, with its picture. (Of one's own only Seerr knows the picture.)
        const there = thread ? [...thread.children].filter(comment => !own.includes(comment)) : [];
        elementsOf(records(issue.comments).slice(1).map(commentHtml).join('')).forEach((comment, index) => {
            const former = there[index];
            if (former && !former.hasAttribute('data-sent') && saysOf(former) === saysOf(comment)) return;
            if (former) former.replaceWith(comment);
            else thread?.insertBefore(comment, own[0] ?? null);
        });
        for (const gone of there.slice(Math.max(0, records(issue.comments).length - 1))) gone.remove();
    }
    for (const former of own) former.remove();
    thread?.append(...waiting);
    if (!thread?.childElementCount) thread?.remove();
    JE.helpers?.hydrateAvatarImages?.(card);
}

/** Puts back what somebody typed, before what they have typed since. */
function giveBack(card: Element, text: string): void {
    const input = card.querySelector('textarea');
    if (!input) return;
    input.value = input.value.trim() ? `${text}\n\n${input.value}` : text;
    syncReply(card);
}

/** What giveBack put together, without one of its parts. */
function without(text: string, message: string): string {
    const at = `\n\n${text}\n\n`.indexOf(`\n\n${message}\n\n`);
    return at < 0 ? text : [text.slice(0, Math.max(0, at - 2)), text.slice(at + message.length + 2)].filter(Boolean).join('\n\n');
}

/** Seerr took comments after all, as `issue` shows: their text is not left in the box to be sent once more. */
function clearTaken(id: string, issue: JsonRecord): void {
    const has = records(issue.comments).slice(1), all = unsure.get(id) ?? [];
    const taken = all.filter(({ message, before }) => has.filter(comment => comment.message === message).length > before);
    if (!taken.length) return;
    if (taken.length < all.length) unsure.set(id, all.filter(comment => !taken.includes(comment)));
    else unsure.delete(id);
    const rest = (text: string): string => taken.reduce((left, { message }) => without(left, message), text);
    const kept = rest(unsent.get(id) ?? '');
    if (kept) unsent.set(id, kept);
    else unsent.delete(id);
    for (const card of cardsOf(id)) {
        const input = card.querySelector('textarea');
        if (input) input.value = rest(input.value);
        syncReply(card);
    }
}

/** An issue's card as an element, with what is on its way to Seerr. */
export function issueCard(issue: JsonRecord, canSetStatus: boolean): Element {
    const card = elementsOf(issueCardHtml(issue, canSetStatus))[0] as HTMLElement, id = keyOf(card);
    clearTaken(id, issue);
    const status = answerFirst(JE).unconfirmed(lineOf(id)), text = unsent.get(id);
    if (status === 'open' || status === 'resolved') showStatus(card, status);
    if (sending.has(id)) showComments(card);
    if (text) giveBack(card, text);
    return card;
}

const withText = (issues: readonly JsonRecord[]): readonly JsonRecord[] => issues.filter(issue => unsent.has(issueKey(issue)));
/** Seerr has another database, and the dialog with these issues is closed: the title's next one shows what was typed for them. */
export function leaveOver(title: string, issues: readonly JsonRecord[]): void { leftOver.set(title, withText(issues)); }
/** They are shown once, like those that stay in an open dialog. */
export function takeLeftOver(title: string): readonly JsonRecord[] {
    const issues = withText(leftOver.get(title) ?? []);
    leftOver.delete(title);
    return issues;
}

/**
 * How many open issues the title has. `waiting` is what a change does to the number for as long as Seerr has not answered it, 0
 * when nothing is on its way; `made`, with an answer, is what it did to the number that Seerr has.
 */
export type CountOpen = (change: string, waiting: number, made?: number) => void;

interface Thread {
    readonly sameAccount: () => boolean;
    readonly countOpen: CountOpen;
    /** Seerr has another database: the dialog reads its issues. */
    readonly renew: () => void;
    readonly me: () => string;
}

/** Reads an issue again and corrects its cards, which stay where they are. */
async function readAgain(id: string, sameAccount: () => boolean): Promise<void> {
    if (!cardsOf(id).length) return;
    const number = numberIn(id), answers = answersTo(number), issue = record(await JE.jellyseerrAPI?.fetchIssueById(number));
    if (!sameAccount()) return;
    if (answers !== answersTo(number)) return readAgain(id, sameAccount);
    const mine = databaseIn(id), its = str(issue?.seerrDatabase);
    if (!issue || (mine && its && mine !== its)) return;
    const settled = answerFirst(JE).unconfirmed(lineOf(id)) === undefined;
    for (const card of cardsOf(id)) {
        if (settled) showStatus(card, isResolved(issue.status) ? 'resolved' : 'open');
        showComments(card, issue);
    }
    clearTaken(id, issue);
}

/** An issue was read when Seerr had given that many `answers`, and drawn: one that came since is not in it. */
export function catchUp(id: string, answers: number, sameAccount: () => boolean): void {
    if (answers !== answersTo(numberIn(id))) void readAgain(id, sameAccount);
}

/** Counts a status that is on its way; with an answer, `now` is what Seerr has. */
function countStatus(id: string, count: CountOpen, now?: IssueStatus): void {
    const isOpen = (status: unknown): number => status === 'open' ? 1 : 0;
    const before = confirmed.get(id), wanted = answerFirst(JE).unconfirmed(lineOf(id)), has = now ?? before;
    if (wanted === undefined) confirmed.delete(id);
    else if (now) confirmed.set(id, now);
    count(`issue:${id}`, wanted === undefined ? 0 : isOpen(wanted) - isOpen(has), now && isOpen(now) - isOpen(before));
}

/** Says that a change did not go through, or that nobody knows whether it did; then the issue is read again. */
function notChanged(id: string, { sameAccount, renew }: Thread, error: unknown): null {
    if (!sameAccount()) return null;
    console.error(`${logPrefix} Failed to update issue ${numberIn(id)}:`, error);
    const unknown = mayHaveGoneThrough(error), changed = seerrHasChanged(error);
    JE.toast?.(t(changed ? 'seerr_changed' : unknown ? 'requests_action_outcome_unknown' : 'jellyseerr_issue_update_error'), FAILURE_MS, { failed: true });
    if (changed) renew();
    if (unknown) void readAgain(id, sameAccount);
    return null;
}

/** `last`: nothing is sent for the issue after it, so that it can be read again. */
function sendComment(id: string, message: string, last: boolean, thread: Thread): { readonly refused: boolean } {
    const { sameAccount, me } = thread;
    const outcome = { refused: false }, api = JE.jellyseerrAPI;
    const before = [...cardsOf(id)[0]?.querySelectorAll('.jellyseerr-issue-comment-body') ?? []].filter(body => body.textContent === message).length;
    const comment: Comment = { key: String(++comments), text: { message, createdAt: new Date(Date.now() - 1000).toISOString(), user: { displayName: me() } } };
    const over = (): void => {
        const left = (sending.get(id) ?? []).filter(other => other !== comment);
        if (left.length) sending.set(id, left);
        else sending.delete(id);
    };
    answerFirst(JE).press({
        key: lineOf(id),
        show() {
            unsent.delete(id);
            unsure.delete(id);
            sending.set(id, [...sending.get(id) ?? [], comment]);
            for (const card of cardsOf(id)) showComments(card);
            return () => {
                over();
                unsent.set(id, [message, unsent.get(id)].filter(Boolean).join('\n\n'));
                for (const card of cardsOf(id)) { showComments(card); giveBack(card, message); }
            };
        },
        send: () => api ? api.replyToIssue(numberIn(id), message, databaseIn(id)) : Promise.reject(new Error('Seerr is not available')),
        done() {
            hasAnswered(id);
            over();
            for (const card of cardsOf(id)) {
                const drawn = card.querySelector(`[data-sending="${comment.key}"]`);
                drawn?.removeAttribute('data-sending');
                drawn?.setAttribute('data-sent', '');
            }
            // As Seerr shows it: the name and picture it has for this person, and what others wrote meanwhile.
            if (last && sameAccount()) void readAgain(id, sameAccount);
        },
        failed(error) {
            hasAnswered(id);
            outcome.refused = true;
            if (mayHaveGoneThrough(error)) unsure.set(id, [...unsure.get(id) ?? [], { message, before }]);
            return notChanged(id, thread, error);
        }
    });
    return outcome;
}

const isTv = (): boolean => JE.core?.ui?.isTvLayout?.() === true;
/** Where a text box with the focus brings the screen's keyboard up: on a TV, and where one points with a finger. */
const typesOnScreen = (): boolean => isTv() || window.matchMedia?.('(pointer: coarse)').matches === true;

/**
 * Comment on, close or reopen an issue: the card says so with the press. Typed text goes first, so a failure never closes
 * without it. The issue number and the text are the account's that opened the dialog: nothing is sent, said or read again
 * for another one.
 */
function changeIssue(button: HTMLButtonElement, thread: Thread): void {
    const card = button.closest<HTMLElement>('.jellyseerr-issue-card');
    const input = card?.querySelector('textarea');
    const api = JE.jellyseerrAPI;
    const { sameAccount, countOpen } = thread;
    if (!card || !input || !api || !sameAccount()) return;
    const wanted = button.dataset.status;
    const status: IssueStatus | null = wanted === 'open' || wanted === 'resolved' ? wanted : null;
    const message = input.value.trim();
    if (!status && !message) return;
    const id = keyOf(card);
    let comment: { readonly refused: boolean } | null = null;
    if (message) {
        // One can go on writing. Where the box would cover the comment that was just made, the button has the focus, also after
        // a finger, which does not give it in every browser: the keyboard goes, and what is typed next is for this dialog.
        if (!status) (typesOnScreen() ? button : input).focus();
        input.value = '';
        syncReply(card);
        comment = sendComment(id, message, !status, thread);
    }
    if (!status) return;
    answerFirst(JE).press({
        key: lineOf(id),
        state: status,
        show() {
            const former: IssueStatus = status === 'open' ? 'resolved' : 'open';
            for (const each of cardsOf(id)) showStatus(each, status);
            if (!confirmed.has(id)) confirmed.set(id, former);
            countStatus(id, countOpen);
            return () => { for (const each of cardsOf(id)) showStatus(each, former); };
        },
        send: () => comment?.refused || !sameAccount() ? Promise.reject(new Error('Not sent')) : api.setIssueStatus(numberIn(id), status, databaseIn(id)),
        done() {
            hasAnswered(id);
            countStatus(id, countOpen, status);
            if (comment && sameAccount()) void readAgain(id, sameAccount);
        },
        failed(error) {
            hasAnswered(id);
            countStatus(id, countOpen, confirmed.get(id));
            // (Of a comment that did not go through it was said already.)
            if (comment?.refused) return null;
            if (comment && sameAccount() && !mayHaveGoneThrough(error)) void readAgain(id, sameAccount);
            return notChanged(id, thread, error);
        }
    });
}

/** Lets the issue cards drawn into `body` take comments and status changes, for the account that opened the dialog. */
export function wireIssueThread(body: Element, sameAccount: () => boolean, countOpen: CountOpen, renew: () => void): void {
    hideBrokenPictures(body);
    let name = '';
    // (Jellyfin's client keeps who is signed in.)
    apiClient().getCurrentUser?.().then(user => { name = str(record(user)?.Name) ?? ''; }).catch(() => {});
    const thread: Thread = { sameAccount, countOpen, renew, me: () => name };
    const replyButton = (event: Event): HTMLButtonElement | null =>
        event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.jellyseerr-issue-reply button') : null;
    body.addEventListener('input', event => {
        const target = event.target instanceof Element ? event.target : null;
        const card = target?.closest('.jellyseerr-issue-reply') ? target.closest<HTMLElement>('.jellyseerr-issue-card') : null;
        if (!card) return;
        unsent.delete(keyOf(card));
        syncReply(card);
    });
    body.addEventListener('click', event => {
        const button = replyButton(event);
        // The second click of a double click would take back what the first one did: the button says the opposite by then.
        if (button && (event as MouseEvent).detail < 2) changeIssue(button, thread);
    });
    // (JE's shortcuts leave the keys pressed in this dialog alone.)
    (body.closest('[role="dialog"]') ?? body).setAttribute('data-je-own-keys', '');
    body.addEventListener('keydown', event => {
        const keyEvent = event as KeyboardEvent;
        const { repeat, key, ctrlKey, altKey, metaKey } = keyEvent;
        const button = replyButton(event);
        // So would a key that is held down.
        if (repeat && (key === 'Enter' || key === ' ') && button) event.preventDefault();
        // What is typed on Comment begins the next one, and lands in the box. (A remote has digits, but no letters;
        // AltGr reaches the browser as Ctrl+Alt or Alt, and still writes a sign.)
        const typed = key.length === 1 && key !== ' ' && !metaKey && (isAltGr(keyEvent) || (!ctrlKey && !altKey)) && !(isTv() && /\d/.test(key));
        if (typed && button?.matches('[data-comment]')) button.closest('.jellyseerr-issue-card')?.querySelector('textarea')?.focus();
    });
}
