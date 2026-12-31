import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tagRenderers } from '../../helpers/tag-renderers.mjs';
import { priorityLanguages } from '../../../../client/src/features/media-tags/settings/priority-languages.ts';
const en = JSON.parse(readFileSync(new URL('../../../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/en.json', import.meta.url)));
const translate = (key, params = {}) => Object.entries(params).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), en[key] || key);

const page = tagRenderers({
  files: ['core/lifecycle.js', 'core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/media-language.js', 'tags/languagetags.js'],
  start: ['Language'],
  html: '<div class="card" data-id="a"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div></div><div class="cardText">Title</div></div></div>',
  settings: { languageTagsEnabled: true }, plugin: { TagCacheServerMode: false },
  JE: { t: translate, cdn: { flagSvg: code => `/flags/${code}.svg` } },
  pipeline: { tagStripRevision: () => 'none' },
  register: value => ({ ...value, render: (el, item, extras = {}) => value.render(el, item, { stripRevision: 'none', ...extras }) }),
});

/** Real renderer factory and layout controller, with captured pipeline registration. */
function setup(t, settings, plugin, before) {
  const h = page(t, { settings, plugin, before });
  h.target = h.document.querySelector('.cardScalable');
  h.renderer = h.renderers.get('language');
  h.chips = () => [...h.target.querySelector('.language-overlay-container')?.children || []].filter(el => !el.hidden && el.style.display !== 'none' && !el.classList.contains('je-tag-more'));
  return h;
}

test('CC subtitles follow audio under one cap; tooltips retain full names', t => {
  const h = setup(t, { languageTagsShowSubtitles: true });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['en', 'fr'], SubtitleLanguages: ['ja', 'ja', 'de'] });
  const chips = h.chips();
  assert.equal(chips.length, 3);
  assert.deepEqual(chips.map(el => el.dataset.jeLanguage), ['flag', 'flag', 'subtitles']);
  assert.equal(chips[2].querySelector('.language-cc').textContent, 'CC');
  assert.match(chips[2].title, /Subtitles: Japanese/);
  assert.equal(chips[0].title, 'Audio: English');
});

test('Codes use canonical ISO codes, keep partial treatment and three-letter fallbacks', t => {
  const h = setup(t, { languageTagsStyle: 'codes', languageTagsShowSubtitles: true, tagGroupCaps: { language: 0 }, tagLayoutSettingsVersion: 1 });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['eng', 'en', 'jpn', 'ast'], PartialAudioLanguages: ['jpn'], SubtitleLanguages: ['fre', 'fra'] });
  const chips = h.chips();
  assert.deepEqual(chips.map(el => el.textContent), ['EN', 'AST', 'JA', 'CCFR']);
  assert.equal(chips[2].dataset.partial, 'true');
  assert.ok(chips[2].classList.contains('language-flag-partial'));
  assert.match(chips[2].title, /Japanese.*not on all episodes/);
  assert.equal(chips[3].querySelector('.language-cc').textContent, 'CC');
});

test('languageless codes match the server: und, root, mul, mis and qaa–qtz never count', t => {
  const h = setup(t);
  const of = h.JE.core.mediaLanguage.isLanguageless;
  for (const code of ['', 'und', 'UND', 'root', 'mul', 'mis', 'qaa', 'qtz', 'qaa-FR']) assert.equal(of(code), true, code);
  for (const code of ['eng', 'pt-BR', 'zxx', 'qu', 'que', 'qub']) assert.equal(of(code), false, code);
});

for (const [code, flag] of [['cmn-Hant', 'tw'], ['cmn-Hans', 'cn'], ['zh-yue', 'hk'], ['yue', 'hk'], ['mao', 'nz'], ['mi', 'nz'], ['arz', 'eg'], ['ckb', 'iq'], ['zh-Hant', 'tw']]) {
  test(`the language tag ${code} shows the ${flag} flag, as natively`, t => {
    const h = setup(t);
    h.renderer.renderFromServerCache(h.target, { AudioLanguages: [code] });
    assert.deepEqual(h.chips().map(el => el.dataset.lang), [flag]);
  });
}

for (const [code, flag] of [['gre', 'gr'], ['cze', 'cz'], ['slo', 'sk'], ['alb', 'al'], ['mac', 'mk'], ['ice', 'is'], ['arm', 'am'], ['geo', 'ge'], ['ger', 'de'], ['chi', 'cn']]) {
  test(`the bibliographic code ${code} shows its language's flag, as natively`, t => {
    const h = setup(t);
    h.renderer.renderFromServerCache(h.target, { AudioLanguages: [code] });
    assert.deepEqual(h.chips().map(el => el.dataset.lang), [flag]);
  });
}

test('a bibliographic code finds its flag whatever language its display name is in', t => {
  const h = setup(t);
  const flag = h.JE.core.mediaLanguage.resolveFlag;
  for (const [code, name, expected] of [['gre', 'Griechisch', 'gr'], ['cze', 'Tchèque', 'cz'], ['ice', 'Islandés', 'is'], ['arm', 'Armeens', 'am']]) assert.equal(flag({ code, name }), expected, code);
});

test('Flags style keeps languages without a flag as code chips', t => {
  const h = setup(t, { languageTagsShowSubtitles: true, tagGroupCaps: { language: 0 }, tagLayoutSettingsVersion: 1 });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['eng', 'epo', 'cym', 'bos', 'khm'], SubtitleLanguages: ['epo'] });
  const chips = h.chips();
  assert.deepEqual(chips.map(el => el.tagName === 'IMG' ? el.dataset.lang : el.textContent), ['gb', 'EO', 'CY', 'ba', 'kh', 'CCEO']);
  assert.ok(chips[1].classList.contains('language-code'));
  assert.equal(chips[1].dataset.jeLanguageLabel, 'eo');
  assert.match(chips[1].title, /Audio: Esperanto/);
  assert.equal(chips[5].querySelector('img'), null);
});

for (const [audio, expected] of [[['en'], null], [['eng', 'en'], null], [['en', 'ja'], 'Dual'], [['hi', 'ta', 'te'], 'Multi'], [['en-US', 'en-GB', 'zxx'], null]]) {
  test(`badge threshold after language dedupe: ${audio.join(',')}`, t => {
    const h = setup(t, { languageTagsCountBadge: 'both' });
    h.renderer.renderFromServerCache(h.target, { AudioLanguages: audio });
    assert.equal(h.target.querySelector('.language-count-badge')?.textContent || null, expected);
  });
}

test('badge only replaces audio when it qualifies and keeps selected subtitles', t => {
  const h = setup(t, { languageTagsCountBadge: 'only', languageTagsShowSubtitles: true });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['en', 'ja'], SubtitleLanguages: ['de'] });
  assert.deepEqual(h.chips().map(el => el.dataset.jeLanguage), ['countBadge', 'subtitles']);
});

test('subtitle-only mode works with empty audio and respects admin priority and regions', t => {
  const h = setup(t, { languageTagsShowAudio: false, languageTagsShowSubtitles: true }, { LanguageTagsPriority: 'pt, Japanese', LanguageTagsPriorityStrict: true });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: [], SubtitleLanguages: ['en', 'ja', 'pt-br'] });
  assert.deepEqual(h.chips().map(el => el.dataset.lang), ['br', 'jp']);
});

test('admin priority matches two- and three-letter codes, regions and every code behind a flag (#993)', t => {
  for (const [priority, audio, expected] of [['en,it,ja', ['spa', 'jpn', 'ita', 'eng'], ['gb', 'it', 'jp']], ['en,it,ja', ['fra', 'en-US'], ['gb']], ['te', ['hin', 'tel'], ['in']]]) {
    const h = setup(t, {}, { LanguageTagsPriority: priority, LanguageTagsPriorityStrict: true, LanguageTagsMergeRegions: true });
    h.renderer.renderFromServerCache(h.target, { AudioLanguages: audio });
    assert.deepEqual(h.chips().map(el => el.dataset.lang), expected, audio.join());
  }
});

test('admin priority matches two- and three-letter codes on Codes and subtitle chips (#993)', t => {
  const h = setup(t, { languageTagsStyle: 'codes', languageTagsShowSubtitles: true, tagGroupCaps: { language: 0 }, tagLayoutSettingsVersion: 1 }, { LanguageTagsPriority: 'en,ja', LanguageTagsPriorityStrict: true });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['fra', 'jpn', 'eng'], SubtitleLanguages: ['deu', 'ja', 'eng'] });
  assert.deepEqual(h.chips().map(el => el.textContent), ['EN', 'JA', 'CCEN', 'CCJA']);
});

test('batch renderer retains subtitle facts through local cache and setting reinitialization', t => {
  const h = setup(t, { languageTagsShowSubtitles: true });
  const item = { Id: 'a', Type: 'Movie', SubtitleLanguages: ['fr'], MediaStreams: [{ Type: 'Audio', Language: 'en' }] };
  h.renderer.render(h.target, item, {});
  assert.equal(h.chips()[1].title, 'Subtitles: French');
  h.JE.currentSettings.languageTagsStyle = 'codes';
  h.JE.reinitializeLanguageTags();
  h.renderer.renderFromCache(h.target, 'a');
  assert.deepEqual(h.chips().map(el => el.textContent), ['EN', 'CCFR']);
});

test('feature defaults preserve audio flags and invalid display enums normalize on load', t => {
  const h = setup(t);
  h.JE.userConfig = { settings: { languageTagsStyle: 'invalid', languageTagsCountBadge: 'invalid' } };
  h.load('enhanced/config.js');
  const conf = h.JE.loadSettings();
  assert.equal(conf.languageTagsStyle, 'flags');
  assert.equal(conf.languageTagsCountBadge, 'off');
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['en'], SubtitleLanguages: ['de'] });
  assert.equal(h.chips().length, 1);
  assert.ok(h.chips()[0].matches('img.language-flag'));
});

test('a language code or count badge remains visible as a Summary pill fact', t => {
  const h = setup(t, { tagLayout: 'summary', tagLayoutSettingsVersion: 1, tagLayouts: { summary: { groups: [{ group: 'language', slot: 'pill' }] } }, languageTagsStyle: 'codes' });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['en'] });
  assert.match(h.target.querySelector('.je-tag-pill').textContent, /EN/);
});

// A film marked as watched just before its page was left said "Mark played" when a flag on its poster opened it again: an
// address that changes by itself is Back to Jellyfin, which then shows the page as it was left.
test('a press on a flag goes through Jellyfin\'s router like one on its poster, and every other press is left alone', t => {
  const h = setup(t, {});
  const link = h.document.createElement('a'); link.className = 'cardImageContainer'; link.href = '#/details?id=a&serverId=s';
  h.target.append(link);
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['en'] });
  h.document.body.insertAdjacentHTML('beforeend', `<a id="old" href="#!/details?id=b"></a><a id="list" href="#/list?type=tag"></a>
    <a id="window" target="_blank" href="#/details?id=a"></a><div id="card"><a id="own" href="#/details?id=a"></a></div>`);
  const shown = []; h.window.Emby = { Page: { show: path => { shown.push(path); } } };
  const press = (selector, init = {}) => {
    const event = new h.window.MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    // Nobody follows the link here: only who took the press counts.
    const stop = pressed => { event.taken = pressed.defaultPrevented; pressed.preventDefault(); };
    h.window.addEventListener('click', stop, { once: true }); h.document.querySelector(selector).dispatchEvent(event); return event.taken;
  };
  assert.equal(press('a.language-link img'), true);
  assert.deepEqual(shown, ['#/details?id=a&serverId=s']);
  assert.equal(press('#old'), false, 'Jellyfin sends an address with #! on, and opens the page anew; More Info closes by that change of the address');
  assert.deepEqual([press('#list'), press('#window'), press('a.language-link', { ctrlKey: true }), press('a.language-link', { metaKey: true }), press('a.language-link', { button: 1 })], [false, false, false, false, false]);
  h.document.querySelector('#card').addEventListener('click', event => event.preventDefault()); press('#own');
  h.window.location.hash = '#/details?id=a&serverId=s'; assert.equal(press('a.language-link'), false, 'it is open already');
  assert.equal(shown.length, 1);
});

test('hoverable language chips use unfocusable native anchors through clones and caption moves', async t => {
  const h = setup(t, { languageTagsShowSubtitles: true });
  const overlay = h.document.createElement('div'); overlay.className = 'cardOverlayContainer';
  const link = h.document.createElement('a'); link.className = 'cardImageContainer'; link.href = '#/details?id=a';
  overlay.append(link); h.target.append(overlay);
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['en'], SubtitleLanguages: ['fr'] });
  const anchors = h.target.querySelectorAll('a.language-link');
  assert.equal(anchors.length, 2);
  for (const a of anchors) {
    assert.equal(a.getAttribute('href'), '#/details?id=a');
    assert.equal(a.getAttribute('tabindex'), '-1');
  }
  assert.equal(anchors[0].title, 'Audio: English');
  assert.equal(anchors[1].title, 'Subtitles: French');
  assert.ok(anchors[0].querySelector('img.language-flag'));
  assert.ok(anchors[1].querySelector('.language-cc'));
  h.JE.currentSettings.tagLayout = 'caption';
  h.JE.currentSettings.tagLayoutSettingsVersion = 1;
  await h.JE.core.tagLayout.reinitialize();
  const captioned = h.document.querySelectorAll('.je-tag-caption a.language-link');
  assert.equal(captioned.length, 2);
  for (const a of captioned) assert.equal(a.getAttribute('tabindex'), '-1');
  h.JE.currentSettings.tagLayout = 'summary';
  h.JE.currentSettings.tagLayouts = { summary: { groups: [{ group: 'language', slot: 'pill' }] } };
  await h.JE.core.tagLayout.reinitialize();
  assert.equal(h.target.querySelector('a.je-tag-pill').getAttribute('href'), '#/details?id=a');
  assert.equal(h.target.querySelector('a.je-tag-pill').getAttribute('tabindex'), '-1');
  const hovered = h.target.querySelectorAll('[data-je-slot="hover"] a.language-link');
  assert.equal(hovered.length, 2);
  for (const a of hovered) assert.equal(a.getAttribute('tabindex'), '-1');
  assert.equal(link.hasAttribute('tabindex'), false);
});

test('a series looks the same from the batch lookup, and from what the browser kept of it, as from the server\'s cache', t => {
  const h = setup(t, { languageTagsShowSubtitles: true, tagGroupCaps: { language: 0 }, tagLayoutSettingsVersion: 1 });
  const facts = { AudioLanguages: ['ja', 'en'], PartialAudioLanguages: ['en'], SubtitleLanguages: ['de', 'fr'], SdhSubtitleLanguages: ['fr'] };
  const drawn = () => h.chips().map(chip => [chip.title, chip.dataset.partial, chip.dataset.jeSdh]);
  const again = () => { h.JE.reinitializeLanguageTags(); h.target.replaceChildren(); delete h.target.dataset.jeLanguageTagged; };
  h.renderer.renderFromServerCache(h.target, facts);
  const cached = drawn();
  assert.deepEqual(cached.map(([, partial, sdh]) => [partial, sdh]), [[undefined, undefined], ['true', undefined], [undefined, undefined], [undefined, 'true']]);
  again();
  h.renderer.render(h.target, { Id: 'a', Type: 'Series', ...facts }, { firstEpisode: { Id: 'episode', Type: 'Episode', SubtitleLanguages: ['de'], MediaStreams: [{ Type: 'Audio', Language: 'ja' }] } });
  assert.deepEqual(drawn(), cached);
  again();
  h.renderer.renderFromCache(h.target, 'a');
  assert.deepEqual(drawn(), cached);
});

test('container batch fallback reads subtitle facts from the projected first episode', t => {
  const h = setup(t, { languageTagsShowSubtitles: true, languageTagsStyle: 'codes' });
  h.renderer.render(h.target, { Id: 'a', Type: 'Series', SubtitleLanguages: null }, {
    firstEpisode: { Id: 'episode', Type: 'Episode', SubtitleLanguages: ['fr'], MediaStreams: [{ Type: 'Audio', Language: 'en' }] }
  });
  assert.deepEqual(h.chips().map(el => el.textContent), ['EN', 'CCFR']);
});

for (const [input, expected] of [['tl', 'TL'], ['tgl', 'TL'], ['nb', 'NB'], ['nob', 'NB'], ['nn', 'NN'], ['nno', 'NN'], ['fil', 'FIL'], ['srd', 'SC'], ['cmn', 'CMN']]) {
  test(`ISO display code is independent of audio equivalence: ${input}`, t => {
    const h = setup(t, { languageTagsStyle: 'codes', languageTagsShowSubtitles: true });
    h.renderer.renderFromServerCache(h.target, { AudioLanguages: [input], SubtitleLanguages: [input] });
    assert.deepEqual(h.chips().map(el => el.textContent), [expected, `CC${expected}`]);
    assert.equal(h.JE.core.mediaLanguage.displayCode(input.toUpperCase() + '-PH'), expected);
  });
}

for (const audio of [['tgl', 'tl', 'fil'], ['nob', 'nb', 'nno', 'nn', 'nor']]) {
  test(`audio-equivalent codes still dedupe and count once: ${audio}`, t => {
    const h = setup(t, { languageTagsStyle: 'codes', languageTagsCountBadge: 'both' });
    h.renderer.renderFromServerCache(h.target, { AudioLanguages: audio });
    assert.equal(h.chips().length, 1);
    assert.equal(h.target.querySelector('.language-count-badge'), null);
    assert.equal(h.chips()[0].textContent, audio[0] === 'tgl' ? 'TL' : 'NB');
    assert.ok(h.JE.core.mediaLanguage.matchesLanguage(audio[0], audio.at(-1)));
  });
}

for (const style of ['flags', 'codes']) {
  test(`Summary subtitle ${style} keeps CC and full-name title`, t => {
    const h = setup(t, { languageTagsShowAudio: false, languageTagsShowSubtitles: true, languageTagsStyle: style,
      tagLayout: 'summary', tagLayoutSettingsVersion: 1, tagLayouts: { summary: { groups: [{ group: 'language', slot: 'pill' }] } } });
    h.renderer.renderFromServerCache(h.target, { SubtitleLanguages: ['en'] });
    const pill = h.target.querySelector('.je-tag-pill');
    assert.equal(pill.querySelector('.language-cc').textContent, 'CC');
    assert.equal(pill.title, 'Subtitles: English');
    assert.equal(pill.getAttribute('aria-label'), 'Subtitles: English');
    assert.equal(pill.querySelector('.je-tag-pill-fact').title, 'Subtitles: English');
    if (style === 'flags') assert.ok(pill.querySelector('img.je-tag-pill-flag'));
    else assert.equal(pill.textContent, 'CC EN');
  });
}

for (const [audio, text, title] of [[['en'], 'EN', 'Audio: English'], [['en', 'ja'], 'Dual', '2 audio languages: English, Japanese'], [['en', 'ja', 'fr'], 'Multi', '3 audio languages: English, Japanese, French']]) {
  test(`Summary keeps the original title for ${text}`, t => {
    const h = setup(t, { languageTagsStyle: 'codes', languageTagsCountBadge: 'both',
      tagLayout: 'summary', tagLayoutSettingsVersion: 1, tagLayouts: { summary: { groups: [{ group: 'language', slot: 'pill' }] } } });
    h.renderer.renderFromServerCache(h.target, { AudioLanguages: audio });
    const pill = h.target.querySelector('.je-tag-pill');
    assert.equal(pill.textContent, text);
    assert.equal(pill.title, title);
    assert.equal(pill.getAttribute('aria-label'), title);
  });
}

for (const style of ['flags', 'codes']) {
  test(`personal priorities override admin order with canonical ISO matching: ${style}`, t => {
    const h = setup(t, { languageTagsStyle: style, languageTagsPriority: ['jpn', 'eng'] }, { LanguageTagsPriority: 'French', LanguageTagsPriorityStrict: true });
    h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['fra', 'eng', 'jpn'], PartialAudioLanguages: ['jpn'] });
    assert.deepEqual(h.chips().map(el => el.dataset.lang), style === 'flags' ? ['jp', 'gb'] : ['ja', 'en']);
    assert.match(h.chips()[0].title, /Audio: Japanese.*not on all episodes/);
  });
}

for (const strict of [null, true, false]) {
  test(`strict inheritance and personal override ${strict}`, t => {
    const h = setup(t, { languageTagsPriority: ['ja'], languageTagsPriorityStrict: strict }, { LanguageTagsPriority: 'French', LanguageTagsPriorityStrict: true });
    h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['eng', 'jpn', 'fra'] });
    assert.deepEqual(h.chips().map(el => el.dataset.lang), strict === false ? ['jp', 'gb', 'fr'] : ['jp']);
  });
}

test('personal code matches every language sharing a flag and preserves region merging', t => {
  const h = setup(t, { languageTagsPriority: ['tam', 'por'], languageTagsPriorityStrict: true });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['hin', 'tam', 'pt-BR', 'por'] });
  assert.deepEqual(h.chips().map(el => el.dataset.lang), ['in', 'br', 'pt']);
  assert.match(h.chips()[0].title, /Hindi, Tamil/);
  h.JE.pluginConfig.LanguageTagsMergeRegions = true;
  h.JE.reinitializeLanguageTags();
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['hin', 'tam', 'pt-BR', 'por'] });
  assert.deepEqual(h.chips().map(el => el.dataset.lang), ['in', 'pt']);
});

test('empty personal priority opts out of admin strict filtering; null returns to live policy', t => {
  const h = setup(t, { languageTagsPriority: [] }, { LanguageTagsPriority: 'French', LanguageTagsPriorityStrict: true });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['eng', 'jpn', 'fra'] });
  assert.deepEqual(h.chips().map(el => el.dataset.lang), ['gb', 'jp', 'fr']);
  h.JE.currentSettings.languageTagsPriority = null;
  h.JE.reinitializeLanguageTags();
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['eng', 'jpn', 'fra'] });
  assert.deepEqual(h.chips().map(el => el.dataset.lang), ['fr']);
});

test('personal list orders subtitle chips, count tooltip names and Summary fact together', async t => {
  const h = setup(t, { languageTagsPriority: ['ja', 'en'], languageTagsPriorityStrict: true,
    languageTagsShowSubtitles: true, languageTagsCountBadge: 'only', tagLayoutSettingsVersion: 1,
    tagLayout: 'summary', tagLayouts: { summary: { groups: [{ group: 'language', slot: 'pill' }] } } });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['fra', 'eng', 'jpn'], PartialAudioLanguages: ['eng'], SubtitleLanguages: ['eng', 'fra', 'jpn'] });
  const pill = h.target.querySelector('.je-tag-pill');
  assert.equal(pill.textContent, 'Dual');
  assert.match(pill.title, /^2 audio languages: Japanese, English.*not on all episodes/);
  const chips = h.target.querySelector('[data-je-slot="hover"] .language-overlay-container').children;
  assert.equal(chips[1].title, 'Subtitles: Japanese');
  assert.equal(chips[2].title, 'Subtitles: English');
  assert.equal(chips[1].getAttribute('aria-label'), chips[1].title);
  h.JE.currentSettings.languageTagsCountBadge = 'off';
  h.JE.reinitializeLanguageTags();
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['eng', 'jpn'], PartialAudioLanguages: ['jpn'] });
  assert.match(h.target.querySelector('.je-tag-pill').title, /Audio: Japanese.*not on all episodes/);
});

test('settings preserve nullable inheritance, empty list and canonical values across unrelated saves', async t => {
  const h = setup(t);
  const writes = [];
  h.window.ApiClient.ajax = async req => { writes.push(JSON.parse(req.data).Settings); return { Revision: 'saved' }; };
  h.load('enhanced/config.js');
  for (const [stored, list, strict] of [
    [{}, null, null],
    [{ languageTagsPriority: [], languageTagsPriorityStrict: false }, [], false],
    [{ languageTagsPriority: ['jpn', 'eng', 'en'] }, ['ja', 'en'], null],
    [{ languageTagsPriority: ['Japanese'] }, null, null],
  ]) {
    h.JE.userConfig = { settings: stored, settingsRevision: 'fixture-loaded' };
    h.JE.currentSettings = h.JE.loadSettings();
    h.JE.currentSettings.showFileSizes = true;
    await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
    assert.deepEqual(writes.at(-1).languageTagsPriority, list);
    assert.equal(writes.at(-1).languageTagsPriorityStrict, strict);
  }
});

test('personal ISO choices validate, deduplicate audio equivalences and support name/code search inputs', t => {
  const h = setup(t);
  const M = h.JE.core.mediaLanguage;
  assert.deepEqual(Array.from(M.priorityList(['eng', 'en', 'ger', 'deu', 'tgl', 'tl', 'fil', 'nob', 'nno'])), ['en', 'de', 'fil', 'no']);
  for (const raw of ['English', 'pt-BR', 'xx', 'xxx', 'und', 'mul', 'pob', '__proto__']) assert.equal(M.priorityCode(raw), null);
  assert.equal(M.priorityList(Array(13).fill('en')), null);
  const choices = priorityLanguages(M, 'No dialogue');
  assert.equal(choices.find(c => c.code === 'zxx').name, 'No dialogue');
  const french = choices.find(c => c.code === 'fr');
  assert.equal(french.name, 'French');
  assert.ok(french.aliases.includes('fre') && french.aliases.includes('fra'));
  assert.equal(new Set(choices.map(c => c.code)).size, choices.length);
});

test('user switch reuses raw cached facts under the incoming policy without inheriting another users priorities', t => {
  const h = setup(t, { languageTagsPriority: ['ja'] });
  const item = { Id: 'a', Type: 'Movie', MediaStreams: [{ Type: 'Audio', Language: 'en' }, { Type: 'Audio', Language: 'ja' }] };
  h.renderer.render(h.target, item, {});
  assert.deepEqual(h.chips().map(el => el.dataset.lang), ['jp', 'gb']);
  h.JE.currentSettings = { languageTagsEnabled: true, languageTagsPriority: null };
  h.JE.reinitializeLanguageTags();
  h.renderer.renderFromCache(h.target, 'a');
  assert.deepEqual(h.chips().map(el => el.dataset.lang), ['gb', 'jp']);
});

test('language editor searches equivalent names and keeps full ISO names on browsers with small ICU tables', t => {
  const h = setup(t);
  const original = h.window.Intl.DisplayNames;
  h.window.Intl.DisplayNames = class { of(code) { return code; } };
  try {
    const choices = priorityLanguages(h.JE.core.mediaLanguage, 'No dialogue');
    assert.equal(choices.find(c => c.code === 'aa').name, 'Afar');
    const filipino = choices.find(c => c.code === 'fil');
    assert.ok(filipino.aliases.some(name => name.includes('Tagalog')));
    assert.ok(filipino.aliases.some(name => name.includes('Filipino')));
    const norwegian = choices.find(c => c.code === 'no');
    assert.ok(norwegian.aliases.some(name => name.includes('Bokmål')));
    assert.ok(norwegian.aliases.some(name => name.includes('Nynorsk')));
  } finally { h.window.Intl.DisplayNames = original; }
});

test('language tags load and fall back to codes on engines without Intl.DisplayNames', t => {
  const h = setup(t, {}, {}, window => { delete window.Intl.DisplayNames; });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['en'] });
  assert.equal(h.chips()[0].title, 'Audio: EN');
  assert.equal(h.JE.core.mediaLanguage.displayName('ja'), 'JA');
});

for (const style of ['flags', 'codes']) test(`SDH subtitle flag/title and grouped aliases survive cache and Summary: ${style}`, async t => {
  const h = setup(t, { languageTagsShowAudio: false, languageTagsShowSubtitles: true, languageTagsStyle: style, tagLayoutSettingsVersion: 1, tagLayout: 'summary', tagGroupOrder: ['language'], tagLayouts: { summary: { groups: [{ group: 'language', slot: 'pill' }] } } });
  h.renderer.render(h.target, { Id: 'a', Type: 'Movie', MediaStreams: [
    { Type: 'Subtitle', Language: 'en', Title: 'English' },
    { Type: 'Subtitle', Language: 'eng', IsHearingImpaired: true },
    { Type: 'Subtitle', Language: 'fr', Title: 'French SDH' },
    { Type: 'Subtitle', Language: 'ja', DisplayTitle: 'Japanese CC' },
  ] }, {});
  const chips = [...h.target.querySelectorAll('[data-je-sdh]')];
  assert.ok(chips.length >= 3);
  assert.equal(chips[0].querySelector('.language-cc').textContent, 'SDH');
  assert.match(chips[0].title, /Subtitles \(SDH\): English/);
  assert.match(h.target.querySelector('.je-tag-pill')?.textContent || h.target.textContent, /SDH/);
  h.JE.reinitializeLanguageTags();
  h.renderer.renderFromCache(h.target, 'a');
  assert.ok(h.target.querySelector('[data-je-sdh]'));
});

test('bulk SDH facts are subtitle-only and malformed title substrings do not qualify', t => {
  const h = setup(t, { languageTagsShowSubtitles: true });
  h.renderer.renderFromServerCache(h.target, { AudioLanguages: ['en'], SubtitleLanguages: ['eng'], SdhSubtitleLanguages: ['en'] });
  assert.equal(h.chips()[0].dataset.jeSdh, undefined);
  assert.equal(h.chips()[1].dataset.jeSdh, 'true');
});

test('chips beside a dimmed partial flag stay positioned, in a browser without :has() too', t => {
  const h = setup(t);
  h.renderer.injectCss();
  const css = h.document.getElementById('language-tags-styles').textContent;
  // A dimmed flag paints late (its opacity makes it a layer): the chips of its group are positioned so they still
  // paint after it. No other chip is positioned, so a group without one needs no layer.
  assert.match(css, /\.language-overlay-container:has\(\.language-flag-partial\) \.language-chip \{ position: relative; \}/);
  // A browser without :has() drops that rule: there every chip is positioned, which paints the same.
  assert.match(css, /@supports not selector\(:has\(\*\)\) \{ \.language-overlay-container \.language-chip \{ position: relative; \} \}/);
  assert.equal(css.match(/position:\s*relative/g).length, 2, 'and nowhere else');
});
