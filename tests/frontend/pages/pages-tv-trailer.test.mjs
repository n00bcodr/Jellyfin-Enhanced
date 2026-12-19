import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createHarness } from '../helpers/harness.mjs';

async function open(t, {loading = false, videos = ['ABCDEFGHIJK'], selected = 0, saved, denied = false} = {}) {
    const state = {currentModal:null};
    const internal = { state, fetchMediaDetails: async id => ({id}), fetchRatings:async()=>null,
        buildModalContent:()=>`<div class="modal-overlay"><button class="modal-close"></button>${videos.map(id => `<button class="trailer-item" title="${id}" data-video="${id}"></button>`).join('')}</div>`,
        renderActions:()=>{}, showError:assert.fail };
    const h=createHarness({JE:{internals:{moreInfoModal:internal},t:key=>key}});
    t.after(()=>h.close());
    h.load('core/ui-kit.js');
    const {window:w,document:d}=h;
    if (saved !== undefined) w.localStorage.setItem('JE_tv_clip_auto_next:u', saved);
    if (denied) Object.defineProperty(w, 'localStorage', {get() { throw new Error('denied'); }});
    d.documentElement.classList.add('layout-tv');
    const requests=[];
    w.ApiClient={getCurrentUserId:()=> 'u', getUrl:x=>x, ajax:async request=>{requests.push(request);return {Id:'u',Policy:{EnableMediaPlayback:false}};}};
    const calls=[];
    const instances=[];
    const Player=class {constructor(el,opts){calls.push(opts);instances.push(this);this.opts=opts;this.plays=0;this.pauses=0;this.seeks=[];this.destroy=()=>calls.push('destroy');this.playVideo=()=>this.plays++;this.pauseVideo=()=>this.pauses++;this.seekTo=(...args)=>this.seeks.push(args);}};
    if (!loading) w.YT={Player};
    w.NativeShell={openUrl:assert.fail};
    h.load('jellyseerr/moreinfo/more-info-modal-init.js');
    await h.JE.jellyseerrMoreInfo.open(1,'movie');
    const tile=d.querySelectorAll('.trailer-item')[selected];
    tile.focus();tile.click();tile.click();await tick();
    return {d,w,tile,calls,requests,Player,instances};
}

test('TV trailer does not request or depend on Jellyfin playback permission',async t=>{
    const {calls,requests}=await open(t);
    assert.equal(calls.length,1);
    assert.deepEqual(requests,[]);
});
for (const [code,key] of [[101,'denied'],[150,'denied'],[153,'unavailable'],[100,'unavailable']]) {
    test('TV trailer error '+code+' releases player once; stale callbacks ignored',async t=>{
        const {d,calls,tile}=await open(t);
        assert.equal(calls.length,1);
        assert.equal(calls[0].videoId,'ABCDEFGHIJK');
        calls[0].events.onError({data:code});
        assert.equal(calls[1],'destroy');
        assert.ok(d.body.textContent.includes('tv_clip_'+key));
        d.querySelector('.je-clip-close').click();
        calls[0].events.onError({data:150});
        assert.equal(calls.length,2);
        assert.equal(d.activeElement,tile);
    });
}
test('navigation while YouTube loads invalidates the pending player',async t=>{
    const {d,w,calls,Player}=await open(t,{loading:true});
    assert.ok(d.querySelector('.je-clip-close'));
    d.dispatchEvent(new w.Event('viewshow'));
    w.YT={Player};await new Promise(resolve=>setTimeout(resolve,150));
    assert.equal(d.querySelector('.je-clip-close'),null);
    assert.deepEqual(calls,[]);
});
test('remote can pause and resume without entering the frame',async t=>{
    const {d,calls}=await open(t);
    calls[0].events.onStateChange({data:1});
    assert.match(d.body.textContent,/tv_clip_pause/);
    calls[0].events.onStateChange({data:2});
    assert.match(d.body.textContent,/tv_clip_play/);
});

test('end stays open, duplicate ready is inert, and explicit Play replays',async t=>{
    const {d,instances}=await open(t);
    const p=instances[0], e=p.opts.events;
    assert.equal(p.opts.playerVars.loop,0);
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
    const {d,instances,calls}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV','abcdefghijk'],selected:1});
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
    assert.equal(calls.filter(call=>call==='destroy').length,3);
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
    const {d,w,Player,instances}=await open(t,{loading:true,videos:['ABCDEFGHIJK','LMNOPQRSTUV','abcdefghijk']});
    d.querySelector('.je-clip-next').click(); d.querySelector('.je-clip-next').click();
    w.YT={Player}; await new Promise(resolve=>setTimeout(resolve,150));
    assert.equal(instances.length,1); assert.equal(instances[0].opts.videoId,'abcdefghijk');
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
    const {d,w,tile,Player,instances}=await open(t,{loading:true,videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    d.querySelector('.je-clip-close').click();
    assert.equal(d.activeElement,tile);
    w.YT={Player}; await new Promise(resolve=>setTimeout(resolve,150));
    assert.equal(instances.length,0);
});

test('active local playback is not interrupted',async t=>{
    const {d,w,calls,Player}=await open(t,{loading:true});
    const v=d.createElement('video');Object.defineProperty(v,'paused',{value:false});d.body.appendChild(v);
    w.YT={Player};await new Promise(resolve=>setTimeout(resolve,150));
    assert.match(d.body.textContent,/tv_clip_busy/);
    assert.deepEqual(calls,[]);
});

test('poll ENDED finishes once and cancels generation timers',async t=>{
    const {d,w,instances,calls}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const timers = new Map(); let id=0;
    w.setInterval = fn => { timers.set(++id,fn); return id; };
    w.clearInterval = handle => timers.delete(handle);
    const first=instances[0]; let state=1, position=5, duration=100;
    first.getPlayerState=()=>state; first.getCurrentTime=()=>position; first.getDuration=()=>duration;
    first.opts.events.onReady(); first.opts.events.onReady();
    assert.equal(timers.size,1);
    const sample=[...timers.values()][0];
    for (const value of [2,3,1]) { state=value; sample(); }
    position=99; sample(); position=1; sample(); duration=0; sample();
    assert.equal(instances.length,1);
    state=0; sample();
    assert.equal(instances.length,2);
    assert.equal(calls.filter(v=>v==='destroy').length,1);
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
    const {w,instances,calls}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const timers=new Map(); let id=0;
    w.setInterval=fn=>{timers.set(++id,fn); return id;}; w.clearInterval=x=>timers.delete(x);
    const p=instances[0]; let state=1, position=15.5, duration=17.6;
    p.getPlayerState=()=>state; p.getCurrentTime=()=>position; p.getDuration=()=>duration;
    p.opts.events.onReady(); p.opts.events.onStateChange({data:1});
    const sample=[...timers.values()][0]; sample(); position=16; sample(); position=16.5; sample(); position=17.2; sample();
    state=3; position=0; sample(); state=1; position=.2; sample();
    assert.equal(instances.length,2); sample(); p.opts.events.onStateChange({data:0});
    assert.equal(instances.length,2); assert.equal(calls.filter(v=>v==='destroy').length,1);
});

test('LG repeated positions and multiple buffering samples finish immediately on reset',async t=>{
    const {w,instances,calls}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
    const timers=new Map();let id=0;w.setInterval=fn=>{timers.set(++id,fn);return id;};w.clearInterval=x=>timers.delete(x);
    const p=instances[0];let state=1,position=15,duration=17.6;
    p.getPlayerState=()=>state;p.getCurrentTime=()=>position;p.getDuration=()=>duration;
    p.opts.events.onReady();p.opts.events.onStateChange({data:1});const sample=[...timers.values()][0];
    for (const [s,n] of [[1,15],[1,15],[1,15.5],[3,15.5],[3,15.5],[1,16],[1,16],[1,16.5],[3,16.5],[3,17],[1,17.2],[3,1.3]]) {state=s;position=n;sample();}
    assert.equal(instances.length,2);sample();p.opts.events.onStateChange({data:0});
    assert.equal(instances.length,2);assert.equal(calls.filter(v=>v==='destroy').length,1);
});

test('stale evidence and buffering alone do not infer completion',async t=>{
    for (const kind of ['stale','buffer-only']) {
        const {d,w,instances}=await open(t,{videos:['ABCDEFGHIJK','LMNOPQRSTUV']});
        const timers=new Map();let id=0;w.setInterval=fn=>{timers.set(++id,fn);return id;};w.clearInterval=x=>timers.delete(x);
        const p=instances[0];let state=kind==='stale'?1:3,position=15,duration=17.6;
        p.getPlayerState=()=>state;p.getCurrentTime=()=>position;p.getDuration=()=>duration;
        p.opts.events.onReady();const sample=[...timers.values()][0];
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
        p.getPlayerState=()=>state;p.getCurrentTime=()=>position;p.getDuration=()=>duration;
        p.opts.events.onReady();p.opts.events.onStateChange({data:1});const sample=[...timers.values()][0];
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
