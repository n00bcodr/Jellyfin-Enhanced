// The standing guards of the settings surfaces that read only the document. tests/browser/settings-matrix.spec.cjs runs
// the same functions inside its page, so each must stand alone: nothing from outside the function but its arguments.

/** Every disclosure on the page (except ones marked informational) controls something with a control in it. */
function emptyDisclosures(document) {
  const interactive = 'input, select, textarea, button, a[href]';
  const empty = [];
  for (const opener of document.querySelectorAll('[aria-expanded][aria-controls]')) {
    // Help text and views (marked data-je-info) may open without a control; a control not offered yet is hidden.
    if (opener.closest('[data-je-info]') || opener.hasAttribute('data-je-info') || opener.hidden) continue;
    const region = document.getElementById(opener.getAttribute('aria-controls'));
    if (!region) { empty.push(`${opener.textContent.trim().slice(0, 40)}: controls a missing #${opener.getAttribute('aria-controls')}`); continue; }
    if (!region.querySelector(interactive)) empty.push(`${opener.getAttribute('aria-label') || opener.textContent.trim().slice(0, 40)}: opens nothing to change`);
  }
  for (const details of document.querySelectorAll('details')) {
    if (details.hasAttribute('data-je-info')) continue;
    const inside = Array.from(details.querySelectorAll(interactive)).filter((el) => !el.closest('summary'));
    if (!inside.length) empty.push(`details "${details.querySelector('summary')?.textContent.trim().slice(0, 40)}": opens nothing to change`);
  }
  return empty;
}

/** In-page links and data-je-goto targets that point nowhere. */
function deadLinks(document, surface) {
  const dead = [];
  for (const a of document.querySelectorAll('a[href^="#"]')) {
    const href = a.getAttribute('href');
    if (href === '#' ? !a.hasAttribute('data-je-goto') : !document.getElementById(decodeURIComponent(href.slice(1))) && !href.startsWith('#/')) dead.push(`${a.textContent.trim().slice(0, 40)} → ${href}`);
  }
  for (const el of document.querySelectorAll('[data-je-goto]')) {
    const [tab, anchor] = el.dataset.jeGoto.split(':');
    const tabEl = document.querySelector(`[role="tab"][data-tab="${tab}"]`);
    if (!tabEl) { dead.push(`${el.textContent.trim().slice(0, 40)} → tab ${tab}`); continue; }
    if (!anchor) continue;
    const found = surface === 'admin'
      ? document.querySelector(`.je-ta-grow[data-group="${anchor}"], [data-je-anchor="${anchor}"]`)
      : document.querySelector(`.je-tge-row[data-group="${anchor}"]`);
    if (!found) dead.push(`${el.textContent.trim().slice(0, 40)} → ${el.dataset.jeGoto}`);
  }
  return dead;
}

module.exports = { emptyDisclosures, deadLinks };
