import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createHarness, jsonResponse, plain } from '../helpers/harness.mjs';
function setup(t, fetch, apiClient={}) {
  const h=createHarness({JE:{pluginVersion:'test-v1',cdn:{url:(source,path)=>`http://jellyfin.test/cdn/${source}/${path}`}},apiClient:{getCurrentUserId:()=>'a',...apiClient},fetch});
  t.after(()=>h.close());h.load('enhanced/translations.js');return h;
}
test('translations normalize per-user language and cache the bundled Unicode response',async t=>{
  const calls=[]; const h=setup(t,async url=>{calls.push(url);return jsonResponse({greeting:'こんにちは {name}'});});
  h.window.localStorage.setItem('a-language','JA-jp');
  assert.deepEqual(plain(await h.JE.loadTranslations()),{greeting:'こんにちは {name}'});
  assert.match(calls[0],/JA|ja-JP/);assert.match(calls[0],/\/locales\/ja-JP.json$/);
  assert.match(calls[1],/\/locales\/en.json$/,'English is loaded once as the per-key fallback');
  await h.JE.loadTranslations();assert.equal(calls.length,2,'both come from the cache the second time');
});
// Two dictionaries of some 2,000 strings were read, checked and put together again on every page, in front of Jellyfin's first view.
const dictionariesRead=async(h,load)=>{
  const {parse}=h.window.JSON;let read=0;
  h.window.JSON.parse=function(text,...rest){if(String(text).includes('shared'))read++;return parse.call(this,text,...rest);};
  try{const strings=plain(await load());return {strings,read,lang:h.JE.translationsLang,fromEnglish:h.JE.translationsFromEnglish&&[...h.JE.translationsFromEnglish]};}finally{h.window.JSON.parse=parse;}
};
test('the next page reads one dictionary, completed already, and says the same of it',async t=>{
  const calls=[];const h=setup(t,async url=>{calls.push(url.split('/').at(-1));return jsonResponse(url.endsWith('/de.json')?{colour:'Farbe',shared:'eins'}:{colour:'Color',shared:'one',added:'Just Added'});});
  h.window.localStorage.setItem('a-language','de');
  const first=await dictionariesRead(h,h.JE.loadTranslations),next=await dictionariesRead(h,h.JE.loadTranslations);
  assert.deepEqual(first.strings,{colour:'Farbe',shared:'eins',added:'Just Added'});
  assert.deepEqual({...next,read:first.read},first);assert.deepEqual(next.fromEnglish,['added']);
  assert.equal(next.read,1);assert.deepEqual(calls,['de.json','en.json']);
  assert.equal(Object.keys(h.window.localStorage).filter(key=>/^JE_translation_(?!ts_)/.test(key)).length,1,'and one is kept, not three');
});
test('English strings this browser kept for itself earlier do not get into the dictionary of another language: they could be older than it says',async t=>{
  let build='old';const h=setup(t,async url=>jsonResponse(url.endsWith('/de.json')?{shared:'eins'}:{shared:'one',added:`${build} text`}));
  h.window.localStorage.setItem('a-language','en');await h.JE.loadTranslations();
  build='new';h.window.localStorage.setItem('a-language','de');
  assert.deepEqual(plain(await h.JE.loadTranslations()),{shared:'eins',added:'new text'});
});
for(const missing of ['de','en'])test(`${missing}.json did not come this time: the page goes on without it, and the next one asks again`,async t=>{
  let down=true;const h=setup(t,async url=>{if(down&&url.endsWith(`/${missing}.json`))throw new TypeError('Failed to fetch');return jsonResponse(url.endsWith('/de.json')?{shared:'eins'}:{shared:'one',added:'Just Added'});});
  h.window.localStorage.setItem('a-language','de');
  assert.deepEqual(plain(await h.JE.loadTranslations()),missing==='de'?{shared:'one',added:'Just Added'}:{shared:'eins'});
  down=false;assert.deepEqual(plain(await h.JE.loadTranslations()),{shared:'eins',added:'Just Added'});
});
test('a locale missing a key falls back to the English string for that key only',async t=>{
  const h=setup(t,async url=>url.endsWith('/en-GB.json')?jsonResponse({colour:'Colour',shared:'GB wins'}):url.endsWith('/en.json')?jsonResponse({colour:'Color',shared:'en loses',status_tag_just_added:'Just Added'}):jsonResponse({},404));
  h.window.localStorage.setItem('a-language','en-GB');
  const tr=plain(await h.JE.loadTranslations());
  assert.equal(tr.colour,'Colour');assert.equal(tr.shared,'GB wins');assert.equal(tr.status_tag_just_added,'Just Added');
});
test('translations use Jellyfin document language when no local preference exists',async t=>{
  const calls=[];const h=setup(t,async url=>{calls.push(url);return jsonResponse({yes:'Oui'});});
  h.document.documentElement.lang='fr';await h.JE.loadTranslations();assert.match(calls[0],/\/fr.json$/);
});
test('corrupt current-version cache refetches and old-version entries are removed',async t=>{
  let calls=0;const h=setup(t,async()=>{calls++;return jsonResponse({ok:'OK'});});const store=h.window.localStorage;
  store.setItem('JE_translation_en_test-v1','{broken');store.setItem('JE_translation_ts_en_test-v1',String(Date.now()));
  store.setItem('JE_translation_en_old','{}');store.setItem('unrelated','keep');
  assert.equal((await h.JE.loadTranslations()).ok,'OK');assert.equal(calls,1);
  assert.equal(store.getItem('JE_translation_en_old'),null);assert.equal(store.getItem('unrelated'),'keep');
});
for(const [label,age,expired] of [['a minute short of',24*60*60*1000-60*1000,false],['a minute past',24*60*60*1000+60*1000,true]])test(`translations cached ${label} 24 hours ${expired?'are fetched again':'are reused'}`,async t=>{
  let calls=0;const h=setup(t,async()=>{calls++;return jsonResponse({ok:'fresh'});});const store=h.window.localStorage;
  store.setItem('JE_translation_en_test-v1',JSON.stringify({ok:'cached'}));store.setItem('JE_translation_ts_en_test-v1',String(Date.now()-age));
  assert.equal((await h.JE.loadTranslations()).ok,expired?'fresh':'cached');assert.equal(calls,expired?1:0);
});
test('a locale and the English strings that complete it are asked for at once',async t=>{
  const calls=[],answers=[];const h=setup(t,url=>{calls.push(url.split('/').at(-1));return new Promise(resolve=>answers.push(()=>resolve(jsonResponse({ok:url.endsWith('/fr.json')?'Oui':'OK',more:'More'}))));});
  h.window.localStorage.setItem('a-language','fr');
  const loading=h.JE.loadTranslations();await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(calls,['fr.json','en.json'],'neither waits for the other');
  for(const answer of answers)answer();
  assert.deepEqual(plain(await loading),{ok:'Oui',more:'More'});assert.equal(calls.length,2);
});
test('a language JE has no file for costs one request per code, once a day and version: English is kept for it',async t=>{
  for(const [lang,asked] of [['ja',['ja']],['ja-JP',['ja-JP','ja']]]){
    const calls=[];const h=setup(t,async url=>{calls.push(url);return url.endsWith('/en.json')?jsonResponse({ok:'OK'}):jsonResponse({},404);});
    h.window.localStorage.setItem('a-language',lang);
    const locale=code=>`/JellyfinEnhanced/locales/${code}.json`;
    assert.equal((await h.JE.loadTranslations()).ok,'OK');assert.equal(h.JE.translationsLang,'en');
    assert.deepEqual(calls.map(url=>url.slice(url.indexOf('/JellyfinEnhanced/'))),[asked[0],'en',...asked.slice(1)].map(locale));
    calls.length=0;assert.equal((await h.JE.loadTranslations()).ok,'OK');
    assert.deepEqual(calls,[],'the next page load');assert.equal(h.JE.translationsLang,'en');
  }
});
const page=()=>new Response('<!DOCTYPE html><title>Back soon</title>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
for(const [label,fail] of [['network error',()=>{throw new Error('reset');}],['server error',()=>jsonResponse({},503)],['web page that a proxy sent, and the browser has kept',page]])test(`a locale is asked for once more after a ${label}`,async t=>{
  const calls=[];const h=setup(t,async (url,request)=>{calls.push(url);return calls.length===1||(fail===page&&url===calls[0]&&request?.cache!=='reload')?fail():jsonResponse({ok:url.endsWith('/fr.json')?'Oui':'OK'});});
  h.window.localStorage.setItem('a-language','fr');
  assert.equal((await h.JE.loadTranslations()).ok,'Oui');assert.equal(calls.filter(url=>url.endsWith('/fr.json')).length,2);
});
test('Norwegian Bokmål, nb in jellyfin-web, reads JE\'s Norwegian file',async t=>{
  for(const lang of ['nb','nb-NO']){
    const h=setup(t,async url=>url.endsWith('/no.json')?jsonResponse({ok:'Ja'}):url.endsWith('/en.json')?jsonResponse({ok:'Yes'}):jsonResponse({},404));
    h.window.localStorage.setItem('a-language',lang);
    assert.equal((await h.JE.loadTranslations()).ok,'Ja');assert.equal(h.JE.translationsLang,'no');
  }
});
// Every language of jellyfin-web 12.4 (src/strings), and JE's file for it: none has English although JE has its language or its script.
const FILE_OF = { ar: 'ar ar_SA', bg: 'bg-bg', ca: 'ca', cs: 'cs', da: 'da', de: 'de', 'en-GB': 'en-gb', es: 'es es-ar es-mx es_419 es_DO', et: 'et', fa: 'fa', fi: 'fi', fr: 'fr fr-ca', gsw: 'gsw',
  he: 'he he_IL', hu: 'hu', it: 'it', ko: 'ko', ml: 'ml', nl: 'nl', no: 'nb nn', pl: 'pl', pr: 'pr', pt: 'pt pt-pt', 'pt-BR': 'pt-br', ru: 'ru', sk: 'sk', sv: 'sv', tr: 'tr', uk: 'uk', 'zh-CN': 'zh-cn', 'zh-HK': 'zh-hk zh-tw',
  en: 'en-us en_US ab af as az be-by bn bn_BD br bs ch ckb cy dv el eo eu fil fo ga gl gu hi-in hr ht hy id is-is ja jbo ka kab kk kn kw ky lb lt-lt lv mg mi mk mn mr ms mt my nds ne oc pa ro si sl-si so sq sr sw ta te th ug ur_PK uz vi zu' };
const LOCALES = new URL('../../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/', import.meta.url);
test('each language of Jellyfin has JE\'s file for it, or the one nearest to it', async t => {
  const files = new Set(readdirSync(LOCALES).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)));
  let missing = [];
  // The server's rule (JePlatformController GetLocale): the file, else the one of the base language.
  const h = setup(t, async url => {
    const code = /locales\/(.+)\.json$/.exec(url)[1];
    if (files.has(code) || files.has(code.split('-')[0])) return jsonResponse({ ok: code });
    missing.push(code);
    return jsonResponse({}, 404);
  });
  const got = async language => {
    h.window.localStorage.setItem('a-language', language);
    const { ok } = await h.JE.loadTranslations();
    return files.has(ok) ? ok : ok.split('-')[0];
  };
  for (const [file, languages] of Object.entries(FILE_OF)) for (const language of languages.split(' ')) assert.equal(await got(language), file, language);
  // What a browser says when nothing is chosen in Jellyfin.
  for (const [language, file] of Object.entries({ 'nb-NO': 'no', 'nn-NO': 'no', zh: 'zh-CN', 'zh-SG': 'zh-CN', 'zh-Hans-CN': 'zh-CN', 'zh-Hant-TW': 'zh-HK', 'zh-MO': 'zh-HK', 'zh-TW': 'zh-HK', 'en-AU': 'en', 'de-AT': 'de' })) assert.equal(await got(language), file, language);
  assert.deepEqual(missing.filter(code => /^(zh|n[bn])/.test(code)), [], 'nothing is asked for that is not there');
  for (const file of files) assert.equal(await got(file), file === 'en-US' ? 'en' : file, `${file}.json is not reached by its own name`);
});
// The first load asked for some 27 KB of en-US.json that say what en.json says. A kind of English with words of its own needs its file, though.
// These texts differ only because they are older: en.json has had better words since, and Weblate's copy has not caught up.
const OLDER = { 'en-US': { maintainerr_failed: 'Maintainerr: {error}', panel_settings_ui_native_poster_tags: 'Show Tags in Native Clients (Experimental)' } };
test('a kind of English is asked for beside en.json exactly when its file says something else', async t => {
  const read = name => readFileSync(new URL(`${name}.json`, LOCALES), 'utf8');
  const english = JSON.parse(read('en'));
  const kinds = readdirSync(LOCALES).filter(name => /^en-.+\.json$/.test(name)).map(name => name.slice(0, -5));
  assert.ok(kinds.includes('en-GB') && kinds.includes('en-US'), 'the files are where this test looks for them');
  for (const kind of kinds) {
    const asked = [];
    const h = setup(t, async url => { asked.push(url.split('/').at(-1).slice(0, -5)); return jsonResponse(english); });
    h.window.localStorage.setItem('a-language', kind);
    await h.JE.loadTranslations();
    const own = JSON.parse(read(kind)), others = Object.keys(own).filter(key => Object.hasOwn(english, key) && own[key] !== english[key] && own[key] !== OLDER[kind]?.[key]);
    assert.deepEqual(asked, others.length ? [kind, 'en'] : ['en'], others.length
      ? `${kind}.json says something else than en.json (${others.join(', ')}), and nobody sees it. Words of its own: let filesFor (client/src/features/shared/translations.ts) ask for it again. You gave en.json better words, and the copy still has those of before: put these into OLDER in this test.`
      : `${kind}.json only repeats en.json, so asking for it is a request for nothing (filesFor in client/src/features/shared/translations.ts)`);
  }
});
test('a page that changes its language while it is open has the words of each, and American English those of en.json', async t => {
  const FILES = { en: { colour: 'Color', added: 'Just Added' }, 'en-US': { colour: 'an older text' }, 'en-GB': { colour: 'Colour' }, de: { colour: 'Farbe' } };
  let asked = [];
  const h = setup(t, async url => { const file = url.split('/').at(-1).slice(0, -5); asked.push(file); return FILES[file] ? jsonResponse(FILES[file]) : jsonResponse({}, 404); });
  const store = h.window.localStorage;
  // What a browser still holds from before en-US.json was left out.
  store.setItem('JE_translation_en-US+en_test-v1', JSON.stringify({ usedLang: 'en-US', fromEnglish: ['added'], translations: { colour: 'an older text', added: 'Just Added' } }));
  store.setItem('JE_translation_ts_en-US+en_test-v1', String(Date.now()));
  for (const [language, colour, files, loadedFor = language] of [['en-US', 'Color', ['en']], ['de', 'Farbe', ['de', 'en']], ['en-us', 'Color', [], 'en-US'], ['en-GB', 'Colour', ['en-GB', 'en']], ['en_US', 'Color', [], 'en-US'], ['en-AU', 'Color', []], ['de', 'Farbe', []], ['en-GB', 'Colour', []]]) {
    asked = [];
    store.setItem('a-language', language);
    assert.deepEqual(plain(await h.JE.loadTranslations()), { colour, added: 'Just Added' }, language);
    assert.deepEqual(asked, files, language);
    assert.equal(h.JE.translationsFor, loadedFor, 'two languages can have the same words: the page still knows which one they were loaded for');
  }
});
test('unavailable translation sources resolve to an empty dictionary without poisoning cache',async t=>{
  const h=setup(t,async()=>{throw new Error('offline');});h.expectConsoleError(/Failed to load translations from any source/);assert.deepEqual(plain(await h.JE.loadTranslations()),{});
  assert.equal(h.window.localStorage.length,0);
});
// The locale decoder checks a dictionary without copying it (perf-runtime); what it accepts and rejects is unchanged.
test('a cached locale holding a non-string value is discarded and fetched again',async t=>{
  let calls=0;const h=setup(t,async()=>{calls++;return jsonResponse({ok:'fresh'});});const store=h.window.localStorage;
  store.setItem('JE_translation_en_test-v1',JSON.stringify({ok:'cached',broken:{nested:true}}));store.setItem('JE_translation_ts_en_test-v1',String(Date.now()));
  assert.deepEqual(plain(await h.JE.loadTranslations()),{ok:'fresh'});assert.equal(calls,1);
  assert.equal(store.getItem('JE_translation_en_test-v1'),JSON.stringify({ok:'fresh'}));
});
test('a served locale holding a non-string value is not used or cached',async t=>{
  const h=setup(t,async url=>url.includes('/cdn/')?jsonResponse({},404):jsonResponse({ok:'OK',count:3}));
  h.expectConsoleError(/Failed to load translations from any source/);
  assert.deepEqual(plain(await h.JE.loadTranslations()),{});assert.equal(h.window.localStorage.length,0);
});
test('a locale key named __proto__ stays an ordinary entry and changes no prototype',async t=>{
  const h=setup(t,async()=>new Response('{"__proto__":"text","ok":"OK"}',{status:200,headers:{'Content-Type':'application/json'}}));
  const tr=await h.JE.loadTranslations();
  assert.equal(tr.ok,'OK');assert.equal(Object.getOwnPropertyDescriptor(tr,'__proto__')?.value,'text');
  assert.deepEqual(Object.keys(tr),['__proto__','ok']);assert.equal(h.window.Object.prototype.ok,undefined);
  assert.equal(JSON.parse(h.window.localStorage.getItem('JE_translation_en_test-v1')).ok,'OK');
});
// Guard: the first decoder copied every key with Object.defineProperty, about 4 ms of main thread per page load
// (two locales of ~1,400 keys, cold code). The count of property definitions must not grow with the dictionary.
test('loading a locale does not define its keys one property at a time',async t=>{
  const keys=1500;const big=Object.fromEntries(Array.from({length:keys},(_,i)=>[`key_${i}`,`text ${i}`]));
  const h=setup(t,async()=>jsonResponse(big));
  const real=h.window.Object.defineProperty;let defined=0;
  h.window.Object.defineProperty=function(...args){defined++;return real.apply(this,args);};
  t.after(()=>{h.window.Object.defineProperty=real;});
  assert.equal(Object.keys(await h.JE.loadTranslations()).length,keys);   // fetched
  assert.equal(Object.keys(await h.JE.loadTranslations()).length,keys);   // from the cache
  assert.ok(defined<keys/10,`${defined} Object.defineProperty calls while loading a ${keys}-key locale twice`);
});
// Firefox with no configured locale reports navigator.language as the string "undefined", and jellyfin-web copies it
// into <html lang>. That is not a language: the loader asked for locales/undefined.json, then the CDN fallback, before English.
test('a page language that is not a language tag ("undefined" in Firefox) loads English without asking for it',async t=>{
  const calls=[];const h=setup(t,async url=>{calls.push(url);return url.endsWith('/en.json')?jsonResponse({ok:'OK'}):jsonResponse({},404);});
  h.document.documentElement.lang='undefined';
  assert.equal((await h.JE.loadTranslations()).ok,'OK');
  assert.deepEqual(calls.filter(url=>/undefined/.test(url)),[],'no locale named "undefined" is requested');
  assert.equal(h.JE.translationsLang,'en');
});
// The loader asks for a saved session's strings while the host is still signing it in (loadTranslations.prefetch).
const saved={getCurrentUserId:()=>'a',serverId:()=>'server-a',accessToken:()=>'test-token'};
test('strings loaded ahead for the session that signs in are taken without asking again, once',async t=>{
  const calls=[];const h=setup(t,async url=>{calls.push(url.split('/').at(-1));return jsonResponse({yes:url.endsWith('/fr.json')?'Oui':'Yes'});});
  h.window.localStorage.setItem('a-language','fr');
  h.JE.loadTranslations.prefetch(saved);
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(calls,['fr.json','en.json'],'asked for before anyone has signed in');
  assert.equal(h.JE.translationsLang,undefined,'nothing of it is used yet');
  assert.equal((await h.JE.loadTranslations()).yes,'Oui');
  assert.equal(h.JE.translationsLang,'fr');assert.deepEqual(calls,['fr.json','en.json']);
  // What the administrator's cache clear removes is loaded afresh the next time (bootstrap/loader/boot.ts).
  for(const key of Object.keys(h.window.localStorage))if(key.startsWith('JE_translation_'))h.window.localStorage.removeItem(key);
  await h.JE.loadTranslations();assert.deepEqual(calls,['fr.json','en.json','fr.json','en.json']);
});
for(const [label,change] of [['another user signs in',h=>{h.window.ApiClient.getCurrentUserId=()=>'b';}],['the user chose another language meanwhile',h=>{h.window.localStorage.setItem('a-language','de');}]])
test(`strings loaded ahead are dropped when ${label}`,async t=>{
  const h=setup(t,async url=>jsonResponse({file:url.split('/').at(-1)}));
  h.window.localStorage.setItem('a-language','fr');h.window.localStorage.setItem('b-language','de');
  h.JE.loadTranslations.prefetch(saved);change(h);
  assert.equal((await h.JE.loadTranslations()).file,'de.json');assert.equal(h.JE.translationsLang,'de');
});
test('strings that could not be loaded ahead are asked for again after the sign-in',async t=>{
  let down=true;const h=setup(t,async()=>{if(down)throw new TypeError('Failed to fetch');return jsonResponse({ok:'OK'});});
  h.expectConsoleError('Failed to load translations from any source');
  h.JE.loadTranslations.prefetch(saved);
  await new Promise(resolve=>setTimeout(resolve,10));down=false;
  assert.equal((await h.JE.loadTranslations()).ok,'OK');
});
