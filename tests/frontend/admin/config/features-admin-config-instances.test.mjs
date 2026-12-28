// je-test: with admin-cfg-2
// Sonarr and Radarr instance cards: a card with something missing, and what a changed key says about the last test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootConfigPage, change, shareConfigPage } from '../../helpers/config-page.mjs';
import { saved, click } from '../../helpers/config-page-autosave.mjs';

const openPage = shareConfigPage();
const stored = {
    SonarrInstances: JSON.stringify([
        { Name: 'TV', Url: 'http://sonarr.test:8989', ApiKey: 'tv-key', UrlMappings: 'http://jf|http://tv', Enabled: true },
        { Name: 'Anime', Url: 'http://anime.test:8989', ApiKey: 'anime-key', UrlMappings: '', Enabled: true },
    ]),
    SonarrUrl: 'http://sonarr.test:8989', SonarrApiKey: 'tv-key', SonarrUrlMappings: 'http://jf|http://tv',
};
const card = (page, index = 0) => page.document.querySelectorAll('#sonarrInstancesList .arr-instance-card')[index];
const field = (page, name, index) => card(page, index).querySelector(`.arr-instance-${name}`);
const text = (page) => page.document.getElementById('jeChangesText').textContent;

for (const [blank, value, missing] of [['apikey', 'tv-key', /API key/], ['url', 'http://sonarr.test:8989', /URL/]]) {
    test(`Apply refuses to drop a stored instance whose ${blank} was emptied, and saves once it is complete again`, async (t) => {
        const page = await openPage(t, stored);
        change(page.window, field(page, blank), '');
        await saved(page);
        assert.equal(page.document.getElementById('jeHeld').hidden, false, 'the change is shown as waiting');
        await click(page, page.document.getElementById('jeApplyBtn'));
        assert.deepEqual(page.patches, [], 'nothing is sent');
        assert.equal(page.server.config.SonarrInstances, stored.SonarrInstances);
        assert.match(text(page), /Not applied.*"TV"/s);
        assert.match(text(page), missing);
        change(page.window, field(page, blank), value);
        change(page.window, field(page, 'name'), 'Series');
        await saved(page);
        await click(page, page.document.getElementById('jeApplyBtn'));
        assert.deepEqual(JSON.parse(page.server.config.SonarrInstances).map((each) => [each.Name, each.ApiKey]), [['Series', 'tv-key'], ['Anime', 'anime-key']]);
    });
}

test('an incomplete instance does not hold back what else waits for Apply, and an empty new card is no instance', async (t) => {
    const page = await openPage(t, stored);
    await click(page, page.document.getElementById('addSonarrInstance'));
    change(page.window, page.document.getElementById('JellyseerrApiKey'), 'new-key');
    await saved(page);
    await click(page, page.document.getElementById('jeApplyBtn'));
    assert.equal(page.server.config.JellyseerrApiKey, 'new-key');
    assert.equal(page.server.config.SonarrInstances, stored.SonarrInstances);
});

test('a changed instance key drops what the last connection test said', async (t) => {
    const page = await openPage(t, stored);
    const { window } = page;
    const send = window.ApiClient.ajax;
    let answer = async () => ({ ok: true });
    window.ApiClient.ajax = (options) => (/\/arr\/validate\/sonarr/.test(options.url) ? answer() : send(options));
    const kept = () => Object.entries(window.localStorage).filter(([key]) => key.startsWith('je_conn_test_sonarr'));
    const record = () => kept()[0]?.[1] ?? null;
    const status = () => field(page, 'status').textContent;
    await click(page, field(page, 'test'));
    assert.match(record(), /"ok"/);
    assert.doesNotMatch(JSON.stringify(kept()), /sonarr\.test|detail/, 'whoever uses this browser next reads no address of the server');
    assert.equal(status(), 'check_circle');
    change(window, field(page, 'apikey'), 'wrong-key');
    assert.equal(record(), null, 'the new key was never tested');
    assert.equal(status(), '');
    // A test still running with the old key says nothing about the new one.
    let finish;
    answer = () => new Promise((resolve) => { finish = resolve; });
    field(page, 'test').click();
    change(window, field(page, 'apikey'), 'another-key');
    finish({ ok: true });
    await page.settle();
    assert.equal(record(), null);
    assert.equal(status(), '');
    assert.equal(field(page, 'test').disabled, false);
    // Another address: the icon was for the old one.
    answer = async () => ({ ok: true });
    await click(page, field(page, 'test'));
    assert.equal(status(), 'check_circle');
    change(window, field(page, 'url'), 'http://other.test:8989');
    assert.equal(status(), '');
});

test('results an older version kept with the address and the answer stay, without either', async (t) => {
    const at = Date.UTC(2026, 3, 20);
    const earlier = {
        'je_conn_test_sonarr:http://sonarr.test:8989': JSON.stringify({ status: 'ok', detail: 'Connected', at }),
        'je_conn_test_seerr': JSON.stringify({ status: 'error', detail: 'http://seerr.internal refused', at }),
        'je_conn_test_radarr:http://radarr.test': 'not a result',
    };
    const page = await bootConfigPage(t, stored, { prepare: (window) => { for (const [key, value] of Object.entries(earlier)) window.localStorage.setItem(key, value); } });
    const kept = Object.fromEntries(Object.entries(page.window.localStorage).filter(([key]) => key.startsWith('je_conn_test_')));
    assert.deepEqual(Object.values(kept).map((each) => JSON.parse(each)), [{ status: 'ok', at }, { status: 'error', at }]);
    assert.doesNotMatch(JSON.stringify(kept), /\.test|internal|detail/);
    assert.match(page.document.body.textContent, /Last tested \d\d-Apr-2026/, 'the overview still says when');
});

test('an instance whose address has no http:// is not applied, one stored so by an older version holds nothing back', async (t) => {
    const old = { Name: 'Old', Url: 'old.test:8989', ApiKey: 'old-key', UrlMappings: '', Enabled: true };
    const page = await openPage(t, { ...stored, SonarrInstances: JSON.stringify([...JSON.parse(stored.SonarrInstances), old]) });
    const apply = () => click(page, page.document.getElementById('jeApplyBtn'));
    change(page.window, field(page, 'url'), 'sonarr.test:8989');
    await saved(page);
    assert.equal(page.document.getElementById('jeHeldText').textContent, 'Sonarr instances', 'one thing was changed');
    await apply();
    assert.deepEqual(page.patches, []);
    assert.match(text(page), /Not applied: Sonarr instance "TV" has a URL that does not start with http/);
    change(page.window, field(page, 'url'), 'https://sonarr.test');
    await saved(page);
    await apply();
    assert.deepEqual(JSON.parse(page.server.config.SonarrInstances).map(({ Url }) => Url), ['https://sonarr.test', 'http://anime.test:8989', 'old.test:8989']);
});

test('"Re-test all service connections" tests every Sonarr and Radarr instance that is on and complete', async (t) => {
    const off = { Name: 'Off', Url: 'http://off.test:8989', ApiKey: 'off-key', UrlMappings: '', Enabled: false };
    const page = await openPage(t, { ...stored, SonarrInstances: JSON.stringify([...JSON.parse(stored.SonarrInstances), off]), RadarrInstances: JSON.stringify([{ ...off, Name: 'Films', Url: 'http://radarr.test:7878', Enabled: true }]) });
    const send = page.window.ApiClient.ajax;
    const tested = [];
    page.window.ApiClient.ajax = async (options) => {
        const service = /\/arr\/validate\/(\w+)/.exec(options.url);
        if (!service) return send(options);
        tested.push(`${service[1]} ${options.headers?.['X-Arr-Url'] ?? new URL(options.url).searchParams.get('url')}`);
        // An error whose head is there before its body.
        if (service[1] === 'radarr') await new Promise((_, fail) => { answer = () => fail({ status: 502, json: () => new Promise((r) => { body = r; }) }); });
        return { ok: true };
    };
    let answer, body;
    const told = [];
    page.window.JEAdmin.alert = async (what) => { told.push(what.title); };
    // Another check, which the page began by itself and which does not answer.
    const other = page.document.createElement('span');
    other.className = 'status-check';
    page.document.getElementById('JellyfinEnhancedPage').append(other);
    const button = page.document.getElementById('retestAllConnectionsBtn');
    await click(page, button);
    button.click();
    assert.deepEqual(tested, ['sonarr http://sonarr.test:8989', 'sonarr http://anime.test:8989', 'radarr http://radarr.test:7878']);
    await new Promise((r) => setTimeout(r, 1300));
    assert.equal(button.disabled, true, 'one has not answered yet');
    answer();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(button.disabled, true, 'nor has it said why');
    body({});
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(button.disabled, false, 'there again with the last answer');
    assert.deepEqual(told, [], 'the services say it at their own places, and one without a key is left out');
});

test('"Re-test all service connections" says so when no service is set up', async (t) => {
    const page = await openPage(t, {}), told = [];
    page.window.JEAdmin.alert = async (what) => { told.push(what.title); };
    const button = page.document.getElementById('retestAllConnectionsBtn');
    await click(page, button);
    assert.deepEqual([told, button.disabled], [['Nothing to re-test'], false]);
    page.document.getElementById('TMDB_API_KEY').value = 'a-key';
    page.document.querySelector('.testTmdbBtn').disabled = true;
    await click(page, button);
    assert.deepEqual([told.length, button.disabled], [1, false], 'one that is set up is just being tested');
});

test('an incomplete instance that is switched off can be removed, so Apply goes on', async (t) => {
    const page = await openPage(t, stored);
    page.window.Dashboard.confirm = (_message, _title, answer) => answer(true);
    change(page.window, field(page, 'apikey'), '');
    const enabled = field(page, 'enabled');
    enabled.checked = false;
    enabled.dispatchEvent(new page.window.Event('change', { bubbles: true }));
    assert.equal(field(page, 'apikey').disabled, true);
    assert.equal(field(page, 'remove').disabled, false);
    await click(page, field(page, 'remove'));
    await saved(page);
    await click(page, page.document.getElementById('jeApplyBtn'));
    assert.deepEqual(JSON.parse(page.server.config.SonarrInstances).map((each) => each.Name), ['Anime']);
});

test('a damaged instance list is not written to the console: it holds the API keys', async (t) => {
    const page = await openPage(t, stored);
    const logged = [];
    const { console: log, Event } = page.window;
    const write = log.error;
    log.error = (...args) => { logged.push(args.map(String).join(' ')); };
    t.after(() => { log.error = write; });
    page.server.config.SonarrInstances = '{"ApiKey": tv-key}';
    page.document.getElementById('JellyfinEnhancedPage').dispatchEvent(new Event('pageshow'));
    await saved(page);
    assert.match(logged.join('\n'), /Failed to parse sonarrInstances/);
    assert.doesNotMatch(logged.join('\n'), /tv-key/);
});

for (const [status, body, said] of [
    [403, { error: 'The configured Seerr API key needs Administrator permission to read Radarr/Sonarr settings.' }, /needs Administrator permission/],
    [502, { error: true, code: 'timeout', message: 'Seerr took too long to answer.' }, /^Seerr took too long to answer\.$/],
    [502, '<html>Bad gateway</html>', /^Could not fetch instances from Seerr\.$/],
]) test(`Import from Seerr says why it failed (${status} ${typeof body === 'string' ? 'page' : body.code ?? 'reason'})`, async (t) => {
    const page = await openPage(t, stored);
    const { ajax } = page.window.ApiClient;
    page.window.ApiClient.ajax = (request) => /jellyseerr\/settings\//.test(request.url)
        ? Promise.reject(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) : ajax(request);
    page.window.console.warn = () => {};
    await click(page, page.document.getElementById('importSonarrFromSeerr'));
    await page.settle();
    assert.match(page.document.getElementById('sonarrSeerrImportPicker').textContent, said);
});

test('Import from Seerr: an API key that Seerr keeps to itself is left empty and asked for, never saved as its placeholder', async (t) => {
    const page = await openPage(t, stored);
    const { ajax } = page.window.ApiClient, said = [];
    page.window.JEAdmin.alert = async (options) => { said.push(options.message); };
    const instances = [['Hidden', '[REDACTED]'], ['Stars', '********'], ['None', undefined], ['Real', '0123456789abcdef0123456789abcdef']]
        .map(([name, apiKey], index) => ({ name, hostname: 'sonarr', port: 9000 + index, apiKey }));
    page.window.ApiClient.ajax = (request) => /jellyseerr\/settings\//.test(request.url) ? Promise.resolve(instances) : ajax(request);
    await click(page, page.document.getElementById('importSonarrFromSeerr'));
    await page.settle();
    const picker = page.document.getElementById('sonarrSeerrImportPicker');
    await click(page, [...picker.querySelectorAll('button')].find((button) => button.textContent === 'Import Selected'));
    await page.settle();
    const keys = Object.fromEntries([...page.document.querySelectorAll('#sonarrInstancesList .arr-instance-card')]
        .map((card) => [card.querySelector('.arr-instance-name').value, card.querySelector('.arr-instance-apikey').value]));
    assert.deepEqual([keys.Hidden, keys.Stars, keys.None, keys.Real], ['', '', '', '0123456789abcdef0123456789abcdef']);
    assert.match(said.join(), /4 instance\(s\) imported/);
    assert.match(said.join(), /Seerr does not give out the API key of Hidden, Stars, None/);
});
