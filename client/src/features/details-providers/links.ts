import { safeExternalUrl } from '../shared/url-domain';
import { dashboard } from './host';
import type { ExternalLinkFactory, ExternalLinkOptions } from './host';
import { createCustomElement } from '../shared/dom';

/** Only navigable schemes reach an href built from configuration or upstream data. */
export function safeHref(url: string): string {
    return safeExternalUrl(url, window.location.href);
}

/**
 * The shared `JE.helpers.createExternalLink` when helpers have loaded, else an
 * equivalent element (resolved per call, so a load-order race at init does not
 * pin the fallback for the whole session). Both sanitize the URL.
 */
export function externalLink(helpers: { createExternalLink?: ExternalLinkFactory } | undefined, url: string, options: ExternalLinkOptions = {}): HTMLAnchorElement {
    const shared = helpers?.createExternalLink;
    if (shared) return shared(url, options);
    const anchor = createCustomElement('a', 'emby-linkbutton');
    anchor.href = safeHref(url);
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    if (options.title) anchor.title = options.title;
    if (options.className) anchor.className = [anchor.className, options.className].filter(Boolean).join(' ');
    if (options.text) anchor.textContent = options.text;
    if (options.resetStyle) anchor.style.cssText = 'padding:0;background:none;border-radius:0;min-width:0;';
    if (typeof options.setup === 'function') options.setup(anchor);
    return anchor;
}

/** Takes links in the row of external links away, each with the space before it. */
export function removeLinks(selector: string, within: ParentNode = document): void {
    within.querySelectorAll(selector).forEach(link => {
        if (link.previousSibling?.nodeType === Node.TEXT_NODE) link.previousSibling.remove();
        link.remove();
    });
}
/** Puts new links where the ones before them are, which go; at the end of the row when there are none. */
export function placeLinks(row: Element, selector: string, links: DocumentFragment): void {
    const first = row.querySelector(selector), space = first?.previousSibling;
    // The features look again after every change of the page.
    if (!first && !links.hasChildNodes()) return;
    const spot = document.createComment('');
    row.insertBefore(spot, space?.nodeType === Node.TEXT_NODE ? space : first);
    removeLinks(selector, row);
    spot.replaceWith(links);
}

/** Jellyfin's tag list route for a tag (prefix included). */
export function tagListRoute(tag: string, serverId: string): string {
    return `list.html?type=tag&tag=${encodeURIComponent(tag)}&serverId=${serverId}`;
}
/** SPA navigation the way Jellyfin's own links navigate, with a hash fallback. */
export function navigateRoute(route: string): void {
    const host = dashboard();
    if (host && typeof host.navigate === 'function') host.navigate(route);
    else window.location.hash = `!/${route}`;
}
/** Encodes one provider id for a request path, so a crafted id cannot reach another route. */
export function pathSegment(id: string): string {
    return encodeURIComponent(id);
}
