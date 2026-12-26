import { parseListParam, parseTagName } from '../../features/shared/section-address';
import type { JsonRecord } from '../../host/bootstrap-pages-host';

/** The route the address shows, as the component-group rules read it. */
export interface Route {
    /** The router path in lower case without a leading slash or ".html": "home", "details", "video", "dashboard/activity". */
    path: string;
    /** What follows the path. */
    query: string;
}

/** The route of an address (`#/route?query`), the present one unless given. */
export function currentRoute(address: string = window.location.hash): Route {
    const hash = String(address || '').replace(/^#!?\/?/, '');
    const at = hash.search(/[?#]/);
    const path = (at < 0 ? hash : hash.slice(0, at)).toLowerCase().replace(/\.html$/, '').replace(/\/+$/, '');
    return { path, query: at < 0 ? '' : hash.slice(at + 1) };
}

/** decodeURIComponent that returns its input when it is not valid. */
export function safeDecode(text: string): string {
    try { return decodeURIComponent(text); } catch { return text; }
}

export const isHomeRoute = (route: Route): boolean => route.path === '' || route.path === 'home';
export const isDetailsRoute = (route: Route): boolean => route.path === 'details';
export const isVideoRoute = (route: Route): boolean => route.path === 'video';
export const isDashboardRoute = (route: Route): boolean => /^(dashboard|configurationpage|settings)(\/|$)/.test(route.path);
/** Whether the address is the plugin's own admin configuration page (or its old Media Tags address). */
export const isOwnConfigPage = (route: Route): boolean => route.path === 'configurationpage' && /jellyfin[\s+_.-]*enhanced/i.test(safeDecode(route.query));
export const isSeerrRoute = (route: Route): boolean => isDetailsRoute(route) || route.path === 'list' || route.path === 'search';

/**
 * Whether the address is a list page a Seerr discovery section draws on, read exactly as the sections read it
 * and with that section on (seerr/discovery/controller.ts isEnabled): a genre's, a studio's or a tag's. Person
 * and BoxSet pages are known only from the item, so discovery-entry.js asks for the group there.
 */
export function isSeerrDiscoveryListPage(config: JsonRecord): boolean {
    const { hash } = window.location;
    return (config.JellyseerrShowGenreDiscovery !== false && !!parseListParam(hash, 'genreId'))
        || (!!config.JellyseerrShowNetworkDiscovery && !!parseListParam(hash, 'studioId'))
        || (config.JellyseerrShowTagDiscovery !== false && !!parseTagName(hash));
}
