import { apiClient } from '../host';
import { isRecord } from '../pipeline/dto';

// The Leaving soon page's On hold and Recently removed sections (upstream c917329b, extras/leavingsoon-page.js): for an
// administrator on Reclaimerr, the cleanup candidates and scheduled deletions Reclaimerr holds back (with its reason codes
// or the schedule's last error) and the last 30 days of removals, from GET reclaimerr/overview. leaving-soon-page.ts
// draws the list first and fills these in after, so a slow answer never delays it.

/** Why Reclaimerr holds a deletion back: its blocker code and the season or episode it names. */
export interface OverviewReason {
    code: string;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
}

/** A cleanup candidate or scheduled deletion that is held back (blocked) or failed. */
export interface OverviewHeld {
    kind: string;
    title: string;
    year?: number | null;
    scope?: string | null;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    state: string;
    reasons: OverviewReason[];
    error?: string | null;
    size?: number | null;
    /** The Jellyfin item, when this server has the title. */
    itemId?: string | null;
}

/** A removal of the last 30 days (Reclaimerr's candidate.deleted and candidate.moved events). */
export interface OverviewRemoved {
    action: string;
    at?: string | null;
    title: string;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    /** One version of a movie was removed. */
    version?: boolean;
}

/** The answer of reclaimerr/overview: what could not be read (with Reclaimerr's reason), the holds and the removals. */
export interface ReclaimerrOverview {
    problems: string[];
    held: OverviewHeld[];
    removed: OverviewRemoved[];
}

/** What the sections need from the page: its translations, escaping and the shared formatting. */
export interface OverviewPainter {
    t(key: string, params?: Readonly<Record<string, unknown>>): string;
    esc(value: unknown): string;
    /** A season, an episode or one movie version, as the request cards say it; empty for a whole title. */
    scopeLabel(row: { scope?: string | null; seasonNumber?: number | null; episodeNumber?: number | null }): string;
    relativeDate(value: string): string;
    formatSize(bytes: number | null | undefined): string;
    /** Opens the item from the row's title. */
    linkTo(el: HTMLElement, itemId: string | null | undefined): void;
}

const records = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.filter(isRecord) : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;

/** The overview as the page reads it: unknown fields dropped, a wrong shape is an empty part. */
function overviewOf(value: unknown): ReclaimerrOverview {
    const data = isRecord(value) ? value : {};
    return {
        problems: Array.isArray(data.problems) ? data.problems.filter((p): p is string => typeof p === 'string' && p !== '') : [],
        held: records(data.held).map((h) => ({
            kind: text(h.kind),
            title: text(h.title),
            year: num(h.year),
            scope: text(h.scope) || null,
            seasonNumber: num(h.seasonNumber),
            episodeNumber: num(h.episodeNumber),
            state: text(h.state),
            reasons: records(h.reasons).map((r) => ({ code: text(r.code), seasonNumber: num(r.seasonNumber), episodeNumber: num(r.episodeNumber) })),
            error: text(h.error) || null,
            size: num(h.size),
            itemId: text(h.itemId) || null,
        })),
        removed: records(data.removed).map((r) => ({
            action: text(r.action),
            at: text(r.at) || null,
            title: text(r.title),
            seasonNumber: num(r.seasonNumber),
            episodeNumber: num(r.episodeNumber),
            version: r.version === true,
        })),
    };
}

/** Reclaimerr's holds and recent removals; null when they cannot be read, which clears the sections. */
export async function loadOverview(fresh: boolean, log: string): Promise<ReclaimerrOverview | null> {
    try {
        const client = apiClient();
        return overviewOf(await client.ajax({ type: 'GET', url: client.getUrl('JellyfinEnhanced/reclaimerr/overview') + (fresh ? '?fresh=true' : ''), dataType: 'json' }));
    } catch (err: unknown) {
        console.debug(log, 'could not load the holds and removals:', err);
        return null;
    }
}

/** Why a deletion is held, in words: Reclaimerr's reason code (an unknown one is said generically), with the season or episode it names. */
function holdText(reason: OverviewReason, p: OverviewPainter): string {
    const key = `leavingsoon_hold_${reason.code}`;
    const said = p.t(key);
    const base = said && said !== key ? said : p.t('leavingsoon_hold_unknown');
    const where = reason.episodeNumber != null && reason.seasonNumber != null ? p.t('leavingsoon_scope_episode', { season: reason.seasonNumber, episode: reason.episodeNumber })
        : reason.seasonNumber != null ? p.t('leavingsoon_scope_season', { season: reason.seasonNumber }) : '';
    return where ? `${base} (${where})` : base;
}

/** A row of the holds or removals lists: the title (opens the item when this server has it), a state chip and the details under it. */
function overviewRow(p: OverviewPainter, title: string, itemId: string | null | undefined, year: number | null | undefined, chipText: string, chipLevel: string, details: readonly string[]): HTMLElement {
    const el = document.createElement('div');
    el.className = 'je-ls-row';
    el.innerHTML = `<div class="je-ls-name${itemId ? ' focusable' : ' plain'}"${itemId ? ' role="link" tabindex="0"' : ''} title="${p.esc(title)}">${p.esc(title)}</div>`
        + (year ? `<span class="je-ls-year">(${p.esc(year)})</span>` : '')
        + `<span class="je-ls-chip ${p.esc(chipLevel)}">${p.esc(chipText)}</span>`
        + (details.length ? `<div class="je-ls-sub">${p.esc(details.join(' · '))}</div>` : '');
    if (itemId) { el.dataset.key = itemId; p.linkTo(el, itemId); }
    return el;
}

/** A titled section of rows. */
function rowsSection(p: OverviewPainter, icon: string, title: string, rows: readonly HTMLElement[]): HTMLElement {
    const sec = document.createElement('div');
    sec.className = 'je-ls-section';
    sec.innerHTML = `<h3><span class="material-icons" aria-hidden="true">${p.esc(icon)}</span>${p.esc(title)}</h3>`;
    const list = document.createElement('div');
    list.className = 'je-ls-rows';
    list.append(...rows);
    sec.appendChild(list);
    return sec;
}

/** Draw the holds and recent removals (the last answer, or nothing) into `host`. */
export function paintOverview(host: HTMLElement, overview: ReclaimerrOverview | null, p: OverviewPainter): void {
    host.textContent = '';
    if (!overview) return;
    for (const problem of overview.problems) {
        const note = document.createElement('div');
        note.className = 'je-ls-notice';
        note.textContent = p.t('leavingsoon_overview_problem', { reason: problem });
        host.appendChild(note);
    }
    if (overview.held.length) {
        host.appendChild(rowsSection(p, 'pause_circle', p.t('leavingsoon_held_title', { count: overview.held.length }), overview.held.map((h) => {
            // A candidate's title already ends in its season or episode ("S01E02"), a scheduled deletion's does not; one movie version is named either way.
            const scope = h.scope === 'version' ? p.t('leavingsoon_scope_version') : h.kind === 'schedule' ? p.scopeLabel(h) : '';
            const details = [scope, ...h.reasons.map((r) => holdText(r, p)), h.error ?? '', p.formatSize(h.size)].filter(Boolean);
            const failed = h.state === 'failed';
            return overviewRow(p, h.title, h.itemId, h.year, p.t(failed ? 'leavingsoon_held_failed' : 'leavingsoon_held_blocked'), failed ? 'urgent' : 'warn', details);
        })));
    }
    if (overview.removed.length) {
        host.appendChild(rowsSection(p, 'history', p.t('leavingsoon_removed_title', { count: overview.removed.length }), overview.removed.map((r) => {
            const scope = r.version ? p.t('leavingsoon_scope_version')
                : p.scopeLabel({ ...r, scope: r.episodeNumber != null ? 'episode' : r.seasonNumber != null ? 'season' : '' });
            const details = [scope, r.at ? p.relativeDate(r.at) : ''].filter(Boolean);
            const moved = r.action === 'moved';
            return overviewRow(p, r.title, null, null, p.t(moved ? 'leavingsoon_removed_moved' : 'leavingsoon_removed_deleted'), moved ? 'soon' : 'ok', details);
        })));
    }
}
