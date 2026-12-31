// /js/jellyseerr/discovery/collection-discovery.js
// Shows missing collection movies on BoxSet detail pages with request buttons.
import { errorStatus } from '../../shared/seerr-failure';
import { baseOf, discoveryHost, filterOf, sectionOf, type SeerrDiscoveryHost } from '../host-discovery';
import { decodeCollection, decodeNamedInfo, isUserActive, positiveInt } from './domain';
import { createTypeQuestion, lookUp, managedFetch } from './lookups';
import { createSay } from './say';
import type { NamedTmdbInfo, OneShotContext } from './types';

const logPrefix = '🪼 Jellyfin Enhanced: Collection Discovery:';
const SECTION_CLASS = 'jellyseerr-collection-discovery-section';

/**
 * The section for missing collection movies; `goTo` is the words of the line that goes to it when it starts
 * below the first screen.
 */
function createSectionContainer(JE: SeerrDiscoveryHost, title: string, goTo: string): HTMLElement {
    const header = document.createElement('div');
    header.className = 'jellyseerr-discovery-header';
    header.setAttribute('data-jump-label', goTo);
    const heading = document.createElement('h2');
    heading.className = 'sectionTitle sectionTitle-cards';
    heading.textContent = title;
    header.appendChild(heading);
    return sectionOf(JE).buildSection({ key: 'collection', page: 'detail', header });
}

function start(JE: SeerrDiscoveryHost): void {
    const base = baseOf(JE);
    const fetchManaged = managedFetch(JE, 'collection');
    const isOfType = createTypeQuestion(JE, 'BoxSet', () => { void discovery.render(); });
    const label = createSay(JE);
    const boxsetCache = new Map<string, NamedTmdbInfo>();

    function getBoxSetInfo(boxsetId: string, signal: AbortSignal): Promise<NamedTmdbInfo | null> {
        const cached = boxsetCache.get(boxsetId);
        if (cached) return Promise.resolve(cached);
        return lookUp(signal, async () => {
            const info = decodeNamedInfo(await fetchManaged(`/JellyfinEnhanced/boxset/${boxsetId}`, { signal }));
            if (info && !signal.aborted) boxsetCache.set(boxsetId, info);
            return info;
        });
    }
    async function renderMissing({ id: itemId, signal, waitForPageReady }: OneShotContext,
        pageWait: AbortSignal): Promise<boolean | undefined> {
        const isBoxSet = await isOfType(itemId, signal);
        if (signal.aborted || !isBoxSet) return undefined;
        // The page wait overlaps the API calls.
        const boxsetPromise = getBoxSetInfo(itemId, signal);
        const statusPromise = JE.jellyseerrAPI?.checkUserStatus?.();
        const pageReadyPromise = waitForPageReady(pageWait);
        const [boxset, status] = await Promise.all([boxsetPromise, statusPromise]);
        if (signal.aborted) return undefined;
        const collectionId = positiveInt(boxset?.tmdbId);
        if (!boxset || !collectionId) {
            console.debug(`${logPrefix} No TMDB collection ID for BoxSet ${itemId}`);
            return undefined;
        }
        if (!isUserActive(status)) return undefined;
        // (Seerr says 500 of a number TMDB does not have any more: that is an answer, and asking again brings the same.)
        const collection = decodeCollection(await lookUp(signal, async () => await JE.jellyseerrAPI?.fetchCollectionDetails?.(collectionId, { throwOnError: true })
            .catch((error: unknown) => { if (errorStatus(error) === 500) return null; throw error; })));
        if (signal.aborted) return undefined;
        if (!collection || collection.parts.length === 0) {
            console.debug(`${logPrefix} No parts found in collection ${collectionId}`);
            return undefined;
        }
        const { parts, missing } = collection;
        if (missing.length === 0) {
            console.debug(`${logPrefix} All movies in collection ${boxset.name} are available`);
            return undefined;
        }
        const detailSection = await pageReadyPromise;
        if (signal.aborted) return undefined;
        if (!detailSection) {
            console.debug(`${logPrefix} Could not find detail section to insert into`);
            return undefined;
        }
        document.querySelector(`.${SECTION_CLASS}`)?.remove();
        const available = parts.length - missing.length;
        const title = label('discovery_missing_from_collection', 'Missing from {collection} ({available}/{total})',
            { collection: boxset.name, available, total: parts.length });
        const section = createSectionContainer(JE, title, label('discovery_go_to', 'Go to {title}', { title }));
        const fragment = filterOf(JE).createCardsFragment(missing, { cardClass: 'overflowPortraitCard' });
        const itemsContainer = section.querySelector('.itemsContainer');
        if (!itemsContainer || fragment.childNodes.length === 0) {
            console.debug(`${logPrefix} No cards created from missing movies`);
            return undefined;
        }
        itemsContainer.appendChild(fragment);
        sectionOf(JE).placeSection(detailSection, section, 'detail');
        console.debug(`${logPrefix} Section added with ${missing.length} missing movies from ${boxset.name}`);
        return true;
    }
    /** An early exit must stop the overlapping page wait rather than leave it polling. */
    async function renderCollectionDiscovery(context: OneShotContext): Promise<boolean | undefined> {
        const pageWait = new AbortController();
        context.signal.addEventListener('abort', () => pageWait.abort(), { once: true, signal: pageWait.signal });
        try { return await renderMissing(context, pageWait.signal); }
        finally { pageWait.abort(); }
    }
    const discovery = base.createDiscovery({
        key: 'collection',
        mode: 'one-shot',
        logLabel: 'Collection Discovery',
        configKey: 'JellyseerrShowCollectionDiscovery',
        getIdFromUrl: base.idFromDetailUrl,
        renderOneShot: renderCollectionDiscovery,
        onCleanup: () => boxsetCache.clear()
    });
    discovery.start();
}
(function () {
    'use strict';
    start(discoveryHost().JE);
})();
