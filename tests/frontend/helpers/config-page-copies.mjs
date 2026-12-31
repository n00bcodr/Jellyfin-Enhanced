// jellyfin-web keeps earlier views in the document, so there can be several copies of the settings page.
import { JSDOM } from 'jsdom';
import { pageHtml, settle } from './admin-config-page.mjs';
import { evaluate } from './runtime/scripts.mjs';

let template;
function copyTemplate() {
    if (!template) {
        const dom = new JSDOM(pageHtml());
        const parsed = dom.window.document.getElementById('JellyfinEnhancedPage');
        const scripts = [...parsed.querySelectorAll('script')].map((script) => script.textContent);
        parsed.querySelectorAll('script').forEach((script) => script.remove());
        template = { markup: parsed.outerHTML, scripts };
        dom.window.close();
    }
    return template;
}

/** Open another copy of the page the way jellyfin-web does: insert its markup, then run its scripts, then show it. */
export async function openCopy(window) {
    const { markup, scripts } = copyTemplate();
    const host = window.document.createElement('div');
    host.innerHTML = markup;
    const page = host.firstElementChild;
    window.document.body.appendChild(page);
    for (const script of scripts) evaluate(window, script, 'configPage.html');
    await showCopy(window, page);
    return page;
}

/** Show a copy again, with the events jellyfin-web sends one right after the other. */
export async function showCopy(window, page) {
    page.dispatchEvent(new window.Event('viewbeforeshow'));
    page.dispatchEvent(new window.Event('pageshow'));
    await settle(window, 80);
}
