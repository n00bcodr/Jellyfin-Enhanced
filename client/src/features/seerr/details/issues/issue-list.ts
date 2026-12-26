// The issues Seerr already has of a title, in the report dialog: they appear page by page, as Seerr gives them.
import { bridge, SEERR_LOG, translator, type MediaType, type TmdbId } from '../../host-details';
import { idText, num, record, records, type JsonRecord } from '../domain/json';
import { groupIssues } from './issue-model';
import { answersTo, catchUp, issueCard, wireIssueThread, type CountOpen } from './issue-thread';

const JE = bridge();
const t = translator(JE);
const logPrefix = `${SEERR_LOG} Issue Reporter:`;

/** Seerr lists the issues of all titles, newest first: the dialog looks for its own title's in this many of them at most. */
export const ISSUES_PER_READ = 50;
const ISSUE_READS = 5;

/** Whether the user may see issues in Seerr. Nothing is asked for somebody who may not: the server would refuse it. */
export async function maySeeIssues(): Promise<boolean> {
    const status = record(await JE.jellyseerrAPI?.checkUserStatus());
    return status?.userFound !== false && status?.canViewIssues !== false;
}

/**
 * Reads the title's issues while the dialog is open; `found` hears of each page's in turn. Answers how many issues were
 * looked at when there are more, 0 once all were. A later page that fails leaves what was found; the first one throws.
 */
async function findIssues(tmdbId: TmdbId, mediaType: MediaType, open: () => boolean, found: (issues: JsonRecord[]) => void): Promise<number> {
    const read = async (page: number): Promise<JsonRecord | null> =>
        record(await JE.jellyseerrAPI?.fetchIssuesForMedia(tmdbId, mediaType, { take: ISSUES_PER_READ, ...(page ? { skip: page * ISSUES_PER_READ } : {}), filter: 'all' }));
    let last = await read(0), checked = 1;
    found(records(last?.results));
    while (last?.hasMore === true && checked < ISSUE_READS && open()) {
        // Once Seerr has said how many pages there are, the others are read beside each other.
        const pages = Math.min(ISSUE_READS, num(record(last.pageInfo)?.pages) ?? checked + 1);
        const replies = Array.from({ length: Math.max(1, pages - checked) }, (_, index) => read(checked + index));
        // (One that fails behind another that failed is not looked at any more.)
        for (const reply of replies) reply.catch(() => {});
        for (const reply of replies) {
            try {
                last = await reply;
            } catch (error) {
                if (open()) console.error(`${logPrefix} Failed to load existing issues:`, error);
                return checked * ISSUES_PER_READ;
            }
            checked++;
            found(records(last?.results));
        }
    }
    return last?.hasMore === true ? checked * ISSUES_PER_READ : 0;
}

/** Puts in what is missing, each before the next one that is there. What is there is not moved, and keeps what is typed in it. */
function fill<T>(parent: Element, wanted: readonly T[], there: Map<unknown, Element>, keyOf: (item: T) => unknown, make: (item: T) => Element, end: Element | null): void {
    let next = end;
    for (const item of [...wanted].reverse()) {
        const element = there.get(keyOf(item)) ?? parent.insertBefore(make(item), next);
        there.set(keyOf(item), element);
        next = element;
    }
}

function sectionOf(type: string): Element {
    const labels: Readonly<Record<string, string>> = {
        1: t('jellyseerr_report_issue_type_video', 'Video'), 2: t('jellyseerr_report_issue_type_audio', 'Audio'),
        3: t('jellyseerr_report_issue_type_subtitles', 'Subtitles'), 4: t('jellyseerr_report_issue_type_other', 'Other'),
    };
    const section = document.createElement('div'), title = document.createElement('div');
    section.className = 'jellyseerr-issue-section';
    title.className = 'jellyseerr-issue-section-title';
    title.textContent = labels[type] ?? labels[4] ?? '';
    section.append(title);
    return section;
}

/** Lists the title's issues in the dialog for as long as it is open; `seen` hears of each. */
export async function loadExistingIssues(modal: HTMLElement, tmdbId: TmdbId, mediaType: MediaType, open: () => boolean, sameAccount: () => boolean, countOpen: CountOpen, seen: (issue: JsonRecord) => void): Promise<void> {
    const body = modal.querySelector('#jellyseerr-issues-body');
    // "Loading…", until it says what came of it.
    const last = body?.querySelector('#jellyseerr-issues-loading');
    if (!body || !last) return;
    const say = (className: string, message: string): void => {
        last.removeAttribute('id');
        last.className = className;
        last.textContent = message;
    };
    // Only administrators close and reopen issues (upstream 5421beaa).
    const canSetStatus = !!JE.helpers?.isAdmin?.();
    wireIssueThread(body, sameAccount, countOpen);

    const issues: JsonRecord[] = [];
    /** As the list has them, before their comments are there. */
    let listed: JsonRecord[] = [];
    const sections = new Map<unknown, Element>(), cards = new Map<unknown, Element>();
    const draw = (): void => {
        const groups = groupIssues(issues);
        fill(body, groups, sections, group => group.key, group => sectionOf(group.key), last);
        for (const group of groups) {
            const section = sections.get(group.key);
            if (section) fill(section, group.issues, cards, issue => issue, issue => issueCard(issue, canSetStatus), null);
        }
        JE.helpers?.hydrateAvatarImages?.(body);
    };
    /** The pages are drawn in their order, each once its comments are there. */
    let drawn = Promise.resolve();
    const found = (page: JsonRecord[]): void => {
        if (!open()) return;
        // An issue reported meanwhile moves the others on by one, onto the next page.
        const fresh = page.filter(({ id }) => !idText(id) || !listed.some(other => idText(other.id) === idText(id)));
        if (!fresh.length) return;
        listed = [...listed, ...fresh];
        // The list omits comments; a failed lookup keeps what the list had.
        const full = Promise.all(fresh.map(async issue => {
            const id = Number(issue.id), answers = answersTo(id);
            try { return { id, answers, issue, whole: record(await JE.jellyseerrAPI?.fetchIssueById(issue.id)) }; }
            catch { return { id, answers, issue, whole: null }; }
        }));
        drawn = drawn.then(async () => {
            const read = await full;
            for (const { issue, whole } of read) issues.push(whole ?? issue);
            if (!open()) return;
            draw();
            for (const { id, answers, whole } of read) {
                if (whole) seen(whole);
                catchUp(id, answers, sameAccount);
            }
        });
    };
    try {
        if (!await maySeeIssues()) {
            if (open()) say('jellyseerr-issues-empty', t('jellyseerr_err_no_issue_view_permission'));
            return;
        }
        const unchecked = await findIssues(tmdbId, mediaType, open, found);
        await drawn;
        if (!open()) return;
        if (unchecked) say('jellyseerr-issues-unchecked', t('jellyseerr_issues_not_all_checked', '', { count: unchecked }));
        else if (issues.length) last.remove();
        else say('jellyseerr-issues-empty', t('jellyseerr_no_issues_yet'));
    } catch (error) {
        console.error(`${logPrefix} Failed to load existing issues:`, error);
        if (open()) say('jellyseerr-issues-empty', t('jellyseerr_load_issues_error'));
    }
}
