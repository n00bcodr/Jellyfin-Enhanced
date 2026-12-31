import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness, plain, deferred, englishT} from '../../helpers/harness.mjs';
import {contractValue} from '../../contracts/fixtures.mjs';
import {readBookmarks, readExtras, storedBookmarks, unreadableBookmarks} from '../../fixtures/bookmark-document.mjs';
const tick=async()=>{for(let i=0;i<12;i++)await new Promise(r=>setImmediate(r));await new Promise(r=>setTimeout(r,5));};
function setup(t, ajax, records={A:{itemId:'old',timestamp:5,label:'before'}}) {
 const calls=[],toasts=[];
 const h=createHarness({JE:{pluginConfig:{BookmarksEnabled:true},userConfig:{bookmarkRevision:'loaded:1',bookmark:{bookmarks:records}},
  t:englishT,toast:m=>toasts.push(m),saveUserSettings:()=>{throw new Error('Legacy writes forbidden');}},
  apiClient:{ajax:request=>{calls.push(request);return ajax(request);}}});
 t.after(()=>h.close());h.load('enhanced/bookmarks/bookmarks.js');
 return {...h,calls,toasts};
}
test('queued operations use only successful receipts; a conflict whose document cannot be read again rolls back and keeps the revision',async t=>{
 const first=deferred();let count=0;
 const h=setup(t,()=>++count===1?first.promise:Promise.reject({status:409}));
 h.expectConsoleError(/Failed to update bookmark/);h.expectConsoleError(/Failed to delete bookmark/);
 const a=h.JE.bookmarks.update('A',{label:'saved'}), b=h.JE.bookmarks.update('A',{label:'stale'});
 await tick();assert.equal(h.calls.length,1);
 first.resolve({Revision:'loaded:2'});assert.equal(await a,true);assert.equal(await b,false);
 assert.equal(h.JE.userConfig.bookmark.bookmarks.A.label,'saved');assert.equal(h.JE.userConfig.bookmarkRevision,'loaded:2');
 assert.equal(await h.JE.bookmarks.delete('A'),false);await tick();
 const posts=h.calls.filter(c=>c.type==='POST');assert.equal(posts.length,3);assert.ok(posts.every(c=>c.url.endsWith('/bookmark-document')));
 assert.deepEqual(posts.map(c=>JSON.parse(c.data).Revision),['loaded:1','loaded:2','loaded:2']);
 assert.ok(h.toasts.some(m=>/another tab.*Try again/.test(m)));
});
test('copy and replace send stored provenance and metadata, never source extensions or a whole document',async t=>{
 const h=setup(t,async()=>({Revision:'loaded:2'}),{Bm_UPPER:{itemId:'old',timestamp:4,label:'keep',createdAt:'creation',tmdbId:'old-provider',tvdbId:'old-tv',future:Infinity}});
 const result=await h.JE.bookmarks.syncBookmarks([{id:'Bm_UPPER',...h.JE.userConfig.bookmark.bookmarks.Bm_UPPER}],{itemId:'new',seasonNumber:1,episodeNumber:2},3,{replaceOriginals:true});
 const request=JSON.parse(h.calls[0].data),op=request.Operations[0];
 assert.equal(op.Kind,'replace');assert.equal(op.SourceId,'Bm_UPPER');assert.equal(op.ExpectedItemId,'old');assert.equal(op.Offset,3);
 assert.equal(op.Id,result[0].id);assert.equal(op.Fields.itemId,'new');assert.equal(op.Fields.tmdbId,null);assert.equal(op.Fields.tvdbId,null);assert.equal(result[0].tmdbId,null);
 for(const field of ['future','timestamp','label','createdAt','bookmarks'])assert.equal(field in op.Fields,false);
 assert.equal(result[0].future,Infinity);
});
test('without the stored document nothing is sent, and trying again asks for it again',async t=>{
 let away=true;
 const h=setup(t,async request=>{
  if(request.url.includes('/Items'))return {Items:[{Id:'movie',Name:'Movie',Type:'Movie'}]};
  if(away)throw new Error('server away');
  if(request.type==='GET')return {Document:'{"Bookmarks":{"stored":{"ItemId":"other","Timestamp":9}}}',Revision:'server:4'};
  return {Revision:'server:5'};
 },{});h.JE.userConfig.bookmarkRevision=null;
 h.document.body.innerHTML='<div class="videoOsdBottom"><button class="btnUserRating" data-id="movie"></button></div>';
 const asked=()=>h.calls.filter(c=>c.url.includes('/bookmark-document'));
 h.expectConsoleError(/Failed to save bookmark/);
 await assert.rejects(h.JE.bookmarks.add(3,'first'),/server away/);await tick();
 assert.deepEqual(asked().map(c=>c.type),['GET'],'nothing is sent on top of what is not known');
 assert.match(h.toasts.at(-1),/not saved\. Try again/);
 away=false;
 assert.equal((await h.JE.bookmarks.add(3,'second')).label,'second');
 assert.deepEqual(asked().map(c=>c.type),['GET','GET','POST']);
 assert.equal(JSON.parse(asked()[2].data).Revision,'server:4');
 assert.deepEqual(Object.values(h.JE.userConfig.bookmark.bookmarks).map(b=>[b.itemId,b.timestamp]),[['other',9],['movie',3]],'the stored ones are there too');
 assert.equal(h.JE.userConfig.bookmarkRevision,'server:5');
});
for(const receipt of [null,{}, {Revision:7}, {Revision:'next',Unexpected:true}])test(`invalid receipt ${JSON.stringify(receipt)} rolls back and retains the loaded token`,async t=>{
 const h=setup(t,async()=>receipt);h.expectConsoleError(/Failed to update bookmark/);
 assert.equal(await h.JE.bookmarks.update('A',{label:'changed'}),false);
 assert.equal(h.JE.userConfig.bookmark.bookmarks.A.label,'before');assert.equal(h.JE.userConfig.bookmarkRevision,'loaded:1');assert.equal(h.calls.length,1);
});
test('the receipt and the document of the generated contract are taken as they are',async t=>{
 let posts=0;
 const h=setup(t,async request=>{
  if(request.type==='GET')return contractValue('BookmarkDocumentResponse',{Document:'{"Bookmarks":{"A":{"ItemId":"old","Timestamp":5}}}',Revision:'phone:7'});
  if(++posts===1)throw {status:409};
  return contractValue('BookmarkSaveReceipt',{Revision:'phone:8'});
 });
 assert.equal(await h.JE.bookmarks.update('A',{label:'mine'}),true);assert.equal(h.JE.userConfig.bookmarkRevision,'phone:8');
});
for(const answer of [null,[],{},{Revision:'phone:7'},{Revision:'phone:7',Document:{}},{Revision:'phone:7',Document:'{}',Unexpected:true}])test(`the invalid document ${JSON.stringify(answer)} ends the save after a conflict`,async t=>{
 const h=setup(t,async request=>{if(request.type==='GET')return answer;throw {status:409};});
 h.expectConsoleError(/Failed to update bookmark/);
 assert.equal(await h.JE.bookmarks.update('A',{label:'mine'}),false);
 assert.deepEqual(h.calls.map(c=>c.type),['POST','GET'],'nothing is sent on top of it');
 assert.equal(h.JE.userConfig.bookmark.bookmarks.A.label,'before');assert.equal(h.JE.userConfig.bookmarkRevision,'loaded:1');
});
test('failed first mutation rolls back before copy resolves its stored selection',async t=>{
 const pending=deferred();let count=0;
 const h=setup(t,()=>++count===1?pending.promise:Promise.resolve({Revision:'loaded:2'}));h.expectConsoleError(/Failed to update bookmark/);
 const selection=[{id:'A',...h.JE.userConfig.bookmark.bookmarks.A}];
 const edit=h.JE.bookmarks.update('A',{timestamp:99,label:'failed'});const copy=h.JE.bookmarks.syncBookmarks(selection,{itemId:'new'},2);
 await tick();pending.reject(new Error('offline'));assert.equal(await edit,false);
 const result=await copy;assert.equal(result[0].timestamp,7);assert.equal(result[0].label,'before');
 assert.equal(JSON.parse(h.calls[1].data).Revision,'loaded:1');
});
test('bound token change blocks mutations before sending',async t=>{
 const h=setup(t,async()=>({Revision:'unexpected'}));h.expectConsoleError(/Failed to update bookmark/);
 h.JE.userConfig.bookmarkBinding={client:h.window.ApiClient,userId:h.window.ApiClient.getCurrentUserId(),baseUrl:h.window.ApiClient.getUrl('/'),token:'old'};
 h.window.ApiClient.accessToken=()=> 'new';
 assert.equal(await h.JE.bookmarks.update('A',{label:'changed'}),false);assert.equal(h.calls.length,0);
});
test('successful old-owner receipt never updates a new owner revision',async t=>{
 const pending=deferred();const h=setup(t,()=>pending.promise);
 const owner=h.JE.userConfig;const saving=h.JE.bookmarks.update('A',{label:'saved'});await tick();
 h.JE.userConfig={bookmarkRevision:'other',bookmark:{bookmarks:{}}};pending.resolve({Revision:'saved:2'});
 assert.equal(await saving,true);assert.equal(owner.bookmarkRevision,'saved:2');assert.equal(h.JE.userConfig.bookmarkRevision,'other');assert.deepEqual(plain(h.JE.userConfig.bookmark.bookmarks),{});
});

test('undefined partial edit fields are omitted consistently from memory and the operation',async t=>{
 const h=setup(t,async()=>({Revision:'loaded:2'}));
 assert.equal(await h.JE.bookmarks.update('A',{label:undefined,timestamp:7}),true);
 assert.equal(h.JE.userConfig.bookmark.bookmarks.A.label,'before');
 assert.deepEqual(JSON.parse(h.calls[0].data).Operations[0].Fields,{timestamp:7});
});
test('a save after another device changed the document reads it again, sends the same change once more and shows both',async t=>{
 const stored={Bookmarks:{A:{ItemId:'old',Timestamp:5,Label:'before'},P:{ItemId:'phone',Timestamp:9,Label:'from phone',SeasonNumber:1}},Extension:{kept:true}};
 let posts=0;
 const h=setup(t,async request=>{
  if(request.type==='GET'){assert.match(request.url,/\/JellyfinEnhanced\/user-settings\/user-a\/bookmark-document/);return {Document:JSON.stringify(stored),Revision:'phone:7'};}
  return ++posts===1?Promise.reject({status:409}):{Revision:'phone:8'};
 });
 assert.equal(await h.JE.bookmarks.update('A',{label:'saved'}),true);
 assert.deepEqual(h.calls.map(c=>c.type),['POST','GET','POST']);
 assert.deepEqual(h.calls.filter(c=>c.type==='POST').map(c=>JSON.parse(c.data).Revision),['loaded:1','phone:7']);
 assert.deepEqual(JSON.parse(h.calls[2].data).Operations,JSON.parse(h.calls[0].data).Operations);
 assert.equal(h.JE.userConfig.bookmarkRevision,'phone:8');
 const bookmarks=plain(h.JE.userConfig.bookmark.bookmarks);
 assert.equal(bookmarks.A.label,'saved');assert.equal(bookmarks.P.itemId,'phone');assert.equal(bookmarks.P.seasonNumber,1);
 assert.deepEqual(plain(h.JE.userConfig.bookmark.Extension),{kept:true});
 assert.deepEqual(h.toasts,[]);
 // The next save goes on from the new revision without another read.
 assert.equal(await h.JE.bookmarks.delete('P'),true);
 assert.deepEqual(h.calls.map(c=>c.type),['POST','GET','POST','POST']);assert.equal(JSON.parse(h.calls[3].data).Revision,'phone:8');
});
for(const [what,change] of [
 ['the account',h=>{h.window.ApiClient.getCurrentUserId=()=>'user-b';}],
 ['the token',h=>{h.window.ApiClient.accessToken=()=>'new-token';}],
 ['the server address',h=>{h.window.ApiClient.getUrl=path=>'http://other'+path;}],
 ['the client',h=>{h.window.ApiClient={...h.window.ApiClient};}],
 ['the loaded documents',h=>{h.JE.userConfig={bookmarkRevision:'other:1',bookmark:{bookmarks:{B:{itemId:'theirs',timestamp:1,label:'theirs'}}}};}],
])test(`a conflict retry is not sent when ${what} changed while the document was read again`,async t=>{
 const read=deferred();
 const h=setup(t,async request=>{if(request.type==='GET')return read.promise;throw {status:409};});
 h.expectConsoleError(/Failed to update bookmark/);
 const owner=h.JE.userConfig,saving=h.JE.bookmarks.update('A',{label:'mine'});await tick();
 assert.deepEqual(h.calls.map(c=>c.type),['POST','GET']);
 change(h);const now=plain(h.JE.userConfig);
 read.resolve({Document:JSON.stringify({Bookmarks:{}}),Revision:'phone:7'});
 assert.equal(await saving,false);await tick();
 assert.deepEqual(h.calls.map(c=>c.type),['POST','GET'],'nothing is sent for the owner who left');
 assert.equal(owner.bookmark.bookmarks.A.label,'before','the change is rolled back where it was made');
 assert.equal(owner.bookmarkRevision,'loaded:1');
 if(h.JE.userConfig!==owner)assert.deepEqual(plain(h.JE.userConfig),now);
 assert.deepEqual(h.toasts,[],'and nobody else is told');
});
test('the document read again after a conflict is decoded as the loader decodes it',async t=>{
 let posts=0;
 const h=setup(t,async request=>{
  if(request.url.includes('/Items'))return {Items:[{Id:'old',Name:'Movie',Type:'Movie'}]};
  if(request.type==='GET')return {Document:storedBookmarks,Revision:'phone:7'};
  if(++posts===1)throw {status:409};
  return {Revision:'phone:8'};
 });
 const mine=await h.JE.bookmarks.add(3,'mine','old');
 const {[mine.id]:added,...others}=plain(h.JE.userConfig.bookmark.bookmarks);
 assert.equal(added.label,'mine');assert.deepEqual(others,readBookmarks);
 assert.equal(h.JE.bookmarks.findForItem('movie').bookmarks.find(b=>b.id==='caps')?.timestamp,12);
 assert.equal(h.JE.bookmarks.findForItem('movie').bookmarks.find(b=>b.id==='shadowTime')?.timestamp,12);
 assert.equal(h.JE.bookmarks.findForItem('movie').bookmarks.find(b=>b.id==='shadowProgress')?.progress,0.5);
 for(const [field,value] of Object.entries(readExtras))assert.deepEqual(plain(h.JE.userConfig.bookmark[field]),value);
});
for(const text of unreadableBookmarks)test(`a document read again that is ${text} ends the save and keeps what the page has`,async t=>{
 const h=setup(t,async request=>{if(request.type==='GET')return {Document:text,Revision:'phone:7'};throw {status:409};});
 h.expectConsoleError(/Failed to update bookmark/);
 assert.equal(await h.JE.bookmarks.update('A',{label:'mine'}),false);
 assert.deepEqual(h.calls.map(c=>c.type),['POST','GET']);
 assert.equal(h.JE.userConfig.bookmark.bookmarks.A.label,'before');assert.equal(h.JE.userConfig.bookmarkRevision,'loaded:1');
});
// Another device moved A from 10 to 30 seconds, renamed it and stored a field this page does not know.
const elsewhere={ItemId:'old',Timestamp:30,Label:'theirs',CreatedAt:'then',TmdbId:'7',Extension:{kept:true}};
function conflicted(t,records={A:{itemId:'old',timestamp:10,label:'before'}},stored={A:elsewhere}){
 let posts=0;
 return setup(t,async request=>{
  if(request.type==='GET')return {Document:JSON.stringify({Bookmarks:stored}),Revision:'phone:7'};
  if(++posts===1)throw {status:409};
  return {Revision:'phone:8'};
 },records);
}
const shown=h=>{const {updatedAt,...record}=plain(h.JE.userConfig.bookmark.bookmarks.A??{});return record;};
const theirs={itemId:'old',timestamp:30,label:'theirs',createdAt:'then',tmdbId:'7',Extension:{kept:true}};
test('after a conflict only the edited field changes in the record as it is stored now',async t=>{
 const h=conflicted(t);assert.equal(await h.JE.bookmarks.update('A',{label:'mine'}),true);
 assert.deepEqual(shown(h),{...theirs,label:'mine'});assert.equal(h.calls.length,3);
});
test('after a conflict an offset counts from the stored position, as on the server',async t=>{
 const h=conflicted(t),group=[{id:'A',...h.JE.userConfig.bookmark.bookmarks.A}];
 assert.equal(await h.JE.bookmarks.adjustOffsets(group,5),1);assert.deepEqual(shown(h),{...theirs,timestamp:35,syncedFrom:''});
 const back=conflicted(t);assert.equal(await back.JE.bookmarks.adjustOffsets(group,-99),1);assert.equal(shown(back).timestamp,0);
});
for(const replaceOriginals of [false,true])test(`after a conflict a ${replaceOriginals?'moved':'copied'} bookmark is made from the stored one`,async t=>{
 const h=conflicted(t),group=[{id:'A',...h.JE.userConfig.bookmark.bookmarks.A}];
 const [copy]=await h.JE.bookmarks.syncBookmarks(group,{itemId:'new',name:'New',mediaType:'movie'},2,{replaceOriginals});
 assert.deepEqual(shown(h),replaceOriginals?{}:theirs);
 const {updatedAt,...made}=plain(h.JE.userConfig.bookmark.bookmarks[copy.id]);
 assert.deepEqual(made,{...theirs,itemId:'new',name:'New',mediaType:'movie',tmdbId:null,tvdbId:null,seasonNumber:null,episodeNumber:null,timestamp:32,syncedFrom:'old'});
 assert.equal(copy.timestamp,32);assert.equal(copy.label,'theirs');
});
test('after a conflict a deletion, a deletion of all and a new bookmark leave what the other device stored',async t=>{
 const other={...elsewhere,ItemId:'other'};
 const one=conflicted(t,undefined,{A:elsewhere,P:other});assert.equal(await one.JE.bookmarks.delete('A'),true);assert.deepEqual(Object.keys(one.JE.userConfig.bookmark.bookmarks),['P']);
 const all=conflicted(t,undefined,{A:elsewhere,P:other});assert.equal(await all.JE.bookmarks.deleteAll(),true);assert.deepEqual(plain(all.JE.userConfig.bookmark.bookmarks),{});
});
test('episode numbers another device filled in meanwhile are kept',async t=>{
 const h=conflicted(t,{A:{itemId:'old',timestamp:10,mediaType:'tv'}},{A:{...elsewhere,EpisodeNumber:4,SeasonNumber:2}});
 h.window.ApiClient.ajax=(ajax=>request=>request.url.includes('/Items')?Promise.resolve({Items:[{Id:'old',Type:'Episode',Name:'E',ParentIndexNumber:1,IndexNumber:9}]}):ajax(request))(h.window.ApiClient.ajax);
 await h.JE.bookmarks.backfillEpisodeMetadata();assert.deepEqual(h.calls.map(c=>c.type),['POST','GET'],'nothing is left to send');
 assert.deepEqual(shown(h),{...theirs,episodeNumber:4,seasonNumber:2});
});
for(const [what,change] of [['Save',api=>api.update('A',{label:'mine'})],['Delete',api=>api.delete('A')]])test(`${what} on a bookmark another device deleted, which this page has not heard of: it is gone here too, and what is stored is on the page`,async t=>{
 const h=conflicted(t,undefined,{P:{...elsewhere,ItemId:'other'}}),told=[];h.document.addEventListener('je-bookmarks-updated',()=>told.push(Object.keys(h.JE.userConfig.bookmark.bookmarks).join()));
 assert.equal(await change(h.JE.bookmarks),null,'nothing to do, and no failure');
 assert.deepEqual(h.calls.map(c=>c.type),['POST','GET'],'the server is not asked for what it would refuse');
 assert.equal(told.at(-1),'P');assert.deepEqual(h.toasts,[]);assert.equal(h.JE.userConfig.bookmarkRevision,'phone:7');
 assert.equal(await h.JE.bookmarks.delete('P'),true);assert.equal(JSON.parse(h.calls.at(-1).data).Revision,'phone:7','the next change goes on from there');
});
test('a change that fails after a conflict leaves on the page what the other device stored',async t=>{
 let posts=0;const h=setup(t,async request=>{if(request.type==='GET')return {Document:JSON.stringify({Bookmarks:{A:elsewhere}}),Revision:'phone:7'};throw ++posts===1?{status:409}:new Error('offline');});
 h.expectConsoleError(/Failed to update bookmark/);
 assert.equal(await h.JE.bookmarks.update('A',{label:'mine'}),false);
 assert.deepEqual(shown(h),theirs);assert.equal(h.JE.userConfig.bookmarkRevision,'phone:7');
});
test('a save that never gets an answer is told once, and what waits behind it is sent',async t=>{
 let posts=0;
 const h=setup(t,async request=>{
  if(request.type==='GET')return {Document:JSON.stringify({Bookmarks:{A:{ItemId:'old',Timestamp:5,Label:'before'}}}),Revision:'loaded:1'};
  return ++posts===1?new Promise(()=>{}):{Revision:'loaded:2'};
 });
 h.expectConsoleError(/Failed to update bookmark/);
 const first=h.JE.bookmarks.update('A',{label:'lost'}),second=h.JE.bookmarks.update('A',{timestamp:9});
 assert.equal(await first,false);assert.equal(await second,true);
 assert.deepEqual(h.calls.map(c=>c.type),['POST','GET','POST'],'what is stored is asked for, and the lost one is not sent again');
 assert.deepEqual(JSON.parse(h.calls[2].data).Operations[0].Fields,{timestamp:9});
 assert.equal(h.toasts.length,1);assert.match(h.toasts[0],/Failed to save bookmark/);
 const {label,timestamp}=h.JE.userConfig.bookmark.bookmarks.A;assert.deepEqual([label,timestamp],['before',9]);
});
test('a save whose answer got lost but that the server has is a save: nothing is told, nothing is done twice',async t=>{
 let stored={A:{ItemId:'old',Timestamp:5,Label:'before'}},posts=0;
 const h=setup(t,async request=>{
  if(request.type==='GET')return {Document:JSON.stringify({Bookmarks:stored}),Revision:'loaded:2'};
  if(++posts>1)return {Revision:'loaded:3'};
  const [{Id,Fields}]=JSON.parse(request.data).Operations;
  stored={...stored,[Id]:{ItemId:Fields.itemId,Timestamp:7,Label:'before'},P:{ItemId:'phone',Timestamp:1}};
  return new Promise(()=>{});
 });
 const source=[{id:'A',...h.JE.userConfig.bookmark.bookmarks.A}];
 const copies=h.JE.bookmarks.syncBookmarks(source,{itemId:'new'},2),rename=h.JE.bookmarks.update('A',{label:'after'});
 const [copy]=await copies;assert.deepEqual([copy.itemId,copy.timestamp],['new',7],'moved by its offset once');
 assert.equal(await rename,true);
 assert.deepEqual(h.calls.map(c=>c.type),['POST','GET','POST']);assert.equal(JSON.parse(h.calls[2].data).Revision,'loaded:2');
 assert.deepEqual(h.toasts,[]);
 const shown=h.JE.userConfig.bookmark.bookmarks;
 assert.deepEqual(Object.keys(shown).sort(),['A','P',copy.id].sort());assert.equal(shown[copy.id].timestamp,7);assert.equal(shown.A.label,'after');
});
