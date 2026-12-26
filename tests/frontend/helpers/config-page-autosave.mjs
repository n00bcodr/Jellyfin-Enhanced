// What the tests of saving as settings are changed share.
import { atRest, change } from './config-page.mjs';

export const flip = ({ window, document }, id) => {
    const box = document.getElementById(id);
    box.checked = !box.checked;
    box.dispatchEvent(new window.Event('change', { bubbles: true }));
    return box.checked;
};
export const typeInto = ({ window, document }, id, value) => change(window, document.getElementById(id), value);
// Past the 400 ms the page waits before saving, and the save itself.
export const saved = async (page) => { await new Promise((r) => setTimeout(r, 600)); await page.settle(); await atRest(page.window); };
export const click = async (page, el) => { el.click(); await page.settle(); await page.settle(); };
export const rows = (document) => [...document.querySelectorAll('#jeChangesList .je-changes-row')];
/** Wait for something a slow machine may take a while to get to. */
export const until = async (what, holds) => {
    for (const end = Date.now() + 20000; !holds();) {
        if (Date.now() > end) throw new Error('waited in vain until ' + what);
        await new Promise((r) => setTimeout(r, 10));
    }
};
/** Hold the answers to reads of the stored configuration until the test lets them go. */
export function holdReads({ window }) {
    const read = window.ApiClient.getPluginConfiguration;
    const held = [];
    window.ApiClient.getPluginConfiguration = async (...args) => {
        const config = await read(...args);
        await new Promise((resolve) => { held.push(resolve); });
        return config;
    };
    return {
        /** Resolves once a read is waiting for its answer. */
        waiting: () => until('the settings are read', () => held.length > 0),
        next: () => held.shift()(),
        /** Answer what waits and hold nothing from now on. */
        end() {
            window.ApiClient.getPluginConfiguration = read;
            held.splice(0).forEach((resolve) => resolve());
        },
    };
}
