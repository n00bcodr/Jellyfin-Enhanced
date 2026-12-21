import type {Item, Options, Direction, Gesture} from './types';
import {readItems} from './model';
import { catchupHost } from './host';
import { errorMessage, currentLease } from '../shared/wire';
/**
 * @file Catch Up card deck: cards, drag and keyboard gestures, the season picker and undo.
 * Mounted by catchup-page.js through JE.internals.catchUp.deck.mount().
 *
 * Right = watched, left = dismiss, up = watchlist (Likes), down = open details.
 */
(function () {
  'use strict';
  const { ctx: context, getApi } = catchupHost();
  if (!context) return;
  const ctx = context, JE = ctx.core;


  if (!JE?.pluginConfig?.CatchUpEnabled) return;
  const runtime = ctx.own.catchUp;
  if (!runtime) return;
  const S = runtime;
  const { state, tt, h, icon, ACTIONS, ACT_NAME } = S;

  const THRESHOLD = 110;   // drag distance in px that counts as a swipe
  const TAP_SLOP = 8;      // px of movement still counted as a tap
  const TAP_MS = 400;      // longest press that counts as a tap
  const REFILL_AT = 6;     // refill when this few cards are left
  const FLY: Record<Direction, [number, number]> = { right: [1, 0], left: [-1, 0], up: [0, -1] };
  const store = {
    get: (k: string) => { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch (_) { /* storage blocked */ } },
  };

  /** Elements of the mounted deck, null when the page isn't showing. */
  type Card = HTMLDivElement & {item: Item};
  type UI = {root: HTMLElement; stage: HTMLElement; empty: HTMLElement; picker: ReturnType<typeof buildPicker>; tabs: HTMLElement};
  let ui: UI | null = null;
  let observer: MutationObserver | undefined;
  let removeKeys: (() => void) | undefined;
  let busy = false;
  function dispose() {S.activity?.dispose();observer?.disconnect();observer=undefined;removeKeys?.(); removeKeys=undefined; S.reset(); ui?.root.replaceChildren(); ui=null; busy=false;}
  function viewLease() {const mounted=ui, route=window.location.hash, current=S.lease(); return () => route===window.location.hash && !!mounted && ui===mounted && mounted.root.isConnected && current();}

  const cards = new WeakMap<HTMLElement, Item>();
  const liveCards = (): Card[] => ui ? [...ui.stage.querySelectorAll<HTMLDivElement>('.je-catchup-card:not(.leaving)')].flatMap(el => {const item=cards.get(el); return item ? [Object.assign(el,{item})] : [];}) : [];
  const topCard = () => { const c = liveCards(); return c[c.length - 1]; };
  const toast = (msg: string) => { try { JE.toast(msg); } catch (_) { /* toast is cosmetic */ } };

  // Cards
  /** Builds the info line: year · runtime or season count · rating · genres. */
  function subline(item: Item) {
    let length = '';
    if (state.mode === 'Series') {
      if (item.ChildCount) length = tt('catchup_seasons', '{n} season(s)', { n: item.ChildCount });
    } else if (item.RunTimeTicks) {
      length = tt('catchup_minutes', '{n} min', { n: Math.round(item.RunTimeTicks / 6e8) });
    }
    return [item.ProductionYear, length, item.CommunityRating ? '★ ' + item.CommunityRating.toFixed(1) : '', (item.Genres || []).slice(0, 2).join(', ')]
      .filter(Boolean).join(' · ');
  }

  function cardEl(item: Item) {
    const el = Object.assign(h('div', 'je-catchup-card'), {item});
    cards.set(el,item);
    const img = document.createElement('img');
    img.draggable = false; img.alt = ''; img.src = S.imageUrl(S.imageOf(item), 700);
    const meta = h('div', 'je-catchup-meta');
    meta.append(h('h2', '', item.Name), h('p', '', subline(item)), h('div', 'ov', item.Overview || ''));
    el.append(img, meta,
      h('div', 'je-catchup-stamp r', tt('catchup_stamp_watched', 'WATCHED')), h('div', 'je-catchup-stamp l', tt('catchup_stamp_dismiss', 'DISMISS')),
      h('div', 'je-catchup-stamp u', tt('catchup_stamp_watchlist', 'WATCHLIST')), h('div', 'je-catchup-stamp d', tt('catchup_stamp_open', 'OPEN')));
    attachDrag(el);
    return el;
  }

  const preloaded = new Set<string>();
  /** Starts fetching the posters of the next few queued cards so they are cached when the card shows. */
  function preloadQueue() {
    state.queue.slice(0, 3).forEach((item) => {
      const url = S.imageUrl(S.imageOf(item), 700);
      if (!url || preloaded.has(url)) return;
      preloaded.add(url);
      new Image().src = url;
    });
  }

  function render() {
    if (!ui) return;
    liveCards().forEach((c) => { if (S.isHidden(c.item)) c.remove(); });
    state.queue = state.queue.filter((i) => !S.isHidden(i));
    const have = liveCards();
    while (have.length < 2 && state.queue.length) { const c = cardEl(state.queue.shift()!); ui.stage.prepend(c); have.unshift(c); }
    liveCards().forEach((c, i, all) => c.classList.toggle('back', i < all.length - 1));
    ui.empty.style.display = liveCards().length ? 'none' : 'flex';
    preloadQueue();

    if (state.queue.length < REFILL_AT) {const current=viewLease(); S.refill().then(n => {if(current() && ui){ui.empty.textContent=tt('catchup_empty','Nothing more to show here.');if(n && liveCards().length<2)render();}}).catch(e => {if(current() && ui)ui.empty.textContent=tt('catchup_failed','Failed: {error}',{error:errorMessage(e)});});}
  }

  // Actions
  const flash = (el: HTMLElement, k: string) => { const s = el.querySelector<HTMLElement>('.je-catchup-stamp.' + k)!; if (s) s.style.opacity = "1"; };
  function resetCard(el: HTMLElement) {
    el.style.transition = 'transform .25s'; el.style.transform = '';
    el.querySelectorAll<HTMLElement>('.je-catchup-stamp').forEach((x) => { x.style.opacity = "0"; });
  }

  /** Applies a swipe in direction `dir`. `opts` holds the chosen seasons for shows. */
  async function fire(dir: Gesture, opts?: Options | null): Promise<void> {
    const el=topCard(); const current=viewLease(); const identity=currentLease(JE.session,getApi);
    if(!el || busy || !current() || (state.pickerOpen && !opts))return;
    if(dir==='right' && state.mode==='Series' && !opts)return pickSeasons(el);
    if(dir==='down'){S.logSwipe(el.item,dir,null,true);S.navigateToItem(el.item.Id);resetCard(el);return;}
    busy=true;
    const item=el.item, act=ACTIONS[dir];
    // Keep the card pending until the server acknowledges the mutation. A failed or
    // partially accepted multi-season request is reconciled by reloading server state.
    try {
      const prior=await act.run(item,opts);
      if(!current()){if(identity() && ui?.root.isConnected)await start();return;}
      S.logSwipe(item,dir,opts,true);
      state.undoStack.push({item,dir,opts,prior});
      const [x,y]=FLY[dir]; flash(el,dir.charAt(0));
      el.style.transition='transform .3s ease-in, opacity .3s';
      el.style.transform=`translate(${x*innerWidth}px, ${y*innerHeight}px) rotate(${x*25}deg)`;
      el.style.opacity='0'; el.classList.add('leaving');el.classList.remove('back');
      setTimeout(()=>el.remove(),300);render();
    } catch(e) {
      if(!current()){if(identity() && ui?.root.isConnected)await start();return;}
      S.logSwipe(item,dir,opts,false);toast(tt('catchup_failed','Failed: {error}',{error:errorMessage(e)}));
      await start();
    } finally {if(current())busy=false;}
  }

  async function undo() {
    const current=viewLease(); const identity=currentLease(JE.session,getApi); if(busy || !current())return;
    const stack=state.undoStack, last=stack[stack.length-1]; if(!last)return;
    busy=true;
    try {
      await ACTIONS[last.dir].undo(last.item,last.opts,last.prior);
      // Undone on the server: spent, even when the tab was switched meanwhile (its history is kept per tab).
      const spent=stack.lastIndexOf(last); if(spent>=0)stack.splice(spent,1);
      if(!current()){if(identity() && ui?.root.isConnected)await start();return;}
      S.logEvent({type:'swipe',action:'undo',undoOf:ACT_NAME[last.dir],itemId:last.item.Id,ok:true});
      // A refill after a tab switch may have fetched this title again: keep one copy, first in line.
      state.queue=state.queue.filter(q=>q.Id!==last.item.Id);
      liveCards().filter(c=>c.item.Id===last.item.Id).forEach(c=>c.remove());
      state.seen.add(last.item.Id);
      const live=liveCards();state.queue.unshift(last.item,...live.slice().reverse().map(c=>c.item));live.forEach(c=>c.remove());render();
    } catch(e) {
      if(!current()){if(identity() && ui?.root.isConnected)await start();return;}
      S.logEvent({type:'swipe',action:'undo',undoOf:ACT_NAME[last.dir],itemId:last.item.Id,ok:false});
      toast(tt('catchup_failed','Failed: {error}',{error:errorMessage(e)})); await start();
    } finally {if(current())busy=false;}
  }

  // Season picker (shows)
  /** Selecting a season selects every earlier one; selecting a selected season again unticks only that one. */
  async function pickSeasons(el: Card): Promise<void> {
    const item = el.item;
    const current=viewLease();
    state.pickerOpen = true; resetCard(el);
    let seasons: (Item & {IndexNumber: number})[] = [];
    try {
      const r = await S.jf(`/Shows/${item.Id}/Seasons?userId=${S.userId()}&Fields=ChildCount`);
      if(!current())return;
      seasons = readItems(r).flatMap(x => x.IndexNumber !== undefined && x.IndexNumber > 0 ? [{...x,IndexNumber:x.IndexNumber}] : []).sort((a,b)=>a.IndexNumber-b.IndexNumber);
    } catch (e) { if(!current())return; state.pickerOpen = false; return toast(tt('catchup_failed', 'Failed: {error}', { error: errorMessage(e) })); }
    if (seasons.length < 2) { state.pickerOpen = false; return fire('right', { seasons: null, numbers: ['all'] }); } // single season: no question needed

    if(!current() || !ui)return;
    const p = ui.picker;
    p.title.textContent = item.Name;
    p.grid.replaceChildren();
    const sel = new Set<number>(), btns: HTMLButtonElement[] = [];
    const paint = () => {
      btns.forEach((b, k) => b.classList.toggle('on', sel.has(k)));
      const n = sel.size;
      p.ok.disabled = !n;
      p.ok.textContent = !n ? tt('catchup_picker_select', 'Select seasons')
        : tt('catchup_picker_mark', 'Mark {n} season(s) watched', { n });
    };
    seasons.forEach((s, k) => {
      const total = s.ChildCount || 0, left = s.UserData?.UnplayedItemCount ?? total, seen = Math.max(0, total - left);
      const b = h('button', seen && seen >= total ? 'done' : '', String(s.IndexNumber));
      if (total) b.append(h('small', '', `${seen}/${total}`));
      b.onclick = () => { if (sel.has(k)) sel.delete(k); else for (let j = 0; j <= k; j++) sel.add(j); paint(); };
      btns.push(b); p.grid.append(b);
    });
    const close = () => { p.root.style.display = 'none'; state.pickerOpen = false; };
    p.ok.onclick = () => {
      const picked = [...sel].sort((a, b) => a - b), all = picked.length === seasons.length;
      close();
      fire('right', { seasons: all ? null : picked.map((k) => seasons[k]!.Id), numbers: all ? ['all'] : picked.map((k) => String(seasons[k]!.IndexNumber)) });
    };
    p.cancel.onclick = close;
    paint();
    p.root.style.display = 'flex';
  }

  // Drag gestures
  function attachDrag(el: Card) {
    let sx = 0, sy = 0, downAt = 0, dragging = false;
    const stamp = (k: string) => el.querySelector<HTMLElement>('.je-catchup-stamp.' + k)!;
    el.addEventListener('pointerdown', (e) => {
      if (el.classList.contains('back') || e.button > 0) return;
      dragging = true; sx = e.clientX; sy = e.clientY; downAt = performance.now(); el.setPointerCapture(e.pointerId); el.style.transition = 'none';
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - sx, dy = e.clientY - sy, horiz = Math.abs(dx) > Math.abs(dy);
      const o = (k: number) => Math.min(1, Math.max(0, k / THRESHOLD));
      el.style.transform = `translate(${dx}px,${dy}px) rotate(${dx / 20}deg)`;
      stamp('r').style.opacity = String(horiz && dx > 0 ? o(dx) : 0);
      stamp('l').style.opacity = String(horiz && dx < 0 ? o(-dx) : 0);
      stamp('u').style.opacity = String(!horiz && dy < 0 ? o(-dy) : 0);
      stamp('d').style.opacity = String(!horiz && dy > 0 ? o(dy) : 0);
    });
    const end = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      const dx = e.clientX - sx, dy = e.clientY - sy, horiz = Math.abs(dx) > Math.abs(dy);
      const committed = Math.max(Math.abs(dx), Math.abs(dy)) > THRESHOLD;
      el.style.transition = 'transform .25s';
      // A short press with no real movement is a tap: open the title, like the down swipe (upstream c930a60b).
      if (Math.max(Math.abs(dx), Math.abs(dy)) < TAP_SLOP && performance.now() - downAt < TAP_MS && !state.pickerOpen) {
        resetCard(el);
        void fire('down');
        return;
      }
      if (committed) fire(horiz ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
      // Down opens the title and right on a show opens the picker. The card stays in both cases, so snap it back.
      if (!committed || (!horiz && dy > 0) || (horiz && dx > 0 && state.mode === 'Series')) resetCard(el);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', () => {dragging=false;resetCard(el);});
  }

  // Dialogs
  function buildPicker() {
    const root = h('div', 'je-catchup-modal'), box = h('div', 'box');
    const title = h('h3'), grid = h('div', 'je-catchup-grid');
    const ok = h('button', 'primary'), cancel = h('button', 'ghost', tt('catchup_picker_cancel', 'Cancel'));
    box.append(title, h('p', '', tt('catchup_picker_help', 'Select the seasons you have watched. Selecting a later season selects all the earlier ones too; select a selected season again to untick just that one.')), grid, ok, cancel);
    root.append(box);
    return { root, title, grid, ok, cancel };
  }

  // Mount
  /**
   * Builds the deck UI inside `main` (header with tabs, stage, buttons, hint).
   * @param {HTMLElement} root the .je-catchup root (modals attach here)
   * @param {HTMLElement} main the column that holds the deck
   * @returns {{ start: Function, headActions: HTMLElement }}
   */
  function mount(root: HTMLElement, main: HTMLElement) {
    dispose();
    const head = h('div', 'je-catchup-head');
    const headActions = h('div', 'je-catchup-headbtns');
    head.append(h('div', 'je-catchup-title', tt('catchup_title', 'Catch Up')), headActions);

    const tabs = h('div', 'je-catchup-tabs');
    ([['Movie', tt('catchup_tab_movies', 'Movies')], ['Series', tt('catchup_tab_shows', 'Shows')]] as const).forEach(([mode, label]) => {
      const b = h('button', '', label); b.dataset.mode = mode;
      b.onclick = () => { if (state.mode === mode) return; state.mode = mode; store.set('je-catchup-mode', mode); start(); };
      tabs.append(b);
    });

    const stage = h('div', 'je-catchup-stage'), empty = h('div', 'je-catchup-empty', tt('catchup_empty', 'Nothing more to show here.'));
    stage.append(empty);

    const buttons = h('div', 'je-catchup-buttons');
    const cap = (k: string, f: string) => { const w = tt(k, f); return w.charAt(0) + w.slice(1).toLowerCase(); };
    const controls: [string,string,string,() => unknown][] = [['z', 'undo', tt('catchup_btn_rewind', 'Rewind (Backspace)'), undo], ['l', 'x', `${cap('catchup_stamp_dismiss', 'DISMISS')} (←)`, () => fire('left')],
      ['d', 'info', `${cap('catchup_stamp_open', 'OPEN')} (↓)`, () => fire('down')], ['u', 'bookmark', `${cap('catchup_stamp_watchlist', 'WATCHLIST')} (↑)`, () => fire('up')],
      ['r', 'check', `${cap('catchup_stamp_watched', 'WATCHED')} (→)`, () => fire('right')]];
    controls.forEach(([cls, ic, title, fn]) => {
      const b = h('button', cls); b.title = title; b.setAttribute('aria-label', title); b.append(icon(ic)); b.onclick = fn; buttons.append(b);
    });
    // Phones and tablets have no arrow keys or Backspace: describe the gestures instead (upstream c930a60b).
    const touchOnly = !!window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
    const hint = h('div', 'je-catchup-hint', touchOnly
      ? tt('catchup_hint_touch', 'Swipe right = watched · left = dismiss · up = watchlist · down or tap = open')
      : tt('catchup_hint', '→ watched · ← dismiss · ↑ watchlist · ↓ open · Backspace = rewind'));

    const picker = buildPicker();
    main.append(head, tabs, stage, buttons, hint);
    root.append(picker.root);

    ui = { root, stage, empty, picker, tabs };

    // Keyboard shortcuts work only while the deck is on screen and no dialog is open.
    const onKey = (e: KeyboardEvent) => {
      if (!document.contains(root)) { document.removeEventListener('keydown', onKey); if (ui && ui.root === root) ui = null; return; }
      const activityModal = root.querySelector('.je-catchup-activity.open') && !root.classList.contains('docked');
      if ((e.target instanceof Element && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) || state.pickerOpen || activityModal) return;
      const directions: Record<string, Gesture> = { ArrowRight: 'right', ArrowLeft: 'left', ArrowUp: 'up', ArrowDown: 'down' };
      const dir=directions[e.key];
      if (dir) { e.preventDefault(); fire(dir); } else if (e.key === 'Backspace' || e.key === 'z') undo();
    };
    document.addEventListener('keydown', onKey);
    observer=new MutationObserver(()=>{if(ui?.root===root && !root.isConnected)dispose();});
    observer.observe(document.body,{childList:true,subtree:true});
    const route=window.location.hash;
    const onRoute=()=>{if(window.location.hash!==route && ui?.root===root)dispose();};
    window.addEventListener('hashchange',onRoute);
    removeKeys=()=>{document.removeEventListener('keydown',onKey);window.removeEventListener('hashchange',onRoute);};

    const saved = store.get('je-catchup-mode');
    state.mode = saved === 'Series' ? 'Series' : 'Movie';
    return { start, headActions };
  }

  /** (Re)loads the deck for the current mode. */
  async function start() {
    if (!ui) return;
    ui.tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
    S.reset(); busy=false; preloaded.clear();
    ui.picker.root.style.display="none";
    const current=viewLease();
    S.loadDismissed();
    state.queue = []; state.seen = new Set();
    // Rewind history is kept per tab, so switching Movies/Shows and back does not lose it (upstream c930a60b), but
    // never across users: a rewind would undo the previous user's swipe on this account.
    let uid = ''; try { uid = S.userId() || ''; } catch (_) { /* no API yet: no history to keep */ }
    if (state.undoUser !== uid) { state.undoStacks = {}; state.undoUser = uid; }
    state.undoStack = state.undoStacks[state.mode] || (state.undoStacks[state.mode] = []);
    ui.stage.querySelectorAll('.je-catchup-card').forEach((c) => c.remove());
    try { await S.refill(); } catch(e) {if(current() && ui){ui.empty.textContent=tt('catchup_failed','Failed: {error}',{error:errorMessage(e)});ui.empty.style.display='flex';} return;}
    if(current() && ui){ui.empty.textContent=tt('catchup_empty','Nothing more to show here.');render();}
  }

  S.deck = { mount, start, dispose };
})();
