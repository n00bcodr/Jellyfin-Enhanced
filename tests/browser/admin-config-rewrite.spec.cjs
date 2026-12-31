const { test, expect, keptPage } = require('./helpers/shared-page.cjs');
const { controlTime, fastForward } = require('./helpers/fast-forward.cjs');

const SAVED = { ShowFileSizes: false, TMDB_API_KEY: 'stored-key', JellyseerrUrls: '', JellyseerrApiKey: '', FutureSetting: { kept: true } };

/** The Jellyfin host, as far as this page uses it: ApiClient, Dashboard and a server holding one configuration. */
async function hostScript(saved) {
  // An earlier page in this window may have left its last tab there.
  localStorage.clear();
  sessionStorage.clear();
  // The page as its server sends it, for insertView. (See `unpainted` in helpers/shared-page.cjs for the style.)
  window.__view = await (await fetch('/tests/browser/admin/configPage.html')).text();
  document.head.append(Object.assign(document.createElement('style'), { textContent: 'html { opacity: 0 !important; }' }));
  // No route serves the page's pictures and lists: they are refused here, in the document, instead of one by one over
  // the network (forty requests a page). Only the engine and its stylesheet are real requests.
  const policy = document.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = 'img-src data:';
  document.head.append(policy);
  // (An empty list is an answer without a body to read: when a browser has read one, no clock decides.)
  const empty = { ok: true, status: 204, headers: new Headers(), text: async () => '', json: async () => { throw new SyntaxError('empty'); } };
  window.fetch = async url => (/\/JellyfinEnhanced\/cache-key$/.test(url) ? new Response('fixture')
    : /\/JellyfinEnhanced\/(cdn|fonts)\//.test(url) ? empty : new Response('', { status: 404 }));
  window.__saved = saved;
  window.__calls = { puts: [], posts: [] };
  window.__read = 0; // times the page finished reading the settings
  window.Dashboard = { showLoadingMsg() {}, hideLoadingMsg() { window.__read++; }, processPluginConfigurationUpdateResult() {}, alert() {}, confirm() {} };
  window.ApiClient = {
    // The engine and its stylesheet are where the fixture server has them.
    getUrl: (p, q) => location.origin + '/' + p.replace(/^\//, '').replace(/^JellyfinEnhanced\/Configuration\/(?=jeAdmin\.)/, 'tests/browser/admin/') + (q ? '?' + new URLSearchParams(q) : ''),
    getPluginConfiguration: async () => JSON.parse(JSON.stringify(window.__saved)),
    ajax: async request => {
      if (/admin\/settings$/.test(request.url)) {
        const { Changes } = JSON.parse(request.data);
        window.__saved = { ...window.__saved, ...Changes };
        window.__calls.puts.push(Changes);
        return { values: Changes };
      }
      if (request.type === 'POST') window.__calls.posts.push({ url: request.url, data: request.data });
      if (/apply-user-settings/.test(request.url)) return { applied: 1, userCount: 2, unsupported: [] };
      return request.type === 'GET' || !request.type ? [] : {};
    },
    getJSON: async () => [], fetch: async () => ({}), getUsers: async () => [], accessToken: () => 't', serverVersion: () => '12.0.0',
  };
}

/** jellyfin-web inserts the view, then runs its scripts in order, then shows it. */
async function insertView(page) {
  await page.evaluate(() => {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = window.__view;
    const view = wrapper.querySelector('div[data-role="page"]');
    document.body.appendChild(view);
    view.querySelectorAll('script').forEach(original => {
      const script = document.createElement('script');
      script.text = original.text;
      document.head.appendChild(script).remove();
    });
    view.dispatchEvent(new Event('pageshow'));
  });
}

async function open(page, before) {
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto('/tests/browser/bare.html#/configurationpage?name=Jellyfin%20Enhanced');
  await controlTime(page);
  if (before) await page.evaluate(before);
  await page.evaluate(hostScript, SAVED);
  await insertView(page);
  return errors;
}

/** The page has read its settings, and its late lists have settled. */
const settled = async page => {
  await page.waitForFunction(() => window.__read > 0);
  await fastForward(page, 650);
};

/**
 * Runs in a page that has just been opened and has settled: `window.__reopen()` takes it back there after a test, the way
 * an administrator gets there: jellyfin-web keeps the page it drew, and coming back to it (pageshow) reads the settings
 * again. Drawing the page costs several times that. Answers what is not as it was, of every element and text, the state
 * of every control, storage and address: if it is anything, the next test gets a new page instead.
 */
function rememberPage(saved) {
  const { ApiClient: client } = window;
  const own = { ...client };
  const { hash } = location;
  const all = selector => Array.from(document.querySelectorAll(selector));
  const read = () => [document.documentElement.outerHTML, ...[all('input, select, textarea').map(c => [c.value, c.checked, c.disabled]), location.hash, scrollY,
    Object.entries(localStorage), Object.entries(sessionStorage), document.activeElement === document.body].map(part => JSON.stringify(part))];
  // Classes and lists of dependencies are sets, an empty attribute says as much as none, and what waits for Apply leaves
  // the line breaks around it elsewhere when it has been in the history panel.
  const plain = markup => markup.replace(/ (class|data-dep-disabled)="([^"]*)"/g, (_, name, value) => { const names = value.split(/[ ,]+/).filter(Boolean).sort().join(' '); return names && ` ${name}="${names}"`; }).replaceAll(' style=""', '').replace(/\s*([<>])\s*/g, '$1');
  const nodes = [document.head, document.body].map(parent => [parent, new Set(parent.childNodes)]);
  const controls = all('input, select, textarea').map(control => [control, control.value, control.checked, control.disabled]);
  // What leaving the first tab, the search or a refresh of the dependencies writes over the page's own markup.
  const looks = all('.jellyfin-tab-button, #settingsSearchCount, #settingsSearchClear, #shortcut-error-comment').map(element => [element, element.getAttribute('style') ?? '']);
  const hidden = new Set(all('.jea-dep-hidden'));
  const mediaTags = document.querySelector('#media-tags > .je-tag-admin'), waiting = mediaTags.innerHTML;
  // The first layout may come before the stylesheet: what that hides on a wide screen then has a place, which the next layout takes away.
  for (const nav of all('.je-section-nav')) if (getComputedStyle(nav).display === 'none') nav.style.gridArea = '';
  const first = read(), markup = plain(first[0]);
  // Whether a test has changed or sent anything: if not, the settings need no reading again (unless something differs all the same).
  let edited = false;
  for (const type of ['input', 'change', 'keydown']) document.addEventListener(type, event => { if (event.target.id !== 'settingsSearchInput') edited = true; }, true);
  window.__reopen = async (again = edited || window.__calls.puts.length + window.__calls.posts.length > 0) => {
    window.ApiClient = Object.assign(client, own);
    window.__saved = JSON.parse(JSON.stringify(saved));
    for (const dialog of all('.jea-dialog-backdrop')) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); dialog.remove(); }
    if (document.querySelector('.je-search-mode')) document.querySelector('#settingsSearchClear').click();
    document.querySelector('.jea-nav.jea-open .jea-drawer-close')?.click();
    document.querySelector('.jellyfin-tab-button[data-tab="overview"]').click();
    document.activeElement.blur();
    if (again) await window.jeTime.forward(1500); // a change on its way is saved, as the account that made it
    for (const [control, value, checked] of controls) { if (control.value !== value) control.value = value; if (control.checked !== checked) control.checked = checked; }
    localStorage.clear();
    sessionStorage.clear();
    history.replaceState(null, '', hash);
    scrollTo(0, 0);
    if (again) {
      // The changes made this visit, their Undo and what waits for Apply are forgotten when another account opens the page.
      for (const user of ['another', undefined]) {
        client.getCurrentUserId = () => user;
        window.__saved = JSON.parse(JSON.stringify(saved));
        const reads = window.__read;
        document.querySelector('#JellyfinEnhancedPage').dispatchEvent(new Event('pageshow'));
        while (window.__read === reads) await window.jeTime.turn();
        await window.jeTime.turn();
      }
      delete client.getCurrentUserId;
      window.__saved = JSON.parse(JSON.stringify(saved));
    }
    await window.jeTime.frames(2);
    await window.jeTime.forward(12_000); // the page has settled; toasts, highlights, debounces and the wait for the Media Tags tab (no JE here) end
    if (mediaTags.querySelector(':scope > [role="alert"]')) mediaTags.innerHTML = waiting; // it asks again when it is opened again
    for (const said of all('#settingsSearchCount, #shortcut-error-comment')) said.textContent = '';
    for (const [element, style] of looks) element.setAttribute('style', style);
    for (const [control, , , disabled] of controls) if (control.disabled !== disabled) control.disabled = disabled;
    for (const element of all('.jea-dep-hidden')) element.classList.toggle('jea-dep-hidden', hidden.has(element));
    for (const element of hidden) element.classList.add('jea-dep-hidden');
    for (const [parent, kept] of nodes) for (const node of [...parent.childNodes]) if (!kept.has(node)) node.remove();
    window.__calls.puts.length = window.__calls.posts.length = 0;
    edited = false;
    const changed = read().flatMap((part, i) => {
      if (part === first[i]) return [];
      const [was, is] = i ? [first[i], part].map(text => text.split('],')) : [markup, plain(part)].map(text => text.split('<'));
      const before = new Set(was), now = new Set(is);
      return [...was.filter(piece => !now.has(piece)).map(piece => `- ${piece}`), ...is.filter(piece => !before.has(piece)).map(piece => `+ ${piece}`)];
    });
    return changed.length && !again ? window.__reopen(true) : changed;
  };
}

/** The page as open() and settled() leave it: the one the last test had, back at its start, or a new one. JE_ADMIN_PAGES=check fails where a new one is needed. */
async function openAgain(page) {
  const changed = await page.evaluate(() => window.__reopen?.());
  if (changed?.length === 0) return;
  if (changed && process.env.JE_ADMIN_PAGES === 'check') expect(changed, 'the page is not what a new one is').toEqual([]);
  await openKept(page);
}
/** A new page for that. */
async function openKept(page) {
  await page.goto('about:blank');
  const errors = await open(page);
  await settled(page);
  await page.evaluate(rememberPage, SAVED);
  return errors;
}
/** The page has drawn itself: engine and stylesheet are real requests. (waitFor asks more often than an assertion does.) */
const drawn = page => page.locator('.jea-layout').waitFor();
const tab = (page, id) => page.locator(`.jellyfin-tab-button[data-tab="${id}"]`);
const clickTab = async (page, id) => {
  // The phone layout keeps the tabs in its drawer. The engine draws the drawer's toggle when it loads, after the
  // page has read the cache key, so wait for its layout before asking whether there is a toggle to open.
  await drawn(page);
  if (await page.locator('.jea-nav-toggle').isVisible()) await page.locator('.jea-nav-toggle').click();
  await tab(page, id).click();
};

/** A light theme that names its accent its own way, with Jellyfin's bar and its see-through menu around the page. */
function lightTheme() {
  document.head.append(Object.assign(document.createElement('style'), { textContent: `
    :root { --accentColor: rgb(120, 40, 200); }
    html { background: rgb(242, 242, 242); color: rgb(20, 20, 20); }
    body { margin: 0 0 0 200px; padding: 0 16px; background: none; color: inherit; }
    .skinHeader { position: fixed; top: 0; left: 0; right: 0; height: 56px; }
    .MuiDrawer-paper { position: fixed; top: 0; left: 0; bottom: 0; width: 200px; background: rgba(255, 255, 255, 0.5); }` }));
  document.body.append(...['skinHeader', 'MuiDrawer-paper MuiDrawer-paperAnchorDockedLeft'].map(name => Object.assign(document.createElement('div'), { className: name })));
}

// A failed load or read, the page's addresses and Apply all are in the frontend suite (admin/config/).
test.describe('admin configuration page', () => {
  // Upstream fd183fb53. On a phone the title scrolls away and the menu is a drawer.
  test('in a light theme the page is readable, follows its accent, and its title stays below Jellyfin\'s bar', { tag: '@desktop-only' }, async ({ page }) => {
    const errors = await open(page, lightTheme);
    await settled(page);
    await clickTab(page, 'display');
    const seen = await page.evaluate(async () => {
      const channels = colour => colour.startsWith('color(srgb') ? colour.match(/[\d.]+/g).map((n, i) => (i < 3 ? n * 255 : Number(n))) : colour.match(/[\d.]+/g).map(Number);
      const over = (top, below) => { const alpha = top[3] ?? 1; return [0, 1, 2].map(i => top[i] * alpha + below[i] * (1 - alpha)); };
      const ground = element => { const layers = []; for (let at = element; at; at = at.parentElement) layers.unshift(channels(getComputedStyle(at).backgroundColor)); return layers.reduce((below, top) => over(top, below), [255, 255, 255]); };
      const light = colour => { const [r, g, b] = colour.map(c => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const contrast = (a, b) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
      const text = selector => { const element = [...document.querySelectorAll(selector)].find(e => e.getClientRects().length > 0); return contrast(over(channels(getComputedStyle(element).color), ground(element)), ground(element)); };
      const view = document.querySelector('#JellyfinEnhancedPage'), title = document.querySelector('.je-sticky-header');
      const off = [...document.querySelectorAll('#display input.jea-switch:not(:checked)')].find(e => e.getClientRects().length > 0);
      const frames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      await frames(); // the tab goes to its own top first
      scrollTo(0, 900);
      await frames();
      const behind = getComputedStyle(title, '::before');
      const answer = {
        texts: ['.jea-toggle > span', '.inputLabel', '.je-setting-description .fieldDescription', '.jellyfin-tab-button:not(.active) h3'].map(selector => [selector, text(selector)]),
        track: contrast(ground(off), ground(off.parentElement)),
        accent: getComputedStyle(view).getPropertyValue('--primary-accent-color'), panel: getComputedStyle(view).getPropertyValue('--jea-panel'),
        scrolled: scrollY, title: title.getBoundingClientRect().top, menu: document.querySelector('.jea-nav').getBoundingClientRect().top - title.getBoundingClientRect().bottom,
        // The title's background covers what scrolls by from Jellyfin's menu to the window's edge, behind the bar too.
        background: [title.getBoundingClientRect().left + parseFloat(behind.left), title.getBoundingClientRect().top + parseFloat(behind.top), document.documentElement.clientWidth - title.getBoundingClientRect().right + parseFloat(behind.right)],
      };
      document.querySelector('.jellyfin-tab-button[data-tab="extras"]').click();
      const users = document.querySelector('#trustedUsersContainer');
      users.replaceChildren(...['a', 'b', 'c'].map(name => Object.assign(document.createElement('div'), { className: 'checkboxContainer', textContent: name })));
      return { ...answer, users: new Set([...users.children].map(tile => tile.getBoundingClientRect().top)).size };
    });
    expect(seen.texts.filter(([, ratio]) => ratio < 3)).toEqual([]);
    expect(seen.track).toBeGreaterThan(1.5);
    expect(seen.accent).toBe('rgb(120, 40, 200)');
    expect(seen.panel).toBe('rgb(249, 249, 249)');
    expect(seen.scrolled).toBeGreaterThan(500);
    expect(seen.title).toBe(56);
    expect(seen.menu).toBeGreaterThanOrEqual(0);
    expect(seen.background.map(Math.round)).toEqual([200, 0, 0]);
    expect(seen.users, 'users stand side by side').toBe(1);
    expect(errors).toEqual([]);
  });

  // The card arrives after the page is drawn; it used to push the whole Overview down under the pointer, at every opening.
  test('the Overview stays where it is when the server says what is new', async ({ page }) => {
    const visit = async (newSettings, kept = [], pluginVersion = '12.19.0.0', press = []) => {
      await page.goto('about:blank');
      await page.goto('/tests/browser/bare.html#/configurationpage?name=Jellyfin%20Enhanced');
      await controlTime(page);
      await page.evaluate(hostScript, SAVED);
      await page.evaluate(({ newSettings, kept, pluginVersion }) => {
        localStorage.clear();
        for (const [name, value] of kept) localStorage.setItem(name, value);
        const { ajax } = window.ApiClient;
        const said = new Promise(done => { window.__say = () => done({ pluginVersion, newSettings }); });
        window.ApiClient.ajax = request => (/whats-new$/.test(request.url) ? said : ajax(request));
      }, { newSettings, kept, pluginVersion });
      await insertView(page);
      const room = await page.evaluate(() => { const { display, minHeight } = document.querySelector('.je-whats-new-banner').style; return display || minHeight; });
      await settled(page);
      await drawn(page);
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.je-overview-intro')).display === 'flex');
      const top = () => page.evaluate(() => Math.round(document.querySelector('.je-overview-intro').getBoundingClientRect().top + scrollY));
      const before = await top();
      await page.evaluate(() => { window.__say(); });
      await page.locator('[data-je-room]').waitFor({ state: 'detached' });
      await fastForward(page, 50);
      const moved = await top() - before, height = await page.evaluate(() => document.querySelector('.je-whats-new-banner')?.offsetHeight ?? 0);
      for (const selector of press) await page.locator(selector).evaluate(control => control.click());
      if (press.length) await fastForward(page, 50);
      return { room, moved, height, kept: await page.evaluate(() => Object.entries(localStorage)) };
    };
    const news = { randomButtonEnabled: '12.19.0.0', spoilerBlurEnabled: '12.19.0.0', jellyseerrShowSearchResults: '12.19.0.0' };
    const quiet = await visit({});
    expect(quiet.room, 'never seen before').toBe('none');
    expect(await visit({}, quiet.kept)).toMatchObject({ moved: 0, room: `${quiet.height}px` }); // before anything is drawn
    const first = await visit(news, quiet.kept);
    expect(first.height).toBeGreaterThan(quiet.height + 50);
    expect(await visit(news, first.kept), 'a long list').toMatchObject({ moved: 0, room: `${first.height}px` });
    // The server names no version while nothing is new: a fresh install, or the news was dismissed.
    expect(await visit({}, [], null), 'no news').toMatchObject({ moved: 0, room: 'none', height: 0 });
    const dismissedElsewhere = await visit({}, first.kept, null);
    expect(dismissedElsewhere).toMatchObject({ room: `${first.height}px`, height: 0 });
    expect(await visit({}, dismissedElsewhere.kept, null), 'the height is forgotten').toMatchObject({ moved: 0, room: 'none' });
    // Two releases: the next visit has the dropdown of the newest open again and no other, whatever was opened in this one.
    const releases = { ...news, jellyseerrShowSearchResults: '12.18.0.0' };
    const second = '.je-whats-new-release:nth-child(2) > summary', hide = '.je-whats-new-toggle';
    const { height } = await visit(releases);
    // The height is kept in whole pixels, so half a one can be missing.
    for (const press of [[second], [second, hide], [second, hide, hide]]) {
      const { kept } = await visit(releases, [], undefined, press);
      const next = await visit(releases, kept);
      expect(Math.abs(next.moved), `${press.length} presses: ${JSON.stringify(next)}`).toBeLessThan(2);
      if (press.length !== 2) expect(next.room).toBe(`${height}px`);
    }
  });

  // Neither a field nor the "New in" mark gives way: the name beside them was left with one letter a line.
  test('on a narrow phone the name beside a field keeps its words whole, with a "New in" mark too, and nothing leaves the row', { tag: '@phone-only' }, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await open(page);
    await settled(page);
    const marked = { mdblistRatingsScale: 'display', DefaultSubtitleTextEffect: 'playback', LeavingSoonRefreshHours: 'arr' };
    await page.evaluate(ids => {
      const { ajax } = window.ApiClient;
      const news = { pluginVersion: '12.19.0.0', newSettings: Object.fromEntries(ids.map(id => [id, '12.19.0.0'])) };
      window.ApiClient.ajax = request => (/whats-new$/.test(request.url) ? Promise.resolve(news) : ajax(request));
      document.querySelector('#JellyfinEnhancedPage').dispatchEvent(new Event('pageshow'));
    }, Object.keys(marked));
    for (const [id, name] of Object.entries({ ...marked, DefaultSubtitleStyle: 'playback' })) {
      await clickTab(page, name);
      const row = page.locator('.jea-row', { has: page.locator(`#${id}`) });
      if (id in marked) await row.locator('.je-new-badge').waitFor({ state: 'attached' });
      const seen = await row.evaluate(async element => {
        for (let at = element; at; at = at.parentElement) if (at.matches('details')) at.open = true; else at.classList.remove('jea-off', 'jea-dep-hidden');
        element.scrollIntoView();
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const text = document.createTreeWalker(element.querySelector('.inputLabel'), NodeFilter.SHOW_TEXT).nextNode(), range = document.createRange();
        const words = [...text.data.matchAll(/\S+/g)].map(word => { range.setStart(text, word.index); range.setEnd(text, word.index + word[0].length); return [word[0], range.getClientRects().length]; });
        const edge = element.getBoundingClientRect().right;
        return { name: text.data.trim(), wrong: [...words.filter(([, lines]) => lines !== 1).map(([word, lines]) => `"${word}" on ${lines} lines`),
          ...[...element.children].map(part => [part.localName, Math.round(part.getBoundingClientRect().right - edge)]).filter(([, over]) => over > 0).map(([part, over]) => `${part} ${over}px outside`)].join(', ') };
      });
      expect(seen.name, id).toMatch(/ /);
      expect(seen.wrong, seen.name).toBe('');
    }
  });

  test('a switched-off Sonarr is removed with a click as well as with the keyboard', async ({ page }) => {
    await open(page);
    await settled(page);
    await page.evaluate(() => {
      window.__saved = { ...window.__saved, SonarrInstances: JSON.stringify([{ Name: 'Shows', Url: 'http://sonarr.test', ApiKey: 'k', Enabled: false }]) };
      document.querySelector('#JellyfinEnhancedPage').dispatchEvent(new Event('pageshow'));
    });
    await clickTab(page, 'arr');
    const card = page.locator('#sonarrInstancesList .arr-instance-card');
    await card.waitFor({ state: 'attached' });
    await settled(page);
    await card.evaluate(element => { for (let at = element; at; at = at.parentElement) if (at.matches('details')) at.open = true; });
    const remove = card.locator('.arr-instance-remove');
    const asked = async () => {
      await fastForward(page, 100);
      const open = await page.locator('.jea-dialog').count();
      if (open) { await page.keyboard.press('Escape'); await fastForward(page, 300); }
      return open;
    };
    await remove.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await remove.boundingBox();
    await page.mouse.click(x + width / 2, y + height / 2);
    const click = await asked();
    await remove.focus();
    await page.keyboard.press('Enter');
    expect({ click, key: await asked() }).toEqual({ click: 1, key: 1 });
    // The rest of the card stays out of reach until the instance is switched on again.
    expect(await card.locator('.arr-instance-url').evaluate(box => getComputedStyle(box).pointerEvents)).toBe('none');
  });

  // These tests share one page, with the saved settings in it (see rememberPage).
  test.describe(() => {
    const test = keptPage();

    test('loads over a real script element, draws every tab and keeps the stored values', async ({ page }) => {
      const errors = await openKept(page);
      await drawn(page);
      await expect(page.locator('.jea-layout')).toBeVisible();
      await expect(page.locator('[data-je-section]')).toHaveCount(0);
      await expect(page.locator('#JellyfinEnhancedPage')).not.toHaveAttribute('aria-busy', 'true');
      await clickTab(page, 'elsewhere');
      await expect(page.locator('#TMDB_API_KEY')).toHaveValue('stored-key');
      await clickTab(page, 'keyboard');
      await expect(page.locator('#shortcut-grid .je-sc-row').first()).toBeVisible();
      expect(errors).toEqual([]);
    });

    test('an edit saves by itself, naming only what changed, and Undo puts it back', async ({ page }) => {
      await openAgain(page);
      await clickTab(page, 'display');
      await page.locator('#showFileSizes').evaluate(control => control.click());
      await fastForward(page, 500); // it saves when no other change follows
      await expect(page.locator('#jeChangesText')).toContainText('Show file sizes');
      await expect(page.locator('#jeChangesText')).toContainText('saved');
      expect(await page.evaluate(() => window.__calls.puts)).toEqual([{ ShowFileSizes: true }]);
      await page.locator('#jeUndoBtn').click();
      await expect.poll(() => page.evaluate(() => window.__calls.puts)).toEqual([{ ShowFileSizes: true }, { ShowFileSizes: false }]);
      await expect(page.locator('#showFileSizes')).not.toBeChecked();
      expect(await page.evaluate(() => window.__saved)).toEqual(SAVED);
    });

    // Without a pointer that hovers (a phone, Firefox as it runs here) the second button is always there.
    test('the keyboard reaches every change in the history, also one that cannot be undone alone', { tag: '@chromium-only' }, async ({ page }) => {
      await openAgain(page);
      for (const id of ['showFileSizes', 'showAudioLanguages', 'showFileSizes']) {
        await page.locator(`#${id}`).evaluate(control => control.click());
        await fastForward(page, 500);
      }
      await page.locator('#jeChangesToggle').evaluate(button => button.click());
      const rows = page.locator('.je-changes-row');
      await expect(rows).toHaveCount(3);
      const reached = [];
      for (let presses = 0; presses < 8; presses++) {
        await page.keyboard.press('Tab');
        reached.push(await page.evaluate(() => {
          const row = document.activeElement.closest('.je-changes-row');
          return row ? `${[...row.parentElement.children].indexOf(row) + 1}: ${document.activeElement.textContent}` : '';
        }));
      }
      expect(reached.filter(Boolean)).toEqual(['1: Undo', '2: Undo', '2: Undo this and everything above', '3: Undo this and everything above']);
    });

    // Upstream d9a7fc72: in search mode the tabs lose their grid gap, so every block of a tab is spaced by its margin,
    // the Overview's banner and cards as well as the fieldsets.
    // Margins are the same in every engine; the next test searches in Firefox too, and the phone runs this page above.
    test('search spaces every block it shows by the same margin, not only fieldsets', { tag: '@chromium-only' }, async ({ page }) => {
      await openAgain(page);
      await page.locator('#settingsSearchInput').fill('service');
      await fastForward(page, 300); // it searches when the typing pauses
      await expect(page.locator('#JellyfinEnhancedForm')).toHaveClass(/je-search-mode/);
      const shown = await page.locator('#JellyfinEnhancedForm.je-search-mode > .jellyfin-tab-content > *').evaluateAll(blocks => blocks
        .filter(block => block.getClientRects().length > 0)
        .map(block => ({ tag: block.tagName.toLowerCase(), cls: block.className, bottom: getComputedStyle(block).marginBottom })));
      expect(shown.some(block => block.tag !== 'fieldset')).toBe(true);
      for (const block of shown) expect(block, `${block.tag}.${block.cls}`).toMatchObject({ bottom: '20px' });
    });

    // The search has no rule or branch for a phone. Firefox: its only run of the search.
    test('search finds a setting on another tab and leaving search restores the page', { tag: '@desktop-only' }, async ({ page }) => {
      await openAgain(page);
      await page.locator('#settingsSearchInput').fill('tmdb api key');
      await fastForward(page, 300);
      await expect(page.locator('#JellyfinEnhancedForm mark.je-search-match').first()).toBeVisible();
      await expect(page.locator('#settingsSearchCount')).toContainText('of');
      await page.locator('#settingsSearchClear').click();
      await expect(page.locator('#JellyfinEnhancedForm')).not.toHaveClass(/je-search-mode/);
      await expect(page.locator('mark.je-search-match')).toHaveCount(0);
    });

    // A keyboard; nothing here differs on a phone.
    test('a recorded key replaces a shortcut and a player key is refused', { tag: '@desktop-only' }, async ({ page }) => {
      await openAgain(page);
      await clickTab(page, 'keyboard');
      const row = page.locator('#shortcut-grid .je-sc-row', { hasText: 'Show Playback Info' });
      await row.locator('.je-sc-key').focus();
      await page.keyboard.press('k');
      await expect(page.locator('#shortcut-error-comment')).toContainText('already used by the Jellyfin player');
      await row.locator('.je-sc-key').focus();
      await page.keyboard.press('y');
      await expect(page.locator('#shortcut-grid .je-sc-row', { hasText: 'Show Playback Info' }).locator('.je-sc-key')).toHaveText('Y');
    });

    // Whoever is ticked here is locked out. On a phone three columns left room for the first letter of a name.
    test('maintenance mode for some users shows the whole name of each, also on a phone', async ({ page }) => {
      await openAgain(page);
      const names = ['member-01', 'member-02', 'Anna-Lena Grossenwahn', 'AVeryLongNameWithoutASpaceThatSomebodyTypedInAHurry', 'kid (8)', 'x.y_z@home', 'مستخدم ذو اسم طويل جدا في القائمة'];
      await page.evaluate(names => {
        const { ajax } = window.ApiClient;
        window.ApiClient.ajax = async request => (/MaintenanceMode\/Users$/.test(request.url) ? names.map((name, i) => ({ Id: `${i}`.repeat(32), Username: name, HasImage: false })) : ajax(request));
      }, names);
      await clickTab(page, 'admin');
      await page.locator('#mmUsers_select').evaluate(radio => radio.click());
      await page.locator('.je-mm-user-cb').first().waitFor();
      const seen = await page.locator('#je-mm-user-list').evaluate(list => ({
        cut: [...list.querySelectorAll('label > :last-child')].filter(name => name.scrollWidth > name.clientWidth).map(name => name.textContent),
        names: [...list.querySelectorAll('label')].map(label => label.lastElementChild.textContent), sideways: list.scrollWidth - list.clientWidth,
        columns: new Set([...list.querySelectorAll('label')].map(label => Math.round(label.getBoundingClientRect().left))).size,
      }));
      expect(seen).toEqual({ cut: [], names, sideways: 0, columns: page.viewportSize().width > 800 ? 3 : 2 });
    });

    // Packed columns (a desktop's width) need the height of every card; one column does not.
    test('only the cards near the screen are laid out, in a section and in a search, and every other one when it gets there', { tag: '@phone-only' }, async ({ page }) => {
      await openAgain(page);
      /** For each card on show, whether the browser has laid out what is in it. */
      const laidOut = () => page.evaluate(async () => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        return [...document.querySelectorAll('#JellyfinEnhancedForm > .jellyfin-tab-content > fieldset')].filter(card => card.getClientRects().length > 0)
          .map(card => card.querySelector('legend').checkVisibility({ contentVisibilityAuto: true }));
      });
      await clickTab(page, 'display');
      const section = await laidOut();
      expect([section[0], section.at(-1)]).toEqual([true, false]);
      await page.locator('#display > fieldset').last().evaluate(card => card.scrollIntoView());
      expect((await laidOut()).at(-1)).toBe(true);
      await page.locator('#settingsSearchInput').fill('show');
      await fastForward(page, 300);
      const found = await laidOut();
      expect(found.length).toBeGreaterThan(8);
      expect(found.filter(Boolean).length).toBeLessThan(found.length / 2);
    });

    // Only a phone's width has this menu.
    test('the phone menu opens, moves between tabs and closes', { tag: '@phone-only' }, async ({ page }) => {
      await openAgain(page);
      const toggle = page.locator('.jea-nav-toggle');
      await toggle.click();
      await expect(page.locator('.jea-nav')).toHaveClass(/jea-open/);
      await tab(page, 'playback').click();
      await expect(page.locator('.jea-nav')).not.toHaveClass(/jea-open/);
      await expect(toggle).toContainText('Playback');
      await expect(page.locator('#playback')).toHaveClass(/active/);
    });
  });
});
