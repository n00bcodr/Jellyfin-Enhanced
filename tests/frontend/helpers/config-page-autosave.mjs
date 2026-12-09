// What the tests of saving as settings are changed share.
import { change } from './config-page.mjs';

export const flip = ({ window, document }, id) => {
    const box = document.getElementById(id);
    box.checked = !box.checked;
    box.dispatchEvent(new window.Event('change', { bubbles: true }));
    return box.checked;
};
export const typeInto = ({ window, document }, id, value) => change(window, document.getElementById(id), value);
// Past the 400 ms the page waits before saving.
export const saved = async (page) => { await new Promise((r) => setTimeout(r, 600)); await page.settle(); };
export const click = async (page, el) => { el.click(); await page.settle(); await page.settle(); };
export const rows = (document) => [...document.querySelectorAll('#jeChangesList .je-changes-row')];
