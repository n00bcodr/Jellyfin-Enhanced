/** What the magnifying glass on the Elsewhere panel shows: the countries somebody chose, with their services on each. */
import { dateLocale } from '../shared/date-locale';
import { joinRegionNames, regionOf } from './elsewhere-domain';
import type { RegionProviders, StreamingService, WatchProviders } from './elsewhere-domain';
import { closeButton, createServiceBadge, element, INK } from './elsewhere-elements';
import type { ExternalLinkFactory, Translate } from './host';
import { externalLink, safeHref } from './links';

interface SearchHost { helpers: { createExternalLink?: ExternalLinkFactory }; t: Translate; regionName(code: string): string }

/** One box for each country with something to show; first of all one that names the countries without. */
export function searchResults(host: SearchHost, data: WatchProviders, regions: readonly string[], wanted: readonly string[]): HTMLElement[] {
    const boxes: HTMLElement[] = [], without: string[] = [];
    for (const region of regions) {
        const offer = regionOf(data, region);
        const services = (offer?.flatrate ?? []).filter(service => !wanted.length || wanted.includes(service.provider_name));
        if (!offer || !services.length) { without.push(region); continue; }
        const box = regionBox(host, region, offer, services);
        if (boxes.length || without.length) box.style.marginTop = '6px';
        boxes.push(box);
    }
    if (without.length) boxes.unshift(unavailableBox(host, without));
    return boxes;
}

function unavailableBox({ t, regionName }: SearchHost, regions: readonly string[]): HTMLDivElement {
    const box = element('div', `
            margin: 0 0 6px 0;
            padding: 12px;
            border-radius: 8px;
            border: 1px solid rgba(139, 19, 19, 0.6);
            background: rgba(139, 19, 19, 0.3);
            backdrop-filter: blur(10px);
            position: relative;
        `);
    const header = element('div', 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 0;');
    const title = element('div', 'font-weight: 600; font-size: 14px; color: rgb(255, 20, 20); flex: 1;',
        t('elsewhere_panel_not_available_in_regions', { regions: joinRegionNames(regions.map(regionName), dateLocale()) }));
    const close = closeButton(box, t('awards_close'));
    close.title = t('awards_close');
    header.append(title, close);
    box.appendChild(header);
    return box;
}

function regionBox({ helpers, t, regionName }: SearchHost, region: string, { link }: RegionProviders, services: readonly StreamingService[]): HTMLDivElement {
    const box = element('div', `
            margin: 10px 0 0 0;
            padding: 12px;
            background: rgba(0, 0, 0, 0.3);
            border-radius: 8px;
            border: 1px solid rgba(255, 255, 255, 0.1);
            backdrop-filter: blur(10px);
            position: relative;
        `);
    const header = element('div', 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;');
    const title = externalLink(helpers, link || '#', { title: 'JustWatch' });
    title.textContent = t('elsewhere_panel_available_in_region', { region: regionName(region) });
    title.style.cssText = `font-weight: 600; font-size: 14px; text-decoration: none; cursor: pointer; color: ${INK}; flex: 1; text-align: left;`;
    if (link) {
        title.classList.add('elsewhere-link-reset');
        title.href = safeHref(link);
        title.style.padding = '0';
        title.style.margin = '0';
    }
    header.append(title, closeButton(box, t('awards_close')));
    const row = element('div', 'display: flex; flex-wrap: wrap; gap: 3px;');
    for (const service of services) row.appendChild(createServiceBadge(service));
    box.append(header, row);
    return box;
}
