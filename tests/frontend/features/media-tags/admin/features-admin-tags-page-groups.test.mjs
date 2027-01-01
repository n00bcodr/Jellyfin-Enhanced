import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { plain } from '../../../helpers/harness.mjs';
import { sharedAdminPage } from '../../../helpers/admin-tags-page.mjs';
import settingsMatrix from '../../../helpers/settings-matrix.cjs';

const { setup } = sharedAdminPage();

// JE.core.tagSettingsMatrix (core/tag-renderer-base.js) declares once which common controls every tag group has on each
// settings surface, and the reason shown where one does not apply. Genre, People and Status once had an "Edit" that held
// only a description and a link.
test('the whole page: every group offers what the settings matrix declares, Edit only with settings inside, no dead link or empty disclosure', async t => {
  const h = setup(t);
  await h.settle();
  const matrix = h.JE.core.tagSettingsMatrix;
  // This page has its own English texts; the reasons are the ones the translations have.
  const english = JSON.parse(readFileSync(new URL('../../../../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/en.json', import.meta.url), 'utf8'));
  const failures = [...settingsMatrix.emptyDisclosures(h.document), ...settingsMatrix.deadLinks(h.document, 'admin')];
  const rows = h.$$('.je-ta-grow[data-group]');
  assert.deepEqual(rows.map(row => row.dataset.group).sort(), [...matrix.groups].sort());
  assert.ok(h.$$('[data-je-goto]').length > rows.length, 'the links are on the page');
  for (const row of rows) {
    const { group } = row.dataset;
    const offer = control => { const value = matrix.offers('admin', group, control); return value === true || english[value]; };
    if (offer('enable') === true && !row.querySelector('.je-ta-grow-head input[type="checkbox"]')) failures.push(`${group}: no on/off switch`);
    // The admin page sets position and limit on Layout defaults: a group row links there.
    const placement = row.querySelector(`[data-je-goto="layout:placement-${group}"]`);
    for (const control of ['position', 'limit']) {
      if (offer(control) === true ? !placement : !(placement || row.textContent.includes(offer(control)))) failures.push(`${group}: ${control} ${offer(control) === true ? 'link' : 'reason'} missing`);
    }
    const scopes = row.querySelectorAll(`[data-je-scope-block="${group}"] input[type="checkbox"]`).length;
    if (offer('scopes') === true ? scopes !== 6 : !row.textContent.includes(offer('scopes'))) failures.push(`${group}: Where to show ${offer('scopes') === true ? `has ${scopes} switches` : 'reason missing'}`);
    const inside = row.querySelector('.je-ta-grow-body')?.querySelectorAll('input, select, textarea, button').length || 0;
    if (Boolean(row.querySelector('.je-ta-expand')) !== inside > 0) failures.push(`${group}: Edit ${inside ? 'missing although it has settings' : 'opens no setting'}`);
  }
  assert.deepEqual(failures, []);
});

test('Groups › Quality: reordering writes every order key, and the saved audio language survives the culture list', async t => {
  const h = setup(t, { sections: ['group-quality'], config: { QualityTagsPreferredAudioLanguage: 'pt-BR', ShowEditionTag: false } });
  await h.settle(); await h.settle();
  const select = h.$('#qualityTagsPreferredAudioLanguage');
  assert.equal(select.value, 'pt-BR', 'a code the list does not offer stays selected');
  assert.ok([...select.options].some((o) => o.value === 'ja'), 'the named list is in');
  h.$('li[data-ordered="showAudioInfoTag"] [data-move="-1"]').click();
  await h.save();
  assert.equal(h.server.AudioInfoTagOrder, 5);
  assert.equal(h.server.VideoCodecTagOrder, 6);
  assert.equal(h.server.ResolutionTagOrder, 1);
  assert.match(h.$('.je-ta-grow[data-group="quality"] .je-ta-grow-sum').textContent, /6 of 12 categories/);
  h.change(h.$('#qualityTagsEnabled'), false);
  await h.save();
  assert.equal(h.server.QualityTagsEnabled, false);
  assert.equal(h.$('.je-ta-grow[data-group="quality"]').dataset.enabled, 'false');
});

test('Groups › Rating: the four further MDBList sources are offered after the first nine and save in the order chosen', async t => {
  const h = setup(t, { sections: ['group-rating'], config: { RatingTagsSources: ['imdb'] } });
  const rows = () => h.$$('#ratingTagsSourceRows [data-source]');
  const added = ['myAnimeList', 'metacriticUser', 'rogerEbert', 'mdblist'];
  assert.deepEqual(rows().map((r) => r.dataset.source), ['imdb', 'community', 'critic', 'tmdb', 'rtCritic', 'rtAudience', 'metacritic', 'letterboxd', 'trakt', ...added]);
  for (const id of ['mdblist', 'rogerEbert']) h.change(rows().find((r) => r.dataset.source === id).querySelector('input'), true);
  await h.save();
  assert.deepEqual(plain(h.server.RatingTagsSources), ['imdb', 'rogerEbert', 'mdblist']);
  // A saved list that leads with one of them is read back as chosen, in its order; AniList (MDBList has no such
  // rating) is dropped like an unknown id.
  const stored = setup(t, { sections: ['group-rating'], config: { RatingTagsSources: ['aniList', 'bogus', 'myAnimeList'] } });
  const chosen = stored.$$('#ratingTagsSourceRows [data-source]').filter((r) => r.querySelector('input').checked).map((r) => r.dataset.source);
  assert.deepEqual(chosen, ['myAnimeList']);
});

test('Groups › Rating: sources keep their order and an empty choice, legacy switches seed the list, MDBList state shows', async t => {
  const h = setup(t, { sections: ['group-rating'], config: { RatingTagsShowCritic: false, MdblistRatingsEnabled: true } });
  const rows = () => h.$$('#ratingTagsSourceRows [data-source]');
  assert.deepEqual(rows().filter((r) => r.querySelector('input').checked).map((r) => r.dataset.source), ['community']);
  h.change(rows().find((r) => r.dataset.source === 'imdb').querySelector('input'), true);
  rows().find((r) => r.dataset.source === 'imdb').querySelector('[data-step="-1"]').click();
  await h.save();
  assert.deepEqual(plain(h.server.RatingTagsSources), ['community', 'imdb']);
  rows().find((r) => r.dataset.source === 'imdb').querySelector('[data-step="-1"]').click();
  await h.save();
  assert.deepEqual(plain(h.server.RatingTagsSources), ['imdb', 'community']);
  for (const r of rows()) h.change(r.querySelector('input'), false);
  await h.save();
  assert.deepEqual(plain(h.server.RatingTagsSources), [], 'an empty list is a choice');
  h.change(h.$('#ratingTagsMinScore'), '7');
  await h.save();
  assert.equal(h.server.RatingTagsMinScore, 7);
  assert.match(h.$('[data-mdblist]').textContent, /On, no API key/);
  assert.match(h.$('[data-mdblist] a').href, /name=Jellyfin%20Enhanced&jeSection=mdblistRatingsEnabled$/);
});

test('Groups › Rating: a minimum score that is none of the usual ones is shown in its place, and leaves the list with it', async t => {
  const h = setup(t, { sections: ['group-rating'], config: { RatingTagsMinScore: 7.5 } });
  const list = () => [h.$('#ratingTagsMinScore').selectedOptions[0]?.textContent, Array.from(h.$('#ratingTagsMinScore').options, (o) => o.textContent)];
  assert.deepEqual(list(), ['7.5', ['Off', '5', '6', '7', '7.5', '8']]);
  h.change(h.$('#ratingTagsMinScore'), '6');
  await h.save();
  assert.equal(h.server.RatingTagsMinScore, 6);
  // An import, or another administrator, while the page is open.
  h.ctx.reload({ ...h.server, RatingTagsMinScore: 8.5 });
  assert.deepEqual(list(), ['8.5', ['Off', '5', '6', '7', '8', '8.5']]);
  h.ctx.reload({ ...h.server, RatingTagsMinScore: 5 });
  assert.deepEqual(list(), ['5', ['Off', '5', '6', '7', '8']]);
});

test('Groups › Language, Genre, Age rating, Status and People write their switches and fields', async t => {
  const h = setup(t, { sections: ['group-genre', 'group-age-rating', 'group-people', 'group-status', 'group-language'] });
  for (const [id, key] of [['genreTagsEnabled', 'GenreTagsEnabled'], ['ageRatingTagsEnabled', 'AgeRatingTagsEnabled'], ['peopleTagsEnabled', 'PeopleTagsEnabled'], ['statusTagsEnabled', 'StatusTagsEnabled']]) {
    const before = h.server[key];
    h.change(h.$(`#${id}`));
    await h.save();
    assert.equal(h.server[key], !before, key);
  }
  h.change([...h.$$('#languageTagsStyle input')].find((r) => r.value === 'codes'), true);
  h.change(h.$('#languageTagsCountBadge'), 'both');
  h.change(h.$('#languageTagsPriority'), ' English, ja ');
  await h.save();
  assert.equal(h.server.LanguageTagsStyle, 'codes');
  assert.equal(h.server.LanguageTagsCountBadge, 'both');
  assert.equal(h.server.LanguageTagsPriority, 'English, ja');
  assert.match(h.$('.je-ta-grow[data-group="language"] .je-ta-grow-sum').textContent, /priority: English, ja/);
});



test('every declared field reads its configuration field and saves the new value through the plugin configuration', async t => {
  const h = setup(t, { config: { NativePosterTagsEnabled: true } });
  await h.settle();
  const checked = [];
  for (const section of h.A.sections) {
    for (const f of section.fields || []) {
      if (f.type === 'custom') continue;
      const el = h.$(`[data-je-setting-id="${f.id}"]`);
      assert.ok(el, `${f.id} is on the page`);
      assert.equal(el.dataset.jeField, f.key, `${f.id} is bound to ${f.key}`);
      if (f.when && !f.when(h.ctx.config)) continue;
      if (f.type === 'pills') {
        const control = [...el.querySelectorAll('input')].find((r) => !r.checked);
        h.change(control, true);
      } else if (f.type === 'select') {
        h.change(el, [...el.options].find((o) => !o.selected && !o.disabled).value);
      } else if (f.type === 'number') h.change(el, String((f.min || 0) + 2));
      else if (f.type === 'text' || f.type === 'textarea') h.change(el, '  changed  ');
      else h.change(el);
      const count = h.patches.length;
      const expected = f.secret ? 'changed' : h.A.controlValue(f, el, h.ctx.config);
      await h.save();
      assert.deepEqual(plain(h.server[f.key]), plain(expected), `${f.id} saved ${f.key}`);
      // Nothing else on the page follows with a write of its own.
      const written = h.patches.slice(count).flatMap((p) => Object.keys(p.Changes));
      assert.deepEqual(written.sort(), [f.key, ...Object.keys(f.onChange?.(expected, h.ctx.config) || {})].sort(), `${f.id} writes only ${f.key}`);
      checked.push(f.id);
    }
  }
  assert.ok(checked.length >= 50, `${checked.length} fields exercised`);
  assert.equal(h.server.LanguageTagsPriority, 'changed', 'text is trimmed');
  assert.equal(h.server.DevMode, false, 'fields the page does not own keep the server value');
});

test('Groups › Logos: both mode selects name Off with the translated track_off, like the page\'s other selects', async t => {
  const h = setup(t, { sections: ['group-logos'] });
  await h.settle();
  for (const id of ['#logoTagsMovieMode', '#logoTagsSeriesMode']) {
    const off = h.$(`${id} option[value="off"]`);
    assert.ok(off, `${id} offers Off`);
    assert.equal(off.textContent.trim(), 'Off');
  }
  h.change(h.$('#logoTagsMovieMode'), 'off');
  await h.save();
  assert.equal(h.server.LogoTagsMovieMode, 'off');
});

test('Groups › People has nothing of its own to open: the Overview\'s button goes to its switch, and an address naming it builds the page', async t => {
  const h = setup(t);
  h.$('.je-ta-ov-group[data-group="people"]').click();
  assert.equal(h.root.dataset.tab, 'groups');
  assert.equal(h.document.activeElement, h.$('#peopleTagsEnabled'), 'keyboard focus follows to the group\'s switch');
  assert.equal(h.$('.je-ta-grow[data-group="people"]').dataset.open, 'false');
  // The section shown is marked in the configuration page's sidebar once the tab has opened.
  const shown = [];
  h.root.addEventListener('je-media-tags-section', (e) => shown.push(e.detail.section));
  h.ctx.openTab('groups', { group: 'people' });
  assert.deepEqual(shown, ['groups']);
});

test('an address naming the People group, or one that is no group at all, still builds the page', async t => {
  for (const group of ['people', 'x"]']) {
    const h = setup(t, { sections: ['groups'], url: `http://jellyfin.test/web/index.html#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags&tab=groups&group=${encodeURIComponent(group)}` });
    assert.equal(h.root.dataset.tab, 'groups');
    assert.equal(h.$('#jeTaPanel-groups').hidden, false);
  }
});

test('the Awards row says that its switch is for everyone; the other groups\' are for new users', async t => {
  const h = setup(t, { sections: ['group-awards', 'group-genre', 'layout-groups', 'colours'] });
  await h.settle();
  const row = group => h.$(`.je-ta-grow[data-group="${group}"]`);
  const says = group => row(group).querySelector('.je-ta-peruser').title;
  assert.match(says('genre'), /Existing users keep theirs/);
  assert.doesNotMatch(says('awards'), /Existing users keep theirs/);
  assert.match(says('awards'), /for everyone/);
  assert.equal(h.$('#awardsTagsEnabled').checked, false);
  assert.doesNotMatch(says('awards'), /start with it on/, 'nobody does while it is off');
  const summary = () => row('awards').querySelector('.je-ta-grow-sum').textContent;
  assert.match(summary(), /^Off for everyone/);
  h.change(h.$('#awardsTagsEnabled'), true);
  assert.match(summary(), /^5 of 5 sources/);
  h.change(h.$('#awardsTagsEnabled'), false);
  assert.match(summary(), /^Off for everyone/);
  assert.equal(h.$('#awardsTagsEnabled').getAttribute('aria-describedby'), row('awards').querySelector('.je-ta-grow-sum').id, 'said with the switch as well');
  // The other tabs that speak of a group's switch: the order of the groups, and the lists of their tags.
  const inOrder = group => h.$(`.je-ta-lrow[data-group="${group}"] .je-ta-lrow-name small`).textContent;
  assert.deepEqual([inOrder('genre'), inOrder('awards')], ['Off for new users', 'Off for everyone']);
  for (const [group, whom] of [['genre', 'new users'], ['awards', 'everyone']]) {
    h.$(`[data-je-colours-group="${group}"]`).click();
    await h.settle();
    assert.match(h.$('#tagStyleHideRow').textContent, new RegExp(`To turn the whole group off for ${whom}, see Groups`));
  }
});

test('Groups › Awards: the images, sizes and order are a link away, under Look and feel', async t => {
  const h = setup(t, { sections: ['group-awards'] });
  assert.equal(h.$('#awardsTagsOrder'), null);
  assert.equal(h.$('.je-ta-grow[data-group="awards"] [data-je-goto="colours:tag-images-awards"]').textContent.startsWith('Images, sizes and order'), true);
});
