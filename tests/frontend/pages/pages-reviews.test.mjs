import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {createHarness} from '../helpers/harness.mjs';
import {nameless} from '../helpers/names.mjs';

async function setup(t,{item={Id:'item',Type:'Movie',ProviderIds:{Tmdb:'7'}},config={},spoilerBlur={},reviews=[],tmdb=[],anilist={Reviews:[]},admin=false,parent={Type:'Series',ProviderIds:{Tmdb:'9'}},lang,plugin,browser}={}) {
  let hook;const calls=[];
  const h=createHarness({html:'<div id="itemDetailPage"><div class="mediaInfoItems"></div><div class="tagline"></div></div>',url:'http://jellyfin.test/web/index.html#!/details?id=item',apiClient:{getItem:async(_user,id)=>id==='series'?parent:item,getCurrentUser:async()=>({Id:'user-a',Policy:{IsAdministrator:admin}})},JE:{
    pluginConfig:{ShowReviews:true,TmdbEnabled:true,ShowUserReviews:true,...config},spoilerBlur,
    escapeHtml:value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
    t:key=>key,icon:()=>'<span>star</span>',IconName:{STAR:'star'},
    cdn:{url:(source,file)=>`/cdn/${source}/${file}`},
    helpers:{onViewPage:fn=>{hook=fn;return ()=>{};},createExternalLink:(href,{className})=>Object.assign(h.document.createElement('a'),{href,className})},
    core:{api:{fetch:async url=>{calls.push(url);return url.includes('/anilist/reviews')?anilist:{results:tmdb};},plugin:plugin?async(url,options)=>{calls.push(url);return plugin(url,options);}:async url=>{calls.push(url);return {reviews};}}}
  }});
  t.after(()=>h.close());
  if(lang)h.document.documentElement.lang=lang;
  if(browser)for(const [key,value] of Object.entries(browser))Object.defineProperty(h.window,key,{value,configurable:true});
  // Advance the page-visibility delay without sleeping; promises still resolve asynchronously.
  h.window.setTimeout=fn=>{queueMicrotask(fn);return 1;};
  h.load('elsewhere/reviews.js');h.JE.initializeReviewsScript();
  async function navigate(){if(hook){await hook(null,h.document.querySelector('#itemDetailPage'),h.window.location.hash);await nextTurn();}}
  await navigate(); return {...h,calls,navigate};
}

for(const Type of ['Movie','Series','Season','Episode']) {
  // Season/Episode pages are guarded through their series; the others through their own id.
  const guardedKey=Type==='Season'||Type==='Episode'?'series':'item';
  const item={Id:'item',Type,SeriesId:'series',ProviderIds:{Tmdb:'7'},ParentIndexNumber:1,IndexNumber:2};
  const guard=key=>({whenLoaded:async()=>{},isLoadOk:()=>true,
    isEnabledFor:id=>Type!=='Movie'&&id===key,isMovieInScope:async id=>Type==='Movie'&&id===key});
  test(`reviews suppress guarded ${Type} pages before fetching content`,async t=>{
    const h=await setup(t,{item,config:{SpoilerBlurEnabled:true},spoilerBlur:guard(guardedKey)});
    assert.equal(h.calls.length,0);assert.equal(h.document.querySelector('.tmdb-reviews-section'),null);
  });
  test(`reviews still load on ${Type} pages when only another item is guarded`,async t=>{
    const h=await setup(t,{item,config:{SpoilerBlurEnabled:true},spoilerBlur:guard('other')});
    assert.ok(h.calls.length>0);assert.ok(h.document.querySelector('.tmdb-reviews-section'));
  });
}
test('reviews fail closed when spoiler state fails to load',async t=>{
  const h=await setup(t,{config:{SpoilerBlurEnabled:true},spoilerBlur:{whenLoaded:async()=>{},isLoadOk:()=>false}});
  assert.equal(h.calls.length,0);assert.equal(h.document.querySelector('.tmdb-reviews-section'),null);
});
test('reviews honor user opt-out of hiding reviews and render an empty writeable section once',async t=>{
  const h=await setup(t,{config:{SpoilerBlurEnabled:true},spoilerBlur:{getUserPrefs:()=>({HideReviews:false}),isMovieInScope:async()=>true}});
  assert.equal(h.calls.length,2);assert.ok(h.document.querySelector('.tmdb-reviews-section'));await h.navigate();assert.equal(h.calls.length,2);
});
test('episode reviews use series/season/episode key without fetching top-level TMDB reviews',async t=>{
  const h=await setup(t,{item:{Id:'episode',Type:'Episode',SeriesId:'series',ProviderIds:{Tmdb:'episode-tmdb-id'},ParentIndexNumber:0,IndexNumber:2}});
  assert.deepEqual(h.calls,['/reviews/tv/9:s0:e2']);assert.ok(h.document.querySelector('.tmdb-reviews-section'));
});
test('review cards escape user content and regular viewers cannot moderate other users',async t=>{
  const h=await setup(t,{reviews:[{userId:'other',userName:'<img src=x>',content:'<script>alert(1)</script> **Bold** [unsafe](javascript:alert(1))',rating:4}],tmdb:[{author:'<b>Author</b>',content:'Hello',author_details:{rating:8}}]});
  assert.equal(h.document.querySelectorAll('.tmdb-review-card').length,2);
  assert.equal(h.document.querySelector('.tmdb-review-author').textContent,'<img src=x>');
  assert.equal(h.document.querySelector('.tmdb-reviews-section script'),null);
  assert.equal(h.document.querySelector('a[href^="javascript:"]'),null);
  assert.equal(h.document.querySelector('.je-review-admin-delete-btn'),null);
  assert.equal(h.document.querySelector('.je-review-edit-btn'),null);assert.equal(h.document.querySelector('.je-review-delete-btn'),null);
  assert.match(h.document.querySelector('.je-avg-user-rating-chip').textContent,/8/);
});
test('the stars of a user review say their rating to a screen reader',async t=>{
  const h=await setup(t,{reviews:[{userId:'other',userName:'Other',content:'Review',rating:3.5},{userId:'third',userName:'Third',content:'No stars',rating:null}]});
  const stars=[...h.document.querySelectorAll('.je-user-star-rating')];
  assert.equal(stars.length,1);
  assert.equal(stars[0].getAttribute('role'),'img');assert.equal(stars[0].getAttribute('aria-label'),'3.5/5');
});
test('AniList reviews of an anime with an AniList id render as cards with score, logo and link beside TMDB ones',async t=>{
  const Review={Author:'Kai',Summary:'Solid',Content:'Body text',Score:85,CreatedAt:'2021-04-17T13:07:24Z',Url:'https://anilist.co/review/1'};
  const h=await setup(t,{item:{Id:'item',Type:'Series',ProviderIds:{Tmdb:'7',AniList:'113415'}},config:{ShowAnilistReviews:true},anilist:{SiteUrl:'x',Reviews:[Review,{...Review,Author:'Evil',Url:'https://evil.test/x'}]},tmdb:[{author:'Tm',content:'Hello',url:'https://www.themoviedb.org/review/9'}]});
  assert.ok(h.calls.some(url=>url.endsWith('/anilist/reviews?anilistId=113415')));
  const cards=[...h.document.querySelectorAll('.je-anilist-review-card')];
  assert.equal(cards.length,2);assert.equal(h.document.querySelectorAll('.tmdb-review-card').length,3);
  assert.match(cards[0].textContent,/Kai/);assert.match(cards[0].textContent,/8\.5/);
  assert.equal(cards[0].querySelector('a.je-review-source').href,'https://anilist.co/review/1');
  assert.equal(cards[0].querySelector('.je-review-source-logo').getAttribute('src'),'/cdn/mdblist-logos/anilist.png');
  assert.equal(cards[1].querySelector('a'),null);
  const tmdb=[...h.document.querySelectorAll('.tmdb-review-card:not(.je-anilist-review-card)')].find(card=>card.textContent.includes('Tm'));
  assert.equal(tmdb.querySelector('.je-review-source-logo').getAttribute('src'),'/cdn/mdblist-logos/tmdb.png');
  assert.equal(tmdb.querySelector('a.je-review-source').href,'https://www.themoviedb.org/review/9');
});
test('an anime that only AniList knows has its AniList reviews, and nothing that needs a TMDB number',async t=>{
  const h=await setup(t,{item:{Id:'item',Type:'Series',ProviderIds:{AniList:'113415'}},config:{ShowAnilistReviews:true},anilist:{Reviews:[{Author:'Kai',Content:'Body text',Score:85}]}});
  assert.deepEqual(h.calls.map(url=>url.replace(/^.*JellyfinEnhanced/,'')),['/anilist/reviews?anilistId=113415']);
  assert.deepEqual([h.document.querySelectorAll('.tmdb-review-card').length,h.document.querySelectorAll('.je-anilist-review-card').length,h.document.querySelector('.je-review-write-btn')],[1,1,null]);
});
test('a film neither TMDB nor AniList has a number for shows no reviews and asks for none',async t=>{
  const h=await setup(t,{item:{Id:'item',Type:'Movie',ProviderIds:{Imdb:'tt1'}},config:{ShowAnilistReviews:true}});
  assert.deepEqual([h.calls,h.document.querySelector('.tmdb-reviews-section')],[[],null]);
});
test('AniList reviews are not requested without an AniList id',async t=>{
  const h=await setup(t,{config:{ShowAnilistReviews:true}});
  assert.ok(!h.calls.some(url=>url.includes('/anilist/reviews')));
});
test('regular viewers get edit and delete controls on their own review only',async t=>{
  const h=await setup(t,{reviews:[{userId:'other',userName:'Other',content:'Theirs',rating:3},{userId:'user-a',userName:'Me',content:'Mine',rating:4}]});
  const card=text=>[...h.document.querySelectorAll('.tmdb-review-card')].find(c=>c.textContent.includes(text));
  assert.equal(card('Theirs').querySelector('.je-review-btn'),null);
  assert.ok(card('Mine').querySelector('.je-review-edit-btn'));assert.ok(card('Mine').querySelector('.je-review-delete-btn'));
  assert.equal(card('Mine').querySelector('.je-review-admin-delete-btn'),null);
});
test('admin viewers see moderation controls and missing translations use readable fallback',async t=>{
  const h=await setup(t,{admin:true,reviews:[{userId:'other',userName:'Other',content:'Review',rating:3}]});
  assert.equal(h.document.querySelector('.je-review-admin-delete-btn').title,'Delete as admin');
});
test('review form rejects empty input, counts characters, saves trimmed content and preserves input on failure',async t=>{
  const h=await setup(t);const mutations=[];
  h.JE.core.api.plugin=async(path,options)=>{mutations.push({path,options});throw Error('offline');};
  h.document.querySelector('.je-review-write-btn').click();
  const textarea=h.document.querySelector('textarea');const submit=h.document.querySelector('.je-review-submit-btn');
  assert.equal(h.document.activeElement,textarea);assert.equal(textarea.maxLength,2000);
  submit.click();assert.equal(mutations.length,0);assert.equal(h.document.querySelector('.je-review-form-error').textContent,'reviews_form_error_empty');
  textarea.value='  Test review  ';textarea.dispatchEvent(new h.window.Event('input'));
  assert.equal(h.document.querySelector('.je-review-char-count').textContent,'15');
  submit.click();await nextTurn();
  assert.equal(mutations.length,1);assert.equal(mutations[0].path,'/reviews/movie/7');
  assert.equal(mutations[0].options.method,'POST');assert.equal(mutations[0].options.skipRetry,true);
  assert.equal(mutations[0].options.body.content,'Test review');assert.equal(mutations[0].options.body.rating,null);
  assert.equal(submit.disabled,false);assert.equal(textarea.value,'  Test review  ');
  assert.equal(h.document.querySelector('.je-review-form-error').textContent,'reviews_form_error_save');
  h.document.querySelector('.je-review-cancel-btn').click();assert.equal(h.document.querySelector('.je-review-form'),null);
});
test('the buttons of the review form that show only an icon say what they do',async t=>{
  const h=await setup(t);h.JE.t=(key,params)=>params?.count===undefined?key:`${key} ${params.count}`;
  h.document.querySelector('.je-review-write-btn').click();const form=h.document.querySelector('.je-review-form');
  assert.deepEqual(nameless(form).filter(control=>control.startsWith('<button')),[]);
  assert.equal(form.querySelector('.je-star-clear-btn').getAttribute('aria-label'),'reviews_stars 0','it takes the stars away, beside those that set 1 to 5');
  assert.deepEqual(['.je-review-submit-btn','.je-review-cancel-btn'].map(button=>form.querySelector(button).title),['elsewhere_settings_save','elsewhere_settings_cancel']);
});
test('the text field of the review form has a name for a screen reader',async t=>{
  const h=await setup(t);
  h.document.querySelector('.je-review-write-btn').click();
  assert.deepEqual(nameless(h.document.querySelector('.je-review-form')),[]);
});
test('review star picker supports half stars and rating-only submissions',async t=>{
  const h=await setup(t);const mutations=[];
  h.JE.core.api.plugin=async(path,options)=>{mutations.push({path,options});throw Error('offline');};
  h.document.querySelector('.je-review-write-btn').click();
  const star=h.document.querySelector('[data-value="4"]');star.getBoundingClientRect=()=>({left:100,width:20});
  star.dispatchEvent(new h.window.MouseEvent('click',{clientX:105,detail:1}));
  assert.equal(h.document.querySelector('.je-star-label').textContent,'3.5/5');
  h.document.querySelector('.je-review-submit-btn').click();await nextTurn();
  assert.equal(mutations[0].options.body.rating,3.5);assert.equal(mutations[0].options.body.content,'');
  h.document.querySelector('.je-star-clear-btn').click();assert.equal(h.document.querySelector('.je-star-label').textContent,'');
});
for(const admin of [false,true]){
  test(`review deletion uses ${admin?'moderation':'own-user'} endpoint with one mutation and refresh`,async t=>{
    const h=await setup(t,{admin,reviews:[{userId:admin?'other-user':'user-a',userName:'Reviewer',content:'Delete me'}]});
    const calls=[];h.window.confirm=()=>true;
    h.JE.core.api.plugin=async(path,options)=>{calls.push({path,options});return {reviews:[]};};
    h.document.querySelector('.je-review-delete-btn').click();await nextTurn();
    assert.equal(calls[0].path,admin?'/reviews/admin/otheruser/movie/7':'/reviews/movie/7');
    assert.equal(calls[0].options.method,'DELETE');assert.equal(calls[0].options.skipRetry,true);
    assert.equal(calls.filter(c=>c.options?.method==='DELETE').length,1);
    assert.equal(h.document.querySelector('.je-user-review-card'),null);
  });
}
test('review canceled deletion makes no mutation',async t=>{
  const h=await setup(t,{reviews:[{userId:'user-a',content:'Keep me'}]});h.window.confirm=()=>false;
  const count=h.calls.length;h.document.querySelector('.je-review-delete-btn').click();await nextTurn();
  assert.equal(h.calls.length,count);assert.ok(h.document.querySelector('.je-user-review-card'));
});
test('review moderation 404 displays actionable error and refreshes actual state',async t=>{
  const h=await setup(t,{admin:true,reviews:[{userId:'other-user',content:'Old review'}]});const alerts=[];const requests=[];
  h.expectConsoleError('Reviews: Delete failed');h.window.confirm=()=>true;h.window.alert=message=>alerts.push(message);
  h.JE.core.api.plugin=async(path,options)=>{requests.push({path,options});if(options?.method==='DELETE')throw {status:404};return {reviews:[]};};
  h.document.querySelector('.je-review-delete-btn').click();await nextTurn();
  assert.equal(alerts.length,1);assert.match(alerts[0],/No matching review to delete/);
  assert.equal(requests.length,2);assert.equal(h.document.querySelector('.je-user-review-card'),null);
});
test('successful review creation refreshes persisted content and edit prepopulates and saves changes',async t=>{
  const h=await setup(t);let stored=[];const saved=[];
  h.JE.core.api.plugin=async(path,options)=>{
    if(options?.method==='POST'){saved.push(options.body);stored=[{userId:'user-a',userName:'Me',...options.body}];return {};}
    return {reviews:stored};
  };
  h.document.querySelector('.je-review-write-btn').click();
  h.document.querySelector('textarea').value='First version';h.document.querySelector('.je-review-submit-btn').click();await nextTurn();
  assert.equal(h.document.querySelector('.je-user-review-card .tmdb-review-text').textContent,'First version');
  assert.equal(h.document.querySelector('.je-review-write-btn'),null);
  h.document.querySelector('.je-review-edit-btn').click();assert.equal(h.document.querySelector('textarea').value,'First version');
  h.document.querySelector('textarea').value='Updated version';h.document.querySelector('.je-review-submit-btn').click();await nextTurn();
  assert.equal(saved.length,2);assert.equal(h.document.querySelector('.je-user-review-card .tmdb-review-text').textContent,'Updated version');
  assert.equal(h.document.querySelector('.je-review-form'),null);
});

function translationPlugin(languages,{fail=false}={}){
  const requests=[];
  const plugin=async(url,options)=>{
    if(url==='/translate/languages')return {languages};
    if(url==='/translate'){requests.push(options.body);if(fail)throw fail===true?Error('offline'):fail;return {text:'Hallo Welt'};}
    return {reviews:[]};
  };
  return {plugin,requests};
}
const english=[{author:'Tm',content:'Hello world',url:'https://www.themoviedb.org/review/9'}];
test('translate button swaps an English review to its translation and back',async t=>{
  const {plugin,requests}=translationPlugin(['de']);
  const h=await setup(t,{config:{ReviewTranslationEnabled:true,ReviewTranslationServer:true},tmdb:english,lang:'de',plugin});await nextTurn();
  const card=h.document.querySelector('.tmdb-review-card');const button=card.querySelector('.je-review-translate');
  assert.equal(button.textContent,'translatereviews_translate');
  button.click();await nextTurn();
  assert.equal(JSON.stringify(requests),JSON.stringify([{text:'Hello world',target:'de'}]));
  assert.equal(card.querySelector('.tmdb-review-text').textContent,'Hallo Welt');assert.equal(button.textContent,'translatereviews_show_original');
  button.click();assert.equal(card.querySelector('.tmdb-review-text').textContent,'Hello world');
  button.click();assert.equal(card.querySelector('.tmdb-review-text').textContent,'Hallo Welt');assert.equal(requests.length,1);
});
test('translate button is absent for English users, unsupported languages and when disabled',async t=>{
  for(const {lang,languages,enabled} of [{lang:'en',languages:['de'],enabled:true},{lang:'fr',languages:['de'],enabled:true},{lang:'de',languages:['de'],enabled:false}]){
    const {plugin}=translationPlugin(languages);
    const h=await setup(t,{config:{ReviewTranslationEnabled:enabled,ReviewTranslationServer:true},tmdb:english,lang,plugin});await nextTurn();
    assert.equal(h.document.querySelector('.je-review-translate'),null,`${lang} ${enabled}`);
  }
});
test('translate button keeps the original and reports a failed translation',async t=>{
  const {plugin}=translationPlugin(['de'],{fail:true});const toasts=[];
  const h=await setup(t,{config:{ReviewTranslationEnabled:true,ReviewTranslationServer:true},tmdb:english,lang:'de',plugin});await nextTurn();
  h.JE.toast=message=>toasts.push(message);
  const card=h.document.querySelector('.tmdb-review-card');const button=card.querySelector('.je-review-translate');
  button.click();await nextTurn();
  assert.deepEqual(toasts,['reviews_translate_failed']);assert.equal(card.querySelector('.tmdb-review-text').textContent,'Hello world');
  assert.equal(button.textContent,'translatereviews_translate');
});
test('a translation that ends because somebody signed out is not told to the next person',async t=>{
  let refuse;const toasts=[],{plugin}=translationPlugin(['de']);
  const h=await setup(t,{config:{ReviewTranslationEnabled:true,ReviewTranslationServer:true},tmdb:english,lang:'de',plugin:(url,options)=>url==='/translate'?new Promise((_resolve,reject)=>{refuse=reject;}):plugin(url,options)});await nextTurn();
  h.JE.toast=message=>toasts.push(message);
  h.document.querySelector('.je-review-translate').click();await nextTurn();
  h.window.ApiClient.getCurrentUserId=()=>'user-b';refuse(Error('aborted'));await nextTurn();
  assert.deepEqual(toasts,[]);
});
// The server passes LibreTranslate's 429 on as 429 (with the wait) and its 403 as code translation_refused.
const httpError=(status,responseJSON)=>Object.assign(Error(`HTTP ${status}`),{status,responseJSON});
for(const [label,error,toast] of [
  ['a rate limit with a wait',httpError(429,{code:'translation_rate_limited',retryAfterSeconds:42}),'reviews_translate_rate_limited_wait:42'],
  ['a rate limit without a wait',httpError(429,{code:'translation_rate_limited',retryAfterSeconds:null}),'reviews_translate_rate_limited'],
  ['a refusal',httpError(502,{code:'translation_refused'}),'reviews_translate_refused'],
  ['any other server failure',httpError(502),'reviews_translate_failed'],
]){
  test(`translate button shows the matching toast for ${label}`,async t=>{
    const {plugin}=translationPlugin(['de'],{fail:error});const toasts=[];
    const h=await setup(t,{config:{ReviewTranslationEnabled:true,ReviewTranslationServer:true},tmdb:english,lang:'de',plugin});await nextTurn();
    h.JE.toast=message=>toasts.push(message);h.JE.t=(key,params)=>params?`${key}:${params.seconds}`:key;
    const card=h.document.querySelector('.tmdb-review-card');const button=card.querySelector('.je-review-translate');
    button.click();await nextTurn();
    assert.deepEqual(toasts,[toast]);assert.equal(card.querySelector('.tmdb-review-text').textContent,'Hello world');
    assert.equal(button.textContent,'translatereviews_translate');
  });
}

function fakeTranslator({fail=false,prefix='DE:',transform}={}){
  const created=[];
  return {created,browser:{isSecureContext:true,Translator:{
    availability:async()=>'available',
    create:async options=>{created.push(options);if(fail)throw Error('no model');return {translate:async text=>transform?transform(text):`${prefix}${text}`,destroy(){}};}
  }}};
}
test('translate button uses the browser translator first, line by line, without calling the server',async t=>{
  const {created,browser}=fakeTranslator();const {plugin,requests}=translationPlugin(['de']);
  const h=await setup(t,{config:{ReviewTranslationEnabled:true,ReviewTranslationServer:true},tmdb:[{author:'Tm',content:'One\n\nTwo'}],lang:'de',plugin,browser});await nextTurn();
  const card=h.document.querySelector('.tmdb-review-card');card.querySelector('.je-review-translate').click();await nextTurn();
  assert.equal(JSON.stringify(created),JSON.stringify([{sourceLanguage:'en',targetLanguage:'de'}]));
  assert.equal(card.dataset.translatedContent,'DE:One\n\nDE:Two');assert.equal(requests.length,0);
});
test('translate button works from the browser alone when no server is configured',async t=>{
  const {browser}=fakeTranslator();
  const h=await setup(t,{config:{ReviewTranslationEnabled:true},tmdb:english,lang:'de',browser});await nextTurn();
  assert.ok(!h.calls.some(url=>url.includes('/translate')));
  const card=h.document.querySelector('.tmdb-review-card');card.querySelector('.je-review-translate').click();await nextTurn();
  assert.equal(card.querySelector('.tmdb-review-text').textContent,'DE:Hello world');
});
test('translate button falls back to the server when the browser translator fails',async t=>{
  const {browser}=fakeTranslator({fail:true});const {plugin,requests}=translationPlugin(['de']);
  const h=await setup(t,{config:{ReviewTranslationEnabled:true,ReviewTranslationServer:true},tmdb:english,lang:'de',plugin,browser});await nextTurn();
  const card=h.document.querySelector('.tmdb-review-card');card.querySelector('.je-review-translate').click();await nextTurn();
  assert.equal(requests.length,1);assert.equal(card.querySelector('.tmdb-review-text').textContent,'Hallo Welt');
});
test('translate button needs a secure context for the browser translator',async t=>{
  const {browser}=fakeTranslator();
  const h=await setup(t,{config:{ReviewTranslationEnabled:true},tmdb:english,lang:'de',browser:{...browser,isSecureContext:false}});await nextTurn();
  assert.equal(h.document.querySelector('.je-review-translate'),null);
});
test('review HTML becomes markup instead of showing as raw tags, and translation receives clean markdown',async t=>{
  const html="I enjoyed <em>'The Mule'</em>. A <a href=\"https://x.test/a\" rel=\"nofollow\">real dude</a>!<br>Done <b>now</b>";
  const {browser}=fakeTranslator();const h=await setup(t,{config:{ReviewTranslationEnabled:true},tmdb:[{author:'Tm',content:html}],lang:'de',browser});await nextTurn();
  const text=h.document.querySelector('.tmdb-review-text');
  assert.ok(!text.textContent.includes('<'));assert.ok(!text.textContent.includes('rel='));
  assert.equal(text.querySelector('a').getAttribute('href'),'https://x.test/a');
  assert.ok(text.querySelector('em'));assert.ok(text.querySelector('strong'));
  h.document.querySelector('.je-review-translate').click();await nextTurn();
  assert.equal(h.document.querySelector('.tmdb-review-card').dataset.translatedContent,"DE:I enjoyed 'The Mule'. A [real dude](https://x.test/a)!\nDE:Done now");
});
// Upstream 19cfe99a (#1036): strip tags until stable, so removing one tag cannot assemble another.
test('a review tag assembled from the pieces of another is stripped too, and never shows as text',async t=>{
  const html="Fine <<i>img src=x onerror=alert(1)> film, <<b>script>alert(2) end";
  const {browser}=fakeTranslator();const h=await setup(t,{config:{ReviewTranslationEnabled:true},tmdb:[{author:'Tm',content:html}],lang:'de',browser});await nextTurn();
  const text=h.document.querySelector('.tmdb-review-text');
  assert.ok(!text.textContent.includes('<'),text.textContent);assert.ok(!text.textContent.includes('onerror'));
  assert.equal(text.querySelector('img,script'),null);
  assert.match(text.textContent,/Fine\s+film, alert\(2\) end/);
  h.document.querySelector('.je-review-translate').click();await nextTurn();
  assert.ok(!h.document.querySelector('.tmdb-review-card').dataset.translatedContent.includes('<'));
});
test('translated review keeps its links where the label survives translation, with one translator for text and labels',async t=>{
  const {browser,created}=fakeTranslator({prefix:''});
  const html='A <a href="https://x.test/a">real dude</a> and <a href="https://x.test/b">Gone</a>.';
  const h=await setup(t,{config:{ReviewTranslationEnabled:true},tmdb:[{author:'Tm',content:html}],lang:'de',browser});await nextTurn();
  const card=h.document.querySelector('.tmdb-review-card');card.querySelector('.je-review-translate').click();await nextTurn();
  assert.equal(card.dataset.translatedContent,'A [real dude](https://x.test/a) and [Gone](https://x.test/b).');
  assert.equal(card.querySelector('.tmdb-review-text a').getAttribute('href'),'https://x.test/a');
  assert.equal(created.length,1,'a browser that has to load the language first may allow one for each press');
});
async function translateLinked(t,content,transform){
  const {browser}=fakeTranslator({transform});
  const h=await setup(t,{config:{ReviewTranslationEnabled:true},tmdb:[{author:'Tm',content}],lang:'de',browser});await nextTurn();
  const card=h.document.querySelector('.tmdb-review-card');card.querySelector('.je-review-translate').click();await nextTurn();
  return card.dataset.translatedContent;
}
test('translated review links a label by its translation',async t=>{
  assert.equal(await translateLinked(t,'A <a href="https://x.test/a">real dude</a>.',text=>text.replaceAll('real dude','vrai mec')),'A [vrai mec](https://x.test/a).');
});
test('translated review links a label by its original wording when the label translates differently alone',async t=>{
  assert.equal(await translateLinked(t,'See <a href="https://x.test/a">Gran Torino</a>.',text=>text==='Gran Torino'?'Autre':text),'See [Gran Torino](https://x.test/a).');
});
test('translated review leaves a link as plain text when neither wording is in the translation',async t=>{
  const result=await translateLinked(t,'A <a href="https://x.test/a">real dude</a>.',text=>text==='real dude'?'type':'A mec.');
  assert.equal(result,'A mec.');
});
test('a failed scope lookup suppresses reviews on a movie, as other failed guard checks do',async t=>{
  const h=await setup(t,{config:{SpoilerBlurEnabled:true},spoilerBlur:{isMovieInScope:async()=>{throw new Error('offline');}}});
  assert.equal(h.document.querySelector('.tmdb-reviews-section'),null);
});
// BUG-009: a failed /translate/languages lookup is not remembered as "no languages" for the rest of the session.
test('a failed translation-language lookup is asked again on the next render instead of hiding Translate until reload',async t=>{
  let fail=true,lookups=0;
  const plugin=async url=>{if(url==='/translate/languages'){lookups++;if(fail)throw Error('offline');return {languages:['de']};}return {reviews:[]};};
  const h=await setup(t,{config:{ReviewTranslationEnabled:true,ReviewTranslationServer:true},tmdb:english,lang:'de',plugin});await nextTurn();
  assert.equal(h.document.querySelector('.je-review-translate'),null,'no server language list, no server translation');
  fail=false;h.document.querySelector('.tmdb-reviews-section').remove();await h.navigate();await nextTurn();
  assert.equal(lookups,2);
  assert.ok(h.document.querySelector('.je-review-translate'),'the recovered language list offers Translate');
});
// BUG-020 (triage G-1): the server upserts one review per user, so offering "Write a Review" after the user-review
// request failed lets a user overwrite the review they could not see.
test('when user reviews fail to load, no Write a Review is offered and the section says reviews are unavailable',async t=>{
  let fail=false;const posts=[];
  const plugin=async(url,options)=>{
    if(options?.method==='POST'){posts.push(options.body);return {};}
    if(url.startsWith('/reviews/')){if(fail)throw Error('HTTP 500');return {reviews:[{userId:'user-a',userName:'Me',content:'Mine',rating:4}]};}
    return {};
  };
  const h=await setup(t,{plugin,tmdb:english});
  assert.ok(h.document.querySelector('.je-review-edit-btn'),'the own review loads and is editable');
  fail=true;h.expectConsoleError('Failed to fetch user reviews');
  h.document.querySelector('.tmdb-reviews-section').remove();await h.navigate();await nextTurn();
  const section=h.document.querySelector('.tmdb-reviews-section');
  assert.ok(section,'external reviews still show');
  assert.equal(section.querySelector('.je-review-write-btn'),null);
  assert.equal(section.querySelector('.je-review-form'),null);
  assert.match(section.querySelector('.je-review-unavailable')?.textContent ?? '',/couldn't be loaded/);
  assert.equal(h.document.querySelector('.je-avg-user-rating-chip'),null);
  assert.equal(posts.length,0);
});
test('a star chosen without a pointer is the whole star it is labelled with, and arrow keys give half steps',async t=>{
  const h=await setup(t);h.document.querySelector('.je-review-write-btn').click();
  const label=()=>h.document.querySelector('.je-star-label').textContent;
  // Enter, Space, a remote's OK and a screen reader produce a click with detail 0 at 0,0, left of every star.
  for(const n of [1,2,3,4,5]){
    const star=h.document.querySelector(`[data-value="${n}"]`);star.getBoundingClientRect=()=>({left:100*n,width:20});
    star.click();assert.equal(label(),`${n}/5`);
  }
  const press=key=>{const event=new h.window.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true});h.document.querySelector('[data-value="4"]').dispatchEvent(event);return event.defaultPrevented;};
  assert.equal(press('ArrowLeft'),true);assert.equal(label(),'4.5/5');press('ArrowDown');assert.equal(label(),'4/5');
  press('ArrowRight');press('ArrowUp');press('ArrowUp');assert.equal(label(),'5/5');assert.equal(press('Tab'),false);
  // On a TV the arrows move the focus.
  h.document.documentElement.classList.add('layout-tv');assert.equal(press('ArrowLeft'),false);assert.equal(label(),'5/5');
});
test('reviews stay hidden when Spoiler Guard is on but its code did not load',async t=>{
  const h=await setup(t,{config:{SpoilerBlurEnabled:true},spoilerBlur:null});
  assert.equal(h.calls.length,0);assert.equal(h.document.querySelector('.tmdb-reviews-section'),null);
});
test('reviews wait for the Spoiler Guard group that is still arriving, then follow its answer',async t=>{
  const h=await setup(t,{config:{SpoilerBlurEnabled:true},spoilerBlur:null});const asked=[];
  h.JE.loader={ensure:async ids=>{asked.push(...ids);h.JE.spoilerBlur={isMovieInScope:async()=>false};}};
  await h.navigate();
  assert.deepEqual(asked,['spoiler-guard']);assert.ok(h.document.querySelector('.tmdb-reviews-section'));
});
