import { bookmarksHost, readItem, type BookmarkHost } from './host';
import { keptPages } from '../../core/kept-pages';
import { pressOnce } from '../../core/ui/held-key';
import { outlasts } from '../shared/last-shown';
import { drawParsed, type Drawn } from '../shared/patch-html';
import { followTitleLink, openTitle } from '../shared/open-title';
import { createPressGuard, parsed } from './dom';
import { formatTimestamp, parseTimestampInput } from './domain';
import { createGrowingRows, type GrowingRows } from './growing-rows';
import { askForItems, type Info } from './item-answers';
import { cardHtml, cardName } from './library-card';
import { createPlayer } from './library-play';
import { createLifetime } from './lifetime';
import type { Group, IdentifiedBookmark, Library } from './types';
const { ctx, getApi } = bookmarksHost();
/**
 * Bookmarks Library View — the cards of the bookmarked items and what their buttons do.
 * A change shows in the task of the press: the bookmarks change, and the cards follow them in place.
 */
function install(JE: BookmarkHost) {
  const lifetime = createLifetime(ctx, 'library-items');
  keptPages(JE.live);

  const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};

  if (!JE?.pluginConfig?.BookmarksEnabled) return;

  // Late-bound references to later-loaded modules.
  const findAndOfferReplacement = (...args: Parameters<Library["findAndOfferReplacement"]>) => { const fn = internal.findAndOfferReplacement; if (!fn) throw new Error("Missing bookmark module: findAndOfferReplacement"); return fn(...args); };
  const showOffsetAdjustmentModal = (...args: Parameters<Library["showOffsetAdjustmentModal"]>) => { const fn = internal.showOffsetAdjustmentModal; if (!fn) throw new Error("Missing bookmark module: showOffsetAdjustmentModal"); return fn(...args); };
  const play = createPlayer(JE, getApi, lifetime.current);

  /**
   * The answers so far, by item id, for the signed-in user: a card drawn again shows its item at once and is corrected
   * when the server answers. A failure is not kept. Emptied on a user change and a change of the Spoiler Guard, which
   * a read under way then does not fill; an answer older than KEEP_MS is not used.
   */
  const KEEP_MS = 30 * 60_000;
  /** What was read this short a time ago is not asked for again when its card is drawn. */
  const FRESH_MS = 60_000;
  const KEEP_ITEMS = 2000;
  let answers = new Map<string, Info & { at: number; said?: number }>();
  /** The latest of them among what the browser keeps between two page loads: about what the tabs show before anybody scrolls. */
  const KEPT = 'bookmark items', MOST_KEPT = 72, KEPT_FOR_MS = 36 * 3600_000;
  let recalled = false;
  // (What was kept is from before this page load, and so before what is forgotten here.)
  const forgetAnswers = () => { answers = new Map(); recalled = true; };
  lifetime.keep(JE.session?.onUserChange('bookmarks-library-answers', forgetAnswers));
  lifetime.listen(window, 'je:spoiler-state-changed', () => {
    forgetAnswers();
    // Those on screen may name what the guard hides now. (What is not on screen was emptied by library-render.ts.)
    if (list?.container.isConnected) for (const element of list.container.children) { const card = cards.get(element); if (card) void readCard(card); }
  });
  lifetime.listen(document, 'click', followTitleLink);
  function recall(): void {
    if (recalled) return;
    recalled = true;
    const last = keptPages(JE.live)?.last(KEPT)?.value;
    if (Array.isArray(last)) for (const { item: value, said } of last as { item: unknown; said: number }[]) {
      if (!(Date.now() - said < KEPT_FOR_MS)) continue;
      try { const item = readItem(value); if (!answers.has(item.Id)) answers.set(item.Id, { item, orphaned: false, loadFailed: false, at: Date.now(), said }); } catch { /* not one of ours */ }
    }
  }
  const answerOf = (itemId: string) => {
    recall();
    const answer = answers.get(itemId);
    return answer && Date.now() - answer.at < KEEP_MS ? answer : undefined;
  };
  /** (What an earlier page load was told is not.) */
  const isFresh = (itemId: string): boolean => {
    const answer = answers.get(itemId);
    return !!answer && !answer.said && Date.now() - answer.at < FRESH_MS;
  };
  async function readItemsOf(itemIds: Iterable<string>): Promise<Map<string, Info>> {
    const isCurrent = lifetime.current(), kept = answers;
    const found = await askForItems(JE, getApi(), itemIds);
    if (isCurrent()) for (const [itemId, info] of found) {
      if (info.loadFailed) {
        // Its picture and name stay, with the button to try again.
        const before = answerOf(itemId);
        if (before && kept === answers && outlasts(JE.live?.kept, info.error, before.said ?? before.at)) found.set(itemId, { ...info, item: before.item });
        continue;
      }
      kept.delete(itemId);
      kept.set(itemId, { ...info, at: Date.now() });
      for (const oldest of kept.keys()) { if (kept.size <= KEEP_ITEMS) break; kept.delete(oldest); }
    }
    return found;
  }
  /** The items asked for in this task: one request for all of them. */
  let gathering: { ids: Set<string>; found: Promise<Map<string, Info>> } | null = null;
  async function readInfo(itemId: string): Promise<Info> {
    if (!gathering) {
      const ids = new Set<string>();
      gathering = { ids, found: Promise.resolve().then(() => { gathering = null; return readItemsOf(ids); }) };
    }
    gathering.ids.add(itemId);
    return (await gathering.found).get(itemId) ?? { item: null, orphaned: false, loadFailed: true };
  }

  /** What a search looks through: the names, labels and times a card shows. */
  function searchText(group: Group): string {
    const item = answerOf(group.details.itemId)?.item;
    return [group.details.name, item?.SeriesName, item?.Name, ...group.bookmarks.flatMap(bm => [bm.label, formatTimestamp(bm.timestamp)])]
      .filter(Boolean).join('\n').toLocaleLowerCase();
  }

  interface Card { readonly key: string; readonly element: HTMLElement; group: Group; info: Info | undefined; drawn: Drawn }
  const cards = new WeakMap<Element, Card>();
  type Entry = [key: string, group: Group];
  /** The list on screen: `of` and `asked` (the tab and the search) are what it was made from, `keys` the items it shows, `reads` those asked for since. */
  interface List { readonly container: HTMLElement; readonly rows: GrowingRows<Entry>; of?: Record<string, Group>; asked: string; keys: string; reads: Promise<void>[]; /** Stands in an empty tab. */ readonly nothing: HTMLElement }
  let list: List | undefined;
  lifetime.keep(() => { list?.rows.stop(); });

  function drawnAs(key: string, group: Group, info: Info | undefined, was?: Drawn): Drawn {
    const html = cardHtml(JE, getApi(), key, group, info);
    return was?.html === html ? was : drawParsed(html, parsed(html), was);
  }
  function makeCard([key, group]: Entry): HTMLElement {
    const info = answerOf(group.details.itemId), drawn = drawnAs(key, group, info);
    const card: Card = { key, element: drawn.live as HTMLElement, group, info, drawn };
    cards.set(card.element, card);
    if (!isFresh(group.details.itemId)) list?.reads.push(readCard(card));
    return card.element;
  }
  /** Asks for the card's item, and draws what is new about it. What was read for a list that was replaced no longer draws. */
  async function readCard(card: Card): Promise<void> {
    const isCurrent = lifetime.current(), of = list, kept = answers;
    const info = await readInfo(card.group.details.itemId);
    if (!isCurrent() || list !== of) return;
    // The Spoiler Guard changed meanwhile: this answer may name what it hides now.
    if (answers !== kept) return readCard(card);
    card.info = info;
    card.drawn = drawnAs(card.key, card.group, info, card.drawn);
  }
  function listIn(container: HTMLElement): List {
    if (list?.container === container) return list;
    list?.rows.stop();
    container.addEventListener('click', pressed);
    return list = {
      container, asked: '', keys: '', reads: [], nothing: Object.assign(document.createElement('div'), { className: 'je-bookmarks-empty' }),
      rows: createGrowingRows<Entry>(container, {
        step: 24, keyOf: ([key]) => key, make: makeCard,
        touch(element, [, group]) {
          const card = cards.get(element);
          if (!card) return;
          card.group = group;
          card.drawn = drawnAs(card.key, group, card.info, card.drawn);
        }
      })
    };
  }

  /** Counts what was asked for: the bookmarks of a tab or a search. A newer one takes over. */
  let listing = 0;

  /**
   * Shows the bookmarked items of a tab that match `query`: at once with the names stored in the bookmarks, and each
   * card's picture and episode when its item has been read. Only the cards near the screen are drawn and read; a card
   * that is there already is brought up to date in place.
   * @param options `again`: ask anew about the items of the cards that are there.
   * @returns When what is drawn now has been read.
   */
  async function renderBookmarkItems(container: HTMLElement, groupedByItem: Record<string, Group>, currentTab: string, { query = '', again = false } = {}) {
    const isCurrent = lifetime.current(), mine = ++listing, now = listIn(container);
    const isAsked = () => isCurrent() && mine === listing;
    // (The page draws itself as its code runs, which can be before the browser has been read.)
    const reading = recalled ? undefined : keptPages(JE.live)?.ready;
    if (reading) {
      await reading;
      if (!isAsked()) return;
    }
    const keep = keptPages(JE.live)?.asks(KEPT);
    const groups = Object.entries(groupedByItem).filter(([, group]) => group.type === currentTab);
    const text = query.trim().toLocaleLowerCase(), asked = JSON.stringify([currentTab, text]);
    now.reads = [];
    const draw = () => {
      const found = text ? groups.filter(([, group]) => searchText(group).includes(text)) : groups, keys = JSON.stringify(found.map(([key]) => key));
      // Most letters of a search narrow nothing: the cards that are there stay.
      if (now.of === groupedByItem && now.keys === keys && found.length && !again) { now.asked = asked; return; }
      // As many as were there, so an edit or a deletion does not move the page; another tab or search begins with a first screen.
      const atLeast = now.asked === asked || now.keys === keys ? now.rows.count() : 0, there = again ? [...container.children] : [];
      Object.assign(now, { of: groupedByItem, asked, keys });
      keepingFocus(container, () => { now.rows.show(found, atLeast); });
      for (const element of there) { const card = element.isConnected && cards.get(element); if (card) now.reads.push(readCard(card)); }
    };
    draw();
    now.nothing.remove();
    if (!groups.length) {
      const words = currentTab === 'tv' ? 'bookmark_empty_tv' : currentTab === 'movie' ? 'bookmark_empty_movie' : 'bookmark_empty_other';
      now.nothing.innerHTML = `
        <div class="je-bookmarks-empty-icon material-icons" aria-hidden="true">bookmark_border</div>
        <div class="je-bookmarks-empty-title">${JE.t(words)}</div>
        <div class="je-bookmarks-empty-hint">${JE.t('bookmark_empty_hint')}</div>`;
      container.append(now.nothing);
      return;
    }
    if (text) await completeSearch(groups, isAsked, draw);
    await Promise.all(now.reads);
    // (An item that was not read again keeps its time: it is not shown for longer because others were.)
    if (isCurrent()) keep?.([...answers.values()].flatMap(({ item, said, at }) => item ? { item, said: said ?? at } : []).slice(-MOST_KEPT));
  }

  /** A film has the name its bookmark stored; a search asks what the others that were not on screen yet are called. */
  async function completeSearch(groups: Entry[], isAsked: () => boolean, found: () => void) {
    const unread = groups.flatMap(([, group]) => group.type !== 'movie' && group.details.itemId && !answerOf(group.details.itemId) ? group.details.itemId : []);
    while (unread.length && isAsked()) {
      await readItemsOf(unread.splice(0, 400));
      if (isAsked()) found();
    }
  }

  const ACTIONS = ['btnDeleteBookmark', 'btnEditBookmark', 'btnPlayBookmark'];
  /**
   * Runs `redraw`. When the control with the focus goes with what that removes, the same one of the row that took its place
   * has it then: a remote or a keyboard goes on from there.
   */
  function keepingFocus(container: HTMLElement, redraw: () => void): void {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !container.contains(active)) { redraw(); return; }
    const placeOf = (element: Element | null) => element?.parentElement ? [...element.parentElement.children].indexOf(element) : 0;
    const card = active.closest('.je-bookmark-item'), cardAt = placeOf(card), rowAt = placeOf(active.closest('.je-bookmark-row'));
    const action = ACTIONS.find(name => active.classList.contains(name)) ?? 'btnEditBookmark';
    redraw();
    if (!active.isConnected) {
      const cardsNow = container.querySelectorAll('.je-bookmark-item'), stays = !!card?.isConnected;
      const rows = (stays ? card : cardsNow[Math.min(cardAt, cardsNow.length - 1)])?.querySelectorAll('.je-bookmark-row') ?? [];
      const row = rows[stays ? Math.min(rowAt, rows.length - 1) : 0];
      (row?.querySelector<HTMLElement>(`.${action}`) ?? row?.querySelector('button') ?? document.querySelector<HTMLElement>('.je-bookmark-tabs .active'))?.focus({ preventScroll: true });
    } else if (document.activeElement !== active) active.focus({ preventScroll: true });
  }

  /** What was pressed on a card. Nothing here waits for the server before it shows. */
  function pressed(event: Event): void {
    const target = event.target instanceof Element ? event.target : null, element = target?.closest('.je-bookmark-item');
    const card = element && cards.get(element);
    if (!target || !card) return;
    const row = target.closest<HTMLElement>('.je-bookmark-row');
    const bookmark = row && card.group.bookmarks.find(({ id }) => id === row.dataset.row);
    const hit = <T extends Element = HTMLElement>(selector: string): T | null => target.closest<T>(selector);
    const retry = hit<HTMLButtonElement>('.btnRetryItem');
    if (hit('.btnFindReplacement')) findAndOfferReplacement(card.group);
    else if (retry) {
      retry.disabled = true;
      void readCard(card).finally(() => { retry.disabled = false; });
    } else if (hit('.btnAdjustOffset')) showOffsetAdjustmentModal({ ...card.group, details: { ...card.group.details, name: cardName(card.group, card.info) } });
    else if (hit('.je-bookmark-item-poster')) openTitle(`#/details?id=${card.group.details.itemId}`);
    else if (!row || !bookmark) return;
    else if (hit('.btnPlayBookmark') || hit('.je-bm-time')) void play(bookmark.itemId, bookmark.timestamp);
    else if (hit('.btnEditBookmark')) {
      if (!closeForm(row)) openForm(row, bookmark).focus();
    } else if (hit('.btnDeleteBookmark')) void remove(bookmark.id);
  }

  const isOwnPress = createPressGuard();
  async function remove(id: string): Promise<void> {
    const isCurrent = lifetime.current();
    // The next row stands where this one was: the second click of a double click is not for it.
    if (!isOwnPress()) return;
    pressOnce(); // Nor is a key held down, which the browser sends again only after longer than that.
    // null: already gone, so neither failure nor success. A failure was said, and the row is back.
    if (await ctx.own.bookmarks.delete(id) && isCurrent()) JE.toast(JE.t('toast_bookmark_deleted'), 2000);
  }

  /** The form that edits a bookmark, below it. @returns Its first field. */
  function openForm(row: HTMLElement, bookmark: IdentifiedBookmark, typed = { time: formatTimestamp(bookmark.timestamp), label: bookmark.label || '' }): HTMLInputElement {
    const isCurrent = lifetime.current(), form = document.createElement('div');
    form.className = 'je-btn-edit-row show';
    const field = (className: string, value: string, placeholder: string): HTMLInputElement =>
      Object.assign(document.createElement('input'), { type: 'text', className, value, placeholder: JE.t(placeholder) });
    const time = field('je-input', typed.time, 'bookmark_time_placeholder'), label = field('je-input je-input-label', typed.label, 'bookmark_label_placeholder');
    label.maxLength = 100;
    const button = (className: string, icon: string, words: string): HTMLButtonElement => {
      const made = Object.assign(document.createElement('button'), { className, title: JE.t(words) });
      made.append(Object.assign(document.createElement('span'), { className: 'material-icons', textContent: icon, ariaHidden: 'true' }));
      made.setAttribute('aria-label', JE.t(words));
      return made;
    };
    const save = button('je-btn-action', 'save', 'bookmark_save'), cancel = button('je-btn-action je-btn-cancel', 'close', 'remove_confirm_cancel');
    form.append(time, label, save, cancel);
    cancel.addEventListener('click', () => { closeForm(row); });
    save.addEventListener('click', () => { void store(); });
    async function store(): Promise<void> {
      const parsedTime = parseTimestampInput(time.value), now = { time: time.value, label: label.value };
      if (parsedTime === null) { JE.toast(JE.t('bookmark_time_format_hint'), 3000); return; }
      closeForm(row);
      const saved = await ctx.own.bookmarks.update(bookmark.id, {
        // The field shows whole seconds: send the time only when it was edited, or its fraction is lost.
        ...(now.time.trim() !== formatTimestamp(bookmark.timestamp) ? { timestamp: parsedTime } : {}),
        // Nor a name that was not: another device may have given it a newer one.
        ...(now.label.trim() !== (bookmark.label || '').trim() ? { label: now.label.trim() } : {})
      });
      if (!isCurrent()) return;
      if (saved) JE.toast(JE.t('toast_bookmark_updated'), 2000);
      else if (saved === null) JE.toast(JE.t('bookmark_gone'), 4000, { failed: true });
      else {
        // The row says again what it said, and what was typed is there to try once more. It is a new row when the change had
        // taken it out of a search.
        const again = row.isConnected ? row : [...document.querySelectorAll<HTMLElement>('.je-bookmark-row')].find(({ dataset }) => dataset.row === bookmark.id);
        if (again && !again.querySelector('.je-btn-edit-row')) openForm(again, bookmark, now);
      }
    }
    row.append(form);
    return time;
  }
  /** Whether a form was open in this row. The focus goes back to the button that opened it. */
  function closeForm(row: HTMLElement): boolean {
    const form = row.querySelector('.je-btn-edit-row');
    if (!form) return false;
    const hadFocus = form.contains(document.activeElement);
    form.remove();
    if (hadFocus) row.querySelector<HTMLElement>('.btnEditBookmark')?.focus({ preventScroll: true });
    return true;
  }

  Object.assign(internal, { renderBookmarkItems, knownItem: answerOf });

}
install(ctx.core);
