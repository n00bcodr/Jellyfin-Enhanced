import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from '../helpers/harness.mjs';

// Active Streams starts for admins, for everyone when the admin opened it (ActiveStreamsAllUsers), and for a
// user the server said may see it (bootstrap ActiveStreamsAllowed -> JE.activeStreamsAllowed, #1180).
function start(t,{admin=false,all=false,allowed}={}){
  const h=createHarness({html:'<body></body>',JE:{pluginConfig:{ActiveStreamsEnabled:true,ActiveStreamsAllUsers:all},helpers:{isAdmin:()=>admin,getHeaderButtonTray:()=>null},t:k=>k,
    core:{lifecycle:{register:()=>({track:x=>x,teardown(){}})},navigation:{onNavigate:()=>()=>{}},domObserver:{subscribe:()=>({unsubscribe(){}})}}}});
  t.after(()=>h.close());
  if(allowed!==undefined)h.JE.activeStreamsAllowed=allowed;
  h.load('extras/active-streams.js');
  const logs=[];h.window.console.log=(...a)=>logs.push(a.join(' '));
  h.JE.activeStreams.initialize();
  // jsdom cannot parse the widget's modern CSS; that is not what is under test.
  h.errors.splice(0,h.errors.length,...h.errors.filter(e=>!/Could not parse CSS/.test(e.message)));
  return {h,skipped:logs.some(l=>l.includes('not visible for this user'))};
}

test('a non-admin who is not allowed does not get the widget',t=>{
  assert.equal(start(t).skipped,true);
  assert.equal(start(t,{allowed:false}).skipped,true);
});
test('an admin, a user on the allow list and everyone with ActiveStreamsAllUsers start it',t=>{
  assert.equal(start(t,{admin:true}).skipped,false);
  assert.equal(start(t,{allowed:true}).skipped,false);
  assert.equal(start(t,{all:true}).skipped,false);
});
