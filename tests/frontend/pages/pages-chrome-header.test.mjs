import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {createHarness,deferred} from '../helpers/harness.mjs';

// The title row every JE page shares (core/page-chrome.js): icon, name, count, actions, refresh.
function setup(t){
  const h=createHarness({html:'<main></main>',JE:{t:key=>key==='common_refresh'?'Refresh':''}});
  t.after(()=>h.close());h.load('core/ui-kit.js');h.load('core/page-chrome.js');
  return {...h,ui:h.JE.core.ui,host:h.document.querySelector('main')};
}

test('pageHeader shows the icon, the name and the count, escaped, with no refresh unless asked',t=>{
  const h=setup(t);
  const header=h.ui.pageHeader({title:'<img src=x>',icon:'bookmark',count:3});
  h.host.appendChild(header.el);
  const title=h.host.querySelector('h1.je-page-title');
  assert.equal(title.querySelector('.je-page-icon').textContent,'bookmark');
  assert.equal(title.querySelector('.je-page-icon').getAttribute('aria-hidden'),'true');
  assert.equal(title.querySelector('.je-page-name').textContent,'<img src=x>');
  assert.equal(title.querySelector('.je-page-count').textContent,'3');
  assert.equal(h.host.querySelector('img'),null);
  assert.equal(header.refreshBtn,null);assert.equal(h.host.querySelector('.je-page-refresh'),null);
  assert.equal(header.actions.parentElement,header.el,'the right-hand side is part of the row');
  assert.ok(h.document.getElementById('je-page-chrome-css'),'the shared CSS is injected');
});

test('pageHeader leaves out the count when there is none, and keeps a count of 0',t=>{
  const h=setup(t);
  assert.equal(h.ui.pageHeader({title:'Activity',icon:'history'}).el.querySelector('.je-page-count'),null);
  assert.equal(h.ui.pageHeader({title:'Hidden',count:0}).el.querySelector('.je-page-count').textContent,'0');
  assert.equal(h.ui.pageHeader({title:'Plain'}).el.querySelector('.je-page-icon'),null);
});

test('pageHeader refresh stays busy until the reload settles, also when it fails',async t=>{
  const h=setup(t);
  let pending=deferred();let calls=0;
  const header=h.ui.pageHeader({title:'Requests',icon:'download',onRefresh:()=>{calls++;return pending.promise;}});
  const btn=header.refreshBtn;
  assert.equal(btn.parentElement,header.actions);assert.equal(btn.getAttribute('aria-label'),'Refresh');
  btn.click();btn.click();
  assert.equal(calls,1,'a second click while busy does nothing');
  assert.equal(btn.disabled,true);assert.ok(btn.classList.contains('je-page-refresh-spin'));
  pending.reject(new Error('offline'));await nextTurn();
  assert.equal(btn.disabled,false);assert.ok(!btn.classList.contains('je-page-refresh-spin'));
  pending=deferred();btn.click();assert.equal(calls,2);pending.resolve();await nextTurn();
  assert.equal(btn.disabled,false);
});

test('pageHeaderHtml builds the same row as markup, escaping text and keeping trusted actions',t=>{
  const h=setup(t);
  h.host.innerHTML=h.ui.pageHeaderHtml({title:'"><script>x</script>',icon:'calendar_today',count:'2 items',
    actionsHtml:h.ui.refreshButtonHtml('Re"load','data-refresh')});
  assert.equal(h.host.querySelector('script'),null);
  assert.equal(h.host.querySelector('.je-page-name').textContent,'"><script>x</script>');
  assert.equal(h.host.querySelector('.je-page-icon').textContent,'calendar_today');
  assert.equal(h.host.querySelector('.je-page-count').textContent,'2 items');
  const btn=h.host.querySelector('.je-page-actions > button.je-page-refresh[data-refresh]');
  assert.ok(btn);assert.equal(btn.getAttribute('aria-label'),'Re"load');assert.equal(btn.type,'button');
  const fromDom=h.ui.pageHeader({title:'T',icon:'i',count:1}).el;
  assert.equal(h.host.querySelector('.je-page-topbar').children.length,fromDom.children.length,'same structure as pageHeader');
});

test('pageTitle gives a page that keeps its own bar the same heading',t=>{
  const h=setup(t);
  const title=h.ui.pageTitle({title:'Seerr Recommendations',icon:'auto_awesome'});
  assert.equal(title.tagName,'H1');assert.ok(title.classList.contains('je-page-title'));
  assert.equal(title.textContent,'auto_awesomeSeerr Recommendations');
});

test('pageTitle takes a logo in place of the icon, for a page whose sidebar link shows one',t=>{
  const h=setup(t);
  const title=h.ui.pageTitle({title:'Seerr Recommendations',image:'http://jellyfin.test/seerr.svg',icon:'ignored'});
  const img=title.querySelector('img.je-page-icon');
  assert.ok(img);assert.equal(img.getAttribute('src'),'http://jellyfin.test/seerr.svg');assert.equal(img.alt,'');
  assert.equal(title.querySelector('.material-icons'),null,'no icon beside the logo');
  assert.equal(title.textContent,'Seerr Recommendations');
});
