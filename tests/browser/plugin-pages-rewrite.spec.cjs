const { test, expect, openPage, runScripts } = require('./helpers/shared-page.cjs');
const { controlTime } = require('./helpers/fast-forward.cjs');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const plugin = path.resolve(__dirname, '../../Jellyfin.Plugin.JellyfinEnhanced');
const page_ = name => readFileSync(path.join(plugin, 'PluginPages', `${name}.html`), 'utf8');
// jellyfin-web hides cached views with this rule; visibility checks depend on it.
const shell = '<style>.hide { display: none !important; }</style><div class="mainAnimatedPages"></div>';

/** jellyfin-web view slots, with Plugin Pages' real insertion path, unchanged. */
async function host(page, JE) {
    await openPage(page, shell);
    await controlTime(page);
    await page.evaluate(serialized => {
        // eslint-disable-next-line no-eval
        window.JellyfinEnhanced = (0, eval)(`(${serialized})`)();
        window.ApiClient = { getCurrentUserId: () => 'user-a', getUrl: path => path, accessToken: () => 'token', serverId: () => 'server' };
        window.openPage = (name, html, first) => {
            const current = document.querySelector('.page:not(.hide)');
            if (current) {
                current.dispatchEvent(new CustomEvent('viewhide', { bubbles: true }));
                current.classList.add('hide');
            }
            location.hash = `/userpluginsettings.html?pageUrl=/JellyfinEnhanced/${name}`;
            const view = document.createElement('div');
            view.id = 'userPluginPreferencesPage';
            view.dataset.role = 'page';
            view.className = 'page mainAnimatedPage';
            view.innerHTML = '<div class="userPluginSettingsContainer"></div>';
            const slots = document.querySelector('.mainAnimatedPages');
            if (first) slots.prepend(view); else slots.append(view);
            const fragment = document.createRange().createContextualFragment(html);
            view.querySelector('.userPluginSettingsContainer').append(fragment);
            return view;
        };
    }, JE.toString());
}
const open = (page, name, first = false) => page.evaluate(([name, html, first]) => { window.openPage(name, html, first); }, [name, page_(name), first]);

// How a script in an inserted fragment runs is the engine's, not the screen's.
test('a page inserted the Plugin Pages way mounts into its own view, ahead of a stale copy', { tag: '@desktop-only' }, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error));
    await host(page, () => ({ recommendationsPage: { renderForCustomTab(element) { element.textContent = `render ${document.querySelectorAll('.page').length}`; } } }));
    await open(page, 'RecommendationsPage');
    await expect(page.locator('#userPluginPreferencesPage:not(.hide) #je-recommendations-container')).toHaveText('render 1');
    await open(page, 'RecommendationsPage', true);
    await expect(page.locator('#userPluginPreferencesPage:not(.hide) #je-recommendations-container')).toHaveText('render 2');
    expect(await page.locator('#userPluginPreferencesPage.hide #je-recommendations-container').textContent()).toBe('render 1');
    await expect(page.locator('#je-loading')).toHaveCount(0);
    expect(errors).toEqual([]);
});

// The document's order of ids is the same in every engine; the test above mounts a page in Firefox.
test('a duplicate id created ahead of the view during render is displaced', { tag: '@chromium-only' }, async ({ page }) => {
    await host(page, () => ({ calendarPage: { injectStyles() {}, loadSettings() {}, handleEventClick() {}, async refresh() {},
        renderPage() {
            if (!document.getElementById('je-calendar-page')) document.querySelector('.mainAnimatedPages').insertAdjacentHTML('afterbegin', '<div id="je-calendar-page" class="page mainAnimatedPage hide"><div id="je-calendar-container"></div></div>');
            document.getElementById('je-calendar-container').textContent = 'rendered';
        } } }));
    await open(page, 'CalendarPage');
    await expect(page.locator('.page:not(.hide) .je-calendar-page > div')).toHaveText('rendered');
    await expect(page.locator('#je-calendar-page > div')).toHaveText('');
    expect(await page.evaluate(() => !!document.getElementById('je-calendar-container').closest('#userPluginPreferencesPage'))).toBe(true);
});

const bootstrapPage = async page => {
    const { bootstrapFixture } = await import('../frontend/contracts/fixtures.mjs');
    const data = bootstrapFixture({ ComponentScripts: ['core/navigation.js', 'core/session.js', 'enhanced/config.js'], PublicConfig: { MaintenanceModeMessage: 'validated' } });
    await openPage(page, shell);
    await page.evaluate(data => {
        document.body.insertAdjacentHTML('beforeend', '<script plugin="Jellyfin Enhanced" version="1.2.3-build"></script>');
        window.requests = [];
        window.ApiClient = {
            getCurrentUserId: () => data.UserId, accessToken: () => 'token', serverId: () => 'server',
            getCurrentUser: async () => ({ Id: data.UserId, Policy: { IsAdministrator: false } }),
            // The fixture server has no bundle.js. It has JE's words: without any, and with no server that answers, nothing starts.
            getUrl: path => `${location.origin}${path.replace('/JellyfinEnhanced/js/', '/Jellyfin.Plugin.JellyfinEnhanced/js/').replace('/JellyfinEnhanced/locales/', '/Jellyfin.Plugin.JellyfinEnhanced/js/locales/')}`,
            ajax: async request => {
                const path = new URL(request.url).pathname;
                window.requests.push(path);
                if (path.endsWith('/bootstrap')) return data;
                if (path.endsWith('/public-config')) return { MaintenanceModeMessage: 'fallback' };
                if (path.endsWith('/version')) return '9.9.9';
                if (path.endsWith('/component-scripts.json')) return data.ComponentScripts;
                if (path === '/Plugins') return [];
                return {};
            }
        };
    }, data);
    await runScripts(page, ['plugin.js']);
    await page.waitForFunction(() => window.JellyfinEnhanced.initialized === true);
    return page.evaluate(() => ({ message: window.JellyfinEnhanced.pluginConfig.MaintenanceModeMessage, version: window.JellyfinEnhanced.pluginVersion, requests: window.requests }));
};

// How scripts load is the engine's, not the screen's.
test('the emitted loader applies bootstrap through the real validator script', { tag: '@desktop-only' }, async ({ page }) => {
    const result = await bootstrapPage(page);
    expect(result).toMatchObject({ message: 'validated', version: '1.2.3' });
    expect(result.requests.filter(path => path.endsWith('/bootstrap'))).toHaveLength(1);
});
