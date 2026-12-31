import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHarness } from '../helpers/harness.mjs';
import { pressEnter } from '../helpers/window-keys.mjs';

// Upstream 412f7c72 (tests/frontend/pages/pages-tv-qr.test.mjs): the TV layout's phone links and QR dialog in More Info.
// Here the QR encoder (upstream's vendored more-info-qr.js) is bundled into more-info-modal-init.js, which draws the dialog.

function setup(t) {
    const internal = { state: { currentModal: null } };
    const h = createHarness({ JE: { internals: { moreInfoModal: internal }, escapeHtml: String, t: key => key } });
    t.after(() => h.close());
    h.load('core/ui-kit.js');
    h.document.documentElement.classList.add('layout-tv');
    h.load('jellyseerr/moreinfo/more-info-modal-badges.js');
    return { ...h, internal };
}

const imdb = 'https://www.imdb.com/title/tt1234567';

test('TV phone links accept public title routes only', t => {
    const { internal: { phoneProvider } } = setup(t);
    for (const [provider, url] of [
        ['IMDb', imdb], ['SIMKL', 'https://api.simkl.com/redirect?to=Simkl&imdb=tt0133093'],
        ['SIMKL', 'https://api.simkl.com/redirect?to=Simkl&imdb=tt0903747'],
        ['TMDB', 'https://www.themoviedb.org/tv/1?language=en'],
        ['TheTVDB', 'https://www.thetvdb.com/?tab=series&id=1'],
        ['Rotten Tomatoes', 'https://www.rottentomatoes.com/tv/series/s1'],
        ['Letterboxd', 'https://letterboxd.com/tmdb/1'], ['Trakt', 'https://trakt.tv/search/tmdb/1?id_type=show']
    ]) assert.equal(phoneProvider(url), provider);
    for (const url of [null, imdb + '?next=x', imdb + '#', imdb + '\n', imdb.replace('https:', 'http:'),
        imdb.replace('imdb.com', 'imdb.com.example.org'), imdb.replace('www.', 'other@www.'),
        'https://api.simkl.com/redirect', 'https://api.simkl.com/redirect?to=Simkl&imdb=',
        'https://api.simkl.com/redirect?to=Simkl&imdb=tt123',
        'https://api.simkl.com/redirect?to=Simkl&imdb=tt1234567&next=x',
        'https://api.simkl.com/redirect?to=Other&imdb=tt1234567',
        'https://api.simkl.com/redirect?imdb=tt1234567&to=Simkl',
        'http://api.simkl.com/redirect?to=Simkl&imdb=tt1234567',
        'https://api.simkl.com.example.org/redirect?to=Simkl&imdb=tt1234567',
        'https://www.rottentomatoes.com/m/' + 'a'.repeat(256)]) {
        assert.equal(phoneProvider(url), null);
    }
});

test('SIMKL facts use the exact title URL on TV and preserve non-TV links', t => {
    const { JE, document, internal } = setup(t);
    JE.seerrStatus = { MEDIA: { AVAILABLE: 5 } };
    for (const [type, id] of [['movie', 'tt0133093'], ['tv', 'tt0903747']]) {
        const data = { externalIds: { imdbId: id, tvdbId: 42 } };
        const url = `https://api.simkl.com/redirect?to=Simkl&imdb=${id}`;
        const root = document.createElement('div');
        root.innerHTML = internal.buildMediaFacts(data, type, 1);
        assert.equal(root.querySelector('button.simkl').dataset.qr, url);
        document.documentElement.classList.remove('layout-tv');
        root.innerHTML = internal.buildMediaFacts(data, type, 1);
        assert.equal(root.querySelector('a.simkl').getAttribute('href'), url);
        if (type === 'tv') assert.equal(root.querySelector('a.tvdb').getAttribute('href'), 'https://www.thetvdb.com/?tab=series&id=42');
        document.documentElement.classList.add('layout-tv');
    }
    const root = document.createElement('div');
    root.innerHTML = internal.buildMediaFacts({externalIds:{imdbId:'invalid'}}, 'movie', 1);
    assert.ok(root.querySelector('span.simkl'));
    root.innerHTML = internal.buildMediaFacts({externalIds:{}}, 'movie', 1);
    assert.equal(root.querySelector('.simkl'), null);
});

/** Opens More Info on a title with one QR tile. */
async function openWithTile(t) {
    const h = setup(t);
    const { JE, window, document, load, internal } = h;
    const fills = [];
    window.HTMLCanvasElement.prototype.getContext = () => ({ fillRect: (...args) => fills.push(args) });
    Object.assign(internal, {
        fetchMediaDetails: async id => ({ id }), fetchRatings: async () => null,
        buildModalContent: () => `<div class="modal-overlay"><button class="modal-close"></button>
            <button data-qr="${imdb}" aria-label="tv_phone_open"></button></div>`,
        renderActions() {}, placeRatings() {}, showError: assert.fail
    });
    load('jellyseerr/moreinfo/more-info-modal-init.js');
    await JE.jellyseerrMoreInfo.open(1, 'movie');
    return { ...h, fills, tile: document.querySelector('[data-qr]') };
}

test('TV QR revalidates the target and restores focus after each Back', async t => {
    const { window, document, internal, fills, tile } = await openWithTile(t);
    tile.dataset.qr = imdb + '?next=x';
    tile.click();
    assert.equal(document.querySelector('.je-phone'), null);
    tile.dataset.qr = imdb;
    let now = 0;
    window.performance.now = () => now;
    for (const keyCode of [461, 27, 461]) {
        // Independent presses must fall outside the shared Back repeat guard.
        now += 600;
        tile.focus();
        tile.click();
        tile.click();
        assert.equal(document.querySelectorAll('.je-phone').length, 1);
        assert.equal(document.activeElement, document.querySelector('.je-phone button'));
        const canvas = document.querySelector('.je-phone canvas');
        assert.equal(canvas.width, canvas.height);
        assert.ok(fills.length > 1);
        const back = new window.KeyboardEvent('keydown', { keyCode, key: keyCode === 27 ? 'Escape' : 'BrowserBack', bubbles: true, cancelable: true });
        document.activeElement.dispatchEvent(back);
        assert.ok(back.defaultPrevented);
        assert.equal(document.querySelector('.je-phone'), null);
        assert.equal(document.activeElement, tile);
        assert.ok(internal.state.currentModal.contains(tile));
    }
});

test('OK held too long on Close does not show the QR code again', async t => {
    const { window, document, tile } = await openWithTile(t), h = { window, document };
    tile.focus();
    pressEnter(h);
    assert.equal(document.activeElement, document.querySelector('.je-phone button'));
    pressEnter(h);
    assert.equal(document.activeElement, tile);
    pressEnter(h, true);
    assert.equal(document.querySelector('.je-phone'), null);
});

test('a pointer press beside the QR code closes only the code, and Back then still closes More Info', async t => {
    const { window, document, internal, tile } = await openWithTile(t);
    const modal = internal.state.currentModal;
    tile.click();
    assert.ok(document.querySelector('.je-phone'));
    // Beside the panel the press lands on the modal itself: its overlay is hidden while the code is shown.
    modal.click();
    assert.equal(document.querySelector('.je-phone'), null);
    assert.equal(document.activeElement, tile);
    assert.ok(!modal._isClosing);
    const pop = once(window, 'popstate', { signal: AbortSignal.timeout(2000) });
    tile.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await pop;
    assert.ok(modal._isClosing);
});
