// The season and episode selectors of the report dialog. They stand with the dialog: what the page is about is known without
// asking, and the lists of Jellyfin fill in what can be chosen beside it.
import { apiClient, bridge, SEERR_LOG, translator } from '../../host-details';
import { filled, type JsonRecord } from '../domain/json';
import { currentPosition, inferredSeasons, isSeasonOrEpisode, reportEpisodes, reportSeasons, seriesIdOf, type ReportEpisode, type ReportSeason } from './issue-model';
import { tvControlsHtml } from './report-markup';
import { escapeHtml } from '../../../../core/ui/escape-html';

const JE = bridge();
const t = translator(JE);
const logPrefix = `${SEERR_LOG} Issue Reporter:`;

/** The lists as Jellyfin last gave them: a dialog opened again has them at once, and reads them again behind that. */
let lists = new Map<string, unknown>();
const forget = (): void => { lists = new Map(); };
JE.session?.onUserChange?.('issue-reporter-lists', forget);
// Nor is a title shown from before Spoiler Guard was switched on: heard of at once when it is pressed here, and by JE.live from elsewhere.
JE.core?.lifecycle?.register('issue-reporter-lists').addListener(window, 'je:spoiler-state-changed', forget);
JE.live?.feature({ name: 'issue-reporter-lists', first: true, answers: true, apply: forget });
/** Whether what Jellyfin called something then may still be shown. */
export function namesFromNow(): () => boolean {
    const then = lists;
    return () => then === lists;
}

/** Reads what a series or a season has. `show` gets what is known already, then what Jellyfin says if that is something else. */
async function readList<T>(parentId: string, type: 'Season' | 'Episode', fields: string, parse: (reply: unknown) => T[], open: () => boolean, show: (items: T[]) => void): Promise<void> {
    const key = `${type}:${parentId}`, before = lists.get(key) as T[] | undefined, current = namesFromNow();
    if (before) show(before);
    const client = apiClient();
    const items = parse(await client.ajax({
        type: 'GET', dataType: 'json',
        url: client.getUrl('/Items', { ParentId: parentId, IncludeItemTypes: type, SortBy: 'IndexNumber', SortOrder: 'Ascending', Fields: fields, userId: client.getCurrentUserId() ?? '' }),
    }));
    if (!open()) return;
    if (!current()) return readList(parentId, type, fields, parse, open, show);
    lists.set(key, items);
    if (JSON.stringify(items) !== JSON.stringify(before)) show(items);
}

interface Option { value: number; label: string }

/** Sets what can be chosen; `value` is chosen if it is there, else the first. */
function setOptions(select: HTMLSelectElement, options: readonly Option[], value = 0): void {
    select.replaceChildren(...options.map(option => {
        const element = document.createElement('option');
        element.value = String(option.value);
        element.textContent = option.label;
        return element;
    }));
    if (options.some(option => option.value === value)) select.value = String(value);
}

/** The number of the season or episode selector, or 0 for "all". One preset on its own page is disabled, and still counts. */
export function selectedNumber(modal: HTMLElement, selector: '#issue-season' | '#issue-episode'): number {
    return parseInt(modal.querySelector<HTMLSelectElement>(selector)?.value ?? '', 10) || 0;
}

/** Adds the selectors of a TV title, preset to the page's own position or to what was chosen before (`wanted`). */
export function buildTvControls(modal: HTMLElement, item: JsonRecord | null, open: () => boolean, wanted: { season: number; episode: number } | null): void {
    const placeholder = modal.querySelector('#jellyseerr-tv-controls-placeholder');
    if (!placeholder) return;
    placeholder.innerHTML = tvControlsHtml(escapeHtml(t('jellyseerr_report_issue_season')), escapeHtml(t('jellyseerr_report_issue_episode')));
    const seasonSelect = modal.querySelector<HTMLSelectElement>('#issue-season');
    const episodeSelect = modal.querySelector<HTMLSelectElement>('#issue-episode');
    if (!seasonSelect || !episodeSelect) return;

    const allSeasons = { value: 0, label: t('jellyseerr_select_all_seasons', 'All seasons') };
    const allEpisodes = { value: 0, label: t('jellyseerr_select_all_episodes', 'All episodes') };
    const seasonOption = (season: number): Option => ({ value: season, label: `${t('jellyseerr_report_issue_season', 'Season')} ${season}` });
    const episodeOption = ({ episodeNumber, title }: ReportEpisode): Option =>
        ({ value: episodeNumber, label: `${t('jellyseerr_report_issue_episode', 'Episode')} ${episodeNumber}${title ? ` — ${title}` : ''}` });
    setOptions(seasonSelect, [allSeasons]);
    setOptions(episodeSelect, [allEpisodes]);
    seasonSelect.disabled = true;
    episodeSelect.disabled = true;

    const position = currentPosition(item);
    if (item?.Type === 'Episode' && position.season && position.episode) {
        setOptions(seasonSelect, [seasonOption(position.season)]);
        setOptions(episodeSelect, [episodeOption({ episodeNumber: position.episode, title: filled(item.Name) ?? '' })]);
        return;
    }

    let seasons: ReportSeason[] = [];
    /** The episodes of the chosen season, which are asked for when it is chosen. */
    const showEpisodes = (episode = 0): void => {
        const chosen = seasonSelect.value, season = seasons.find(entry => String(entry.seasonNumber) === chosen);
        const still = () => open() && seasonSelect.value === chosen;
        setOptions(episodeSelect, [allEpisodes]);
        episodeSelect.disabled = !season || !!season.id;
        if (!season?.id) return;
        readList(season.id, 'Episode', 'IndexNumber,Name', reportEpisodes, still, episodes => {
            setOptions(episodeSelect, [allEpisodes, ...episodes.map(episodeOption)], Number(episodeSelect.value) || episode);
            episodeSelect.disabled = false;
        }).catch(error => {
            console.debug(`${logPrefix} Failed to fetch episodes for season ${chosen}:`, error);
            if (still()) episodeSelect.disabled = false;
        });
    };
    seasonSelect.addEventListener('change', () => { showEpisodes(); });

    // On a season's page the report is about that season.
    if (item?.Type === 'Season' && position.season) {
        seasons = [{ seasonNumber: position.season, id: filled(item.Id) }];
        setOptions(seasonSelect, [seasonOption(position.season)]);
        showEpisodes(wanted?.episode);
        return;
    }
    const showSeasons = (found: ReportSeason[]): void => {
        if (!found.length) return;
        seasons = found;
        const before = seasonSelect.value;
        setOptions(seasonSelect, [...(seasons.length > 1 ? [allSeasons] : []), ...seasons.map(season => seasonOption(season.seasonNumber))],
            Number(before) || position.season || wanted?.season);
        seasonSelect.disabled = false;
        if (seasonSelect.value !== before) showEpisodes(wanted?.episode);
    };
    const seriesId = item?.Type === 'Series' ? filled(item.Id) : item && isSeasonOrEpisode(item) ? seriesIdOf(item) : null;
    if (!seriesId) {
        showSeasons(inferredSeasons(item));
        return;
    }
    readList(seriesId, 'Season', 'IndexNumber,SeasonNumber', reportSeasons, open, found => { showSeasons(found.length ? found : inferredSeasons(item)); }).catch(error => {
        console.debug(`${logPrefix} Error fetching seasons from Jellyfin:`, error);
        // What the page itself says of them can still be chosen.
        if (open() && !seasons.length) showSeasons(inferredSeasons(item));
    });
}
