import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createHarness } from '../helpers/harness.mjs';

async function open(t, {loading = false} = {}) {
    const state = {currentModal:null};
    const internal = { state, fetchMediaDetails: async id => ({id}), fetchRatings:async()=>null,
        buildModalContent:()=>'<div class="modal-overlay"><button class="modal-close"></button><button class="trailer-item" data-video="ABCDEFGHIJK"></button></div>',
        renderActions:()=>{}, showError:assert.fail };
    const h=createHarness({JE:{internals:{moreInfoModal:internal},t:key=>key}});
    t.after(()=>h.close());
    h.load('core/ui-kit.js');
    const {window:w,document:d}=h;
    d.documentElement.classList.add('layout-tv');
    const requests=[];
    w.ApiClient={getCurrentUserId:()=> 'u', getUrl:x=>x, ajax:async request=>{requests.push(request);return {Id:'u',Policy:{EnableMediaPlayback:false}};}};
    const calls=[];
    const Player=class {constructor(el,opts){calls.push(opts);this.destroy=()=>calls.push('destroy');}};
    if (!loading) w.YT={Player};
    w.NativeShell={openUrl:assert.fail};
    h.load('jellyseerr/moreinfo/more-info-modal-init.js');
    await h.JE.jellyseerrMoreInfo.open(1,'movie');
    const tile=d.querySelector('.trailer-item');
    tile.focus();tile.click();tile.click();await tick();
    return {d,w,tile,calls,requests,Player};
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

test('active local playback is not interrupted',async t=>{
    const {d,w,calls,Player}=await open(t,{loading:true});
    const v=d.createElement('video');Object.defineProperty(v,'paused',{value:false});d.body.appendChild(v);
    w.YT={Player};await new Promise(resolve=>setTimeout(resolve,150));
    assert.match(d.body.textContent,/tv_clip_busy/);
    assert.deepEqual(calls,[]);
});
