const { test, expect } = require('@playwright/test');
const { randomUUID } = require('node:crypto');
const { openPage, runScripts } = require('./helpers/shared-page.cjs');

async function prepare(page) {
    await openPage(page, '');
    await start(page);
}
/** JE's core in the page that is open. */
async function start(page) {
    await page.evaluate(() => {
        window.JellyfinEnhanced = {};
        window.ApiClient = {
            getCurrentUserId: () => 'a',
            accessToken: () => 'a-token',
            serverId: () => 'server-one',
            getUrl: pathname => location.origin + pathname
        };
    });
    await runScripts(page, ['navigation', 'session', 'lifecycle', 'api-client'].map(module => `core/${module}.js`));
}

// The connection is the engine's: one Chromium and Firefox, for both ways to fetch.
for (const legacy of [false, true]) test(`aborting a ${legacy ? 'legacy' : 'core'} response body closes the real HTTP stream`, { tag: '@desktop-only' }, async ({ page, request }) => {
    await prepare(page);
    const id = randomUUID();
    await page.evaluate(({ id, legacy }) => {
        const api = window.JellyfinEnhanced.core.api;
        window.streamAbort = new AbortController();
        const url = '/tests/browser/stream?id=' + encodeURIComponent(id);
        const pending = legacy
            ? api.manager.fetchWithRetry(url, { signal: window.streamAbort.signal }).then(response => response.text())
            : api.fetch(url, { signal: window.streamAbort.signal });
        window.streamResult = pending.then(() => 'unexpected-success', error => error.name);
    }, { id, legacy });
    const status = async () => (await request.get('/tests/browser/stream-status?id=' + encodeURIComponent(id))).json();
    await expect.poll(status).toEqual({ closed: false, completed: false });
    await page.evaluate(() => window.streamAbort.abort());
    expect(await page.evaluate(() => window.streamResult)).toBe('AbortError');
    await expect.poll(status).toEqual({ closed: true, completed: false });
});

// The browser keeps where each step of the history was scrolled to and goes back there: only a real one does.
for (const [name, act, back] of [
    ['closed, the page scrolled, and another one closed', ui => { ui.open()(); ui.scroll(900); ui.open()(); }],
    ['closed, the page scrolled, and another one closed by Back', ui => { ui.open()(); ui.press(); ui.scroll(900); ui.open(); }, true],
    ['closed, the page scrolled, and a film opened that Back leaves', ui => { ui.open()(); ui.press(); ui.scroll(900); ui.film(); }, true],
    ['one of two that Back closes', ui => { ui.open(); ui.scroll(900); ui.open(); }, 2],
]) test(`on a phone the page stays where it is scrolled to when a window over it is ${name}`, { tag: '@desktop-only' }, async ({ page }) => {
    await prepare(page);
    await runScripts(page, ['core/ui-kit.js']);
    await page.evaluate(code => {
        const { history, document } = window, { ui } = window.JellyfinEnhanced.core;
        document.documentElement.className = 'layout-mobile';
        document.body.innerHTML = '<div style="height:9000px"></div>';
        history.pushState({ idx: 1 }, '', '#/home');
        window.scrollTo(0, 300);
        (0, eval)(`(${code})`)({
            open() {
                const element = document.body.appendChild(document.createElement('div'));
                const shut = goesOn => { element.remove(); release(goesOn); }, release = ui.windowStep(element, shut);
                return shut;
            },
            press: () => window.dispatchEvent(new Event('pointerdown')),
            scroll: to => window.scrollTo(0, to),
            film: () => history.pushState({ idx: 2 }, '', '#/details?id=1'),
        });
    }, act.toString());
    for (let left = Number(back ?? 0); left; left--) await page.goBack();
    const scrolled = async () => {
        // The page's own step again, and what the browser does on it is done.
        await expect.poll(() => page.evaluate(() => [location.hash, history.state])).toEqual(['#/home', { idx: 1 }]);
        return page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(Math.round(window.scrollY))))));
    };
    expect(await scrolled()).toBe(900);
    await page.evaluate(() => { window.scrollTo(0, 1500); history.pushState({ idx: 2 }, '', '#/details?id=1'); window.scrollTo(0, 0); });
    await page.goBack();
    expect(await scrolled(), 'without a window the browser scrolls it as ever').toBe(1500);
});

/** What the rows below do with a window over a page, the same for each of them. */
const ACTS = {
    open: page => page.evaluate(() => { window.stepped.open(); window.scrollTo(0, 900); }),
    /** By its own buttons. */
    shut: page => page.evaluate(() => window.stepped.shut()),
    /** By a press beside it, which may open a page. */
    beside: page => page.evaluate(() => window.stepped.shut(true)),
    /** Another page is opened; a film that played stops with that. */
    film: page => page.evaluate(() => { history.pushState({ idx: 3 }, '', '#/details?id=2'); document.querySelector('.videoPlayerContainer').remove(); window.scrollTo(0, 0); }),
    // Jellyfin goes back once and takes the player out of the page.
    ended: page => page.evaluate(() => { history.back(); document.querySelector('.videoPlayerContainer').remove(); document.querySelector('.mediaPlayerAudio').removeAttribute('src'); }),
    /** The window closes by itself then. */
    'ended, shut': page => page.evaluate(() => { window.stepped.shut(); history.back(); document.querySelector('.videoPlayerContainer').remove(); }),
    'shut, ended': page => page.evaluate(() => { window.stepped.shut(); setTimeout(() => { history.back(); document.querySelector('.videoPlayerContainer').remove(); }); }),
    back: page => page.goBack(),
    forward: page => page.goForward(),
    // (Not page.reload(): in Firefox that opens the address once more, as a new step.)
    reload: async page => { await Promise.all([page.waitForEvent('load'), page.evaluate(() => { setTimeout(() => location.reload()); })]); await layOut(page); await page.evaluate(() => window.scrollTo(0, 900)); },
};
/** A phone's page with JE's real step in the history, and the Calendar as it takes its own address. */
async function layOut(page) {
    await start(page);
    await page.evaluate(() => Object.assign(window.JellyfinEnhanced, { pluginConfig: { CalendarPageEnabled: true }, t: key => key, loader: { state: () => ({}), openPage: async () => true, prefetch() {} } }));
    await runScripts(page, ['core/ui-kit.js', 'arr/calendar/calendar-page-styles.js', 'arr/calendar/calendar-page-entry.js']);
    await page.evaluate(() => {
        window.JellyfinEnhanced.internals.calendarPage.initializeEntry();
        document.documentElement.className = 'layout-mobile';
        document.body.innerHTML = '<div style="height:9000px"></div><div class="videoPlayerContainer"></div><audio class="mediaPlayerAudio" src="data:,"></audio>';
        // Jellyfin does not stay on the player's page when that is opened without a film.
        window.addEventListener('hashchange', () => setTimeout(() => { if (location.hash === '#/video' && !document.querySelector('.videoPlayerContainer')) history.pushState({ idx: 4 }, '', '#/home'); }));
        let shut = null;
        window.stepped = {
            open() {
                const element = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'over' }));
                shut = goesOn => { element.remove(); release(goesOn); };
                const release = window.JellyfinEnhanced.core.ui.windowStep(element, shut);
            },
            shut: goesOn => shut(goesOn),
        };
    });
}
const over = [['open', 'page, window, step']], leave = [['back', 'before'], ['back', 'first']];
// The table of who takes the step of a window: what happens, and where the person is then. (`step`: one of a window is the current one.)
const ROWS = {
    'it is open': [...over, ['back', 'page'], ...leave],
    'closed by its own buttons': [...over, ['shut', 'page'], ...leave],
    'closed by a press beside it that opened nothing': [...over, ['beside', 'page, step'], ['back', 'page'], ...leave],
    'a page was opened from it': [...over, ['beside', 'page, step'], ['film', 'film'], ['back', 'page'], ...leave],
    'the page was loaded anew': [...over, ['reload', 'page, step'], ['back', 'page'], ...leave],
    'Forward after Back': [...over, ['back', 'page'], ['forward', 'page, step'], ['back', 'page'], ...leave],
};
const ENDS = {
    'the film under it ends': [...over, ['ended', 'before'], ['back', 'first']],
    'the film ends after a press beside it': [...over, ['beside', 'page, step'], ['ended', 'before'], ['back', 'first']],
};
const FILM = {
    ...ENDS,
    'closed by a press beside it, and the film plays on': [...over, ['beside', 'page, step'], ['back', 'page'], ...leave],
    'a page was opened from it, and the film stopped': [...over, ['beside', 'page, step'], ['film', 'film'], ['back', 'home']],
    'the film ends after it was closed': [...over, ['shut', 'page'], ['ended', 'before'], ['back', 'first']],
    'it closes itself as the film ends': [...over, ['ended, shut', 'before'], ['back', 'first']],
    'it closes itself just before the film ends': [...over, ['shut, ended', 'before'], ['back', 'first']],
};
for (const [where, address, rows] of [['a page of Jellyfin\'s', '#/home', ROWS], ['a page of JE\'s with its own address', '#/calendar', ROWS], ['the player', '#/video', FILM], ['the queue of music', '#/queue', ENDS]]) for (const [row, steps] of Object.entries(rows)) {
    test(`a window's step in the history, over ${where}: ${row}`, { tag: '@desktop-only' }, async ({ page }) => {
        await openPage(page, '');
        await layOut(page);
        await page.evaluate(at => {
            for (const [idx, hash] of ['#/first', '#/details?id=1', at].entries()) history.pushState({ idx }, '', hash);
            window.scrollTo(0, 300);
        }, address);
        const names = { '#/home': 'home', '#/first': 'first', '#/details?id=1': 'before', '#/details?id=2': 'film', [address]: 'page' };
        const place = () => page.evaluate(names => [names[location.hash], document.querySelector('.over') && 'window', history.state?.jeWindows?.ids.length && 'step'].filter(Boolean).join(', ')
            + (names[location.hash] === 'page' && Math.round(window.scrollY) !== 900 ? ` scrolled to ${Math.round(window.scrollY)}` : ''), names);
        for (const [n, [act, then]] of steps.entries()) {
            await ACTS[act](page);
            await expect.poll(place, `${n + 1}. ${act}`).toBe(then);
            await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
            expect(await place(), `${n + 1}. ${act}, and it stays so`).toBe(then);
        }
    });
}
