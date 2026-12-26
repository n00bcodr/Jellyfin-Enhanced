// jellyfin-web keeps earlier views in the document, so there can be several copies of the settings page.
import { pageHtml, settle } from './admin-config-page.mjs';

/** Open another copy of the page the way jellyfin-web does: insert its markup, then run its scripts, then show it. */
export async function openCopy(window) {
    const parsed = new window.DOMParser().parseFromString(pageHtml(), 'text/html').getElementById('JellyfinEnhancedPage');
    const scripts = [...parsed.querySelectorAll('script')].map((script) => script.textContent);
    const page = window.document.importNode(parsed, true);
    page.querySelectorAll('script').forEach((script) => script.remove());
    window.document.body.appendChild(page);
    for (const script of scripts) window.eval(script);
    await showCopy(window, page);
    return page;
}

/** Show a copy again, with the events jellyfin-web sends one right after the other. */
export async function showCopy(window, page) {
    page.dispatchEvent(new window.Event('viewbeforeshow'));
    page.dispatchEvent(new window.Event('pageshow'));
    await settle(window, 80);
}
