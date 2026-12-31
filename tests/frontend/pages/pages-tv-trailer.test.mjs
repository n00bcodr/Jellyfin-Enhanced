import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setImmediate as tick } from 'node:timers/promises';
import { createHarness } from '../helpers/harness.mjs';
import { EMBED_ORIGIN, stubYouTubeEmbeds } from '../helpers/youtube-embed.mjs';

// Upstream 412f7c72 (tests/frontend/pages/pages-tv-trailer.test.mjs). Upstream drives a stubbed window.YT.Player; this
// tree loads no YouTube script and talks to the embed frame over postMessage, so `instances` are the frames, their
// events arrive as messages, `destroyed()` counts removed frames, a playback getter is a value the frame reported, and
// "while YouTube loads" is a frame that has not answered yet. The behaviour asserted is upstream's; the tests after
// "the embed frame" are this tree's own.

async function open(t, {videos = ['ABCDEFGHIJK'], selected = 0, saved, denied = false} = {}) {
    const state = {currentModal:null};
    const internal = { state, fetchMediaDetails: async id => ({id}), fetchRatings:async()=>null,
        buildModalContent:()=>`<div class="modal-overlay"><button class="modal-close"></button>${videos.map(id => `<button class="trailer-item" title="${id}" data-video="${id}"></button>`).join('')}</div>`,
        renderActions:()=>{}, placeRatings:()=>{}, showError:assert.fail };
    const h=createHarness({JE:{internals:{moreInfoModal:internal},t:key=>key}});
    t.after(()=>h.close());
    h.load('core/ui-kit.js');
    const {window:w,document:d}=h;
    if (saved !== undefined) w.localStorage.setItem('JE_tv_clip_auto_next:u', saved);
    if (denied) Object.defineProperty(w, 'localStorage', {get() { throw new Error('denied'); }});
    d.documentElement.classList.add('layout-tv');
    const requests=[];
    w.ApiClient={getCurrentUserId:()=> 'u', getUrl:x=>x, ajax:async request=>{requests.push(request);return {Id:'u',Policy:{EnableMediaPlayback:false}};}};
    const instances=stubYouTubeEmbeds(w);
    const destroyed=()=>instances.filter(instance=>!instance.connected).length;
    w.NativeShell={openUrl:assert.fail};
    h.load('jellyseerr/moreinfo/more-info-modal-init.js');
    await h.JE.jellyseerrMoreInfo.open(1,'movie');
    const tile=d.querySelectorAll('.trailer-item')[selected];
    tile.focus();tile.click();tile.click();await tick();
    return {d,w,h,internal,tile,requests,instances,destroyed};
}

test('TV trailer does not request or depend on Jellyfin playback permission',async t=>{
    const {instances,requests}=await open(t);
    assert.equal(instances.length,1);
    assert.deepEqual(requests,[]);
});
for (const [code,key] of [[101,'denied'],[150,'denied'],[153,'unavailable'],[100,'unavailable']]) {
    test('TV trailer error '+code+' releases player once; stale callbacks ignored',async t=>{
        const {d,instances,destroyed,tile}=await open(t);
        assert.equal(instances.length,1);
        assert.equal(instances[0].opts.videoId,'ABCDEFGHIJK');
        instances[0].opts.events.onError({data:code});
        assert.equal(destroyed(),1);
        assert.ok(d.body.textContent.includes('tv_clip_'+key));
        d.querySelector('.je-clip-close').click();
        instances[0].opts.events.onError({data:150});
        assert.equal(instances.length,1); assert.equal(destroyed(),1);
        assert.equal(d.querySelector('.je-tv-clip'),null);
        assert.equal(d.activeElement,tile);
    });
}
test('navigation while YouTube loads invalidates the pending player',async t=>{
    const {d,w,instances}=await open(t);
    assert.ok(d.querySelector('.je-clip-close'));
    instances[0].connect();
    d.dispatchEvent(new w.Event('viewshow'));
    instances[0].opts.events.onReady();
    assert.equal(d.querySelector('.je-clip-close'),null);
    assert.equal(instances.length,1); assert.equal(instances[0].connected,false); assert.equal(instances[0].plays,0);
});
test('remote can pause and resume without entering the frame',async t=>{
    const {d,instances}=await open(t);
    instances[0].opts.events.onStateChange({data:1});
    assert.match(d.body.textContent,/tv_clip_pause/);
    instances[0].opts.events.onStateChange({data:2});
    assert.match(d.body.textContent,/tv_clip_play/);
});

test('end stays open, duplicate ready is inert, and explicit Play replays',async t=>{
    const {d,instances}=await open(t);
    const p=instances[0], e=p.opts.events;
    assert.equal(p.opts.playerVars.loop,'0');
    assert.equal(d.querySelector('.je-clip-prev'),null);
    assert.equal(d.querySelector('input[type=checkbox]'),null);
    e.onReady(); e.onReady();
    assert.equal(p.plays,1);
    e.onStateChange({data:1}); e.onStateChange({data:0}); e.onStateChange({data:0}); e.onReady();
    assert.ok(d.querySelector('.je-tv-clip'));
    assert.equal(d.querySelector('.je-clip-screen').children.length,0);
    assert.equal(p.plays,1);
    d.querySelector('.je-clip-play').click();
    assert.equal(p.plays,1);
    assert.equal(instances.length,2);
    instances[1].opts.events.onReady();
    assert.equal(instances[1].plays,1);
    assert.equal(instances[1].opts.videoId,p.opts.videoId);
    e.onStateChange({data:0}); e.onReady();
    assert.equal(instances.length,2);
});

test('adjacent navigation, boundaries, and stale callbacks',async t=>{
    const {d,instances,destroyed}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV','abcdefghijk'],selected:1});
    const prev=d.querySelector('.je-clip-prev'), next=d.querySelector('.je-clip-next');
    assert.equal(prev.disabled,false); assert.equal(next.disabled,false);
    const old=instances[0]; old.opts.events.onReady();
    next.focus(); next.click();
    assert.equal(instances[1].opts.videoId,'abcdefghijk');
    assert.equal(d.querySelector('.je-tv-clip').getAttribute('aria-label'),'abcdefghijk');
    assert.equal(next.disabled,true);
    assert.notEqual(d.activeElement,next);
    old.opts.events.onReady(); old.opts.events.onStateChange({data:0}); old.opts.events.onError({data:100});
    assert.equal(instances.length,2);
    prev.click(); assert.equal(instances[2].opts.videoId,'LMNOPQRSTUV');
    prev.click(); assert.equal(instances[3].opts.videoId,'ABCDEFGHIJK');
    assert.equal(prev.disabled,true);
    assert.equal(destroyed(),3);
});

test('auto next defaults on, advances once and stops at last',async t=>{
    const {d,instances,tile}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const check=d.querySelector('input[type=checkbox]');
    assert.equal(check.checked,true);
    const first=instances[0]; first.opts.events.onReady();
    first.opts.events.onStateChange({data:2}); first.opts.events.onStateChange({data:3});
    assert.equal(instances.length,1);
    first.opts.events.onStateChange({data:0}); first.opts.events.onStateChange({data:0});
    assert.equal(instances.length,2); assert.equal(check.checked,true);
    const last=instances[1]; last.opts.events.onReady(); last.opts.events.onStateChange({data:0}); last.opts.events.onReady();
    assert.equal(instances.length,2); assert.equal(last.plays,1);
    d.querySelector('.je-clip-close').click(); assert.equal(d.activeElement,tile);
    tile.click(); assert.equal(d.querySelector('input[type=checkbox]').checked,true);
});

test('state changes do not steal focus and remote reaches checkbox',async t=>{
    const {d,w,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const next=d.querySelector('.je-clip-next'); next.focus();
    instances[0].opts.events.onReady(); instances[0].opts.events.onStateChange({data:1});
    assert.equal(d.activeElement,next);
    w.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
    assert.equal(d.activeElement,d.querySelector('input[type=checkbox]'));
    w.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    assert.equal(d.activeElement.checked,false);
});

test('auto next off never advances after a natural end',async t=>{
    const {d,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    d.querySelector('input[type=checkbox]').click();
    const first=instances[0]; first.opts.events.onReady();
    first.opts.events.onStateChange({data:0}); first.opts.events.onStateChange({data:0});
    assert.equal(instances.length,1);
    assert.equal(d.querySelector('.je-clip-screen').children.length,0);
    assert.ok(d.querySelector('.je-tv-clip'));
    assert.equal(d.querySelector('.je-clip-play').textContent,'tv_clip_play');
});

test('playing reported before ready does not cause a second start',async t=>{
    const {instances}=await open(t);
    const first=instances[0];
    first.opts.events.onStateChange({data:1});
    first.opts.events.onReady(); first.opts.events.onReady();
    assert.equal(first.plays,0);
});

test('blocked autoplay allows explicit play without repeated ready restarting',async t=>{
    const {d,instances}=await open(t);
    const first=instances[0]; first.opts.events.onReady(); first.opts.events.onAutoplayBlocked();
    assert.match(d.body.textContent,/tv_clip_blocked/);
    first.opts.events.onReady(); assert.equal(first.plays,1);
    d.querySelector('.je-clip-play').click(); assert.equal(first.plays,2);
});

test('pause, buffering and error do not advance with auto next enabled',async t=>{
    const {d,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const first=instances[0]; first.opts.events.onReady(); first.opts.events.onStateChange({data:1});
    d.querySelector('.je-clip-play').click(); assert.equal(first.pauses,1);
    first.opts.events.onStateChange({data:2}); first.opts.events.onStateChange({data:3});
    first.opts.events.onError({data:101}); first.opts.events.onStateChange({data:0});
    assert.equal(instances.length,1);
    assert.match(d.body.textContent,/tv_clip_denied/);
});

test('Back restores focus and late callbacks cannot restart or advance',async t=>{
    const {d,w,tile,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const first=instances[0]; first.opts.events.onReady();
    w.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(d.querySelector('.je-tv-clip'),null); assert.equal(d.activeElement,tile);
    first.opts.events.onReady(); first.opts.events.onStateChange({data:0});
    assert.equal(first.plays,1); assert.equal(instances.length,1);
});

test('rapid navigation while API loads selects only the final valid trailer',async t=>{
    const {d,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV','abcdefghijk']});
    for (const instance of instances) instance.connect();
    d.querySelector('.je-clip-next').click(); d.querySelector('.je-clip-next').click();
    const live=instances.filter(instance=>instance.connected);
    assert.equal(live.length,1); assert.equal(live[0].opts.videoId,'abcdefghijk');
    instances[0].opts.events.onReady(); live[0].opts.events.onReady();
    assert.deepEqual(instances.map(instance=>instance.plays),[0,0,1]);
});

test('navigation skips invalid rendered IDs and retains displayed order',async t=>{
    const {d,instances}=await open(t,{videos:['ABCDEFGHIJK','bad','LMNOPQRSTUV']});
    const next=d.querySelector('.je-clip-next');
    assert.equal(next.getAttribute('aria-label'),'tv_clip_next');
    assert.equal(d.querySelector('.je-clip-prev').getAttribute('aria-label'),'tv_clip_previous');
    assert.equal(d.querySelector('input[type=checkbox]').parentElement.textContent,'tv_clip_auto_next');
    next.click();
    assert.equal(instances.length,2);
    assert.equal(instances[1].opts.videoId,'LMNOPQRSTUV');
    assert.equal(next.disabled,true);
});

test('dismissing while loading suppresses late player creation',async t=>{
    const {d,tile,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    instances[0].connect();
    d.querySelector('.je-clip-close').click();
    assert.equal(d.activeElement,tile);
    instances[0].opts.events.onReady();
    assert.equal(instances.length,1); assert.equal(instances[0].connected,false); assert.equal(instances[0].plays,0);
});

test('active local playback is not interrupted',async t=>{
    const {d,instances}=await open(t);
    const v=d.createElement('video');Object.defineProperty(v,'paused',{value:false});d.body.appendChild(v);
    instances[0].opts.events.onReady();
    assert.match(d.body.textContent,/tv_clip_busy/);
    assert.equal(instances.length,1); assert.equal(instances[0].connected,false); assert.equal(instances[0].plays,0);
});

test('poll ENDED finishes once and cancels generation timers',async t=>{
    const {d,w,instances,destroyed}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const timers = new Map(); let id=0;
    w.setInterval = fn => { timers.set(++id,fn); return id; };
    w.clearInterval = handle => timers.delete(handle);
    const first=instances[0]; let state=1, position=5, duration=100;
    first.opts.events.onReady(); first.opts.events.onReady();
    assert.equal(timers.size,1);
    const poll=[...timers.values()][0];
    const sample=()=>{ first.report(state,position,duration); poll(); };
    for (const value of [2,3,1]) { state=value; sample(); }
    position=99; sample(); position=1; sample(); duration=0; sample();
    assert.equal(instances.length,1);
    state=0; sample();
    assert.equal(instances.length,2);
    assert.equal(destroyed(),1);
    assert.equal(timers.size,0);
    first.opts.events.onStateChange({data:0}); first.opts.events.onError({data:100}); sample();
    assert.equal(instances.length,2);
    assert.equal(d.querySelector('.je-tv-clip').getAttribute('aria-label'),'LMNOPQRSTUV');
    instances[1].opts.events.onReady(); assert.equal(timers.size,1);
    d.querySelector('.je-clip-close').click(); assert.equal(timers.size,0);
});

test('preference restores saved booleans and survives denied storage in this client',async t=>{
    for (const value of ['false','true','malformed']) {
        const {d}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV'],saved:value});
        assert.equal(d.querySelector('input[type=checkbox]').checked,value !== 'false');
    }
    const {d,tile}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV'],denied:true});
    const checkbox=d.querySelector('input[type=checkbox]');
    assert.equal(checkbox.checked,true); checkbox.click();
    d.querySelector('.je-clip-close').click(); tile.click();
    assert.equal(d.querySelector('input[type=checkbox]').checked,false);
});

test('LG near-end buffering reset confirms completion once',async t=>{
    const {w,instances,destroyed}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const timers=new Map(); let id=0;
    w.setInterval=fn=>{timers.set(++id,fn); return id;}; w.clearInterval=x=>timers.delete(x);
    const p=instances[0]; let state=1, position=15.5, duration=17.6;
    p.opts.events.onReady(); p.opts.events.onStateChange({data:1});
    const poll=[...timers.values()][0], sample=()=>{p.report(state,position,duration);poll();}; sample(); position=16; sample(); position=16.5; sample(); position=17.2; sample();
    state=3; position=0; sample(); state=1; position=.2; sample();
    assert.equal(instances.length,2); sample(); p.opts.events.onStateChange({data:0});
    assert.equal(instances.length,2); assert.equal(destroyed(),1);
});

test('LG repeated positions and multiple buffering samples finish immediately on reset',async t=>{
    const {w,instances,destroyed}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const timers=new Map();let id=0;w.setInterval=fn=>{timers.set(++id,fn);return id;};w.clearInterval=x=>timers.delete(x);
    const p=instances[0];let state=1,position=15,duration=17.6;
    p.opts.events.onReady();p.opts.events.onStateChange({data:1});const poll=[...timers.values()][0], sample=()=>{p.report(state,position,duration);poll();};
    for (const [s,n] of [[1,15],[1,15],[1,15.5],[3,15.5],[3,15.5],[1,16],[1,16],[1,16.5],[3,16.5],[3,17],[1,17.2],[3,1.3]]) {state=s;position=n;sample();}
    assert.equal(instances.length,2);sample();p.opts.events.onStateChange({data:0});
    assert.equal(instances.length,2);assert.equal(destroyed(),1);
});

test('stale evidence and buffering alone do not infer completion',async t=>{
    for (const kind of ['stale','buffer-only']) {
        const {d,w,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
        const timers=new Map();let id=0;w.setInterval=fn=>{timers.set(++id,fn);return id;};w.clearInterval=x=>timers.delete(x);
        const p=instances[0];let state=kind==='stale'?1:3,position=15,duration=17.6;
        p.opts.events.onReady();const poll=[...timers.values()][0], sample=()=>{p.report(state,position,duration);poll();};
        for (const n of [15,16,17]) {position=n;sample();}
        if(kind==='stale') for(let i=0;i<7;i++) sample();
        position=1;sample();assert.equal(instances.length,1,kind);
        d.querySelector('.je-clip-close').click();
    }
});

test('reset inference rejects discontinuity, pause and unstable duration',async t=>{
    for (const kind of ['seek','pause','duration','auto-off']) {
        const {d,w,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
        const timers=new Map();let id=0;w.setInterval=fn=>{timers.set(++id,fn);return id;};w.clearInterval=x=>timers.delete(x);
        if(kind==='auto-off') d.querySelector('input[type=checkbox]').click();
        const p=instances[0];let state=1,position=15.5,duration=17.6;
        p.opts.events.onReady();p.opts.events.onStateChange({data:1});const poll=[...timers.values()][0], sample=()=>{p.report(state,position,duration);poll();};
        sample();for (const n of [16,16.5,17.2]) {position=n;sample();}
        if(kind==='pause') p.opts.events.onStateChange({data:2});
        if(kind==='duration') duration=20;
        if(kind==='seek') {position=8;sample(); position=17.2;sample();}
        state=3;position=0;sample();
        state=1;position=.2;sample();
        assert.equal(instances.length,1,kind);
        if(kind==='auto-off') {assert.equal(d.querySelector('.je-clip-screen').children.length,0);d.querySelector('.je-clip-play').click();assert.equal(instances.length,2);}
        d.querySelector('.je-clip-close').click();
    }
});


// The embed frame.

/** Runs the page's own timeouts by hand: `run(ms)` fires the pending ones of that delay. */
function manualTimeouts(w) {
    const pending = new Map(); let id = 0;
    w.setTimeout = (fn, ms = 0) => { pending.set(++id, {fn, ms}); return id; };
    w.clearTimeout = handle => pending.delete(handle);
    return {
        count: ms => [...pending.values()].filter(timer => timer.ms === ms).length,
        run(ms) { for (const [handle, timer] of [...pending]) if (timer.ms === ms && pending.delete(handle)) timer.fn(); }
    };
}

test('a trailer plays in a sandboxed no-cookie frame, created only on opening it, with no YouTube script', async t => {
    const {d,instances}=await open(t);
    assert.equal(instances.length,1);
    const [{frame,opts}]=instances;
    const url=new URL(frame.src);
    assert.equal(url.origin,EMBED_ORIGIN);
    assert.equal(url.pathname,'/embed/ABCDEFGHIJK');
    assert.deepEqual(opts.playerVars,{enablejsapi:'1',controls:'1',playsinline:'1',fs:'0',loop:'0',origin:'http://jellyfin.test'});
    assert.equal(frame.getAttribute('sandbox'),'allow-scripts allow-same-origin');
    assert.equal(frame.getAttribute('allow'),'autoplay; encrypted-media');
    assert.equal(frame.getAttribute('referrerpolicy'),'strict-origin-when-cross-origin');
    assert.equal(frame.title,'ABCDEFGHIJK');
    assert.equal(frame.tabIndex,-1);
    assert.equal(d.querySelectorAll('script').length,0);
    d.querySelector('.je-clip-close').click();
    assert.equal(d.querySelector('iframe'),null);
});

test('the frame is called until it answers, then asked for its events, and only its own origin is addressed', async t => {
    const {d,w,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const timers=manualTimeouts(w);
    const [first]=instances;
    assert.equal(first.sent.length,0);
    first.connect();
    timers.run(250); timers.run(250);
    assert.deepEqual(first.sent.map(({message})=>message),Array(3).fill({event:'listening'}));
    first.send('initialDelivery',{playerState:-1,currentTime:0,duration:0});
    assert.equal(timers.count(250),0);
    assert.deepEqual(first.sent.slice(3).map(({message})=>message),['onStateChange','onError','onAutoplayBlocked']
        .map(name=>({event:'command',func:'addEventListener',args:[name]})));
    first.opts.events.onReady();
    assert.deepEqual(first.sent.at(-1).message,{event:'command',func:'playVideo',args:[]});
    first.opts.events.onStateChange({data:1}); d.querySelector('.je-clip-play').click();
    assert.deepEqual(first.sent.at(-1).message,{event:'command',func:'pauseVideo',args:[]});
    assert.ok(first.sent.every(({targetOrigin})=>targetOrigin===EMBED_ORIGIN));
    // A frame that is left before it answers is not called any more.
    d.querySelector('.je-clip-next').click();
    instances[1].connect(); assert.equal(timers.count(250),1);
    d.querySelector('.je-clip-close').click(); assert.equal(timers.count(250),0);
});

test('messages from another origin or window, and anything that is not the protocol, change nothing', async t => {
    const {d,w,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const [first]=instances;
    first.opts.events.onReady(); first.opts.events.onStateChange({data:1});
    const ended=JSON.stringify({event:'onStateChange',info:0}), failed=JSON.stringify({event:'onError',info:150});
    for (const data of [ended,failed]) {
        for (const origin of ['https://www.youtube.com','http://www.youtube-nocookie.com','https://www.youtube-nocookie.com.example.org','http://jellyfin.test','null','']) first.post(data,{origin});
        first.post(data,{from:w}); first.post(data,{from:null});
    }
    for (const data of ['','{','null','[]','0','"onError"','{"event":0}','{"event":"onStateChange"}','{"event":"onStateChange","info":"0"}',
        '{"event":"onStateChange","info":{"data":0}}','{"event":"infoDelivery","info":null}','{"event":"infoDelivery","info":[0]}',
        '{"event":"infoDelivery","info":{"playerState":"0"}}','{"event":"constructor"}',{event:'onStateChange',info:0},null]) first.post(data);
    assert.equal(instances.length,1);
    assert.equal(first.connected,true);
    assert.equal(d.querySelector('.je-clip-play').textContent,'tv_clip_pause');
    first.post(ended);
    assert.equal(instances.length,2);
});

test('a state that only the playback report carries counts like the event', async t => {
    const {d,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    instances[0].opts.events.onReady();
    instances[0].send('infoDelivery',{playerState:1,currentTime:0,duration:90});
    assert.equal(d.querySelector('.je-clip-play').textContent,'tv_clip_pause');
    instances[0].send('infoDelivery',{currentTime:1});
    assert.equal(d.querySelector('.je-clip-play').textContent,'tv_clip_pause');
    instances[0].send('infoDelivery',{playerState:0});
    assert.equal(instances.length,2);
});

test('a player that never answers, or never starts, is unavailable after 15 seconds', async t => {
    for (const answers of [false,true]) {
        const {d,w,tile,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
        const timers=manualTimeouts(w);
        d.querySelector('.je-clip-next').click();
        if (answers) instances[1].opts.events.onReady();
        assert.equal(timers.count(15000),1);
        timers.run(15000);
        assert.match(d.body.textContent,/tv_clip_unavailable/);
        assert.equal(instances[1].connected,false);
        // The way on is another trailer's tile, and it has the focus.
        assert.equal(d.activeElement.textContent,'tv_clip_other');
        d.activeElement.click();
        assert.equal(d.querySelector('.je-tv-clip'),null);
        assert.equal(d.activeElement,tile);
    }
});

test('a history Back closes the trailer and keeps More Info open, a second one closes More Info', async t => {
    const {d,w,tile,instances,internal}=await open(t);
    w.dispatchEvent(new w.PopStateEvent('popstate',{state:null}));
    assert.equal(d.querySelector('.je-tv-clip'),null);
    assert.equal(instances[0].connected,false);
    assert.equal(d.activeElement,tile);
    assert.ok(d.querySelector('.modal-overlay').style.display !== 'none');
    assert.ok(!internal.state.currentModal._isClosing);
    w.dispatchEvent(new w.PopStateEvent('popstate',{state:null}));
    assert.ok(internal.state.currentModal._isClosing);
});

test('a pointer press beside the trailer closes only the trailer, and Back then still closes More Info', async t => {
    const {d,w,tile,internal}=await open(t);
    const modal=internal.state.currentModal;
    // Beside the panel the press lands on the modal itself: its overlay is hidden while the trailer is open.
    modal.click();
    assert.equal(d.querySelector('.je-tv-clip'),null);
    assert.equal(d.activeElement,tile);
    assert.ok(!modal._isClosing);
    const pop=once(w,'popstate',{signal:AbortSignal.timeout(2000)});
    tile.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    await pop;
    assert.ok(modal._isClosing);
});

test('nothing opens off the TV layout or for a tile without a video id', async t => {
    const {d,tile,instances}=await open(t);
    d.querySelector('.je-clip-close').click();
    tile.dataset.video='https://evil';
    tile.click();
    tile.dataset.video='ABCDEFGHIJK';
    d.documentElement.classList.remove('layout-tv');
    tile.click();
    assert.equal(d.querySelector('.je-tv-clip'),null);
    assert.equal(instances.length,1);
});
