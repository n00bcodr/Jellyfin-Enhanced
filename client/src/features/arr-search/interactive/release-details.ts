import type { ArrSearchHost } from '../host';
import type { ArrSearchRuntime } from '../runtime';
import type { ArrRelease } from '../types';

export const releaseTitle = (release: ArrRelease): string => release.title || '—';

/** What a release is: its title, facts and, when Sonarr or Radarr would not take it, why. All of it is plain text. */
export function releaseDetails(JE: ArrSearchHost, runtime: ArrSearchRuntime, release: ArrRelease): HTMLElement {
    const { el } = runtime;
    const title = el('div', 'je-as-rel-title', releaseTitle(release));
    title.title = releaseTitle(release);
    const facts = el('div', 'je-as-rel-meta');
    const fact = (text: string): void => { if (text) facts.append(el('span', 'je-as-dim', text)); };
    if (release.quality) facts.append(el('span', 'je-as-badge', release.quality));
    fact(runtime.formatSize(release.size));
    fact(runtime.formatAge(release.ageHours));
    fact(release.indexer);
    fact(release.protocol === 'torrent'
        ? JE.t('arr_search_seeders', { seeders: release.seeders ?? 0, leechers: release.leechers ?? 0 }) : release.protocol);
    fact(release.releaseGroup);
    const score = el('span', 'je-as-cf', JE.t('arr_search_cf', { score: release.customFormatScore }));
    score.title = JE.t('arr_search_cf_title');
    facts.append(score);
    fact(release.languages.join(', '));
    const main = el('div', 'je-as-rel-main');
    main.append(title, facts);
    if (release.rejections.length) {
        const rejected = el('div', 'je-as-rel-rej');
        rejected.append(runtime.icon('warning'), el('span', '', release.rejections.join(' · ')));
        main.append(rejected);
    }
    return main;
}
