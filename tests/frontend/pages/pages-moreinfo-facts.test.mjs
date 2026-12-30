import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from '../helpers/harness.mjs';

function setup(t,JE={}){
  const h=createHarness({JE:{pluginConfig:{DEFAULT_REGION:'IE'},escapeHtml:value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'),
    t:key=>key,cdn:{flagPng:code=>`/flag/${code}.png`,flagSvg:code=>`/flag/${code}.svg`,selfhst:path=>`/cdn/${path}`},...JE}});
  t.after(()=>h.close());
  h.document.documentElement.setAttribute('lang','en-US');
  h.load('core/media-language.js');h.load('jellyseerr/seerr-status.js');
  for(const part of ['data','badges','seasons','render'])h.load(`jellyseerr/moreinfo/more-info-modal-${part}.js`);
  const internal=h.JE.internals.moreInfoModal;
  const render=(data,type='movie')=>{const host=h.document.createElement('div');host.innerHTML=internal.buildModalContent({id:1,title:'Film',name:'Show',...data},type);return host;};
  const row=(modal,label)=>[...modal.querySelectorAll('.je-more-info-stat-row')].find(r=>r.querySelector('.je-more-info-stat-label').textContent===label)?.querySelector('.je-more-info-stat-value');
  const dates=modal=>[...(row(modal,'jellyseerr_modal_release_date')?.children??[])].map(line=>[line.getAttribute('title'),line.lastChild.textContent]);
  return {...h,internal,render,row,dates};
}
const release=(type,day)=>({type,release_date:`${day}T00:00:00.000Z`});
const region=(iso,...release_dates)=>({iso_3166_1:iso,release_dates});

test('More Info lists cinema and digital dates, by country then US, without festival premieres',t=>{
  const h=setup(t);
  const modal=h.render({releaseDate:'2026-11-13',releases:{results:[
    region('RU',release(5,'2026-01-01')),
    region('US',release(1,'2026-10-01'),release(2,'2026-11-13'),release(3,'2026-11-25'),release(4,'2026-12-15')),
    region('IE',release(1,'2026-10-10'),release(3,'2026-11-20')),
  ]}});
  assert.deepEqual(h.dates(modal),[['calendar_cinema_release (IE)','November 20, 2026'],['calendar_digital_release (US)','December 15, 2026']]);
  assert.deepEqual([...h.row(modal,'jellyseerr_modal_release_date').querySelectorAll('span')].map(icon=>icon.textContent),['local_movies','cloud']);
});
test('More Info uses a limited run when there is no wide one, and the TMDB date when no country has any',t=>{
  const h=setup(t);
  assert.deepEqual(h.dates(h.render({releaseDate:'2026-01-01',releases:{results:[region('IE',release(2,'2026-02-02'))]}})),[['calendar_cinema_release (IE)','February 2, 2026']]);
  assert.deepEqual(h.dates(h.render({releaseDate:'2026-01-01',releases:{results:[region('KR',release(3,'2026-01-01'))]}})),[[null,'January 1, 2026']]);
  assert.deepEqual(h.dates(h.render({releaseDate:'2026-01-01',releases:{results:[region('US',release(4,'2026-03-03'))]}})),[[null,'January 1, 2026'],['calendar_digital_release (US)','March 3, 2026']]);
  assert.deepEqual(h.dates(h.render({releaseDate:'2026-01-01'})),[[null,'January 1, 2026']]);
});
test('More Info shows no release row when Spoiler Guard removed the dates',t=>{
  const h=setup(t);
  assert.equal(h.row(h.render({jeYear:'2026',releases:{results:[region('IE',{type:3,certification:'16'})]}}),'jellyseerr_modal_release_date'),undefined);
});
test('More Info names the original language, with TMDB\'s own name for codes the browser does not know',t=>{
  const h=setup(t);const name=data=>h.row(h.render(data),'jellyseerr_modal_original_language').textContent;
  assert.equal(name({originalLanguage:'en'}),'English');
  assert.equal(name({originalLanguage:'cn',spokenLanguages:[{iso_639_1:'cn',english_name:'Cantonese'}]}),'Cantonese');
  assert.equal(name({originalLanguage:'cn'}),'CN');
  h.document.documentElement.setAttribute('lang','fr');
  assert.equal(name({originalLanguage:'en'}),'Anglais');
});
test('More Info shows three studios and the rest behind Read More',t=>{
  const h=setup(t);const studios=n=>Array.from({length:n},(_,i)=>({name:`Studio ${i+1} <b>`}));
  const few=h.row(h.render({productionCompanies:studios(3)}),'jellyseerr_modal_studios');
  assert.equal(few.children.length,3);assert.equal(few.querySelector('button'),null);
  const many=h.row(h.render({productionCompanies:studios(5)}),'jellyseerr_modal_studios');const button=many.querySelector('button');
  const visible=()=>[...many.querySelectorAll('div:not([hidden])')].map(el=>el.textContent);
  assert.equal(visible().length,3);assert.equal(button.textContent,'reviews_read_more');
  h.internal.toggleStudios(button);
  assert.equal(visible().length,5);assert.equal(visible()[4],'Studio 5 <b>');assert.equal(button.textContent,'reviews_read_less');assert.equal(button.getAttribute('aria-expanded'),'true');
  h.internal.toggleStudios(button);
  assert.equal(visible().length,3);assert.equal(button.getAttribute('aria-expanded'),'false');
});
test('More Info marks a series air date with the TV icon',t=>{
  const h=setup(t);const value=h.row(h.render({firstAirDate:'2026-02-03',seasons:[]},'tv'),'jellyseerr_modal_first_air_date');
  assert.equal(value.querySelector('span').textContent,'tv');assert.equal(value.lastChild.textContent,'February 3, 2026');
});
