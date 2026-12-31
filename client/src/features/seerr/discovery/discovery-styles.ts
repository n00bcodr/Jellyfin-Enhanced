// The stylesheet of the Seerr discovery sections: the header and its join with the page, the filter tabs
// and the sort, the line that goes to a section, the sort and filter menus and a section's place while it
// loads. The line that says Seerr did not answer is the scroll engine's (details/scroll/), which Seerr search
// uses without these sections. The further filters' own rules (filter-panel.ts), the busy state (busy.ts)
// and the role line (roles.ts) inject their own. Published as JE.discoveryStyles { inject }.
import discoveryCss from './discovery.css';
import { injectStyleOnce } from './style-once';

/** Adds the discovery sections' stylesheet to the page (once). */
export function injectDiscoveryStyles(): void {
    injectStyleOnce('jellyseerr-discovery-styles', discoveryCss);
}
