// /js/jellyseerr/discovery/discovery-base.js
// Published as JE.discoveryBase { createDiscovery, idFromDetailUrl, idFromListParam }.
import { discoveryHost, entryOf } from '../host-discovery';
import { createDiscoveryController } from './controller';
import type { DiscoveryController } from './types';

(function () {
    'use strict';
    const { JE } = discoveryHost();
    const entry = entryOf(JE);
    const sections = new Set<DiscoveryController>();
    JE.discoveryBase = {
        createDiscovery(spec) {
            const section = createDiscoveryController(spec, JE);
            sections.add(section);
            return { ...section, dispose() { sections.delete(section); section.dispose(); } };
        },
        // The address parsers are discovery-entry.js's, which decides from them whether a page needs the sections.
        idFromDetailUrl: entry.idFromDetailUrl,
        idFromListParam: entry.idFromListParam
    };
    JE.live?.feature({
        name: 'seerr-discovery', answers: true, words: true,
        config: ['JellyseerrEnabled', 'JellyseerrShowGenreDiscovery', 'JellyseerrShowNetworkDiscovery', 'JellyseerrShowTagDiscovery',
            'JellyseerrShowPersonDiscovery', 'JellyseerrShowCollectionDiscovery', 'JellyseerrExcludeLibraryItems', 'JellyseerrExcludeBlocklistedItems'],
        // The menu of the filters or the order hangs from the header, which is made again.
        busy: () => JE.pluginConfig?.JellyseerrEnabled !== false && !!document.querySelector('.jellyseerr-discovery-header [aria-expanded="true"]'),
        apply(change) {
            const all = change.answers || change.words || [...change.config].some(name => !name.startsWith('JellyseerrShow'));
            for (const section of sections) if (all || change.config.has(section.configKey)) void section.follow(change);
        }
    });
})();
