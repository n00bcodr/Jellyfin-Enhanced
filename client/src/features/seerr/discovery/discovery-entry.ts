// /js/jellyseerr/discovery/discovery-entry.js
// What the discovery sections need before their own modules have loaded. The sections (discovery-filter-utils.js to
// collection-discovery.js) are a component group of their own, seerr-discovery; this module is in the seerr group and
// decides when a details page needs them. A Movie, Series, Season or Episode page, Seerr search and a plain list page
// do without them.
//
// Published as JE.discoveryEntry { idFromDetailUrl, idFromListParam, listSignature, navigationState, isSectionPage,
// fetchWithManagedRequest, fetchTmdbGenreList }: the address parsers, the record of the navigations before the
// sections loaded, and the fetches Seerr's start-up makes ahead for the genre sections. Also JE.discoveryAddress
// (upstream's discovery-address.js, the filters a page keeps in its address), which tells what page an address is.
import { discoveryHost } from '../host-discovery';
import { parseDetailId, parseListParam } from '../../shared/section-address';
import { createDiscoveryAddress } from './address';
import { createGenreListFetch, createManagedFetch } from './managed-fetch';
import { createNavigationRecord, listSignature } from './navigation-record';
import { createSectionLoader } from './section-loader';

const OWNER = 'jellyseerr-discovery-entry';

(function () {
    'use strict';
    const { JE, api } = discoveryHost();
    const address = JE.discoveryAddress = createDiscoveryAddress(JE);
    const record = createNavigationRecord(() => address.withoutOwn(window.location.hash));
    const sections = createSectionLoader(JE, api);
    const fetchWithManagedRequest = createManagedFetch(JE, api);
    JE.discoveryEntry = {
        idFromDetailUrl: () => parseDetailId(window.location.hash),
        idFromListParam: param => () => parseListParam(window.location.hash, param),
        listSignature,
        navigationState: record.state,
        isSectionPage: sections.isSectionPage,
        fetchWithManagedRequest,
        fetchTmdbGenreList: createGenreListFetch(JE, {
            storage: () => window.sessionStorage, now: () => Date.now(), fetchWithManagedRequest
        })
    };

    // The posters of cards no longer in the page, those of Seerr search and of the details rows included, are released
    // on every navigation and user switch, whether the sections have loaded or not.
    const releaseDetachedPosters = (): void => JE.jellyseerrUI?.releasePosters?.();
    const load = (): void => { void sections.loadForDetailsPage(); };
    const navigation = JE.core?.navigation;
    const lifecycle = JE.core?.lifecycle?.register(OWNER);
    record.listen();
    lifecycle?.onTeardown(releaseDetachedPosters);
    lifecycle?.teardownOn('navigate');
    JE.session?.onUserChange(OWNER, releaseDetachedPosters);
    // A section switched on while the page it is for is open.
    JE.live?.feature({ name: 'seerr-discovery-entry', config: ['JellyseerrEnabled', 'JellyseerrShowPersonDiscovery', 'JellyseerrShowCollectionDiscovery'], apply: load });
    navigation?.onNavigate(load);
    navigation?.onViewPage((_view, element) => { record.showed(element); load(); });
    load();
})();
