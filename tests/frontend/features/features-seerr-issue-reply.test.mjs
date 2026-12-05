import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from '../helpers/harness.mjs';

const comment=(message,name)=>({message,createdAt:'2026-01-02T10:00:00Z',user:{displayName:name}});
function setup(t,{reply,status,admin=true,canComment=true}={}){
 const sent=[],toasts=[];const issue={id:7,canComment,issueType:1,status:1,comments:[comment('Broken audio','Ann')]};
 const h=createHarness({html:'<div></div>',JE:{t:key=>key,escapeHtml:v=>String(v).replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`),icon:()=>'',IconName:{},toast:m=>toasts.push(m),helpers:{isAdmin:()=>admin},
  jellyseerrModal:{create:({bodyHtml})=>{const modalElement=h.document.createElement('div');modalElement.innerHTML=bodyHtml;h.document.body.append(modalElement);return {modalElement,show:()=>{}};}},
  jellyseerrAPI:{fetchIssuesForMedia:async()=>({results:[{id:7}]}),fetchIssueById:async()=>structuredClone(issue),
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
