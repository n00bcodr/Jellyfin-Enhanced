/** Admin-only Sonarr/Radarr/Bazarr links (with library status) on item details. */
import { escapeHtml } from '../../core/ui/escape-html';
import { api, bridge, hasApi } from './host';
import type { ArrLinksBridge } from './host';
import type { Undo } from '../../core/live';
import { hashItemId, lookupDetailsItem, sessionLease, visibleDetailPage } from './page';
import { onDetailsDrawn, onDetailsRedrawn } from '../shared/details-drawn';
import { externalLinkIconSize } from '../shared/external-link-size';
import { flatLink } from '../shared/flat-link';
import { liveFeature } from '../shared/live-feature';
import { externalLink, placeLinks, removeLinks } from './links';
import {
    decodeInstanceErrors, decodeRadarrMatches, decodeSonarrMatches, enabledInstances, linkedFilmId, numberIn,
    radarrDropdownItems, singleRadarrLink, singleSonarrLink, sonarrDropdownItems
} from './arr-domain';
import type { ArrInstance, ArrStatus, DropdownItem, FromServer, InstanceError, RadarrMatch, SonarrMatch } from './arr-domain';
import { mappedUrl, parseUrlMappings } from '../shared/arr-url-mappings';
import { createCustomElement } from '../shared/dom';

const JE = bridge<ArrLinksBridge>('Arr links');
const logPrefix = '🪼 Jellyfin Enhanced: Arr Links:';
/** A dropdown as a whole: its .arr-link is only the toggle inside it. */
const LINKS = '.arr-dropdown, .arr-link';
const IN_USE = '.arr-dropdown.open, .arr-link:focus, .arr-dropdown-item:focus';
/** How long a complete answer counts for the next visits: a film is added to Radarr, or its download ends, meanwhile. */
const KEPT_MS = 5 * 60 * 1000;
/**
 * What the servers said about a title. `until`: a visit from then on asks again, and what is known is there meanwhile; 0
 * when an instance or the lookup failed. `matches` is another list only when something in it is new.
 */
interface Answer<Match> { matches: Match[]; until: number; state: 'counts' | 'ended' | 'asking' }
interface Source<Match extends FromServer> {
    readonly kind: 'Sonarr' | 'Radarr'; readonly path: string; readonly answers: Map<string, Answer<Match>>;
    /** The first lookup of a title: a page left before it ended and opened again waits for the same one. */
    readonly first: Map<string, Promise<Answer<Match>>>;
    decode(data: unknown, address: string): Match[];
    addressOf(match: Match): string | null;
}
const serverAddress = () => (hasApi() && typeof api().serverAddress === 'function' ? api().serverAddress?.() ?? window.location.origin : window.location.origin);

/** The administrator's servers, as they are set now. */
function readServers() {
    const config = JE.pluginConfig, address = serverAddress();
    // Multi-instance support, dropping disabled entries; falls back to the
    // legacy single fields below.
    const sonarr: ArrInstance[] = enabledInstances(config.SonarrInstances, 'Sonarr', address);
    const radarr: ArrInstance[] = enabledInstances(config.RadarrInstances, 'Radarr', address);
    if (sonarr.length === 0 && config.SonarrUrl) {
        const legacyUrl = mappedUrl(parseUrlMappings(config.SonarrUrlMappings || ''), config.SonarrUrl, address);
        if (legacyUrl) sonarr.push({ name: 'Sonarr', url: legacyUrl });
    }
    if (radarr.length === 0 && config.RadarrUrl) {
        const legacyUrl = mappedUrl(parseUrlMappings(config.RadarrUrlMappings || ''), config.RadarrUrl, address);
        if (legacyUrl) radarr.push({ name: 'Radarr', url: legacyUrl });
    }
    return { sonarr, radarr, bazarr: mappedUrl(parseUrlMappings(config.BazarrUrlMappings || ''), config.BazarrUrl, address) };
}

function initializeArrLinksScript(undo: Undo): () => void {
    // Surface stored-config corruption to the admin.
    const reported = new Set<string>();
    function reportCorruption(): void {
        for (const kind of ['Sonarr', 'Radarr'] as const) {
            if (!JE.pluginConfig[`${kind}InstancesCorrupt`]) { reported.delete(kind); continue; }
            if (reported.has(kind)) continue;
            reported.add(kind);
            JE.toast?.(JE.t('arr_links_config_corrupt', { source: kind }), undefined, { failed: true });
            console.error(`${logPrefix} ${kind}Instances stored JSON is corrupt.`);
        }
    }
    reportCorruption();

    /** The lookup that is under way: whether its links can still go to the page it was started for. */
    let running: (() => boolean) | null = null;
    let rescan = false; // a scan dropped while it can runs once it has finished
    let debounceTimer: number | null = null;
    let stopped = false;
    /** Rises with every change of the settings or the account: a lookup from before it adds nothing. */
    let revision = 0;
    /** The links on the page are from before a change: they stay until the new ones take their place. */
    let outdated = false;
    let servers = readServers();
    const sonarr: Source<SonarrMatch> = { kind: 'Sonarr', path: '/arr/series-slugs?tvdbId=', answers: new Map(), first: new Map(), decode: decodeSonarrMatches, addressOf: match => match.instanceUrl };
    const radarr: Source<RadarrMatch> = { kind: 'Radarr', path: '/arr/movie-instances?tmdbId=', answers: new Map(), first: new Map(), decode: decodeRadarrMatches, addressOf: match => match.url };
    /** Which answer the links in a row are from, and what it said then. */
    const builtFrom = new WeakMap<Element, { answer: Answer<unknown>; matches: readonly unknown[] }>();
    /** The links on the page can be from before the newest answer. */
    let aged = false;
    /** The link that had the focus when the page was left: Jellyfin gives it back as the page is shown again. Nobody is at it yet. */
    let givenBack: Element | null = null;

    const SONARR_ICON_URL = JE.cdn.selfhst('svg/sonarr.svg');
    const RADARR_ICON_URL = JE.cdn.selfhst('svg/radarr-light-hybrid-light.svg');
    const BAZARR_ICON_URL = JE.cdn.selfhst('svg/bazarr.svg');
    const styleId = 'arr-links-styles';
    if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = ARR_LINKS_CSS;
        document.head.appendChild(style);
        undo(() => { style.remove(); });
    }

    // One toast per failure kind per session, and per distinct instance error.
    const toastedGlobalFailure = { sonarr: false, radarr: false };
    const toastedInstanceErrors = new Set<string>();
    // JE.toast renders HTML: admin-set names and upstream reasons are escaped.
    function surfaceInstanceErrors(kind: 'Sonarr' | 'Radarr', errors: InstanceError[] | undefined): void {
        if (!errors || errors.length === 0) {
            // Everything that was failing has recovered: the same error may toast again.
            for (const key of [...toastedInstanceErrors]) if (key.startsWith(kind + '|')) toastedInstanceErrors.delete(key);
            return;
        }
        const seenThisTick = new Set<string>();
        for (const err of errors) {
            const key = `${kind}|${err.instanceName}|${err.reason}`;
            seenThisTick.add(key);
            if (toastedInstanceErrors.has(key)) continue;
            toastedInstanceErrors.add(key);
            if (typeof JE.toast === 'function') {
                JE.toast(JE.t('arr_links_instance_failed', { source: escapeHtml(kind), name: escapeHtml(err.instanceName || JE.t('requests_unknown')), reason: escapeHtml(err.reason) }), undefined, { failed: true });
            }
            console.warn(`${logPrefix} ${kind} instance "${err.instanceName}" error: ${err.reason}`);
        }
        // Self-heal: drop entries for errors that did not reappear.
        for (const key of [...toastedInstanceErrors]) if (key.startsWith(kind + '|') && !seenThisTick.has(key)) toastedInstanceErrors.delete(key);
    }
    function surfaceGlobalFailure(kind: 'Sonarr' | 'Radarr', detail: unknown): void {
        const flag = kind === 'Sonarr' ? 'sonarr' : 'radarr';
        if (toastedGlobalFailure[flag]) return;
        toastedGlobalFailure[flag] = true;
        if (typeof JE.toast === 'function') JE.toast(JE.t('arr_links_lookup_failed', { source: escapeHtml(kind) }), undefined, { failed: true });
        console.warn(`${logPrefix} ${kind} lookup backend failed:`, detail);
    }

    /** Asks the servers about a title. Of one that does not answer, what it said before still counts; nothing is ever guessed. */
    async function ask<Match extends FromServer>({ kind, path, answers, decode, addressOf }: Source<Match>, id: string, answer: Answer<Match>): Promise<Answer<Match>> {
        const asked = revision, order = (kind === 'Sonarr' ? servers.sonarr : servers.radarr).map(server => server.url);
        const place = (match: Match) => order.indexOf(addressOf(match) ?? '');
        try {
            const data = await JE.core.api.plugin(path + encodeURIComponent(id));
            // (Asked for by the person before, or of other servers: nothing of it is told to the next one, or kept.)
            if (revision !== asked) return answer;
            // A cleared transient failure may toast again later.
            toastedGlobalFailure[kind === 'Sonarr' ? 'sonarr' : 'radarr'] = false;
            const errors = decodeInstanceErrors(data) ?? [];
            surfaceInstanceErrors(kind, errors);
            const said = decode(data, serverAddress());
            const kept = answer.matches.filter(({ server }) => errors.some(error => error.server === server) && !said.some(match => match.server === server));
            const matches = [...said, ...kept];
            if (kept.length) matches.sort((a, b) => place(a) - place(b));
            if (JSON.stringify(matches) !== JSON.stringify(answer.matches)) answer.matches = matches;
            answer.until = errors.length ? 0 : Date.now() + KEPT_MS;
        } catch (e) {
            // (Somebody who signs out ends the lookup.)
            if (revision !== asked) return answer;
            surfaceGlobalFailure(kind, e);
        }
        answer.state = 'counts';
        answers.set(id, answer);
        return answer;
    }
    /** The servers' answer about a title. One that has ended is given at once; the links follow when the new one says something else. */
    async function lookUp<Match extends FromServer>(source: Source<Match>, id: string): Promise<Answer<Match>> {
        const known = source.answers.get(id);
        if (!known) {
            const first = source.first.get(id) ?? ask(source, id, { matches: [], until: 0, state: 'counts' });
            source.first.set(id, first);
            return first;
        }
        if (known.state === 'ended') {
            const { matches } = known, asked = revision;
            known.state = 'asking';
            void ask(source, id, known).then(() => {
                if (known.matches === matches || revision !== asked) return;
                aged = true;
                noLinks = null;
                scheduleArrLinks();
            });
        }
        return known;
    }

    const ICON_URLS: Readonly<Record<string, string>> = {
        'arr-link-sonarr': SONARR_ICON_URL,
        'arr-link-radarr': RADARR_ICON_URL,
        'arr-link-bazarr': BAZARR_ICON_URL,
    };
    const asText = () => !!JE.pluginConfig.ShowArrLinksAsText;
    function iconImage(iconClass: string, alt: string): HTMLImageElement | null {
        const iconUrl = Object.prototype.hasOwnProperty.call(ICON_URLS, iconClass) ? ICON_URLS[iconClass] : undefined;
        if (!iconUrl) return null;
        const img = document.createElement('img');
        img.src = iconUrl;
        img.alt = alt;
        img.className = 'arr-link-img';
        const iconSize = externalLinkIconSize();
        img.style.width = `${iconSize}px`;
        img.style.height = `${iconSize}px`;
        return img;
    }
    function createLinkButton(label: string, url: string, iconClass: string, status: ArrStatus | null = null, badge = '', tooltip = ''): HTMLAnchorElement {
        const statusClass = status ? ` arr-link--${status}` : '';
        const button = externalLink(JE.helpers, url, { title: tooltip || label, className: `button-link emby-button arr-link${statusClass}` });
        if (asText()) {
            button.textContent = label;
            // Badge in text mode so status is visible without hovering
            if (badge) {
                const badgeEl = document.createElement('span');
                badgeEl.className = `arr-badge arr-badge--${status || 'missing'}`;
                badgeEl.textContent = badge;
                button.appendChild(badgeEl);
            }
        } else {
            // <img> sits inline exactly like Jellyfin's own external link icons
            const img = iconImage(iconClass, label);
            if (img) button.appendChild(img);
        }
        return button;
    }
    function createDropdown(label: string, iconClass: string, items: DropdownItem[]): HTMLSpanElement {
        const wrapper = document.createElement('span');
        wrapper.className = 'arr-dropdown';
        // Theme-aware colours, captured when the menu is created. (Without a theme JE knows, Jellyfin's own: dark in light ones.)
        const ink = (alpha: number): string => `rgba(var(--jf-palette-text-primaryChannel, 255 255 255) / ${alpha})`;
        const themeVars = JE.themer?.getThemeVariables?.() || {};
        wrapper.style.setProperty('--arr-menu-bg', themeVars.secondaryBg || 'rgba(20,20,28,0.98)');
        wrapper.style.setProperty('--arr-menu-text', JE.themer?.activeTheme?.key !== 'default' && themeVars.textColor || ink(1));
        wrapper.style.setProperty('--arr-menu-border', ink(0.2));
        wrapper.style.setProperty('--arr-menu-hover', ink(0.1));
        wrapper.style.setProperty('--arr-menu-muted', ink(0.55));

        const toggle = createCustomElement('a', 'emby-linkbutton');
        toggle.classList.add('button-link', 'emby-button', 'arr-link');
        toggle.href = '#';
        toggle.title = JE.t('arr_links_instances', { source: label, count: items.length });
        if (asText()) {
            toggle.textContent = label;
        } else {
            const img = iconImage(iconClass, label);
            if (img) toggle.appendChild(img);
        }
        const arrow = document.createElement('span');
        arrow.textContent = '▾';
        // A family of its own: Jellyfin's web fonts do not have it (see features/shared/icons.ts).
        arrow.style.cssText = 'font-family:sans-serif; font-size:0.8em; opacity:0.8; margin-left:2px; line-height:1; vertical-align:middle; color: ' + ink(1);
        toggle.appendChild(arrow);
        toggle.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            document.querySelectorAll('.arr-dropdown.open').forEach(dropdown => { if (dropdown !== wrapper) dropdown.classList.remove('open'); });
            wrapper.classList.toggle('open');
        });

        const menu = document.createElement('div');
        menu.className = 'arr-dropdown-menu';
        for (const item of items) {
            const link = externalLink(JE.helpers, item.url, { title: item.tip || item.name, className: 'arr-dropdown-item' });
            const dot = document.createElement('span');
            dot.className = `arr-dropdown-dot arr-dropdown-dot--${item.status || 'missing'}`;
            link.appendChild(dot);
            const nameSpan = document.createElement('span');
            nameSpan.className = 'arr-dropdown-item-name';
            nameSpan.textContent = item.name;
            link.appendChild(nameSpan);
            if (item.badge) {
                const badgeSpan = document.createElement('span');
                badgeSpan.className = `arr-badge arr-badge--${item.status || 'missing'}`;
                badgeSpan.textContent = item.badge;
                link.appendChild(badgeSpan);
            }
            if (item.size) {
                const sizeSpan = document.createElement('span');
                sizeSpan.className = 'arr-dropdown-item-stats';
                sizeSpan.textContent = item.size;
                link.appendChild(sizeSpan);
            }
            menu.appendChild(link);
        }
        wrapper.append(toggle, menu);
        return wrapper;
    }

    /** The item last seen to be neither a film nor a show. An open page that changes does not ask Jellyfin for it again. */
    let noTitle: string | null = null;
    /** The title, and Jellyfin's links on its page, for which this visit found nothing to link to. The same goes for it. */
    let noLinks: string | null = null;
    async function addArrLinks(): Promise<void> {
        // (One for another page is not waited for: a server that is off answers after ten seconds.)
        if (running?.()) {
            rescan = true;
            return;
        }
        const visiblePage = visibleDetailPage();
        // Between two accounts the admin check already answers for the one that is signed in now.
        if (!visiblePage || !JE.helpers.isAdmin()) return;
        const anchorElement = visiblePage.querySelector('.itemExternalLinks');

        // Clean up stale links from non-visible pages to prevent conflicts
        removeLinks('#itemDetailPage.hide .arr-dropdown, #itemDetailPage.hide .arr-link');
        if (!anchorElement) return;
        const shown = !!anchorElement.querySelector('.arr-link');
        if (shown && !outdated && !aged) return;

        // The awaited lookups can span seconds; append only while the anchor
        // is still on the visible page, the route names the same item and
        // the admin session that started this is still the signed-in one.
        const hashAtStart = window.location.hash, asked = revision, session = sessionLease(JE.session);
        const isStillValidTarget = () => running === isStillValidTarget && document.contains(anchorElement)
            && !anchorElement.closest('#itemDetailPage.hide')
            && window.location.hash === hashAtStart
            && !stopped && revision === asked && session();
        const row = document.createDocumentFragment();
        const add = (link: HTMLElement) => { row.append(asText() ? ', ' : ' ', link); };

        running = isStillValidTarget;
        rescan = false;
        try {
            const itemId = hashItemId();
            const linksShown = () => [...visiblePage.querySelectorAll<HTMLAnchorElement>('.itemExternalLinks a:not(.arr-link):not(.arr-dropdown-item):not(.arr-tag-link), .externalIdLinks a')].map(link => link.href);
            const looked = [itemId, ...linksShown()].join(' ');
            // Only movies and TV shows, and nothing is asked for one that Jellyfin links to nowhere: nobody has identified it
            if (!itemId || itemId === noTitle || looked === noLinks || !linksShown().length) return;
            const item = await lookupDetailsItem(JE.helpers, itemId, false);
            if (!isStillValidTarget()) return;
            if (item?.Type !== 'Movie' && item?.Type !== 'Series') {
                if (item) noTitle = itemId;
                return;
            }
            const links = linksShown();
            if (!links.length) return;
            // One instance collapses to a plain link (status opt-in);
            // dropdowns always show status, distinguishing instances.
            const showStatusOnSingle = JE.pluginConfig.ArrLinksShowStatusSingle === true;
            let answer: Answer<unknown> | null = null;

            if (item.Type === 'Series' && item.Name && servers.sonarr.length > 0) {
                const tvdbId = numberIn(item.ProviderIds.Tvdb), slugs = answer = tvdbId ? await lookUp(sonarr, tvdbId) : null;
                if (!isStillValidTarget()) return;
                const valid = (slugs?.matches ?? []).filter((match): match is SonarrMatch & { instanceUrl: string } => !!match.instanceUrl);
                const [single] = valid;
                if (valid.length === 1 && single) {
                    const link = singleSonarrLink(single, showStatusOnSingle, JE.t);
                    add(createLinkButton('Sonarr', link.url, 'arr-link-sonarr', link.status, link.badge, link.tip));
                } else if (valid.length > 1) {
                    add(createDropdown('Sonarr', 'arr-link-sonarr', sonarrDropdownItems(valid, JE.t)));
                }
            }

            const tmdbId = linkedFilmId(links) ?? numberIn(item.ProviderIds.Tmdb);
            if (item.Type === 'Movie' && tmdbId && servers.radarr.length > 0) {
                const instances = answer = await lookUp(radarr, tmdbId);
                if (!isStillValidTarget()) return;
                const valid = instances.matches.filter((match): match is RadarrMatch & { url: string } => !!match.url);
                const [single] = valid;
                if (valid.length === 1 && single) {
                    const link = singleRadarrLink(single, tmdbId, showStatusOnSingle, JE.t);
                    add(createLinkButton('Radarr', link.url, 'arr-link-radarr', link.status, link.badge, link.tip));
                } else if (valid.length > 1) {
                    add(createDropdown('Radarr', 'arr-link-radarr', radarrDropdownItems(valid, tmdbId, JE.t)));
                }
            }

            if (servers.bazarr && (item.Type === 'Series' || item.Type === 'Movie')) {
                add(createLinkButton('Bazarr', `${servers.bazarr}/${item.Type === 'Series' ? 'series' : 'movies'}/`, 'arr-link-bazarr'));
            }
            aged = false;
            // Nothing new, or somebody is at them: a menu does not close under the hand, and the next visit brings the new ones.
            const inUse = anchorElement.querySelector(IN_USE);
            if (shown && !outdated && (answer?.matches === builtFrom.get(anchorElement)?.matches || (inUse && inUse !== givenBack))) return;
            if (!row.hasChildNodes()) noLinks = looked;
            // (Counted from the end: Bazarr is always the last one.)
            const linksOf = () => [...anchorElement.querySelectorAll<HTMLElement>('.arr-link')].reverse(), focused = linksOf().findIndex(link => link === document.activeElement);
            placeLinks(anchorElement, LINKS, row);
            if (focused >= 0) (linksOf()[focused] ?? linksOf()[0])?.focus({ preventScroll: true });
            if (answer) builtFrom.set(anchorElement, { answer, matches: answer.matches });
            else builtFrom.delete(anchorElement);
            outdated = false;
        } finally {
            if (running === isStillValidTarget) {
                running = null;
                if (rescan) scheduleArrLinks();
            }
        }
    }

    const closeDropdowns = (event: Event) => {
        const target = event.target;
        if (target instanceof Element && target.closest('.arr-dropdown')) return;
        document.querySelectorAll('.arr-dropdown.open').forEach(dropdown => dropdown.classList.remove('open'));
    };
    document.addEventListener('click', closeDropdowns);
    undo(() => { document.removeEventListener('click', closeDropdowns); });

    // Jellyfin can draw the row of links again in place.
    function scheduleArrLinks(): void {
        if (stopped) return;
        // Debounce rapid DOM changes
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => { void addArrLinks(); }, 100);
    }
    function forget(): void {
        revision++;
        noLinks = null;
        for (const { answers, first } of [sonarr, radarr]) { answers.clear(); first.clear(); }
    }
    undo(JE.session?.onUserChange('arr-links', () => {
        forget();
        removeLinks(LINKS);
    }));
    undo(onDetailsRedrawn(JE.helpers, 'arr-links', scheduleArrLinks));
    // A kept page shown again by a class toggle changes no child: its links were removed when it was left.
    undo(onDetailsDrawn(JE.helpers, page => {
        const now = Date.now(), row = page.querySelector('.itemExternalLinks');
        for (const answer of [...sonarr.answers.values(), ...radarr.answers.values()]) if (answer.state === 'counts' && answer.until <= now) answer.state = 'ended';
        noLinks = null;
        // Shown again after another kind of page, it still has its links.
        const built = row && builtFrom.get(row);
        // (Its menu can be open since then.)
        row?.querySelectorAll('.arr-dropdown.open').forEach(dropdown => {
            if (dropdown.contains(document.activeElement)) dropdown.querySelector<HTMLElement>('.arr-link')?.focus({ preventScroll: true });
            dropdown.classList.remove('open');
        });
        givenBack = document.activeElement;
        aged = !!built && (built.answer.until <= now || built.answer.matches !== built.matches);
        void addArrLinks();
    }));
    undo(() => {
        stopped = true;
        if (debounceTimer) clearTimeout(debounceTimer);
        removeLinks(LINKS);
    });
    return () => {
        forget();
        reportCorruption();
        servers = readServers();
        outdated = true;
        void addArrLinks();
    };
}

JE.initializeArrLinksScript = liveFeature(JE, {
    name: 'arr-links', config: ['ArrLinksEnabled', 'ArrLinksShowStatusSingle', 'ShowArrLinksAsText', 'Sonarr*', 'Radarr*', 'Bazarr*'], answers: true, words: true,
    // The shared admin check (helpers), the same source every admin-gated module reads.
    enabled: () => !!JE.pluginConfig.ArrLinksEnabled && !!JE.helpers.isAdmin(),
    // A dropdown is open.
    busy: () => !!document.querySelector('.arr-dropdown.open'),
    start: initializeArrLinksScript
});

// Whether somebody is an administrator is known once their data is here.
document.addEventListener('je:user-data-loaded', () => { JE.initializeArrLinksScript?.(); });

const ARR_LINKS_CSS = `
                    ${flatLink('.arr-link')}

                    /* Status colors on the link button border */
                    .arr-link--complete { border-left: 3px solid #52b54b !important; }
                    .arr-link--partial  { border-left: 3px solid #e5a00d !important; }
                    .arr-link--missing  { border-left: 3px solid #666 !important; opacity: 0.7; }

                    /* Icon image inside the button */
                    .arr-link-img {
                        width: 25px;
                        height: 25px;
                        display: block;
                        object-fit: contain;
                    }

                    /* Status badge (text-mode only) */
                    .arr-badge {
                        font-size: 0.75em;
                        padding: 1px 5px;
                        border-radius: 3px;
                        margin-left: 6px;
                        vertical-align: middle;
                        font-weight: 600;
                    }
                    .arr-badge--complete { background: rgba(82,181,75,0.2); color: #52b54b; }
                    .arr-badge--partial  { background: rgba(229,160,13,0.2); color: #e5a00d; }
                    .arr-badge--missing  { background: rgba(102,102,102,0.2); color: #999; }

                    /* Dropdown wrapper — sits inline with sibling link buttons */
                    .arr-dropdown {
                        position: relative;
                        display: inline-block;
                    }

                    /* Dropdown menu — colours injected as CSS vars at render time */
                    .arr-dropdown-menu {
                        display: none;
                        position: absolute;
                        top: calc(100% + 6px);
                        left: 0;
                        z-index: 9999;
                        min-width: 240px;
                        background: var(--arr-menu-bg, rgba(20,20,28,0.98));
                        color: var(--arr-menu-text, #fff);
                        border: 1px solid var(--arr-menu-border, rgba(255,255,255,0.2));
                        border-radius: 8px;
                        box-shadow: 0 12px 32px rgba(0,0,0,0.6);
                        padding: 4px 0;
                        backdrop-filter: blur(12px);
                        -webkit-backdrop-filter: blur(12px);
                    }
                    .arr-dropdown.open .arr-dropdown-menu { display: block; }

                    .arr-dropdown-item {
                        display: flex;
                        align-items: center;
                        gap: 10px;
                        padding: 9px 14px;
                        color: var(--arr-menu-text, #fff);
                        text-decoration: none;
                        font-size: 0.9em;
                        white-space: nowrap;
                        transition: background 0.12s;
                    }
                    .arr-dropdown-item:hover {
                        background: var(--arr-menu-hover, rgba(255,255,255,0.1));
                        color: var(--arr-menu-text, #fff);
                    }
                    .arr-dropdown-item-name { flex: 1; font-weight: 500; }
                    .arr-dropdown-item-stats {
                        color: var(--arr-menu-muted, rgba(255,255,255,0.55));
                        font-size: 0.85em;
                    }
                    .arr-dropdown-dot {
                        width: 8px;
                        height: 8px;
                        border-radius: 50%;
                        flex-shrink: 0;
                    }
                    .arr-dropdown-dot--complete { background: #52b54b; }
                    .arr-dropdown-dot--partial  { background: #e5a00d; }
                    .arr-dropdown-dot--missing  { background: #888; }
                `;
