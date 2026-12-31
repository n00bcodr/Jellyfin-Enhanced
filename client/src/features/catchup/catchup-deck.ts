import { isHomeAddress } from '../shared/tab-container';
import type {Item, Options, Direction, Gesture, Mode, Swipe} from './types';
import { catchupHost } from './host';
import type { WindowStep } from '../../core/ui/window-step';
import { createSeasons, unwatchedIn, type Seasons } from './catchup-seasons';
import { errorMessage } from '../shared/wire';
import { pageTitle } from '../shared/page-chrome';
import { answerFirst } from '../../core/answer-first';
import { escapeHtml } from '../../core/ui/escape-html';
import { isTvBackKey } from '../../core/ui/tv-back';
/**
 * @file Catch Up card deck: cards, drag and keyboard gestures, the season picker and undo.
 * Mounted by catchup-page.js through JE.internals.catchUp.deck.mount().
 *
 * Right = watched, left = dismiss, up = watchlist (Likes), down = open details.
 */
(function () {
  'use strict';
  const { ctx: context } = catchupHost();
  if (!context) return;
  const ctx = context, JE = ctx.core;


  if (!JE?.pluginConfig?.CatchUpEnabled) return;
  const runtime = ctx.own.catchUp;
  if (!runtime) return;
  const S = runtime;
  const { state, tt, h, icon, ACT_NAME, newest, rewinding } = S;
  const seasonsOf = createSeasons(S);

  const onTv = () => document.documentElement.classList.contains('layout-tv');

  const THRESHOLD = 110;   // drag distance in px that counts as a swipe
  const TAP_SLOP = 8;      // px of movement still counted as a tap
  const TAP_MS = 400;      // longest press that counts as a tap
  const REFILL_AT = 6;     // refill when this few cards are left
  const TOLD_MS = 6000;    // how long an outcome is told that comes when the person has gone on, as in core/answer-first.ts
  const DOUBLE_MS = 300;   // a second click this soon is a double click, not one for the next title, which nobody has seen yet
  const FLY: Record<Direction, [number, number]> = { right: [1, 0], left: [-1, 0], up: [0, -1] };
  // What opens over the deck: the Enhanced panel and Jellyfin's own dialogs and menus.
  const OVER = '#jellyfin-enhanced-panel, .dialogContainer .dialog:not(.hide), .dialog.opened, .actionSheet:not(.hide)';
  const store = {
    get: (k: string) => { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch (_) { /* storage blocked */ } },
  };

  /** The tab that was open last. */
  const lastMode = (): Mode => store.get('je-catchup-mode') === 'Series' ? 'Series' : 'Movie';

  /** Elements of the mounted deck, null when the page isn't showing. */
  type Card = HTMLDivElement & {item: Item};
  type UI = {root: HTMLElement; stage: HTMLElement; empty: HTMLElement; picker: ReturnType<typeof buildPicker>; tabs: HTMLElement};
  let ui: UI | null = null;
  let observer: MutationObserver | undefined;
  let removeKeys: (() => void) | undefined;
  /** Takes the deck off the page. What was left of the pile is there again when it is opened within a few minutes. */
  function dispose() {S.activity?.dispose();leaveStep?.(true);observer?.disconnect();observer=undefined;removeKeys?.(); removeKeys=undefined; putAside(); clearTimeout(resting); seasonsOf.forget(); S.reset(); ui?.root.replaceChildren(); ui=null;}
  /** Where the deck is shown: a Home tab keeps its page while Jellyfin writes the tab into the address (watchTabPage says when it is left). */
  const address = () => isHomeAddress(window.location.hash) ? 'home' : window.location.hash;
  /** Whether this deck is still the one on the page. Its address is read last: a page that is closed has none any more. */
  function viewLease() {const mounted=ui, route=address(), current=S.lease(); return () => !!mounted && ui===mounted && mounted.root.isConnected && route===address() && current();}

  const cards = new WeakMap<HTMLElement, Item>();
  const liveCards = (): Card[] => ui ? [...ui.stage.querySelectorAll<HTMLDivElement>('.je-catchup-card:not(.leaving)')].flatMap(el => {const item=cards.get(el); return item ? [Object.assign(el,{item})] : [];}) : [];
  const topCard = () => { const c = liveCards(); return c[c.length - 1]; };
  const putAside = () => { if (ui) S.keep(liveCards().map(c => c.item).reverse()); };
  /** Tells of something that failed, or may have. */
  const tellFailed = (msg: string, ms?: number) => { try { JE.toast(msg, ms, { failed: true }); } catch (_) { /* toast is cosmetic */ } };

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

  /** Its seasons, unless there is nothing to ask about them. */
  const askAhead = (item: Item) => { if (state.mode === 'Series' && item.ChildCount !== 1 && !rewinding.has(item.Id)) seasonsOf.of(item).answer.catch(() => { /* asked again when they are needed */ }); };
  let resting = 0;

  function render() {
    if (!ui) return;
    liveCards().forEach((c) => { if (S.isHidden(c.item)) c.remove(); });
    state.queue = state.queue.filter((i) => !S.isHidden(i));
    const have = liveCards();
    while (have.length < 2 && state.queue.length) { const c = cardEl(state.queue.shift()!); ui.stage.prepend(c); have.unshift(c); }
    liveCards().forEach((c, i, all) => c.classList.toggle('back', i < all.length - 1));
    ui.empty.style.display = liveCards().length ? 'none' : 'flex';
    if (state.pickerOpen && topCard()?.item.Id !== askedFor) closePicker();
    preloadQueue();
    // A show that stays on top for a moment is one somebody looks at.
    clearTimeout(resting);
    const top = topCard();
    if (top) resting = window.setTimeout(() => { if (topCard() === top) askAhead(top.item); }, 300);

    if (state.queue.length < REFILL_AT) {if(!liveCards().length)ui.empty.textContent='';const current=viewLease(); S.refill().then(n => {if(current() && ui){ui.empty.textContent=tt('catchup_empty','Nothing more to show here.');if(n && liveCards().length<2)render();}}).catch(e => {if(current() && ui)ui.empty.textContent=tt('catchup_failed','Failed: {error}',{error:errorMessage(e)});});}
  }

  // Actions
  const flash = (el: HTMLElement, k: string) => { const s = el.querySelector<HTMLElement>('.je-catchup-stamp.' + k)!; if (s) s.style.opacity = "1"; };
  function resetCard(el: HTMLElement) {
    el.style.transition = 'transform .25s'; el.style.transform = '';
    el.querySelectorAll<HTMLElement>('.je-catchup-stamp').forEach((x) => { x.style.opacity = "0"; });
  }

  const modeOf = (item: Item): Mode => item.Type==='Series'?'Series':'Movie';
  const keyOf = (item: Item) => `catchup:${item.SeriesId || item.Id}`;
  const say = (key: string, fallback: string, item: Item) => tt(key, fallback, { title: item.Name });

  function flyAway(el: HTMLElement, dir: Direction) {
    const [x,y]=FLY[dir]; flash(el,dir.charAt(0));
    el.style.transition='transform .3s ease-in, opacity .3s';
    el.style.transform=`translate(${x*innerWidth}px, ${y*innerHeight}px) rotate(${x*25}deg)`;
    el.style.opacity='0'; el.classList.add('leaving');el.classList.remove('back');
    setTimeout(()=>el.remove(),300);
  }
  /** The card of a title leaves, wherever in the pile it is. */
  function takeOut(item: Item, dir: Direction) {
    if(!ui || state.mode!==modeOf(item)){S.shelve(modeOf(item),item,false);return;}
    state.queue=state.queue.filter(q=>q.Id!==item.Id);
    liveCards().filter(c=>c.item.Id===item.Id).forEach(c=>flyAway(c,dir));
    render();
  }
  /** Puts a title back into its pile: on top, or right behind the card that may be under a finger. */
  function putBack(item: Item, onTop: boolean) {
    if(!ui || state.mode!==modeOf(item)){S.shelve(modeOf(item),item,true);return;}
    // It can have come again with a refill: one copy.
    state.queue=state.queue.filter(q=>q.Id!==item.Id);
    liveCards().filter(c=>c.item.Id===item.Id).forEach(c=>c.remove());
    state.seen.add(item.Id);
    const live=liveCards();
    if(onTop)ui.stage.append(cardEl(item));
    // The stage holds two: the top one and the one that shows behind it.
    if(live.length>1){const behind=live[0]!;behind.remove();state.queue.unshift(behind.item);}
    if(!onTop)state.queue.unshift(item);
    render();
  }

  /** Applies a swipe in direction `dir`: the card goes at once, the server hears of it behind that. `opts` holds the chosen seasons for shows. */
  function fire(dir: Gesture, opts?: Options | null): void {
    const el=topCard();
    if(!el || !ui?.root.isConnected || (state.pickerOpen && !opts))return;
    if(dir==='right' && state.mode==='Series' && !opts){pickSeasons(el);return;}
    if(dir==='down'){S.logSwipe(el.item,dir,null,true);S.navigateToItem(el.item.Id);resetCard(el);return;}
    const item=el.item, stack=state.undoStack, swipe: Swipe={item,dir,opts,cancelled:false};
    const show=()=>{newest.set(item.Id,swipe);stack.push(swipe);seasonsOf.forget(item);flyAway(el,dir);render();};
    if(dir==='left'){S.dismiss(item);S.logSwipe(item,dir,opts,true);show();return;}
    answerFirst(JE).press({
      key:keyOf(item),
      show(){
        S.onTheWay.add(swipe);show();
        return ()=>{
          S.onTheWay.delete(swipe);
          const at=stack.lastIndexOf(swipe); if(at>=0)stack.splice(at,1);
          if(newest.get(item.Id)===swipe && !swipe.cancelled)putBack(item,false);
        };
      },
      send:()=>S.send(swipe),
      done(known){
        S.onTheWay.delete(swipe);
        if(!swipe.cancelled || swipe.prior)S.logSwipe(item,dir,opts,known);
        if(known || swipe.cancelled)return;
        // The person has swiped on since, and Rewind takes the last one: that is the one this speaks of now.
        const at=newest.get(item.Id)===swipe ? stack.lastIndexOf(swipe) : -1; if(at>=0)stack.push(...stack.splice(at,1));
        tellFailed(escapeHtml(at>=0 && stack===state.undoStack
          ?say('catchup_not_known_rewind','Your swipe of {title} may not have been saved, or only in part. Rewind takes it back.',item)
          :say('catchup_not_known','Your swipe of {title} may not have been saved, or only in part.',item)),TOLD_MS);
      },
      failed(){
        S.logSwipe(item,dir,opts,false);
        // Taken back meanwhile: what the person wanted is what is there.
        if(swipe.cancelled)return null;
        return dir==='right'?say('catchup_not_watched','{title} was not marked as watched. It is back in the pile.',item):say('catchup_not_on_watchlist','{title} was not put on the watchlist. It is back in the pile.',item);
      }
    });
  }

  /** Rewind: the last title is back on top at once. A swipe that was not sent yet is not sent any more. */
  function undo() {
    if(!ui?.root.isConnected || state.pickerOpen)return;
    const stack=state.undoStack, last=stack.pop(); if(!last)return;
    const {item,dir}=last, log=(ok: boolean)=>S.logEvent({type:'swipe',action:'undo',undoOf:ACT_NAME[dir],itemId:item.Id,ok});
    if(dir==='left'){S.dismiss(item,true);putBack(item,true);log(true);return;}
    let ended=()=>{}; const running=new Promise<void>(resolve=>{ended=resolve;});
    const over=()=>{if(rewinding.get(item.Id)===running)rewinding.delete(item.Id);seasonsOf.forget(item);ended();};
    answerFirst(JE).press({
      key:keyOf(item),
      show(){
        last.cancelled=true;S.withdraw(last);rewinding.set(item.Id,running);seasonsOf.forget(item);putBack(item,true);
        return ()=>{
          last.cancelled=false;
          const now=newest.get(item.Id);
          if(now===last){stack.push(last);takeOut(item,dir);return;}
          // Swiped again meanwhile: that is what is on screen. This one is taken back after it, else nobody could any more.
          const at=now ? stack.lastIndexOf(now) : -1; stack.splice(at<0 ? stack.length : at,0,last);
        };
      },
      send:()=>S.rewind(last),
      done(stays){
        over();if(last.prior)log(true);
        if(stays)tellFailed(escapeHtml(say('catchup_rewind_stays','{title}: what may have been watched since the swipe stays marked as watched.',item)),TOLD_MS);
      },
      failed(){over();log(false);return say('catchup_rewind_failed','Rewind did not finish for {title}. Press it again to go on.',item);}
    });
  }

  // Season picker (shows)
  /** Counts the times the picker was opened: an answer for an earlier time is not for this one. */
  let asking = 0;
  /** The show it asks about, and what had the focus before: a remote starts from there again. */
  let askedFor = '', cameFrom: HTMLElement | null = null;
  /** What waits until the question is answered or closed. */
  let whenClosed: (() => void) | undefined, leaveStep: ReturnType<WindowStep> | undefined;
  function closePicker(): void {
    asking++; state.pickerOpen = false;
    leaveStep?.();
    const waited = whenClosed; whenClosed = undefined;
    if (waited) void Promise.resolve().then(waited);
    if (!ui) return;
    const focused = ui.picker.root.contains(document.activeElement);
    ui.picker.root.style.display = 'none';
    if (focused) cameFrom?.focus();
  }
  const ALL: Options = { seasons: null, numbers: ['all'] };
  /** Asks which seasons were watched. The question is there at once, its seasons as soon as they are known. */
  function pickSeasons(el: Card): void {
    if (!ui) return;
    const item = el.item, current = viewLease(), p = ui.picker, turn = ++asking;
    if (item.ChildCount === 1) return fire('right', ALL);
    state.pickerOpen = true; askedFor = item.Id; resetCard(el);
    const at = document.activeElement;
    cameFrom = at instanceof HTMLElement && ui.root.contains(at) ? at : null;
    leaveStep = JE.core.ui?.windowStep?.(p.root, closePicker);
    // The counts of a show that is being rewound are right when that has ended.
    const rewound = rewinding.get(item.Id), known = rewound ? { answer: rewound.then(() => seasonsOf.of(item).answer) } : seasonsOf.of(item);
    if ('now' in known && known.now) return offer(item, known.now);
    p.title.textContent = item.Name; p.grid.replaceChildren();
    p.ok.disabled = true; p.ok.textContent = tt('catchup_picker_select', 'Select seasons');
    p.cancel.onclick = closePicker;
    p.root.style.display = 'flex';
    if (onTv()) p.cancel.focus();
    known.answer.then(list => { if (current() && turn === asking) offer(item, list); }, (e: unknown) => {
      if (!current() || turn !== asking) return;
      closePicker(); tellFailed(tt('catchup_failed', 'Failed: {error}', { error: escapeHtml(errorMessage(e)) }));
    });
  }
  /** Selecting a season selects every earlier one; selecting a selected season again unticks only that one. */
  function offer(item: Item, { numbered: seasons, specials }: Seasons): void {
    if (!ui) return;
    if (seasons.length < 2) { closePicker(); return fire('right', ALL); } // single season: no question needed
    const p = ui.picker;
    p.title.textContent = item.Name;
    p.grid.replaceChildren();
    const sel = new Set<number>(), btns: HTMLButtonElement[] = [];
    const paint = () => {
      btns.forEach((b, k) => b.classList.toggle('on', sel.has(k)));
      const n = sel.size;
      p.ok.disabled = !n;
      p.ok.textContent = !n ? tt('catchup_picker_select', 'Select seasons')
        : specials && n === seasons.length ? tt('catchup_picker_mark_specials', 'Mark {n} season(s) and the specials watched', { n })
          : tt('catchup_picker_mark', 'Mark {n} season(s) watched', { n });
    };
    seasons.forEach((s, k) => {
      const total = s.ChildCount || 0, seen = Math.max(0, total - unwatchedIn(s));
      const b = h('button', seen && seen >= total ? 'done' : '', String(s.IndexNumber));
      if (total) b.append(h('small', '', `${seen}/${total}`));
      b.onclick = () => { if (sel.has(k)) sel.delete(k); else for (let j = 0; j <= k; j++) sel.add(j); paint(); };
      btns.push(b); p.grid.append(b);
    });
    p.ok.onclick = () => {
      const picked = [...sel].sort((a, b) => a - b), all = picked.length === seasons.length;
      closePicker();
      fire('right', { seasons: all ? null : picked.map((k) => seasons[k]!.Id), numbers: all ? ['all'] : picked.map((k) => String(seasons[k]!.IndexNumber)) });
    };
    p.cancel.onclick = closePicker;
    paint();
    p.root.style.display = 'flex'; p.box.scrollTop = 0;
    if (onTv()) btns[0]?.focus();
  }

  // Drag gestures
  function attachDrag(el: Card) {
    let sx = 0, sy = 0, downAt = 0, dragging = false;
    const stamp = (k: string) => el.querySelector<HTMLElement>('.je-catchup-stamp.' + k)!;
    el.addEventListener('pointerdown', (e) => {
      if (el.classList.contains('back') || e.button > 0) return;
      dragging = true; sx = e.clientX; sy = e.clientY; downAt = performance.now(); el.setPointerCapture(e.pointerId); el.style.transition = 'none'; askAhead(el.item);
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
      if (!committed || (!horiz && dy > 0) || (horiz && dx > 0 && state.pickerOpen)) resetCard(el);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', () => {dragging=false;resetCard(el);});
  }

  // Dialogs
  function buildPicker() {
    // The arrows of a remote stay in it (focusManager of jellyfin-web).
    const root = h('div', 'je-catchup-modal focuscontainer'), box = h('div', 'box');
    const title = h('h3'), grid = h('div', 'je-catchup-grid');
    const ok = h('button', 'primary'), cancel = h('button', 'ghost', tt('catchup_picker_cancel', 'Cancel'));
    box.append(title, h('p', '', tt('catchup_picker_help', 'Select the seasons you have watched. Selecting a later season selects all the earlier ones too; select a selected season again to untick just that one.')), grid, ok, cancel);
    root.append(box);
    return { root, box, title, grid, ok, cancel };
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
    head.append(pageTitle({ title: tt('catchup_title', 'Catch Up'), icon: 'style' }), headActions);

    const tabs = h('div', 'je-catchup-tabs');
    ([['Movie', tt('catchup_tab_movies', 'Movies')], ['Series', tt('catchup_tab_shows', 'Shows')]] as const).forEach(([mode, label]) => {
      const b = h('button', '', label); b.dataset.mode = mode;
      b.onclick = () => { if (state.mode === mode) return; putAside(); state.mode = mode; store.set('je-catchup-mode', mode); void start(); };
      for (const type of ['pointerenter', 'pointerdown', 'focus']) b.addEventListener(type, () => { if (state.mode !== mode) S.ahead(mode); });
      tabs.append(b);
    });

    const stage = h('div', 'je-catchup-stage'), empty = h('div', 'je-catchup-empty', tt('catchup_empty', 'Nothing more to show here.'));
    stage.append(empty);

    const buttons = h('div', 'je-catchup-buttons');
    const cap = (k: string, f: string) => { const w = tt(k, f); return w.charAt(0) + w.slice(1).toLowerCase(); };
    const controls: [string,string,string,() => unknown][] = [['z', 'undo', tt('catchup_btn_rewind', 'Rewind (Backspace)'), undo], ['l', 'x', `${cap('catchup_stamp_dismiss', 'DISMISS')} (←)`, () => fire('left')],
      ['d', 'info', `${cap('catchup_stamp_open', 'OPEN')} (↓)`, () => fire('down')], ['u', 'bookmark', `${cap('catchup_stamp_watchlist', 'WATCHLIST')} (↑)`, () => fire('up')],
      ['r', 'check', `${cap('catchup_stamp_watched', 'WATCHED')} (→)`, () => fire('right')]];
    controls.forEach(([cls, ic, name, fn]) => {
      // The key in brackets is not the deck's on a TV. (Chinese and Japanese have wide brackets, \uff08 and \uff09.)
      const title = onTv() ? name.replace(/\s*[(\uff08][^()\uff08\uff09]*[)\uff09]$/, '') : name;
      const b = h('button', cls); let last = -DOUBLE_MS;
      b.title = title; b.setAttribute('aria-label', title); b.append(icon(ic)); buttons.append(b);
      b.onclick = e => {
        // A remote that says of a held OK that it is pressed again and again looks the same.
        const twice = (e.detail > 1 || onTv()) && performance.now() - last < DOUBLE_MS; last = performance.now();
        if (!twice) fn();
      };
    });
    // Phones and tablets have no arrow keys or Backspace: describe the gestures instead (upstream c930a60b).
    const touchOnly = !!window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
    const hint = h('div', 'je-catchup-hint', onTv() ? '' : touchOnly
      ? tt('catchup_hint_touch', 'Swipe right = watched · left = dismiss · up = watchlist · down or tap = open')
      : tt('catchup_hint', '→ watched · ← dismiss · ↑ watchlist · ↓ open · Backspace = rewind'));

    const picker = buildPicker();
    main.append(head, tabs, stage, buttons, hint);
    root.append(picker.root);

    ui = { root, stage, empty, picker, tabs };

    /** Whether the keyboard, not the pointer, brought the focus to where it is: arrow keys belong to such a control. */
    let byKeyboard = false; try { byKeyboard = !!document.activeElement?.matches(':focus-visible'); } catch (_) { /* an old browser does not know it */ }
    const onPointer = () => { byKeyboard = false; };
    const elsewhere = () => { const at = document.activeElement; return byKeyboard && !!at && at !== document.body && !stage.contains(at) && !buttons.contains(at); };
    // Keyboard shortcuts work only while the deck is on screen and no dialog is open. On a TV these keys are the remote's.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') byKeyboard = true;
      if (!document.contains(root)) { if (ui?.root === root) dispose(); return; }
      // Alt+Left is the browser's Back, Ctrl+Z undoes typing; a held key would swipe card after card.
      if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || e.defaultPrevented || onTv() || document.querySelector(OVER)) return;
      const activityModal = root.querySelector('.je-catchup-activity.open') && !root.classList.contains('docked');
      if ((e.target instanceof Element && (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || (e.target instanceof HTMLElement && e.target.isContentEditable))) || state.pickerOpen || activityModal) return;
      const directions: Record<string, Gesture> = { ArrowRight: 'right', ArrowLeft: 'left', ArrowUp: 'up', ArrowDown: 'down' };
      const dir=directions[e.key];
      if (dir) { if (elsewhere()) return; e.preventDefault(); fire(dir); }
      // Z where the layout has one, else the key in its place.
      else if (e.key === 'Backspace' || (/^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === 'z' : e.code === 'KeyZ')) undo();
    };
    // Before the tabs of Home and Jellyfin hear of them.
    const onKeyFirst = (e: KeyboardEvent) => {
      if (state.pickerOpen && isTvBackKey(e) && !e.defaultPrevented && !document.querySelector(OVER)) { e.preventDefault(); closePicker(); JE.core.ui?.swallowTvBack?.(); return; }
      // One press, one title, however long OK is held: the browser makes a click of each repeat.
      if (e.repeat && e.key === 'Enter' && e.target instanceof Node && (buttons.contains(e.target) || picker.root.contains(e.target))) e.preventDefault();
    };
    // The page it is in, also when that is closed: dispose() goes through then as well.
    const page = root.ownerDocument;
    page.addEventListener('keydown', onKeyFirst, true);
    page.addEventListener('keydown', onKey);
    page.addEventListener('pointerdown', onPointer, true);
    observer=new MutationObserver(()=>{if(ui?.root===root && !root.isConnected)dispose();});
    observer.observe(document.body,{childList:true,subtree:true});
    const route=address();
    const onRoute=()=>{if(address()!==route && ui?.root===root)dispose();};
    window.addEventListener('hashchange',onRoute);
    removeKeys=()=>{page.removeEventListener('keydown',onKeyFirst,true);page.removeEventListener('keydown',onKey);page.removeEventListener('pointerdown',onPointer,true);window.removeEventListener('hashchange',onRoute);};

    state.mode = lastMode();
    return { start, headActions };
  }

  /** A title in a pile that is not new can have been watched on another page since: it goes. */
  async function lookAgain(current: () => boolean) {
    // One that is being rewound is still watched for the server.
    const shown=[...liveCards().map(c=>c.item),...state.queue].filter(i=>!rewinding.has(i.Id)), before=new Map(newest);
    if(!shown.length)return;
    try {
      const left=await S.unwatched(shown);
      if(!current() || !ui)return;
      const gone=new Set(shown.filter(i=>!left.has(i.Id) && newest.get(i.Id)===before.get(i.Id)).map(i=>i.Id));
      if(!gone.size)return;
      state.queue=state.queue.filter(i=>!gone.has(i.Id));
      liveCards().filter(c=>gone.has(c.item.Id)).forEach(c=>c.remove());
      render();
    } catch(_) {
      // Nobody knows what of the pile this person may still see: a new one, but not under the question they are answering.
      const anew=()=>{if(current())void start();};
      if(state.pickerOpen && current())whenClosed=anew; else anew();
    }
  }

  /** What an earlier version has dismissed stays away by its number, too. No card waits for that. */
  const learn = (current: () => boolean) => void S.learnNumbers().then(learned => {if(learned && current())render();}, () => { /* asked again the next time */ });

  /** (Re)loads the deck for the current mode. */
  async function start() {
    if (!ui) return;
    ui.tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
    S.reset(); preloaded.clear();
    ui.picker.root.style.display="none";
    const current=viewLease();
    S.loadDismissed();
    state.queue = []; state.seen = new Set();
    // Rewind history is kept per tab, so switching Movies/Shows and back does not lose it (upstream c930a60b), but
    // never across users: a rewind would undo the previous user's swipe on this account.
    let uid = ''; try { uid = S.userId() || ''; } catch (_) { /* no API yet: no history to keep */ }
    if (state.undoUser !== uid) { if (state.undoUser) S.forget(); state.undoStacks = {}; state.undoUser = uid; }
    state.undoStack = state.undoStacks[state.mode] || (state.undoStacks[state.mode] = []);
    ui.stage.querySelectorAll('.je-catchup-card').forEach((c) => c.remove());
    ui.empty.textContent=''; // nothing is known to be missing until the list was looked at
    let there=S.take();
    if(there instanceof Promise){await there; if(!current())return; there=S.take();}
    if(there){render(); if(there==='old')void lookAgain(current); learn(current); return;}
    try { await S.refill(); } catch(e) {if(current() && ui){ui.empty.textContent=tt('catchup_failed','Failed: {error}',{error:errorMessage(e)});ui.empty.style.display='flex';} return;}
    if(current() && ui){ui.empty.textContent=tt('catchup_empty','Nothing more to show here.');render();learn(current);}
  }

  S.deck = { mount, start, dispose, lastMode };
})();
