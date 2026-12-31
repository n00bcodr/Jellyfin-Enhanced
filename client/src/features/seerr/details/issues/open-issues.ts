// How many open issues a title has, on its Report Issue button: what Seerr last said, and what is on its way to it.
import { bridge, identityLease, SEERR_LOG, translator, type MediaType, type TmdbId } from '../../host-details';
import { list, record } from '../domain/json';
import { INDICATOR_CSS } from './report-markup';
import { ISSUES_PER_READ, maySeeIssues } from './issue-list';
import type { CountOpen } from './issue-thread';

const JE = bridge();
const t = translator(JE);
export const INDICATOR_STYLE = 'je-issue-indicator-style';
/** With more of them than were read, the number is the least there are. */
interface OpenIssues { readonly count: number; readonly more: boolean }

/** What Seerr said, by button. One without an entry says nothing: nobody knows the number, or it is not for this user. */
const said = new WeakMap<Element, OpenIssues>();
/** By title, what each change on its way does to the number. */
const onTheWay = new Map<string, Map<string, number>>();
/** Moves on with every answer to a change: a number that was read meanwhile can be the one from before it. */
let answers = 0;
JE.session?.onUserChange?.('open-issues', () => { onTheWay.clear(); answers++; });

export const titleKey = (tmdbId: TmdbId, mediaType: MediaType): string => `${mediaType}:${tmdbId}`;
const buttonsOf = (title: string): HTMLElement[] =>
    [...document.querySelectorAll<HTMLElement>('.jellyseerr-report-issue-icon')].filter(button => button.dataset.issuesOf === title);

/** The title's open issues; null when they could not be read or are not for this user. Asked for only when the indicator is on. */
export async function readOpenIssues(tmdbId: TmdbId, mediaType: MediaType): Promise<OpenIssues | null> {
    if (!JE.pluginConfig?.JellyseerrShowIssueIndicator) return null;
    const sameAccount = identityLease(JE), before = answers;
    try {
        if (!await maySeeIssues()) return null;
        const reply = record(await JE.jellyseerrAPI?.fetchIssuesForMedia(tmdbId, mediaType, { take: ISSUES_PER_READ, filter: 'open' }));
        if (!reply || !sameAccount()) return null;
        if (before !== answers) return await readOpenIssues(tmdbId, mediaType);
        return { count: list(reply.results).length, more: reply.hasMore === true };
    } catch (error) {
        console.debug(`${SEERR_LOG} Issue Reporter: Could not read the open issues:`, error);
        return null;
    }
}

/** Shows the number on a button; `read` is what Seerr says now, if that is known. */
export function markOpenIssues(button: HTMLElement, read: OpenIssues | null): void {
    if (read) said.set(button, read);
    const known = said.get(button);
    // The indicator can have been switched off while they were read.
    if (!known || !JE.pluginConfig?.JellyseerrShowIssueIndicator) return;
    let count = known.count;
    for (const change of onTheWay.get(button.dataset.issuesOf ?? '')?.values() ?? []) count += change;
    button.querySelector('.jellyseerr-issue-count-badge')?.remove();
    button.classList.toggle('has-open-issues', count > 0);
    let tooltip = t('jellyseerr_report_issue_button');
    if (count > 0) {
        if (!document.getElementById(INDICATOR_STYLE)) {
            const style = document.createElement('style');
            style.id = INDICATOR_STYLE;
            style.textContent = INDICATOR_CSS;
            document.head.appendChild(style);
        }
        const badge = document.createElement('span'), number = `${count}${known.more ? '+' : ''}`;
        badge.className = 'jellyseerr-issue-count-badge';
        badge.textContent = count > 9 ? '9+' : number;
        button.appendChild(badge);
        tooltip = `${number} ${t('jellyseerr_issue_open', 'Open')} ${t('jellyseerr_existing_issues', 'Issues')} - ${t('jellyseerr_report_issue_button', 'Report issue')}`;
    }
    button.title = tooltip;
    button.setAttribute('aria-label', tooltip);
}

/** Counts what is on its way on the title's buttons, those of a page opened meanwhile too. With each answer they are read again. */
export function openIssueCount(tmdbId: TmdbId, mediaType: MediaType): CountOpen {
    const title = titleKey(tmdbId, mediaType);
    return (change, waiting, made) => {
        const changes = onTheWay.get(title) ?? new Map<string, number>();
        if (waiting) changes.set(change, waiting);
        else changes.delete(change);
        if (changes.size) onTheWay.set(title, changes);
        else onTheWay.delete(title);
        const buttons = buttonsOf(title);
        for (const button of buttons) {
            const known = said.get(button);
            markOpenIssues(button, known && made ? { ...known, count: known.count + made } : null);
        }
        if (made === undefined) return;
        answers++;
        if (buttons.length) void readOpenIssues(tmdbId, mediaType).then(issues => { for (const button of buttonsOf(title)) markOpenIssues(button, issues); });
    };
}
