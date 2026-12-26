const { test, expect } = require('./helpers/shared-page.cjs');
const s = require('./helpers/settings-surfaces.cjs');
const { emptyDisclosures, deadLinks } = require('../frontend/helpers/settings-matrix.cjs');

// Standing guards (round 21): the settings surfaces offer every tag group the same common controls, as
// declared once in JE.core.tagSettingsMatrix (core/tag-renderer-base.js), with the declared reason shown
// where one does not apply; a disclosure opens only something with a control in it; every in-page link
// and data-je-goto target exists. Found in a demo review: Genre, People and Status opened an "Edit" that
// held only a description and a link. The admin page and the item editor are held to it in the frontend suite
// (features-admin-tags-page-groups, bootstrap-tag-item-editor). Nothing here looks at paint, so the pages are not painted.

/** What the matrix offers on the hub, and the English reasons, from the page. */
const matrixOf = (page) => page.evaluate(() => {
  const M = window.JellyfinEnhanced.core.tagSettingsMatrix;
  const offers = {};
  for (const group of M.groups) for (const control of M.controls) {
    const value = M.offers('hub', group, control);
    offers[`${group}/${control}`] = value === true ? true : window.JellyfinEnhanced.t(value);
  }
  return { groups: M.groups, offers };
});

/** A guard shared with the frontend suite, run in the page. */
const inPage = (page, guard, surface) => page.evaluate(`(${guard})(document, ${JSON.stringify(surface)})`);

// Computed styles of plain rules; settings-overflow draws this page in Firefox.
test('admin page: a link with an arrow or external-link icon underlines its words, never the icon beside them', { tag: '@chromium-only' }, async ({ page }) => {
  await s.adminPage(page, { painted: false });
  const links = await page.evaluate(() => Array.from(document.querySelectorAll('.je-tag-admin a.je-ta-link')).filter((a) => a.querySelector(':scope > .material-icons')).map((a) => ({
    text: a.textContent.trim().slice(0, 50),
    link: getComputedStyle(a).textDecorationLine,
    words: a.querySelector(':scope > .je-ta-link-text') ? getComputedStyle(a.querySelector(':scope > .je-ta-link-text')).textDecorationLine : 'missing',
  })));
  expect(links.length).toBeGreaterThan(5);
  expect(links.filter((l) => l.link !== 'none' || l.words !== 'underline')).toEqual([]);
});

// The hub is built differently up to 760 px, so the phone stays; Firefox draws the hub and its editor in settings-overflow and settings-panel.
test('personal hub: every group offers the matrix controls, no dead links or empty disclosures', { tag: '@not-firefox' }, async ({ page }) => {
  await s.hub(page, { painted: false });
  const M = await matrixOf(page);
  const failures = [];
  failures.push(...await inPage(page, emptyDisclosures));
  failures.push(...await inPage(page, deadLinks, 'hub'));
  const rows = await page.$$eval('.je-tge-row[data-group]', (rows) => rows.map((r) => ({
    group: r.dataset.group,
    enable: !!r.querySelector('input[type="checkbox"][id$="TagsToggle"]'),
    position: !!r.querySelector('.je-tge-pills input, .je-tge-pills button, .je-tge-pills select'),
    limit: !!r.querySelector('[data-je-cap-control]:not([hidden]) .je-tge-step'),
    limitNote: (r.querySelector('[data-je-cap-note]:not([hidden]) [data-je-limit-na]')?.textContent || ''),
    scopes: r.querySelectorAll(`[data-je-scope-block="${r.dataset.group}"] input[type="checkbox"]`).length,
    text: r.textContent,
  })));
  for (const group of M.groups) {
    const r = rows.find((row) => row.group === group);
    const offer = (control) => M.offers[`${group}/${control}`];
    if (!r) {
      // A group without a row in the group editor (People Tags) has its switch on the hub and states the rest.
      if (offer('enable') === true && !(await page.locator(`#${group}TagsToggle`).count())) failures.push(`${group}: no on/off switch on the hub`);
      for (const control of ['position', 'limit', 'scopes']) {
        if (offer(control) === true) failures.push(`${group}: ${control} offered but the group has no row`);
        else if (!(await page.locator(`[data-je-scope-na="${group}"]`).textContent().catch(() => '')).includes(offer(control))) failures.push(`${group}: ${control} reason not shown`);
      }
      continue;
    }
    if (offer('enable') === true && !r.enable) failures.push(`${group}: no on/off switch`);
    if (offer('position') === true && !r.position) failures.push(`${group}: no position`);
    if (offer('limit') === true ? !r.limit : !r.limitNote.includes(offer('limit'))) failures.push(`${group}: limit ${offer('limit') === true ? 'missing' : 'reason missing'}`);
    if (offer('scopes') === true ? r.scopes !== 6 : !r.text.includes(offer('scopes'))) failures.push(`${group}: Where to show has ${r.scopes} switches`);
  }
  // Follow server means the same for every group: a personal switch, then Follow server, leaves the
  // group following (no personal switch left) and says so; a later administrator change reaches it.
  const follow = await page.evaluate(async () => {
    const JE = window.JellyfinEnhanced;
    const S = JE.core.tagScopes;
    const wrong = [];
    for (const block of document.querySelectorAll('[data-je-scope-block]')) {
      const group = block.dataset.jeScopeBlock;
      const input = block.querySelector('input[data-je-scope="episodes"]');
      input.checked = !input.checked;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      if (S.scopeOwn(group, 'episodes') === null) wrong.push(`${group}: a switch did not become personal`);
      document.querySelector(`[data-je-scope-follow="${group}"]`).click();
      if (S.SCOPE_IDS.some((scope) => S.scopeOwn(group, scope) !== null)) wrong.push(`${group}: Follow server left a personal switch`);
      const button = document.querySelector(`[data-je-scope-follow="${group}"]`);
      if (!button.disabled) wrong.push(`${group}: Follow server not shown as following`);
      const key = group === 'rating' ? 'RatingTagsOnEpisodes' : null;
      if (key) { JE.pluginConfig[key] = false; if (S.allows('rating', 'episodes')) wrong.push('rating: a later administrator change did not reach a following user'); JE.pluginConfig[key] = true; }
      else {
        const pascal = group.charAt(0).toUpperCase() + group.slice(1);
        JE.pluginConfig.TagGroupScopes = { [pascal]: { Episodes: false } };
        if (S.allows(group, 'episodes')) wrong.push(`${group}: a later administrator change did not reach a following user`);
        JE.pluginConfig.TagGroupScopes = null;
      }
    }
    return wrong;
  });
  failures.push(...follow);
  expect(failures).toEqual([]);
});
