import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createHarness, deferred } from '../helpers/harness.mjs';

async function open(t, policy = async () => ({Id:'u',Policy:{EnableMediaPlayback:true}})) {
    const state = {currentModal:null};
    const internal = { state, fetchMediaDetails: async id => ({id}), fetchRatings:async()=>null,
        buildModalContent:()=>'<div class="modal-overlay"><button class="modal-close"></button><button class="trailer-item" data-video="ABCDEFGHIJK"></button></div>',
        renderActions:()=>{}, showError:assert.fail };
    const h=createHarness({JE:{internals:{moreInfoModal:internal},t:key=>key}});
    t.after(()=>h.close());
    h.load('core/ui-kit.js');
    const {window:w,document:d}=h;
    d.documentElement.classList.add('layout-tv');
    w.ApiClient={getCurrentUserId:()=> 'u', getUrl:x=>x, ajax:policy};
    const calls=[];
    w.YT={Player:class {constructor(el,opts){calls.push(opts);this.destroy=()=>calls.push('destroy');}}};
    w.NativeShell={openUrl:assert.fail};
    h.load('jellyseerr/moreinfo/more-info-modal-init.js');
    await h.JE.jellyseerrMoreInfo.open(1,'movie');
    const tile=d.querySelector('.trailer-item');
    tile.focus();tile.click();tile.click();await tick();
    return {d,w,tile,calls};
}

for (const [label,policy] of Object.entries({denied:async()=>({Id:'u',Policy:{EnableMediaPlayback:false}}),
    unknown:async()=>({}),changed:async()=>({Id:'v',Policy:{EnableMediaPlayback:true}}),offline:async()=>{throw Error()}})) {
    test('TV trailer fails closed: '+label,async t=>{
        const {d,calls}=await open(t,policy);
        assert.deepEqual(calls,[]);
        assert.match(d.body.textContent,/tv_clip_policy/);
    });
}
for (const [code,key] of [[101,'denied'],[150,'denied'],[153,'identity'],[100,'unavailable']]) {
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
test('navigation while checking permission invalidates the pending player',async t=>{
    const late=deferred();const {d,w,calls}=await open(t,()=>late.promise);
    assert.ok(d.querySelector('.je-clip-close'));
    d.dispatchEvent(new w.Event('viewshow'));
    late.resolve({Id:'u',Policy:{EnableMediaPlayback:true}});await tick();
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

test('active local playback is not interrupted',async t=>{
    const late=deferred();const {d,calls}=await open(t,()=>late.promise);
    const v=d.createElement('video');Object.defineProperty(v,'paused',{value:false});d.body.appendChild(v);
    late.resolve({Id:'u',Policy:{EnableMediaPlayback:true}});await tick();
    assert.match(d.body.textContent,/tv_clip_busy/);
    assert.deepEqual(calls,[]);
});
