import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,deferred} from '../helpers/harness.mjs';

const comment=(message,name)=>({message,createdAt:'2026-01-02T10:00:00Z',user:{displayName:name}});
function setup(t,{reply,status,admin=true,canComment=true,avatar}={}){
 const sent=[],toasts=[];const issue={id:7,canComment,issueType:1,status:1,createdBy:{displayName:'Ann',avatar},comments:[comment('Broken audio','Ann')]};
 const h=createHarness({html:'<div></div>',JE:{t:key=>key,escapeHtml:v=>String(v).replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`),icon:()=>'',IconName:{},toast:m=>toasts.push(m),helpers:{isAdmin:()=>admin},
  jellyseerrModal:{create:({bodyHtml})=>{const modalElement=h.document.createElement('div');modalElement.innerHTML=bodyHtml;h.document.body.append(modalElement);return {modalElement,show:()=>{}};}},
  jellyseerrAPI:{checkUserStatus:async()=>({active:true,userFound:true,canViewIssues:true}),fetchIssuesForMedia:async()=>({results:[{id:7}]}),fetchIssueById:async()=>structuredClone(issue),
   replyToIssue:async(id,message)=>{sent.push([id,message]);if(reply)await reply();issue.comments.push(comment(message,'Bob'));},
   setIssueStatus:async(id,next)=>{sent.push([id,next]);if(status)await status();issue.status=next==='resolved'?2:1;}}}});
 t.after(()=>h.close());h.load('jellyseerr/issue-reporter.js');
 const settle=async()=>{for(let i=0;i<3;i++)await new Promise(done=>setImmediate(done));};
 const find=selector=>h.document.querySelector(selector);
 return {...h,sent,toasts,settle,find,input:()=>find('.jellyseerr-issue-reply textarea'),comment:()=>find('[data-comment]'),state:()=>find('[data-status]'),
  async open(){h.JE.jellyseerrIssueReporter.showReportModal('42','Film','movie');await settle();},
  type(text){const box=find('.jellyseerr-issue-reply textarea');box.value=text;box.dispatchEvent(new h.window.Event('input',{bubbles:true}));},
  async press(selector){find(selector).click();await settle();}};
}
const fail=async()=>{throw Object.assign(new Error('no'),{status:403});};
test('a comment is sent for its issue and the card is redrawn with it, escaped',async t=>{
 const h=setup(t);await h.open();
 assert.equal(h.comment().disabled,true);h.type('  <b>try again</b>  ');assert.equal(h.comment().disabled,false);
 await h.press('[data-comment]');
 assert.deepEqual(h.sent,[[7,'<b>try again</b>']]);
 assert.equal(h.find('.jellyseerr-issue-comment-body').textContent,'<b>try again</b>');
 assert.equal(h.find('.jellyseerr-issue-comment-body b'),null);
 assert.equal(h.find('.jellyseerr-issue-comment .jellyseerr-issue-avatar').textContent,'B');
 assert.equal(h.input().value,'');assert.equal(h.comment().disabled,true);
});
test('blank text cannot be sent',async t=>{
 const h=setup(t);await h.open();h.type('   ');assert.equal(h.comment().disabled,true);await h.press('[data-comment]');assert.deepEqual(h.sent,[]);
});
test('a refused comment keeps the typed text, says it failed and does not close',async t=>{
 const h=setup(t,{reply:fail});h.expectConsoleError(/Failed to update issue/);await h.open();h.type('hello');await h.press('[data-status]');
 assert.deepEqual(h.sent,[[7,'hello']]);assert.deepEqual(h.toasts,['jellyseerr_issue_update_error']);
 assert.equal(h.input().value,'hello');assert.equal(h.input().readOnly,false);assert.equal(h.comment().disabled,false);assert.equal(h.state().disabled,false);
});
test('a comment that went through is shown even when closing fails',async t=>{
 const h=setup(t,{status:fail});h.expectConsoleError(/Failed to update issue/);await h.open();h.type('done');await h.press('[data-status]');
 assert.equal(h.find('.jellyseerr-issue-comment-body').textContent,'done');assert.equal(h.input().value,'');
 assert.equal(h.state().textContent.includes('jellyseerr_issue_close'),true);
});
test('close and reopen follow the typed text, as in Seerr',async t=>{
 const h=setup(t);await h.open();
 const label=()=>h.state().querySelector('.jellyseerr-issue-button-label').textContent;
 assert.equal(label(),'jellyseerr_issue_close');h.type('fixed');assert.equal(label(),'jellyseerr_issue_close_comment');
 await h.press('[data-status]');
 assert.ok(h.find('.pill-status-resolved'));assert.equal(label(),'jellyseerr_issue_reopen');
 await h.press('[data-status]');
 assert.equal(label(),'jellyseerr_issue_close');
 assert.deepEqual(h.sent,[[7,'fixed'],[7,'resolved'],[7,'open']]);
});
test('someone who is not an administrator can comment but gets no close or reopen button',async t=>{
 const h=setup(t,{admin:false});await h.open();
 assert.equal(h.state(),null);h.type('any news?');await h.press('[data-comment]');assert.deepEqual(h.sent,[[7,'any news?']]);
});
test('reopen with typed text posts the comment, then reopens',async t=>{
 const h=setup(t);await h.open();await h.press('[data-status]');
 h.type('still broken');assert.equal(h.state().querySelector('.jellyseerr-issue-button-label').textContent,'jellyseerr_issue_reopen_comment');
 await h.press('[data-status]');
 assert.deepEqual(h.sent,[[7,'resolved'],[7,'still broken'],[7,'open']]);
 assert.equal(h.find('.jellyseerr-issue-comment-body').textContent,'still broken');assert.ok(h.find('.pill-status-open'));assert.equal(h.input().value,'');
});
test('where Seerr would refuse a comment there is no box or button, only the thread',async t=>{
 const h=setup(t,{canComment:false});await h.open();
 assert.ok(h.find('.jellyseerr-issue-card'));assert.equal(h.find('.jellyseerr-issue-reply'),null);assert.equal(h.find('.jellyseerr-issue-card textarea'),null);
});
// The same rule and cases as SeerrAvatarPath's on the server (tests/backend/Features/Platform/AvatarProxyCacheTests.cs).
const asked=path=>'/JellyfinEnhanced/proxy/avatar?path='+encodeURIComponent(path);
const refused=['https://gravatar.test/b','//gravatar.test/b','//elsewhere.test/avatar/1','/os_logo_square.png','/api/v1/settings/main','/avatar/../api/v1/settings','/avatar/%2e%2e/api/v1/settings','/avatar/.%2E/api/v1/settings','/avatar/%252e%252e/api/v1/settings','/avatar/a%2f..%2fb','/avatar/a%2fb','/avatar/a\\b','/avatar/a%5cb','/avatar/a%0d%0ab','/avatar/%c0%ae'];
for(const [avatar,source] of [...['/avatar/1','/avatarproxy/0a1b?v=2','/api/v1/avatar/1','/avatar/a%20b.png'].map(path=>[path,asked(path)]),...refused.map(path=>[path,null])])test(`the picture ${avatar} in an issue thread is ${source?'asked for through the plugin':'not loaded: the initial stands'}`,async t=>{
 const h=setup(t,{avatar});await h.open();
 assert.equal(h.find('.jellyseerr-issue-avatar img')?.getAttribute('data-avatar-src')??null,source);
 assert.equal(h.find('.jellyseerr-issue-avatar').textContent,'A');
});
// The thread belongs to the account that opened the dialog. The host can change account or server before the session
// notices it, so the client itself is what the thread looks at.
const SWITCHES={
 user:h=>{h.window.ApiClient.getCurrentUserId=()=>'user-b';},
 token:h=>{h.window.ApiClient.accessToken=()=>'other-token';},
 server:h=>{h.window.ApiClient.serverId=()=>'server-b';h.window.ApiClient.getUrl=path=>'http://other.test'+path;},
 client:h=>{h.window.ApiClient={...h.window.ApiClient};},
};
for(const [kind,change] of Object.entries(SWITCHES))for(const button of ['[data-comment]','[data-status]'])test(`after a silent ${kind} change, ${button} on the old card sends nothing and says nothing`,async t=>{
 const h=setup(t);await h.open();h.type('for the first server');change(h);await h.press(button);
 assert.deepEqual(h.sent,[]);assert.deepEqual(h.toasts,[]);
});
/** "Close with Comment" whose comment is out when the account changes; `end` answers it afterwards. */
async function switchedDuring(t,answers,end){
 const h=setup(t,answers);const reads=[];const read=h.JE.jellyseerrAPI.fetchIssueById;await h.open();
 h.JE.jellyseerrAPI.fetchIssueById=id=>{reads.push(id);return read(id);};
 h.type('fixed');h.find('[data-status]').click();await h.settle();
 return {...h,reads,async finish(){SWITCHES.user(h);end();await h.settle();}};
}
test('a comment answered after the account changed is not followed by the close, a read or a message',async t=>{
 const gate=deferred();const h=await switchedDuring(t,{reply:()=>gate.promise},()=>gate.resolve());
 assert.deepEqual(h.sent,[[7,'fixed']],'the comment is out');await h.finish();
 assert.deepEqual(h.sent,[[7,'fixed']]);assert.deepEqual(h.reads,[]);assert.deepEqual(h.toasts,[]);
});
test('a comment that fails after the account changed says nothing to the next account',async t=>{
 const gate=deferred();const h=await switchedDuring(t,{reply:()=>gate.promise},()=>gate.reject(new Error('late')));
 assert.deepEqual(h.sent,[[7,'fixed']],'the comment is out');await h.finish();
 assert.deepEqual(h.sent,[[7,'fixed']]);assert.deepEqual(h.reads,[]);assert.deepEqual(h.toasts,[]);
});
test('a close answered after the account changed is not followed by a read',async t=>{
 const gate=deferred();const h=await switchedDuring(t,{status:()=>gate.promise},()=>gate.resolve());
 assert.deepEqual(h.sent,[[7,'fixed'],[7,'resolved']],'the close is out');await h.finish();
 assert.deepEqual(h.reads,[]);assert.deepEqual(h.toasts,[]);
});
test('an issue read again for the former account is not drawn',async t=>{
 const h=setup(t);await h.open();const again=deferred();let reads=0;
 h.JE.jellyseerrAPI.fetchIssueById=()=>{reads++;return again.promise;};
 h.type('mine');await h.press('[data-comment]');assert.equal(reads,1,'the read is out');
 const card=h.find('.jellyseerr-issue-card');SWITCHES.user(h);
 again.resolve({id:7,canComment:true,status:1,comments:[comment('Broken audio','Ann'),comment('private','Ann')]});await h.settle();
 assert.equal(h.find('.jellyseerr-issue-card'),card);assert.equal(h.find('.jellyseerr-issue-comments').textContent.includes('private'),false);
});
test('closing the dialog does not call back a close that was asked for with a comment',async t=>{
 const gate=deferred();let close;const h=setup(t,{reply:()=>gate.promise});const {create}=h.JE.jellyseerrModal;
 h.JE.jellyseerrModal.create=options=>{close=options.onClose;return create(options);};
 await h.open();h.type('fixed');await h.press('[data-status]');assert.deepEqual(h.sent,[[7,'fixed']]);
 close();gate.resolve();await h.settle();
 assert.deepEqual(h.sent,[[7,'fixed'],[7,'resolved']]);
});
