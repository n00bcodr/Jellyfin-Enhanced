// An existing issue's card in the report dialog: its thread with pictures, and where Seerr accepts one, a comment box
// with Comment and (administrators only) Close or Reopen, as on Seerr's own issue page (upstream 5421beaa).
import { bridge, escaper, SEERR_LOG, translator } from '../../host-details';
import { filled, idText, record, records, str, type JsonRecord } from '../domain/json';
import { isResolved, issueDate, personName } from './issue-model';

const JE = bridge();
const escapeHtml = escaper(JE);
const t = translator(JE);
const logPrefix = `${SEERR_LOG} Issue Reporter:`;

type IssueStatus = 'open' | 'resolved';
const userName = (user: unknown): string => personName(user) || 'Someone';

/** Seerr's own picture comes through the plugin; the initial stays when there is none or it fails to load. */
function avatarHtml(user: unknown): string {
    const avatar = str(record(user)?.avatar) ?? '';
    const source = avatar.startsWith('/') ? `/JellyfinEnhanced/proxy/avatar?path=${encodeURIComponent(avatar)}` : avatar;
    const image = source ? `<img class="je-request-avatar" data-avatar-src="${escapeHtml(source)}" alt="" style="display:none" onerror="this.style.display='none'">` : '';
    return `<span class="jellyseerr-issue-avatar" aria-hidden="true">${escapeHtml(userName(user).charAt(0).toUpperCase())}${image}</span>`;
}

const UNITS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
let relative: Intl.RelativeTimeFormat | null = null;

/** "3 hours ago", in the viewer's language. */
export function timeAgo(value: unknown, now = Date.now()): string {
    const seconds = (new Date(String(value ?? '')).getTime() - now) / 1000;
    if (!Number.isFinite(seconds)) return '';
    const [unit, size] = UNITS.find(([, length]) => Math.abs(seconds) >= length) ?? ['second', 1];
    relative ??= new Intl.RelativeTimeFormat(undefined, { numeric: 'always' });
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
export function issueCardHtml(issue: JsonRecord, canSetStatus: boolean): string {
    const statusLabels: Readonly<Record<string, string>> = { 1: t('jellyseerr_issue_open', 'Open'), 2: t('jellyseerr_issue_resolved', 'Resolved') };
    const createdAt = issueDate(issue.createdAt);
    // The first comment is the description of an issue with no message of its own.
    const [first, ...rest] = records(issue.comments);
    const comments = rest.map(commentHtml).join('');
    const message = escapeHtml(filled(issue.message) ?? filled(first?.message) ?? '(No description)');
    const resolved = isResolved(issue.status);
    const statusText = statusLabels[String(issue.status)] || (resolved ? 'Resolved' : 'Open');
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
                                    <div class="jellyseerr-issue-card" data-issue-id="${id}">
                                        <div class="jellyseerr-issue-summary">${summary}${avatarHtml(issue.createdBy)}<span class="jellyseerr-issue-reporter">${escapeHtml(userName(issue.createdBy))}</span></div>
                                        <div class="jellyseerr-issue-message">${message}</div>
                                        ${comments ? `<div class="jellyseerr-issue-comments">${comments}</div>` : ''}
                                        ${reply}
                                    </div>
                                `;
}

/** Comment needs text; the status button's label follows it. */
function syncReply(card: Element): void {
    const hasText = !!card.querySelector('textarea')?.value.trim();
    const comment = card.querySelector<HTMLButtonElement>('[data-comment]');
    if (comment) comment.disabled = !hasText;
    const statusButton = card.querySelector<HTMLElement>('[data-status]');
    const label = statusButton?.querySelector('.jellyseerr-issue-button-label');
    if (label) label.textContent = statusButtonLabel(statusButton?.dataset.status, hasText);
}

/** Comment on, close or reopen an issue. Typed text goes first, so a failure never closes without it. */
async function changeIssue(button: HTMLButtonElement, canSetStatus: boolean): Promise<void> {
    const card = button.closest<HTMLElement>('.jellyseerr-issue-card');
    const input = card?.querySelector('textarea');
    const api = JE.jellyseerrAPI;
    if (!card || !input || !api) return;
    const wanted = button.dataset.status;
    const status: IssueStatus | null = wanted === 'open' || wanted === 'resolved' ? wanted : null;
    const message = input.value.trim();
    if (!status && !message) return;
    const issueId = Number(card.dataset.issueId);
    card.querySelectorAll<HTMLButtonElement>('.jellyseerr-issue-reply button').forEach(b => { b.disabled = true; });
    input.readOnly = true;
    let changed = false;
    try {
        if (message) {
            await api.replyToIssue(issueId, message);
            changed = true;
            input.value = '';
        }
        if (status) {
            await api.setIssueStatus(issueId, status);
            changed = true;
        }
    } catch (error) {
        console.error(`${logPrefix} Failed to update issue ${issueId}:`, error);
        JE.toast?.(t('jellyseerr_issue_update_error'), 4000);
    }
    const issue = changed ? record(await api.fetchIssueById(issueId)) : null;
    if (!issue) {
        input.readOnly = false;
        card.querySelectorAll<HTMLButtonElement>('[data-status]').forEach(b => { b.disabled = false; });
        syncReply(card);
        return;
    }
    const template = document.createElement('template');
    template.innerHTML = issueCardHtml(issue, canSetStatus).trim();
    const redrawn = template.content.firstElementChild;
    if (!redrawn) return;
    card.replaceWith(redrawn);
    const redrawnInput = redrawn.querySelector('textarea');
    if (redrawnInput) {
        redrawnInput.value = input.value;
        syncReply(redrawn);
    }
    JE.helpers?.hydrateAvatarImages?.(redrawn);
}

/** Lets the issue cards drawn into `body` take comments and status changes. */
export function wireIssueThread(body: Element, canSetStatus: boolean): void {
    body.addEventListener('input', event => {
        const target = event.target instanceof Element ? event.target : null;
        const card = target?.closest('.jellyseerr-issue-reply') ? target.closest('.jellyseerr-issue-card') : null;
        if (card) syncReply(card);
    });
    body.addEventListener('click', event => {
        const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.jellyseerr-issue-reply button') : null;
        if (button) void changeIssue(button, canSetStatus);
    });
}
